import { describe, expect, it } from 'vitest';
import type { StockBalance, StockMovement, StockReconciliation, StockTrip } from '../domain/stock.js';
import type { StockTransaction, StockUnitOfWork } from './stock-unit-of-work.js';
import { recordLoadTrip } from './record-load-trip.js';
import { recordUnloadTrip } from './record-unload-trip.js';
import { correctStockTrip } from './correct-stock-trip.js';
import { changeEventReservation } from './change-event-reservation.js';
import { AppError } from '../../../shared/errors/app-error.js';
import { releaseEventReturns } from './release-event-returns.js';
import { restoreMissingStock } from './restore-missing-stock.js';

const itemId = '64b000000000000000000001';
const locationId = '64b000000000000000000002';
const eventId = '64b000000000000000000003';
const returnLocationId = '64b000000000000000000004';

function makeUnitOfWork(available = 10, reconciliation?: StockReconciliation) {
  const balance: StockBalance = { itemId, locationId, available, reserved: 0, outOnEvent: 0, damaged: 0, missing: 0 };
  const destinationBalance: StockBalance = { ...balance, locationId: returnLocationId, available: 0 };
  let reservation = 0;
  let loadedQuantity = 0;
  let outstanding = 0;
  let reportedDamaged = 0;
  let reportedMissing = 0;
  let awaitingCloseQuantity = 0;
  const movements: StockMovement[] = [];
  const trips: StockTrip[] = [];
  const stockProgress = () => ({
    itemId, locationId, quantity: outstanding, remainingToReturnQuantity: outstanding - reportedMissing - reportedDamaged,
    reportedMissingQuantity: reportedMissing, reportedDamagedQuantity: reportedDamaged, awaitingCloseQuantity
  });

  const transaction: StockTransaction = {
    findMovement: async (key, operation) => movements.find((entry) => entry.idempotencyKey === key && (!operation || entry.operation === operation)) ?? null,
    findTrip: async (operation, key) => trips.find((entry) => entry.operation === operation && entry.idempotencyKey === key) ?? null,
    findTripById: async (id) => trips.find((entry) => entry.id === id) ?? null,
    findLatestTripForEvent: async () => trips.at(-1) ?? null,
    itemExists: async () => true,
    locationExists: async (id) => id === locationId || id === returnLocationId,
    beginEventLoad: async () => true,
    adjustAvailable: async (_itemId, id, delta) => {
      const target = id === returnLocationId ? destinationBalance : balance;
      target.available += delta;
      return { ...target };
    },
    changeEventReservation: async (_eventId, _itemId, _locationId, quantity, action) => {
      if (action === 'RESERVE') { balance.available -= quantity; balance.reserved += quantity; reservation += quantity; }
      else { balance.available += quantity; balance.reserved -= quantity; reservation -= quantity; }
      return { ...balance };
    },
    loadForEvent: async (_eventId, _itemId, _locationId, quantity, fromReservation) => {
      const outstandingBefore = outstanding;
      if (fromReservation) {
        if (reservation < quantity) throw new AppError(422, 'INSUFFICIENT_EVENT_RESERVATION', 'Insufficient allocation.');
        reservation -= quantity;
        loadedQuantity += quantity;
        balance.reserved -= quantity;
      } else {
        if (balance.available < quantity) throw new Error('insufficient available');
        balance.available -= quantity;
      }
      balance.outOnEvent += quantity;
      outstanding += quantity;
      return { balance: { ...balance }, outstandingBefore, outstandingAfter: outstanding, availableUsed: fromReservation ? 0 : quantity };
    },
    unloadFromEvent: async (_eventId, _itemId, sourceLocationId, quantity, damagedQuantity, missingQuantity, destinationId = sourceLocationId, creditOnClose = false) => {
      const outstandingBefore = outstanding;
      if (quantity + damagedQuantity + missingQuantity > outstanding - reportedDamaged - reportedMissing) throw new Error('exceeds unreported outstanding');
      outstanding -= quantity;
      reportedDamaged += damagedQuantity;
      reportedMissing += missingQuantity;
      if (creditOnClose) awaitingCloseQuantity += quantity;
      else {
        balance.outOnEvent -= quantity;
        if (destinationId === sourceLocationId) balance.available += quantity;
      }
      return { balance: { ...balance }, outstandingBefore, outstandingAfter: outstanding };
    },
    reverseLoadForEvent: async (_eventId, _itemId, _locationId, quantity, fromReservation) => {
      outstanding -= quantity;
      balance.outOnEvent -= quantity;
      if (fromReservation) {
        reservation += quantity;
        loadedQuantity -= quantity;
        balance.reserved += quantity;
      } else balance.available += quantity;
      return { balance: { ...balance }, outstandingBefore: outstanding + quantity, outstandingAfter: outstanding };
    },
    reverseUnloadForEvent: async (_eventId, _itemId, sourceLocationId, quantity, damagedQuantity, missingQuantity, damagePending, destinationId = sourceLocationId, creditOnClose = false) => {
      const damageAlreadyApplied = damagePending ? 0 : damagedQuantity;
      if (creditOnClose) awaitingCloseQuantity -= quantity;
      else {
        if (destinationId === sourceLocationId) balance.available -= quantity;
        balance.outOnEvent += quantity;
      }
      balance.outOnEvent += damageAlreadyApplied;
      balance.damaged -= damageAlreadyApplied;
      outstanding += quantity + damageAlreadyApplied;
      if (damagePending) { reportedDamaged -= damagedQuantity; reportedMissing -= missingQuantity; }
      return { balance: { ...balance }, outstandingBefore: outstanding - quantity - damageAlreadyApplied, outstandingAfter: outstanding };
    },
    beginEventReconciliation: async () => true,
    listOutstanding: async () => outstanding > 0 ? [stockProgress()] : [],
    hasUnloadForEvent: async () => trips.some((trip) => trip.operation === 'UNLOAD'),
    listEventReservations: async () => reservation > 0 ? [{ itemId, locationId, quantity: reservation }] : [],
    finalizeOutstanding: async (_eventId, line) => {
      outstanding -= line.quantity;
      balance.outOnEvent -= line.quantity;
      balance.missing += line.missingQuantity;
      balance.damaged += line.damagedQuantity;
      reportedMissing = 0;
      reportedDamaged = 0;
      return { ...balance };
    },
    listReturnsAwaitingClose: async () => awaitingCloseQuantity ? [{ itemId, locationId, quantity: awaitingCloseQuantity }] : [],
    releaseReturnAtClose: async (_eventId, line) => {
      if (outstanding || line.quantity !== awaitingCloseQuantity) throw new Error('Outstanding stock must be reconciled first.');
      awaitingCloseQuantity = 0;
      balance.available += line.quantity;
      balance.outOnEvent -= line.quantity;
      return { ...balance };
    },
    findReconciliation: async (): Promise<StockReconciliation | null> => null,
    findReconciliationByEvent: async (requestedEvent) => reconciliation?.eventId === requestedEvent ? reconciliation : null,
    countRestoredMissing: async (requestedEvent, requestedItem, requestedLocation) => movements
      .filter((move) => move.operation === 'RESTORE' && move.eventId === requestedEvent && move.itemId === requestedItem && move.locationId === requestedLocation)
      .reduce((total, move) => total + move.quantityDelta, 0),
    restoreMissing: async (_itemId, _locationId, quantity) => {
      if (balance.missing < quantity) throw new AppError(422, 'INSUFFICIENT_MISSING_STOCK', 'Insufficient missing stock.');
      balance.available += quantity;
      balance.missing -= quantity;
      return { ...balance };
    },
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

  let lastTransaction: Promise<unknown> = Promise.resolve();
  const unitOfWork: StockUnitOfWork = {
    execute: (work) => {
      const next = lastTransaction.then(async () => {
        const snapshot = { balance: { ...balance }, destination: { ...destinationBalance }, reservation, loadedQuantity, outstanding, reportedMissing, reportedDamaged, awaitingCloseQuantity, tripCount: trips.length, movementCount: movements.length };
        try {
          return await work(transaction);
        } catch (error) {
          Object.assign(balance, snapshot.balance);
          Object.assign(destinationBalance, snapshot.destination);
          ({ reservation, loadedQuantity, outstanding, reportedMissing, reportedDamaged, awaitingCloseQuantity } = snapshot);
          trips.length = snapshot.tripCount;
          movements.length = snapshot.movementCount;
          throw error;
        }
      });
      lastTransaction = next.catch(() => undefined);
      return next;
    },
    findMovement: transaction.findMovement,
    findTrip: transaction.findTrip,
    findTripById: transaction.findTripById,
    findReconciliation: transaction.findReconciliation,
    findReconciliationByEvent: transaction.findReconciliationByEvent,
    listRecoverableMissing: async () => ({ sources: [], nextCursor: null }),
    listLoadedItemsForEvent: async () => ({ items: [], nextCursor: null }),
    listOutstandingForEvent: async () => outstanding || awaitingCloseQuantity ? [stockProgress()] : [],
    hasUnloadForEvent: transaction.hasUnloadForEvent,
    listReservationsForEvent: async () => ({ reservations: reservation + loadedQuantity > 0 ? [{ itemId, locationId, quantity: reservation, loadedQuantity }] : [], nextCursor: null }),
    listBalances: async () => ({ balances: [{ ...balance }], nextCursor: null }),
    listMovements: async () => ({ movements: [...movements], nextCursor: null }),
    listTripsForEvent: async () => ({ trips: [...trips], nextCursor: null }),
    listLatestTripsForEvent: async (_eventId, limit) => [...trips].reverse().slice(0, limit),
    listMovementsForEvent: async () => ({ movements: [...movements], nextCursor: null }),
    getRestorationsForEvent: async () => ({ restoredByItem: [], movements: [] }),
    listMissingReportsForEvent: async () => [],
    getItemStockTotals: async () => [],
    getBalanceSummary: async () => ({ balanceCount: 1, available: balance.available, reserved: balance.reserved, outOnEvent: balance.outOnEvent, damaged: balance.damaged, missing: balance.missing })
  };
  return { unitOfWork, balance, destinationBalance, trips, movements, getReservation: () => reservation, getOutstanding: () => outstanding };
}

async function allocate(unitOfWork: StockUnitOfWork, quantity: number) {
  await changeEventReservation({ eventId, itemId, locationId, quantity, action: 'RESERVE', reason: 'Event stock allocation', idempotencyKey: 'allocate-stock', actorClerkUserId: 'user_admin' }, unitOfWork);
}

describe('event stock workflow', () => {
  it('restores confirmed missing stock once and limits concurrent restores to the selected event', async () => {
    const { unitOfWork, balance, movements } = makeUnitOfWork(10, {
      id: 'reconciliation', eventId, idempotencyKey: 'reconcile-stock', actorClerkUserId: 'user_admin',
      createdAt: '2026-01-01T00:00:00.000Z',
      lines: [{ itemId, locationId, quantity: 3, damagedQuantity: 0, missingQuantity: 3 }]
    });
    balance.missing = 7;
    const input = { eventId, eventName: 'Riverside reception', itemId, locationId, quantity: 2, reason: 'Found at warehouse', actorClerkUserId: 'user_admin', idempotencyKey: 'restore-first' };

    const first = restoreMissingStock(input, unitOfWork);
    const second = restoreMissingStock({ ...input, idempotencyKey: 'restore-second' }, unitOfWork);
    await expect(second).rejects.toMatchObject({ code: 'RESTORE_EXCEEDS_EVENT_SHORTAGE' });
    const result = await first;
    expect(result.replayed).toBe(false);
    expect(result.movement).toMatchObject({ operation: 'RESTORE', eventId, eventName: input.eventName, reason: input.reason, quantityDelta: 2, missingDelta: -2, availableBefore: 10, availableAfter: 12 });
    await expect(restoreMissingStock({ ...input, eventName: 'Renamed event' }, unitOfWork)).resolves.toEqual({ movement: result.movement, replayed: true });
    await expect(restoreMissingStock({ ...input, quantity: 1 }, unitOfWork)).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    await expect(restoreMissingStock({ ...input, eventId: returnLocationId, idempotencyKey: 'restore-unconfirmed' }, unitOfWork)).rejects.toMatchObject({ code: 'NO_CONFIRMED_MISSING_STOCK' });
    expect(balance).toMatchObject({ available: 12, missing: 5 });
    expect(movements).toHaveLength(1);
  });

  it('holds intact returns through reconciliation, credits them once at close, and keeps missing separate', async () => {
    const { unitOfWork, balance, movements } = makeUnitOfWork();
    await allocate(unitOfWork, 10);
    const load = { eventId, locationId, lines: [{ itemId, quantity: 10 }], actorClerkUserId: 'user_driver', idempotencyKey: 'held-load' };
    await recordLoadTrip(load, unitOfWork);
    const unload = { ...load, returnCreditTiming: 'EVENT_CLOSE' as const, lines: [{ itemId, quantity: 7, missingQuantity: 3 }], idempotencyKey: 'held-unload' };
    const { trip } = await recordUnloadTrip(unload, unitOfWork);
    expect(await recordUnloadTrip(unload, unitOfWork)).toMatchObject({ replayed: true });
    await correctStockTrip({
      tripId: trip.id, actorClerkUserId: load.actorClerkUserId, actorRole: 'DRIVER', idempotencyKey: 'held-correction',
      reason: 'One additional item returned', lines: [{ itemId, quantity: 8, missingQuantity: 2 }]
    }, unitOfWork);
    expect(balance).toMatchObject({ available: 0, outOnEvent: 10, missing: 0 });
    expect(await unitOfWork.listOutstandingForEvent(eventId)).toEqual([
      { itemId, locationId, quantity: 2, remainingToReturnQuantity: 0, reportedMissingQuantity: 2, reportedDamagedQuantity: 0, awaitingCloseQuantity: 8 }
    ]);
    await expect(unitOfWork.execute((transaction) => releaseEventReturns(eventId, 'user_admin', transaction))).rejects.toThrow();
    await unitOfWork.execute((transaction) => transaction.finalizeOutstanding(eventId, { itemId, locationId, quantity: 2, missingQuantity: 2, damagedQuantity: 0 }));
    expect(balance).toMatchObject({ available: 0, outOnEvent: 8, missing: 2 });
    await Promise.all([
      unitOfWork.execute((transaction) => releaseEventReturns(eventId, 'user_admin', transaction)),
      unitOfWork.execute((transaction) => releaseEventReturns(eventId, 'user_admin', transaction))
    ]);
    expect(balance).toMatchObject({ available: 8, outOnEvent: 0, missing: 2 });
    expect(movements.filter((movement) => movement.operation === 'RETURN_RELEASE')).toEqual([
      expect.objectContaining({ eventId, itemId, actorClerkUserId: 'user_admin', quantityDelta: 8, outOnEventDelta: -8 })
    ]);
  });

  it('loads allocated stock and returns it while idempotent retries leave balances unchanged', async () => {
    const { unitOfWork, balance } = makeUnitOfWork();
    await allocate(unitOfWork, 6);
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
    const { unitOfWork, balance, getOutstanding, movements } = makeUnitOfWork();
    await allocate(unitOfWork, 5);
    await recordLoadTrip({ eventId, locationId, lines: [{ itemId, quantity: 5 }], actorClerkUserId: 'user_driver', idempotencyKey: 'load-damage' }, unitOfWork);
    await recordUnloadTrip({ eventId, locationId, lines: [{ itemId, quantity: 1, damagedQuantity: 1, missingQuantity: 1 }], actorClerkUserId: 'user_driver', idempotencyKey: 'unload-damage' }, unitOfWork);
    expect(balance).toMatchObject({ available: 6, outOnEvent: 4, damaged: 0 });
    expect(getOutstanding()).toBe(4);
    expect(movements.at(-1)).toMatchObject({ operation: 'UNLOAD', outOnEventDelta: -1, damagedDelta: 0 });
    const secondReport = await recordUnloadTrip({ eventId, locationId, lines: [{ itemId, quantity: 0, damagedQuantity: 2 }], actorClerkUserId: 'user_driver', idempotencyKey: 'unload-damage-repeat' }, unitOfWork);
    await correctStockTrip({ tripId: secondReport.trip.id, reason: 'Correct damage count', lines: [{ itemId, quantity: 0, damagedQuantity: 1 }], idempotencyKey: 'correct-damage-report', actorClerkUserId: 'user_driver', actorRole: 'DRIVER' }, unitOfWork);
    expect(balance).toMatchObject({ damaged: 0, outOnEvent: 4 });
    await expect(recordUnloadTrip({ eventId, locationId, lines: [{ itemId, quantity: 0, damagedQuantity: 3 }], actorClerkUserId: 'user_driver', idempotencyKey: 'unload-damage-overreport' }, unitOfWork)).rejects.toThrow('exceeds unreported outstanding');
  });

  it('credits a different warehouse once and adjusts both warehouses when the trip is corrected', async () => {
    const { unitOfWork, balance, destinationBalance, movements, getOutstanding } = makeUnitOfWork();
    await allocate(unitOfWork, 6);
    const actorClerkUserId = 'user_driver';
    await recordLoadTrip({ eventId, locationId, actorClerkUserId, idempotencyKey: 'cross-load', lines: [{ itemId, quantity: 6 }] }, unitOfWork);
    const unload = { eventId, locationId, returnLocationId, actorClerkUserId, idempotencyKey: 'cross-unload', lines: [{ itemId, quantity: 3, damagedQuantity: 1, missingQuantity: 1 }] };

    const { trip } = await recordUnloadTrip(unload, unitOfWork);
    expect(trip).toMatchObject({ locationId, returnLocationId });
    expect(await recordUnloadTrip(unload, unitOfWork)).toMatchObject({ replayed: true, trip });
    await expect(recordUnloadTrip({ ...unload, returnLocationId: locationId }, unitOfWork)).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(balance).toMatchObject({ available: 4, outOnEvent: 3, damaged: 0 });
    expect(destinationBalance).toMatchObject({ available: 3, outOnEvent: 0, damaged: 0 });
    expect(movements.slice(2)).toEqual([
      expect.objectContaining({ tripId: trip.id, locationId: returnLocationId, quantityDelta: 3, availableBefore: 0, availableAfter: 3 }),
      expect.objectContaining({ tripId: trip.id, locationId, quantityDelta: 0, outOnEventDelta: -3, outstandingBefore: 6, outstandingAfter: 3 })
    ]);

    const correction = await correctStockTrip({
      tripId: trip.id, actorClerkUserId, actorRole: 'DRIVER', idempotencyKey: 'cross-correct',
      reason: 'Correct return count', lines: [{ itemId, quantity: 2 }]
    }, unitOfWork);
    expect(correction.trip.returnLocationId).toBe(returnLocationId);
    expect(balance).toMatchObject({ available: 4, outOnEvent: 4 });
    expect(destinationBalance.available).toBe(2);
    expect(getOutstanding()).toBe(4);
  });

  it('rejects an unknown return warehouse before changing stock', async () => {
    const { unitOfWork, balance, trips, movements } = makeUnitOfWork();
    await expect(recordUnloadTrip({
      eventId, locationId, returnLocationId: '64b000000000000000000005', actorClerkUserId: 'user_driver',
      idempotencyKey: 'unknown-return-warehouse', lines: [{ itemId, quantity: 1 }]
    }, unitOfWork)).rejects.toMatchObject({ code: 'LOCATION_NOT_FOUND' });
    expect(balance.available).toBe(10);
    expect(trips).toHaveLength(0);
    expect(movements).toHaveLength(0);
  });

  it('appends a correction for the latest trip and preserves the original', async () => {
    const { unitOfWork, balance, trips, getReservation } = makeUnitOfWork();
    await allocate(unitOfWork, 4);
    const original = await recordLoadTrip({ eventId, locationId, lines: [{ itemId, quantity: 4 }], actorClerkUserId: 'user_driver', idempotencyKey: 'load-correction' }, unitOfWork);
    const correction = await correctStockTrip({ tripId: original.trip.id, reason: 'Count corrected', lines: [{ itemId, quantity: 3 }], idempotencyKey: 'correct-load', actorClerkUserId: 'user_driver', actorRole: 'DRIVER' }, unitOfWork);
    expect(correction.trip.correctsTripId).toBe(original.trip.id);
    expect(trips).toHaveLength(2);
    expect(balance).toMatchObject({ available: 6, reserved: 1, outOnEvent: 3 });
    expect(getReservation()).toBe(1);
    await expect(correctStockTrip({ tripId: original.trip.id, reason: 'Try correcting an old trip', lines: [{ itemId, quantity: 2 }], idempotencyKey: 'correct-old-load', actorClerkUserId: 'user_driver', actorRole: 'DRIVER' }, unitOfWork)).rejects.toMatchObject({ code: 'TRIP_NOT_LATEST' });
  });

  it('shares 50 allocated units across drivers and rejects a competing over-load', async () => {
    const { unitOfWork, balance, trips } = makeUnitOfWork(60);
    const load = { eventId, locationId, lines: [{ itemId, quantity: 25 }], actorClerkUserId: 'user_driver', idempotencyKey: 'driver-one' };
    await expect(recordLoadTrip(load, unitOfWork)).rejects.toMatchObject({ code: 'INSUFFICIENT_EVENT_RESERVATION' });
    await allocate(unitOfWork, 50);
    await recordLoadTrip(load, unitOfWork);
    expect(await unitOfWork.listReservationsForEvent(eventId, 50)).toMatchObject({ reservations: [{ itemId, quantity: 25, loadedQuantity: 25 }] });

    const competing = await Promise.allSettled([
      recordLoadTrip({ ...load, idempotencyKey: 'driver-two', actorClerkUserId: 'user_driver_two' }, unitOfWork),
      recordLoadTrip({ ...load, idempotencyKey: 'driver-three', actorClerkUserId: 'user_driver_three' }, unitOfWork)
    ]);
    expect(competing.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
    expect(competing[1]).toMatchObject({ reason: { code: 'INSUFFICIENT_EVENT_RESERVATION' } });
    expect(trips).toHaveLength(2);
    expect(balance).toMatchObject({ available: 10, reserved: 0, outOnEvent: 50 });
    expect(await unitOfWork.listReservationsForEvent(eventId, 50)).toMatchObject({ reservations: [{ itemId, quantity: 0, loadedQuantity: 50 }] });
  });
});
