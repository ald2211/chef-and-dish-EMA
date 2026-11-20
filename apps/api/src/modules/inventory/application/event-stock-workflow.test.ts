import { describe, expect, it } from 'vitest';
import type { StockBalance, StockMovement, StockReconciliation, StockTrip } from '../domain/stock.js';
import type { StockTransaction, StockUnitOfWork } from './stock-unit-of-work.js';
import { changeEventReservation } from './change-event-reservation.js';
import { recordLoadTrip } from './record-load-trip.js';
import { recordUnloadTrip } from './record-unload-trip.js';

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
      reservation -= quantity;
      balance.reserved -= quantity;
      balance.outOnEvent += quantity;
      outstanding += quantity;
      return { balance: { ...balance }, outstandingBefore, outstandingAfter: outstanding };
    },
    unloadFromEvent: async (_eventId, _itemId, _locationId, quantity) => {
      const outstandingBefore = outstanding;
      outstanding -= quantity;
      balance.outOnEvent -= quantity;
      balance.available += quantity;
      return { balance: { ...balance }, outstandingBefore, outstandingAfter: outstanding };
    },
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
    findReconciliation: transaction.findReconciliation,
    findReconciliationByEvent: transaction.findReconciliationByEvent,
    listOutstandingForEvent: async () => outstanding > 0 ? [{ itemId, locationId, quantity: outstanding }] : [],
    listReservationsForEvent: async () => ({ reservations: reservation > 0 ? [{ itemId, locationId, quantity: reservation }] : [], nextCursor: null }),
    listBalances: async () => ({ balances: [{ ...balance }], nextCursor: null }),
    listMovements: async () => ({ movements: [...movements], nextCursor: null }),
    listTripsForEvent: async () => ({ trips: [...trips], nextCursor: null }),
    listMovementsForEvent: async () => ({ movements: [...movements], nextCursor: null }),
    getItemStockTotals: async () => [],
    getBalanceSummary: async () => ({ balanceCount: 1, available: balance.available, reserved: balance.reserved, outOnEvent: balance.outOnEvent, damaged: balance.damaged, missing: balance.missing })
  };
  return { unitOfWork, balance };
}

describe('event stock workflow', () => {
  it('reserves, loads, and returns stock while idempotent retries leave balances unchanged', async () => {
    const { unitOfWork, balance } = makeUnitOfWork();
    const reservation = { eventId, itemId, locationId, quantity: 6, action: 'RESERVE' as const, reason: 'Event setup', actorClerkUserId: 'user_admin', idempotencyKey: 'reserve-1' };

    const reserved = await changeEventReservation(reservation, unitOfWork);
    const reservationReplay = await changeEventReservation(reservation, unitOfWork);
    expect(reserved.replayed).toBe(false);
    expect(reservationReplay.replayed).toBe(true);
    expect(balance).toMatchObject({ available: 4, reserved: 6, outOnEvent: 0 });

    const load = { eventId, locationId, lines: [{ itemId, quantity: 4 }], actorClerkUserId: 'user_driver', idempotencyKey: 'load-1' };
    const loaded = await recordLoadTrip(load, unitOfWork);
    const loadReplay = await recordLoadTrip(load, unitOfWork);
    expect(loaded.replayed).toBe(false);
    expect(loadReplay.replayed).toBe(true);
    expect(balance).toMatchObject({ available: 4, reserved: 2, outOnEvent: 4 });

    const unload = { ...load, lines: [{ itemId, quantity: 2 }], idempotencyKey: 'unload-1' };
    const returned = await recordUnloadTrip(unload, unitOfWork);
    const unloadReplay = await recordUnloadTrip(unload, unitOfWork);
    expect(returned.replayed).toBe(false);
    expect(unloadReplay.replayed).toBe(true);
    expect(balance).toMatchObject({ available: 6, reserved: 2, outOnEvent: 2 });
  });
});
