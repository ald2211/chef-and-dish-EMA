import type { StockTransaction } from './stock-unit-of-work.js';

export async function releaseEventReturns(eventId: string, actorClerkUserId: string, transaction: StockTransaction): Promise<void> {
  const pending = await transaction.listReturnsAwaitingClose(eventId);
  for (const line of pending) {
    const balance = await transaction.releaseReturnAtClose(eventId, line);
    await transaction.insertMovement({
      operation: 'RETURN_RELEASE',
      idempotencyKey: `event-close:${eventId}:${line.itemId}:${line.locationId}`,
      itemId: line.itemId,
      locationId: line.locationId,
      eventId,
      actorClerkUserId,
      quantityDelta: line.quantity,
      outOnEventDelta: -line.quantity,
      availableBefore: balance.available - line.quantity,
      availableAfter: balance.available,
      reason: 'Returned stock released at event close'
    });
  }
}
