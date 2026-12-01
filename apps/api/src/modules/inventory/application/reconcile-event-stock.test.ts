import { describe, expect, it } from 'vitest';
import type {
  OutstandingStock,
  ReconciliationLine,
  StockBalance,
  StockMovement,
  StockReconciliation
} from '../domain/stock.js';
import type { StockTransaction, StockUnitOfWork } from './stock-unit-of-work.js';
import { reconcileEventStock } from './reconcile-event-stock.js';

const eventId = '64b000000000000000000001';
const firstItemId = '64b000000000000000000002';
const secondItemId = '64b000000000000000000003';
const firstLocationId = '64b000000000000000000004';
const secondLocationId = '64b000000000000000000005';

function makeStockBalance(itemId: string, locationId: string): StockBalance {
  return { itemId, locationId, available: 0, reserved: 0, outOnEvent: 0, damaged: 0, missing: 0 };
}

function makeUnitOfWork(
  outstanding: OutstandingStock[],
  reservations: OutstandingStock[] = [],
  { hasRecordedUnload = true, remainingToReturnQuantity = 0 } = {}
) {
  let reconciliation: StockReconciliation | null = null;
  const movements: StockMovement[] = [];
  let insertedReconciliations = 0;
  const progress = outstanding.map((line) => ({
    ...line,
    remainingToReturnQuantity,
    reportedMissingQuantity: line.quantity - remainingToReturnQuantity,
    reportedDamagedQuantity: 0,
    awaitingCloseQuantity: 0
  }));

  const transaction: StockTransaction = {
    findMovement: async () => null,
    findTrip: async () => null,
    findTripById: async () => null,
    findLatestTripForEvent: async () => null,
    itemExists: async () => true,
    locationExists: async () => true,
    beginEventLoad: async () => true,
    adjustAvailable: async (itemId, locationId) => makeStockBalance(itemId, locationId),
    changeEventReservation: async (_eventId, itemId, locationId, quantity, action) => ({
      ...makeStockBalance(itemId, locationId),
      available: action === 'RELEASE' ? quantity : 0,
      reserved: action === 'RELEASE' ? 0 : quantity
    }),
    loadForEvent: async (requestedEventId, itemId, locationId, quantity) => ({
      balance: makeStockBalance(itemId, locationId), outstandingBefore: 0, outstandingAfter: quantity, availableUsed: quantity
    }),
    unloadFromEvent: async (requestedEventId, itemId, locationId, quantity) => ({
      balance: makeStockBalance(itemId, locationId), outstandingBefore: quantity, outstandingAfter: 0
    }),
    reverseLoadForEvent: async (_eventId, itemId, locationId, quantity) => ({ balance: makeStockBalance(itemId, locationId), outstandingBefore: quantity, outstandingAfter: 0 }),
    reverseUnloadForEvent: async (_eventId, itemId, locationId, quantity) => ({ balance: makeStockBalance(itemId, locationId), outstandingBefore: 0, outstandingAfter: quantity }),
    beginEventReconciliation: async () => true,
    listOutstanding: async () => progress,
    hasUnloadForEvent: async () => hasRecordedUnload,
    listEventReservations: async () => reservations,
    finalizeOutstanding: async (_requestedEventId: string, line: ReconciliationLine) => makeStockBalance(line.itemId, line.locationId),
    listReturnsAwaitingClose: async () => [],
    releaseReturnAtClose: async () => { throw new Error('Reconciliation must keep returns held.'); },
    findReconciliation: async (key) => reconciliation?.idempotencyKey === key ? reconciliation : null,
    findReconciliationByEvent: async (requestedEventId) => reconciliation?.eventId === requestedEventId ? reconciliation : null,
    countRestoredMissing: async () => { throw new Error('Unexpected restore count'); },
    restoreMissing: async () => { throw new Error('Unexpected restore'); },
    insertReconciliation: async (input) => {
      insertedReconciliations += 1;
      reconciliation = { ...input, id: '64b000000000000000000006', createdAt: '2026-01-01T00:00:00.000Z' };
      return reconciliation;
    },
    insertMovement: async (input) => {
      const movement: StockMovement = {
        ...input,
        id: `movement-${movements.length + 1}`,
        operation: input.operation ?? 'RECONCILIATION',
        createdAt: '2026-01-01T00:00:00.000Z'
      };
      movements.push(movement);
      return movement;
    },
    insertTrip: async () => { throw new Error('A reconciliation must not create a trip.'); }
  };

  const unitOfWork: StockUnitOfWork = {
    execute: async (work) => work(transaction),
    findMovement: async () => null,
    findTrip: async () => null,
    findTripById: async () => null,
    findReconciliation: async (key) => reconciliation?.idempotencyKey === key ? reconciliation : null,
    findReconciliationByEvent: async (requestedEventId) => reconciliation?.eventId === requestedEventId ? reconciliation : null,
    listOutstandingForEvent: async () => progress,
    hasUnloadForEvent: transaction.hasUnloadForEvent,
    listRecoverableMissing: async () => ({ sources: [], nextCursor: null }),
    listLoadedItemsForEvent: async () => ({ items: [], nextCursor: null }),
    listReservationsForEvent: async () => ({ reservations: [], nextCursor: null }),
    listBalances: async () => ({ balances: [], nextCursor: null }),
    listMovements: async () => ({ movements: [], nextCursor: null }),
    listTripsForEvent: async () => ({ trips: [], nextCursor: null }),
    listLatestTripsForEvent: async () => [],
    listMovementsForEvent: async () => ({ movements: [], nextCursor: null }),
    getRestorationsForEvent: async () => ({ restoredByItem: [], movements: [] }),
    listMissingReportsForEvent: async () => [],
    getItemStockTotals: async () => [],
    getBalanceSummary: async () => ({ balanceCount: 0, available: 0, reserved: 0, outOnEvent: 0, damaged: 0, missing: 0 })
  };

  return { unitOfWork, movements, getReconciliation: () => reconciliation, getInsertedCount: () => insertedReconciliations };
}

describe('reconcileEventStock', () => {
  it('blocks finalizing a reservation-only event without releasing reservations', async () => {
    const stock = makeUnitOfWork([], [{ itemId: firstItemId, locationId: firstLocationId, quantity: 4 }], { hasRecordedUnload: false });

    await expect(reconcileEventStock({ eventId, idempotencyKey: 'reconcile-no-unload', actorClerkUserId: 'user_admin', lines: [] }, stock.unitOfWork))
      .rejects.toMatchObject({ code: 'EVENT_UNLOAD_REQUIRED', statusCode: 409 });
    expect(stock.getInsertedCount()).toBe(0);
    expect(stock.movements).toHaveLength(0);
  });

  it('blocks finalizing after a partial unload even when allocations cover all remaining units', async () => {
    const stock = makeUnitOfWork([{ itemId: firstItemId, locationId: firstLocationId, quantity: 4 }], [], { remainingToReturnQuantity: 3 });

    await expect(reconcileEventStock({
      eventId,
      idempotencyKey: 'reconcile-partial-unload',
      actorClerkUserId: 'user_admin',
      lines: [{ itemId: firstItemId, locationId: firstLocationId, damagedQuantity: 0, missingQuantity: 4 }]
    }, stock.unitOfWork)).rejects.toMatchObject({ code: 'EVENT_STOCK_STILL_TO_RETURN', statusCode: 409 });
    expect(stock.getInsertedCount()).toBe(0);
    expect(stock.movements).toHaveLength(0);
  });

  it('automatically releases legacy unused reservations during event closeout', async () => {
    const stock = makeUnitOfWork([], [{ itemId: firstItemId, locationId: firstLocationId, quantity: 4 }]);

    await reconcileEventStock({ eventId, idempotencyKey: 'reconcile-reservation-001', actorClerkUserId: 'user_admin', lines: [] }, stock.unitOfWork);

    expect(stock.movements).toMatchObject([{
      operation: 'RELEASE', itemId: firstItemId, locationId: firstLocationId,
      quantityDelta: 4, reservedDelta: -4, availableBefore: 0, availableAfter: 4
    }]);
  });

  it('allocates each outstanding item/location exactly and records movement history', async () => {
    const stock = makeUnitOfWork([
      { itemId: firstItemId, locationId: firstLocationId, quantity: 5 },
      { itemId: secondItemId, locationId: secondLocationId, quantity: 3 }
    ]);

    const result = await reconcileEventStock({
      eventId,
      idempotencyKey: 'reconcile-key-001',
      actorClerkUserId: 'user_admin',
      lines: [
        { itemId: firstItemId, locationId: firstLocationId, damagedQuantity: 2, missingQuantity: 3 },
        { itemId: secondItemId, locationId: secondLocationId, damagedQuantity: 0, missingQuantity: 3 }
      ]
    }, stock.unitOfWork);

    expect(result.replayed).toBe(false);
    expect(result.reconciliation.lines).toEqual([
      { itemId: firstItemId, locationId: firstLocationId, quantity: 5, damagedQuantity: 2, missingQuantity: 3 },
      { itemId: secondItemId, locationId: secondLocationId, quantity: 3, damagedQuantity: 0, missingQuantity: 3 }
    ]);
    expect(stock.movements).toHaveLength(2);
    expect(stock.movements.map((movement) => movement.outstandingAfter)).toEqual([0, 0]);
    expect(stock.movements.map((movement) => movement.damagedDelta)).toEqual([2, 0]);
    expect(stock.movements.map((movement) => movement.missingDelta)).toEqual([3, 3]);
  });

  it('rejects missing item/location allocations and quantities that do not account for outstanding stock', async () => {
    const stock = makeUnitOfWork([{ itemId: firstItemId, locationId: firstLocationId, quantity: 4 }]);
    const base = { eventId, idempotencyKey: 'reconcile-key-002', actorClerkUserId: 'user_admin' };

    await expect(reconcileEventStock({
      ...base,
      lines: []
    }, stock.unitOfWork)).rejects.toMatchObject({ code: 'RECONCILIATION_INCOMPLETE', statusCode: 422 });
    await expect(reconcileEventStock({
      ...base,
      idempotencyKey: 'reconcile-key-003',
      lines: [{ itemId: firstItemId, locationId: firstLocationId, damagedQuantity: 1, missingQuantity: 2 }]
    }, stock.unitOfWork)).rejects.toMatchObject({ code: 'RECONCILIATION_QUANTITY_MISMATCH', statusCode: 422 });

    expect(stock.getInsertedCount()).toBe(0);
    expect(stock.movements).toHaveLength(0);
  });

  it('replays the same idempotent request and rejects a changed allocation on key reuse', async () => {
    const stock = makeUnitOfWork([{ itemId: firstItemId, locationId: firstLocationId, quantity: 2 }]);
    const request = {
      eventId,
      idempotencyKey: 'reconcile-key-004',
      actorClerkUserId: 'user_admin',
      lines: [{ itemId: firstItemId, locationId: firstLocationId, damagedQuantity: 1, missingQuantity: 1 }]
    };

    const created = await reconcileEventStock(request, stock.unitOfWork);
    const replayed = await reconcileEventStock(request, stock.unitOfWork);
    expect(replayed.replayed).toBe(true);
    expect(replayed.reconciliation.id).toBe(created.reconciliation.id);
    expect(stock.getInsertedCount()).toBe(1);

    await expect(reconcileEventStock({
      ...request,
      lines: [{ itemId: firstItemId, locationId: firstLocationId, damagedQuantity: 2, missingQuantity: 0 }]
    }, stock.unitOfWork)).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED', statusCode: 409 });
  });
});
