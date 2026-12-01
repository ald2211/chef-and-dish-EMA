import { AppError } from '../../../shared/errors/app-error.js';
import type { StockBalance, StockMovement, StockTrip } from '../domain/stock.js';
import { IdempotencyRaceError, type StockUnitOfWork } from './stock-unit-of-work.js';
import { recordUnloadMovement } from './record-unload-trip.js';

export interface CorrectStockTripRequest {
  tripId: string;
  reason: string;
  idempotencyKey: string;
  actorClerkUserId: string;
  actorRole: 'ADMIN' | 'DRIVER';
  lines: StockTrip['lines'];
}

function sameCorrection(trip: StockTrip, request: CorrectStockTripRequest, target: StockTrip): boolean {
  return trip.correctsTripId === target.id && trip.correctionReason === request.reason &&
    trip.actorClerkUserId === request.actorClerkUserId && trip.lines.length === request.lines.length &&
    trip.lines.every((line, index) => {
      const next = request.lines[index];
      return next !== undefined && line.itemId === next.itemId && line.quantity === next.quantity &&
        (line.damagedQuantity ?? 0) === (next.damagedQuantity ?? 0) &&
        (line.missingQuantity ?? 0) === (next.missingQuantity ?? 0);
    });
}

export async function correctStockTrip(request: CorrectStockTripRequest, unitOfWork: StockUnitOfWork): Promise<{ trip: StockTrip; replayed: boolean }> {
  const target = await unitOfWork.findTripById(request.tripId);
  if (!target) throw new AppError(404, 'TRIP_NOT_FOUND', 'Stock trip not found.');
  const previous = await unitOfWork.findTrip(target.operation, request.idempotencyKey);
  if (previous) {
    if (!sameCorrection(previous, request, target)) throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'This idempotency key was already used for a different correction.');
    return { trip: previous, replayed: true };
  }
  try {
    return await unitOfWork.execute(async (transaction) => {
      const existing = await transaction.findTrip(target.operation, request.idempotencyKey);
      if (existing) {
        if (!sameCorrection(existing, request, target)) throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'This idempotency key was already used for a different correction.');
        return { trip: existing, replayed: true };
      }
      if (!(await transaction.beginEventLoad(target.eventId))) throw new AppError(409, 'EVENT_STOCK_FINALIZED', 'Trips cannot be corrected after event reconciliation.');
      const latest = await transaction.findLatestTripForEvent(target.eventId);
      if (latest?.id !== target.id) throw new AppError(409, 'TRIP_NOT_LATEST', 'Only the latest trip for this event can be corrected.');
      if (request.actorRole === 'DRIVER' && target.actorClerkUserId !== request.actorClerkUserId) throw new AppError(403, 'TRIP_ACTOR_MISMATCH', 'Drivers can correct only their own trips.');
      for (const line of request.lines) if (!(await transaction.itemExists(line.itemId))) throw new AppError(404, 'ITEM_NOT_FOUND', 'Inventory item not found.');

      const fromReservation = target.loadSource === 'RESERVED';
      if (target.operation === 'LOAD' && !fromReservation) {
        const originalCounts = new Map(target.lines.map((line) => [line.itemId, line.quantity]));
        if (request.lines.some((line) => line.quantity > (originalCounts.get(line.itemId) ?? 0))) {
          throw new AppError(422, 'INSUFFICIENT_EVENT_RESERVATION', 'Record any additional items as a new trip from the allocation checklist.');
        }
      }

      const returnLocationId = target.returnLocationId ?? target.locationId;
      const returnsToSource = returnLocationId === target.locationId;
      const creditOnClose = target.returnCreditTiming === 'EVENT_CLOSE';
      const trip = await transaction.insertTrip({
        operation: target.operation,
        idempotencyKey: request.idempotencyKey,
        eventId: target.eventId,
        locationId: target.locationId,
        ...(target.returnLocationId ? { returnLocationId: target.returnLocationId } : {}),
        actorClerkUserId: request.actorClerkUserId,
        lines: request.lines,
        ...(fromReservation ? { loadSource: 'RESERVED' as const } : {}),
        ...(creditOnClose ? { returnCreditTiming: 'EVENT_CLOSE' as const } : {}),
        ...(target.operation === 'UNLOAD' ? { damageApprovalStatus: 'PENDING' as const, actorRole: request.actorRole } : {}),
        correctsTripId: target.id,
        correctionReason: request.reason
      });
      for (const [index, line] of target.lines.entries()) {
        const stockOutQuantity = creditOnClose ? 0 : line.quantity;
        const previouslyAppliedDamage = target.operation === 'UNLOAD' && target.damageApprovalStatus !== 'PENDING' ? (line.damagedQuantity ?? 0) : 0;
        const damagePending = target.operation === 'UNLOAD' && target.damageApprovalStatus === 'PENDING';
        const reversal = target.operation === 'LOAD'
          ? await transaction.reverseLoadForEvent(target.eventId, line.itemId, target.locationId, line.quantity, fromReservation)
          : await transaction.reverseUnloadForEvent(target.eventId, line.itemId, target.locationId, line.quantity, line.damagedQuantity ?? 0, line.missingQuantity ?? 0, damagePending, returnLocationId, creditOnClose);
        const quantityDelta = target.operation === 'LOAD' ? (fromReservation ? 0 : line.quantity) : returnsToSource ? -stockOutQuantity : 0;
        const movement: Omit<StockMovement, 'id' | 'createdAt'> = {
          operation: target.operation,
          idempotencyKey: `${request.idempotencyKey}:reversal:${index}`,
          itemId: line.itemId,
          locationId: target.locationId,
          quantityDelta,
          ...(fromReservation ? { reservedDelta: line.quantity } : {}),
          outOnEventDelta: target.operation === 'LOAD' ? -line.quantity : stockOutQuantity + previouslyAppliedDamage,
          damagedDelta: -previouslyAppliedDamage,
          reason: `Trip correction reversal: ${request.reason}`,
          actorClerkUserId: request.actorClerkUserId,
          availableBefore: reversal.balance.available - quantityDelta,
          availableAfter: reversal.balance.available,
          eventId: target.eventId,
          tripId: trip.id,
          outstandingBefore: reversal.outstandingBefore,
          outstandingAfter: reversal.outstandingAfter
        };
        if (target.operation === 'LOAD') await transaction.insertMovement(movement);
        else await recordUnloadMovement(transaction, movement, returnLocationId, -stockOutQuantity);
      }
      for (const [index, line] of request.lines.entries()) {
        let availableUsed = 0;
        let balance: StockBalance;
        let outstandingBefore: number;
        let outstandingAfter: number;
        if (target.operation === 'LOAD') {
          const result = await transaction.loadForEvent(target.eventId, line.itemId, target.locationId, line.quantity, fromReservation);
          balance = result.balance;
          outstandingBefore = result.outstandingBefore;
          outstandingAfter = result.outstandingAfter;
          availableUsed = result.availableUsed;
        } else {
          const result = await transaction.unloadFromEvent(target.eventId, line.itemId, target.locationId, line.quantity, line.damagedQuantity ?? 0, line.missingQuantity ?? 0, returnLocationId, creditOnClose);
          balance = result.balance;
          outstandingBefore = result.outstandingBefore;
          outstandingAfter = result.outstandingAfter;
        }
        const stockOutQuantity = creditOnClose ? 0 : line.quantity;
        const quantityDelta = target.operation === 'LOAD' ? -availableUsed : returnsToSource ? stockOutQuantity : 0;
        const movement: Omit<StockMovement, 'id' | 'createdAt'> = {
          operation: target.operation,
          idempotencyKey: `${request.idempotencyKey}:replacement:${index}`,
          itemId: line.itemId,
          locationId: target.locationId,
          quantityDelta,
          ...(fromReservation ? { reservedDelta: -line.quantity } : {}),
          outOnEventDelta: target.operation === 'LOAD' ? line.quantity : -stockOutQuantity,
          damagedDelta: 0,
          reason: `Trip correction: ${request.reason}`,
          actorClerkUserId: request.actorClerkUserId,
          availableBefore: balance.available - quantityDelta,
          availableAfter: balance.available,
          eventId: target.eventId,
          tripId: trip.id,
          outstandingBefore,
          outstandingAfter
        };
        if (target.operation === 'LOAD') await transaction.insertMovement(movement);
        else await recordUnloadMovement(transaction, movement, returnLocationId, stockOutQuantity);
      }
      return { trip, replayed: false };
    });
  } catch (error) {
    if (!(error instanceof IdempotencyRaceError)) throw error;
    const concurrentTrip = await unitOfWork.findTrip(target.operation, request.idempotencyKey);
    if (!concurrentTrip || !sameCorrection(concurrentTrip, request, target)) throw error.databaseError;
    return { trip: concurrentTrip, replayed: true };
  }
}
