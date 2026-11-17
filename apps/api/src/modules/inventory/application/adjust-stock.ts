import { AppError } from '../../../shared/errors/app-error.js';
import type { StockAdjustment, StockMovement } from '../domain/stock.js';
import { IdempotencyRaceError, type StockUnitOfWork } from './stock-unit-of-work.js';

export interface StockAdjustmentResult {
  movement: StockMovement;
  replayed: boolean;
}

function sameRequest(movement: StockMovement, adjustment: StockAdjustment): boolean {
  return (
    movement.itemId === adjustment.itemId &&
    movement.locationId === adjustment.locationId &&
    movement.quantityDelta === adjustment.quantityDelta &&
    movement.reason === adjustment.reason &&
    movement.actorClerkUserId === adjustment.actorClerkUserId
  );
}

function returnExisting(movement: StockMovement, adjustment: StockAdjustment): StockMovement {
  if (!sameRequest(movement, adjustment)) {
    throw new AppError(
      409,
      'IDEMPOTENCY_KEY_REUSED',
      'This idempotency key was already used for a different request.'
    );
  }
  return movement;
}

export async function adjustStock(
  adjustment: StockAdjustment,
  unitOfWork: StockUnitOfWork
): Promise<StockAdjustmentResult> {
  const previous = await unitOfWork.findMovement(adjustment.idempotencyKey);
  if (previous) return { movement: returnExisting(previous, adjustment), replayed: true };

  try {
    return await unitOfWork.execute(async (transaction) => {
      const existing = await transaction.findMovement(adjustment.idempotencyKey);
      if (existing) return { movement: returnExisting(existing, adjustment), replayed: true };
      if (!(await transaction.itemExists(adjustment.itemId))) {
        throw new AppError(404, 'ITEM_NOT_FOUND', 'Inventory item not found.');
      }
      if (!(await transaction.locationExists(adjustment.locationId))) {
        throw new AppError(404, 'LOCATION_NOT_FOUND', 'Stock location not found.');
      }

      const balance = await transaction.adjustAvailable(
        adjustment.itemId,
        adjustment.locationId,
        adjustment.quantityDelta
      );
      const movement = await transaction.insertMovement({
        ...adjustment,
        availableBefore: balance.available - adjustment.quantityDelta,
        availableAfter: balance.available
      });
      return { movement, replayed: false };
    });
  } catch (error) {
    if (!(error instanceof IdempotencyRaceError)) throw error;
    const concurrentMovement = await unitOfWork.findMovement(adjustment.idempotencyKey);
    if (!concurrentMovement) throw error.databaseError;
    return { movement: returnExisting(concurrentMovement, adjustment), replayed: true };
  }
}
