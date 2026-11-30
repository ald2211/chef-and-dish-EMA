import { AppError } from '../../../shared/errors/app-error.js';
import type { StockMovement } from '../domain/stock.js';
import { IdempotencyRaceError, type StockUnitOfWork } from './stock-unit-of-work.js';

interface RestoreMissingStock {
  eventId: string;
  eventName: string;
  itemId: string;
  locationId: string;
  quantity: number;
  reason: string;
  actorClerkUserId: string;
  idempotencyKey: string;
}

export async function restoreMissingStock(input: RestoreMissingStock, stock: StockUnitOfWork): Promise<{ movement: StockMovement; replayed: boolean }> {
  function replay(movement: StockMovement) {
    if (movement.itemId !== input.itemId || movement.eventId !== input.eventId || movement.locationId !== input.locationId ||
      movement.quantityDelta !== input.quantity || movement.reason !== input.reason || movement.actorClerkUserId !== input.actorClerkUserId) {
      throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'This idempotency key was already used for a different request.');
    }
    return { movement, replayed: true };
  }

  const previous = await stock.findMovement(input.idempotencyKey, 'RESTORE');
  if (previous) return replay(previous);
  try {
    return await stock.execute(async (transaction) => {
      const existing = await transaction.findMovement(input.idempotencyKey, 'RESTORE');
      if (existing) return replay(existing);
      const reconciliation = await transaction.findReconciliationByEvent(input.eventId);
      const line = reconciliation?.lines.find((row) => row.itemId === input.itemId && row.locationId === input.locationId);
      if (!line?.missingQuantity) throw new AppError(422, 'NO_CONFIRMED_MISSING_STOCK', 'This event has no confirmed missing stock for this item.');
      const restored = await transaction.countRestoredMissing(input.eventId, input.itemId, input.locationId);
      if (input.quantity > line.missingQuantity - restored) {
        throw new AppError(422, 'RESTORE_EXCEEDS_EVENT_SHORTAGE', 'The quantity exceeds the remaining missing stock for this event.');
      }

      const balance = await transaction.restoreMissing(input.itemId, input.locationId, input.quantity);
      const movement = await transaction.insertMovement({
        operation: 'RESTORE',
        idempotencyKey: input.idempotencyKey,
        eventId: input.eventId,
        eventName: input.eventName,
        itemId: input.itemId,
        locationId: input.locationId,
        actorClerkUserId: input.actorClerkUserId,
        reason: input.reason,
        quantityDelta: input.quantity,
        missingDelta: -input.quantity,
        availableBefore: balance.available - input.quantity,
        availableAfter: balance.available
      });
      return { movement, replayed: false };
    });
  } catch (error) {
    if (!(error instanceof IdempotencyRaceError)) throw error;
    const movement = await stock.findMovement(input.idempotencyKey, 'RESTORE');
    if (!movement) throw error.databaseError;
    return replay(movement);
  }
}
