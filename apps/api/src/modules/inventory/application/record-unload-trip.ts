import { AppError } from '../../../shared/errors/app-error.js';
import type {
  StockMovement,
  StockTrip,
  StockUnloadRequest,
  StockUnloadTrip
} from '../domain/stock.js';
import { IdempotencyRaceError, type StockUnitOfWork } from './stock-unit-of-work.js';

export interface UnloadTripResult {
  trip: StockUnloadTrip;
  replayed: boolean;
}

function sameRequest(trip: StockUnloadTrip, request: StockUnloadRequest): boolean {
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
      for (const line of request.lines) {
        if (!(await transaction.itemExists(line.itemId))) {
          throw new AppError(404, 'ITEM_NOT_FOUND', 'Inventory item not found.');
        }
      }

      const trip = asUnloadTrip(await transaction.insertTrip({ ...request, operation: 'UNLOAD' }));
      for (const [lineIndex, line] of request.lines.entries()) {
        const { balance, outstandingBefore, outstandingAfter } = await transaction.unloadFromEvent(
          request.eventId,
          line.itemId,
          request.locationId,
          line.quantity,
          line.damagedQuantity ?? 0,
          line.missingQuantity ?? 0
        );
        const stockOutQuantity = line.quantity + (line.damagedQuantity ?? 0);
        const movement: Omit<StockMovement, 'id' | 'createdAt'> = {
          operation: 'UNLOAD',
          idempotencyKey: `${request.idempotencyKey}:line:${lineIndex}`,
          itemId: line.itemId,
          locationId: request.locationId,
          quantityDelta: line.quantity,
          outOnEventDelta: -stockOutQuantity,
          damagedDelta: line.damagedQuantity ?? 0,
          reason: 'Driver event return',
          actorClerkUserId: request.actorClerkUserId,
          availableBefore: balance.available - line.quantity,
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
    const concurrentTrip = await unitOfWork.findTrip('UNLOAD', request.idempotencyKey);
    if (!concurrentTrip) throw error.databaseError;
    return { trip: returnExisting(concurrentTrip, request), replayed: true };
  }
}
