import { AppError } from '../../../shared/errors/app-error.js';
import type {
  StockMovement,
  StockTrip,
  StockUnloadRequest,
  StockUnloadTrip
} from '../domain/stock.js';
import { IdempotencyRaceError, type StockTransaction, type StockUnitOfWork } from './stock-unit-of-work.js';

export interface UnloadTripResult {
  trip: StockUnloadTrip;
  replayed: boolean;
}

function sameRequest(trip: StockUnloadTrip, request: StockUnloadRequest): boolean {
  return (
    trip.eventId === request.eventId &&
    trip.locationId === request.locationId &&
    (trip.returnLocationId ?? trip.locationId) === (request.returnLocationId ?? request.locationId) &&
    trip.actorClerkUserId === request.actorClerkUserId &&
    trip.lines.length === request.lines.length &&
    trip.lines.every((line, index) => {
      const requestedLine = request.lines[index];
      return (
        requestedLine !== undefined &&
        line.itemId === requestedLine.itemId &&
        line.quantity === requestedLine.quantity &&
        (line.damagedQuantity ?? 0) === (requestedLine.damagedQuantity ?? 0) &&
        (line.missingQuantity ?? 0) === (requestedLine.missingQuantity ?? 0)
      );
    })
  );
}

function asUnloadTrip(tripRecord: StockTrip): StockUnloadTrip {
  if (tripRecord.operation !== 'UNLOAD') {
    throw new Error('The saved trip operation is invalid.');
  }
  return { ...tripRecord, operation: 'UNLOAD' };
}

function returnExisting(tripRecord: StockTrip, request: StockUnloadRequest): StockUnloadTrip {
  const trip = asUnloadTrip(tripRecord);
  if (!sameRequest(trip, request)) {
    throw new AppError(
      409,
      'IDEMPOTENCY_KEY_REUSED',
      'This idempotency key was already used for a different request.'
    );
  }
  return trip;
}

export async function recordUnloadMovement(
  transaction: StockTransaction,
  movement: Omit<StockMovement, 'id' | 'createdAt'>,
  returnLocationId: string | undefined,
  returnedDelta: number
): Promise<void> {
  if (returnLocationId && returnLocationId !== movement.locationId && returnedDelta !== 0) {
    const destination = await transaction.adjustAvailable(movement.itemId, returnLocationId, returnedDelta);
    await transaction.insertMovement({
      operation: movement.operation,
      idempotencyKey: `${movement.idempotencyKey}:return`,
      itemId: movement.itemId,
      locationId: returnLocationId,
      quantityDelta: returnedDelta,
      reason: movement.reason,
      actorClerkUserId: movement.actorClerkUserId,
      ...(movement.eventId ? { eventId: movement.eventId } : {}),
      ...(movement.tripId ? { tripId: movement.tripId } : {}),
      availableBefore: destination.available - returnedDelta,
      availableAfter: destination.available
    });
  }
  await transaction.insertMovement(movement);
}

export async function recordUnloadTrip(
  request: StockUnloadRequest,
  unitOfWork: StockUnitOfWork
): Promise<UnloadTripResult> {
  const previous = await unitOfWork.findTrip('UNLOAD', request.idempotencyKey);
  if (previous) return { trip: returnExisting(previous, request), replayed: true };

  try {
    return await unitOfWork.execute(async (transaction) => {
      const existing = await transaction.findTrip('UNLOAD', request.idempotencyKey);
      if (existing) return { trip: returnExisting(existing, request), replayed: true };

      if (!(await transaction.beginEventLoad(request.eventId))) {
        throw new AppError(409, 'EVENT_STOCK_FINALIZED', 'Stock movement is closed for this event.');
      }

      if (!(await transaction.locationExists(request.locationId))) {
        throw new AppError(404, 'LOCATION_NOT_FOUND', 'Stock location not found.');
      }
      const returnLocationId = request.returnLocationId ?? request.locationId;
      const creditOnClose = request.returnCreditTiming === 'EVENT_CLOSE';
      if (creditOnClose && returnLocationId !== request.locationId) {
        throw new AppError(422, 'INVALID_RETURN_WAREHOUSE', 'Returns awaiting event close must go back to the original warehouse.');
      }
      if (returnLocationId !== request.locationId && !(await transaction.locationExists(returnLocationId))) {
        throw new AppError(404, 'LOCATION_NOT_FOUND', 'Return warehouse not found.');
      }
      for (const line of request.lines) {
        if (!(await transaction.itemExists(line.itemId))) {
          throw new AppError(404, 'ITEM_NOT_FOUND', 'Inventory item not found.');
        }
      }

      const trip = asUnloadTrip(await transaction.insertTrip({ ...request, operation: 'UNLOAD', damageApprovalStatus: 'PENDING' }));
      for (const [lineIndex, line] of request.lines.entries()) {
        const { balance, outstandingBefore, outstandingAfter } = await transaction.unloadFromEvent(
          request.eventId,
          line.itemId,
          request.locationId,
          line.quantity,
          line.damagedQuantity ?? 0,
          line.missingQuantity ?? 0,
          returnLocationId,
          creditOnClose
        );
        const sourceAvailableDelta = !creditOnClose && returnLocationId === request.locationId ? line.quantity : 0;
        const movement: Omit<StockMovement, 'id' | 'createdAt'> = {
          operation: 'UNLOAD',
          idempotencyKey: `${request.idempotencyKey}:line:${lineIndex}`,
          itemId: line.itemId,
          locationId: request.locationId,
          quantityDelta: sourceAvailableDelta,
          outOnEventDelta: creditOnClose ? 0 : -line.quantity,
          damagedDelta: 0,
          reason: creditOnClose ? 'Driver return awaiting event close' : 'Driver event return',
          actorClerkUserId: request.actorClerkUserId,
          availableBefore: balance.available - sourceAvailableDelta,
          availableAfter: balance.available,
          eventId: request.eventId,
          tripId: trip.id,
          outstandingBefore,
          outstandingAfter
        };
        await recordUnloadMovement(transaction, movement, returnLocationId, creditOnClose ? 0 : line.quantity);
      }
      return { trip, replayed: false };
    });
  } catch (error) {
    if (!(error instanceof IdempotencyRaceError)) throw error;
    const concurrentTrip = await unitOfWork.findTrip('UNLOAD', request.idempotencyKey);
    if (!concurrentTrip) throw error.databaseError;
    return { trip: returnExisting(concurrentTrip, request), replayed: true };
  }
}
