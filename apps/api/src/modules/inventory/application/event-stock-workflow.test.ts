import { describe, expect, it } from 'vitest';
import type { StockBalance, StockMovement, StockReconciliation, StockTrip } from '../domain/stock.js';
import type { StockTransaction, StockUnitOfWork } from './stock-unit-of-work.js';
import { recordLoadTrip } from './record-load-trip.js';
import { recordUnloadTrip } from './record-unload-trip.js';
import { correctStockTrip } from './correct-stock-trip.js';

const itemId = '64b000000000000000000001';
const locationId = '64b000000000000000000002';
const eventId = '64b000000000000000000003';

function makeUnitOfWork() {
  const balance: StockBalance = { itemId, locationId, available: 10, reserved: 0, outOnEvent: 0, damaged: 0, missing: 0 };
  let reservation = 0;
  let outstanding = 0;
  const movements: StockMovement[] = [];
  const trips: StockTrip[] = [];

  const transaction: StockTransaction = {
    findMovement: async (key, operation) => movements.find((entry) => entry.idempotencyKey === key && (!operation || entry.operation === operation)) ?? null,
    findTrip: async (operation, key) => trips.find((entry) => entry.operation === operation && entry.idempotencyKey === key) ?? null,
    findTripById: async (id) => trips.find((entry) => entry.id === id) ?? null,
    findLatestTripForEvent: async () => trips.at(-1) ?? null,
    itemExists: async () => true,
    locationExists: async () => true,
    beginEventLoad: async () => true,
    adjustAvailable: async (_itemId, _locationId, delta) => { balance.available += delta; return { ...balance }; },
    changeEventReservation: async (_eventId, _itemId, _locationId, quantity, action) => {
      if (action === 'RESERVE') { balance.available -= quantity; balance.reserved += quantity; reservation += quantity; }
      else { balance.available += quantity; balance.reserved -= quantity; reservation -= quantity; }
      return { ...balance };
    },
    loadForEvent: async (_eventId, _itemId, _locationId, quantity) => {
      const outstandingBefore = outstanding;
      if (balance.available < quantity) throw new Error('insufficient available');
      balance.available -= quantity;
      balance.outOnEvent += quantity;
      outstanding += quantity;
      return { balance: { ...balance }, outstandingBefore, outstandingAfter: outstanding, availableUsed: quantity };
    },
    unloadFromEvent: async (_eventId, _itemId, _locationId, quantity, damagedQuantity, missingQuantity) => {
      const outstandingBefore = outstanding;
      if (quantity + damagedQuantity + missingQuantity > outstanding) throw new Error('exceeds outstanding');
      outstanding -= quantity + damagedQuantity;
      balance.outOnEvent -= quantity + damagedQuantity;
      balance.available += quantity;
      balance.damaged += damagedQuantity;
      return { balance: { ...balance }, outstandingBefore, outstandingAfter: outstanding };
    },
    reverseLoadForEvent: async (_eventId, _itemId, _locationId, quantity) => { outstanding -= quantity; balance.outOnEvent -= quantity; balance.available += quantity; return { balance: { ...balance }, outstandingBefore: outstanding + quantity, outstandingAfter: outstanding }; },
    reverseUnloadForEvent: async (_eventId, _itemId, _locationId, quantity, damagedQuantity) => { const count = quantity + damagedQuantity; balance.available -= quantity; balance.damaged -= damagedQuantity; balance.outOnEvent += count; outstanding += count; return { balance: { ...balance }, outstandingBefore: outstanding - count, outstandingAfter: outstanding }; },
    beginEventReconciliation: async () => true,
    listOutstanding: async () => outstanding > 0 ? [{ itemId, locationId, quantity: outstanding }] : [],
    listEventReservations: async () => reservation > 0 ? [{ itemId, locationId, quantity: reservation }] : [],
    finalizeOutstanding: async () => ({ ...balance }),
    findReconciliation: async (): Promise<StockReconciliation | null> => null,
    findReconciliationByEvent: async (): Promise<StockReconciliation | null> => null,
    insertReconciliation: async () => { throw new Error('Unexpected call'); },
    insertMovement: async (input) => {
      const movement: StockMovement = { ...input, operation: input.operation ?? 'ADJUSTMENT', id: `movement-${movements.length + 1}`, createdAt: '2026-01-01T00:00:00.000Z' };
      movements.push(movement);
      return movement;
    },
    insertTrip: async (input) => {
      const trip: StockTrip = { ...input, id: `trip-${trips.length + 1}`, createdAt: '2026-01-01T00:00:00.000Z' };
      trips.push(trip);
      return trip;
    }
  };

  const unitOfWork: StockUnitOfWork = {
    execute: async (work) => work(transaction),
    findMovement: transaction.findMovement,
    findTrip: transaction.findTrip,
    findTripById: transaction.findTripById,
    findReconciliation: transaction.findReconciliation,
    findReconciliationByEvent: transaction.findReconciliationByEvent,
    listOutstandingForEvent: async () => outstanding > 0 ? [{ itemId, locationId, quantity: outstanding }] : [],
    listReservationsForEvent: async () => ({ reservations: reservation > 0 ? [{ itemId, locationId, quantity: reservation }] : [], nextCursor: null }),
    listBalances: async () => ({ balances: [{ ...balance }], nextCursor: null }),
    listMovements: async () => ({ movements: [...movements], nextCursor: null }),
    listTripsForEvent: async () => ({ trips: [...trips], nextCursor: null }),
    listLatestTripsForEvent: async (_eventId, limit) => [...trips].reverse().slice(0, limit),
    listMovementsForEvent: async () => ({ movements: [...movements], nextCursor: null }),
    getItemStockTotals: async () => [],
    getBalanceSummary: async () => ({ balanceCount: 1, available: balance.available, reserved: balance.reserved, outOnEvent: balance.outOnEvent, damaged: balance.damaged, missing: balance.missing })
  };
  return { unitOfWork, balance, trips, getReservation: () => reservation, getOutstanding: () => outstanding };
}

describe('event stock workflow', () => {
  it('loads directly from available stock and returns it while idempotent retries leave balances unchanged', async () => {
    const { unitOfWork, balance } = makeUnitOfWork();
    const load = { eventId, locationId, lines: [{ itemId, quantity: 6 }], actorClerkUserId: 'user_driver', idempotencyKey: 'load-1' };
    const loaded = await recordLoadTrip(load, unitOfWork);
    const loadReplay = await recordLoadTrip(load, unitOfWork);
    expect(loaded.replayed).toBe(false);
    expect(loadReplay.replayed).toBe(true);
    expect(balance).toMatchObject({ available: 4, reserved: 0, outOnEvent: 6 });

    const unload = { ...load, lines: [{ itemId, quantity: 2 }], idempotencyKey: 'unload-1' };
    const returned = await recordUnloadTrip(unload, unitOfWork);
    const unloadReplay = await recordUnloadTrip(unload, unitOfWork);
    expect(returned.replayed).toBe(false);
    expect(unloadReplay.replayed).toBe(true);
    expect(balance).toMatchObject({ available: 6, reserved: 0, outOnEvent: 4 });
  });

  it('records damaged and reported-missing returns without treating missing as confirmed', async () => {
    const { unitOfWork, balance, getOutstanding } = makeUnitOfWork();
    await recordLoadTrip({ eventId, locationId, lines: [{ itemId, quantity: 5 }], actorClerkUserId: 'user_driver', idempotencyKey: 'load-damage' }, unitOfWork);
    await recordUnloadTrip({ eventId, locationId, lines: [{ itemId, quantity: 1, damagedQuantity: 1, missingQuantity: 1 }], actorClerkUserId: 'user_driver', idempotencyKey: 'unload-damage' }, unitOfWork);
    expect(balance).toMatchObject({ available: 6, outOnEvent: 3, damaged: 1 });
    expect(getOutstanding()).toBe(3);
  });

  it('appends a correction for the latest trip and preserves the original', async () => {
    const { unitOfWork, balance, trips, getReservation } = makeUnitOfWork();
    const original = await recordLoadTrip({ eventId, locationId, lines: [{ itemId, quantity: 4 }], actorClerkUserId: 'user_driver', idempotencyKey: 'load-correction' }, unitOfWork);
    const correction = await correctStockTrip({ tripId: original.trip.id, reason: 'Count corrected', lines: [{ itemId, quantity: 3 }], idempotencyKey: 'correct-load', actorClerkUserId: 'user_driver', actorRole: 'DRIVER' }, unitOfWork);
    expect(correction.trip.correctsTripId).toBe(original.trip.id);
    expect(trips).toHaveLength(2);
    expect(balance).toMatchObject({ available: 7, reserved: 0, outOnEvent: 3 });
    expect(getReservation()).toBe(0);
    await expect(correctStockTrip({ tripId: original.trip.id, reason: 'Try correcting an old trip', lines: [{ itemId, quantity: 2 }], idempotencyKey: 'correct-old-load', actorClerkUserId: 'user_driver', actorRole: 'DRIVER' }, unitOfWork)).rejects.toMatchObject({ code: 'TRIP_NOT_LATEST' });
  });
});
