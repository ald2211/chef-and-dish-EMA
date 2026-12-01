import { AppError } from '../../../shared/errors/app-error.js';
import type {
  OutstandingStock,
  ReconciliationLine,
  ReconciliationRequest,
  StockReconciliation
} from '../domain/stock.js';
import { IdempotencyRaceError, type StockUnitOfWork } from './stock-unit-of-work.js';

export interface ReconciliationResult {
  reconciliation: StockReconciliation;
  replayed: boolean;
}

function allocationKey(itemId: string, locationId: string): string {
  return `${itemId.toLowerCase()}:${locationId.toLowerCase()}`;
}

function sameRequest(
  reconciliation: StockReconciliation,
  request: ReconciliationRequest
): boolean {
  return (
    reconciliation.eventId === request.eventId.toLowerCase() &&
    reconciliation.actorClerkUserId === request.actorClerkUserId &&
    reconciliation.lines.length === request.lines.length &&
    reconciliation.lines.every((line, index) => {
      const requestedLine = request.lines[index];
      return (
        requestedLine !== undefined &&
        line.itemId === requestedLine.itemId.toLowerCase() &&
        line.locationId === requestedLine.locationId.toLowerCase() &&
        line.damagedQuantity === requestedLine.damagedQuantity &&
        line.missingQuantity === requestedLine.missingQuantity
      );
    })
  );
}

function returnExisting(
  reconciliation: StockReconciliation,
  request: ReconciliationRequest
): StockReconciliation {
  if (!sameRequest(reconciliation, request)) {
    throw new AppError(
      409,
      'IDEMPOTENCY_KEY_REUSED',
      'This idempotency key was already used for a different request.'
    );
  }
  return reconciliation;
}

function buildLines(
  outstanding: OutstandingStock[],
  requestedLines: ReconciliationRequest['lines']
): ReconciliationLine[] {
  const allocations = new Map(
    requestedLines.map((line) => [allocationKey(line.itemId, line.locationId), line])
  );
  if (allocations.size !== requestedLines.length || allocations.size !== outstanding.length) {
    throw new AppError(
      422,
      'RECONCILIATION_INCOMPLETE',
      'Provide exactly one damage and shortage allocation for every outstanding item and location.'
    );
  }

  return outstanding.map((entry) => {
    const allocation = allocations.get(allocationKey(entry.itemId, entry.locationId));
    if (!allocation) {
      throw new AppError(
        422,
        'RECONCILIATION_INCOMPLETE',
        'Provide exactly one damage and shortage allocation for every outstanding item and location.'
      );
    }
    if (allocation.damagedQuantity + allocation.missingQuantity !== entry.quantity) {
      throw new AppError(
        422,
        'RECONCILIATION_QUANTITY_MISMATCH',
        'Damaged and missing quantities must account for all outstanding stock.'
      );
    }
    return {
      itemId: entry.itemId,
      locationId: entry.locationId,
      quantity: entry.quantity,
      damagedQuantity: allocation.damagedQuantity,
      missingQuantity: allocation.missingQuantity
    };
  });
}

export async function reconcileEventStock(
  request: ReconciliationRequest,
  unitOfWork: StockUnitOfWork
): Promise<ReconciliationResult> {
  const previous = await unitOfWork.findReconciliation(request.idempotencyKey);
  if (previous) return { reconciliation: returnExisting(previous, request), replayed: true };

  try {
    return await unitOfWork.execute(async (transaction) => {
      const existing = await transaction.findReconciliation(request.idempotencyKey);
      if (existing) return { reconciliation: returnExisting(existing, request), replayed: true };
      if (!(await transaction.beginEventReconciliation(request.eventId))) {
        throw new AppError(409, 'EVENT_ALREADY_RECONCILED', 'This event stock has already been reconciled.');
      }
      const outstanding = await transaction.listOutstanding(request.eventId);
      if (outstanding.some((line) => line.remainingToReturnQuantity > 0)) {
        throw new AppError(409, 'EVENT_STOCK_STILL_TO_RETURN', 'Record the remaining returns or report shortages in an unload trip before reconciling.');
      }
      if (!(await transaction.hasUnloadForEvent(request.eventId))) {
        throw new AppError(409, 'EVENT_UNLOAD_REQUIRED', 'Record an unload trip before reconciling this event.');
      }
      const lines = buildLines(outstanding, request.lines);
      const unusedReservations = await transaction.listEventReservations(request.eventId);
      for (const [index, reservation] of unusedReservations.entries()) {
        const balance = await transaction.changeEventReservation(
          request.eventId,
          reservation.itemId,
          reservation.locationId,
          reservation.quantity,
          'RELEASE'
        );
        await transaction.insertMovement({
          operation: 'RELEASE',
          idempotencyKey: `${request.idempotencyKey}:unused-reservation:${index}`,
          itemId: reservation.itemId,
          locationId: reservation.locationId,
          quantityDelta: reservation.quantity,
          reservedDelta: -reservation.quantity,
          reason: 'Unused event stock returned to available during closeout',
          actorClerkUserId: request.actorClerkUserId,
          availableBefore: balance.available - reservation.quantity,
          availableAfter: balance.available,
          eventId: request.eventId,
          outstandingBefore: 0,
          outstandingAfter: 0
        });
      }

      const reconciliation = await transaction.insertReconciliation({
        eventId: request.eventId,
        idempotencyKey: request.idempotencyKey,
        actorClerkUserId: request.actorClerkUserId,
        lines
      });

      for (const [lineIndex, line] of lines.entries()) {
        const balance = await transaction.finalizeOutstanding(request.eventId, line);
        await transaction.insertMovement({
          operation: 'RECONCILIATION',
          idempotencyKey: `${request.idempotencyKey}:line:${lineIndex}`,
          itemId: line.itemId,
          locationId: line.locationId,
          quantityDelta: 0,
          outOnEventDelta: -line.quantity,
          reason: 'Event stock reconciliation',
          actorClerkUserId: request.actorClerkUserId,
          availableBefore: balance.available,
          availableAfter: balance.available,
          eventId: request.eventId,
          tripId: reconciliation.id,
          outstandingBefore: line.quantity,
          outstandingAfter: 0,
          damagedDelta: line.damagedQuantity,
          missingDelta: line.missingQuantity
        });
      }
      return { reconciliation, replayed: false };
    });
  } catch (error) {
    if (!(error instanceof IdempotencyRaceError)) throw error;
    const concurrentReconciliation = await unitOfWork.findReconciliation(request.idempotencyKey);
    if (concurrentReconciliation) {
      return { reconciliation: returnExisting(concurrentReconciliation, request), replayed: true };
    }
    if (await unitOfWork.findReconciliationByEvent(request.eventId)) {
      throw new AppError(409, 'EVENT_ALREADY_RECONCILED', 'This event stock has already been reconciled.');
    }
    throw error.databaseError;
  }
}
