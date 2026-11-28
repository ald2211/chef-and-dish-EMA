import { AppError } from '../../../shared/errors/app-error.js';
import type { StockLoadRequest, StockLoadTrip, StockMovement, StockTrip } from '../domain/stock.js';
import { IdempotencyRaceError, type StockUnitOfWork } from './stock-unit-of-work.js';

export interface LoadTripResult {
  trip: StockLoadTrip;
  replayed: boolean;
}

function sameRequest(trip: StockLoadTrip, request: StockLoadRequest): boolean {
  return (
    trip.eventId === request.eventId &&
    trip.locationId === request.locationId &&
    trip.actorClerkUserId === request.actorClerkUserId &&
    trip.lines.length === request.lines.length &&
    trip.lines.every((line, index) => {
      const requestedLine = request.lines[index];
      return (
        requestedLine !== undefined &&
        line.itemId === requestedLine.itemId &&
        line.quantity === requestedLine.quantity
      );
    })
  );
}

function asLoadTrip(tripRecord: StockTrip): StockLoadTrip {
  if (tripRecord.operation !== 'LOAD') {
    throw new Error('The saved trip operation is invalid.');
  }
  const trip: StockLoadTrip = { ...tripRecord, operation: 'LOAD' };
  return trip;
}

function returnExisting(tripRecord: StockTrip, request: StockLoadRequest): StockLoadTrip {
  const trip = asLoadTrip(tripRecord);
  if (!sameRequest(trip, request)) {
    throw new AppError(
      409,
      'IDEMPOTENCY_KEY_REUSED',
      'This idempotency key was already used for a different request.'
    );
  }
  return trip;
}

export async function recordLoadTrip(
  request: StockLoadRequest,
  unitOfWork: StockUnitOfWork
): Promise<LoadTripResult> {
  const previous = await unitOfWork.findTrip('LOAD', request.idempotencyKey);
  if (previous) return { trip: returnExisting(previous, request), replayed: true };

  try {
    return await unitOfWork.execute(async (transaction) => {
      const existing = await transaction.findTrip('LOAD', request.idempotencyKey);
      if (existing) return { trip: returnExisting(existing, request), replayed: true };

      if (!(await transaction.beginEventLoad(request.eventId))) {
        throw new AppError(409, 'EVENT_STOCK_FINALIZED', 'Stock movement is closed for this event.');
      }

      if (!(await transaction.locationExists(request.locationId))) {
        throw new AppError(404, 'LOCATION_NOT_FOUND', 'Stock location not found.');
      }
      for (const line of request.lines) {
        if (!(await transaction.itemExists(line.itemId))) {
          throw new AppError(404, 'ITEM_NOT_FOUND', 'Inventory item not found.');
        }
      }

      const trip = asLoadTrip(await transaction.insertTrip({ ...request, operation: 'LOAD', loadSource: 'RESERVED' }));
      for (const [lineIndex, line] of request.lines.entries()) {
        const { balance, outstandingBefore, outstandingAfter, availableUsed } = await transaction.loadForEvent(
          request.eventId,
          line.itemId,
          request.locationId,
          line.quantity,
          true
        );
        const movement: Omit<StockMovement, 'id' | 'createdAt'> = {
          operation: 'LOAD',
          idempotencyKey: `${request.idempotencyKey}:line:${lineIndex}`,
          itemId: line.itemId,
          locationId: request.locationId,
          quantityDelta: -availableUsed,
          reservedDelta: -line.quantity,
          outOnEventDelta: line.quantity,
          reason: 'Event load',
          actorClerkUserId: request.actorClerkUserId,
          availableBefore: balance.available + availableUsed,
          availableAfter: balance.available,
          eventId: request.eventId,
          tripId: trip.id,
          outstandingBefore,
          outstandingAfter
        };
        await transaction.insertMovement(movement);
      }
      return { trip, replayed: false };
    });
  } catch (error) {
    if (!(error instanceof IdempotencyRaceError)) throw error;
    const concurrentTrip = await unitOfWork.findTrip('LOAD', request.idempotencyKey);
    if (!concurrentTrip) throw error.databaseError;
    return { trip: returnExisting(concurrentTrip, request), replayed: true };
  }
}
