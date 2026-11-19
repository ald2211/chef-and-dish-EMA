import { AppError } from '../../../shared/errors/app-error.js';
import type { StockMovement } from '../domain/stock.js';
import { IdempotencyRaceError, type StockUnitOfWork } from './stock-unit-of-work.js';

export interface EventReservationChange {
  eventId: string;
  itemId: string;
  locationId: string;
  quantity: number;
  action: 'RESERVE' | 'RELEASE';
  reason: string;
  actorClerkUserId: string;
  idempotencyKey: string;
}

function matches(movement: StockMovement, request: EventReservationChange): boolean {
  return movement.eventId === request.eventId && movement.itemId === request.itemId &&
    movement.locationId === request.locationId && Math.abs(movement.quantityDelta) === request.quantity &&
    movement.reason === request.reason && movement.actorClerkUserId === request.actorClerkUserId;
}

function existingOrConflict(movement: StockMovement, request: EventReservationChange): StockMovement {
  if (!matches(movement, request)) throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'This idempotency key was already used for a different request.');
  return movement;
}

export async function changeEventReservation(request: EventReservationChange, unitOfWork: StockUnitOfWork): Promise<{ movement: StockMovement; replayed: boolean }> {
  const previous = await unitOfWork.findMovement(request.idempotencyKey, request.action);
  if (previous) return { movement: existingOrConflict(previous, request), replayed: true };
  try {
    return await unitOfWork.execute(async (transaction) => {
      const existing = await transaction.findMovement(request.idempotencyKey, request.action);
      if (existing) return { movement: existingOrConflict(existing, request), replayed: true };
      if (!(await transaction.beginEventLoad(request.eventId))) throw new AppError(409, 'EVENT_STOCK_FINALIZED', 'Stock movement is closed for this event.');
      if (!(await transaction.itemExists(request.itemId))) throw new AppError(404, 'ITEM_NOT_FOUND', 'Inventory item not found.');
      if (!(await transaction.locationExists(request.locationId))) throw new AppError(404, 'LOCATION_NOT_FOUND', 'Stock location not found.');
      const quantityDelta = request.action === 'RESERVE' ? -request.quantity : request.quantity;
      const balance = await transaction.changeEventReservation(request.eventId, request.itemId, request.locationId, request.quantity, request.action);
      const movement = await transaction.insertMovement({
        operation: request.action,
        idempotencyKey: request.idempotencyKey,
        itemId: request.itemId,
        locationId: request.locationId,
        quantityDelta,
        reservedDelta: -quantityDelta,
        reason: request.reason,
        actorClerkUserId: request.actorClerkUserId,
        availableBefore: balance.available - quantityDelta,
        availableAfter: balance.available,
        eventId: request.eventId
      });
      return { movement, replayed: false };
    });
  } catch (error) {
    if (!(error instanceof IdempotencyRaceError)) throw error;
    const concurrent = await unitOfWork.findMovement(request.idempotencyKey, request.action);
    if (!concurrent) throw error.databaseError;
    return { movement: existingOrConflict(concurrent, request), replayed: true };
  }
}
