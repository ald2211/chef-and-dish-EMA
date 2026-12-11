import { once } from 'node:events';
import { createServer } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../../shared/errors/app-error.js';
import { errorHandler } from '../../../shared/http/error-handler.js';
import { inventoryRouter } from './routes.js';

const mocks = vi.hoisted(() => ({
  getAuth: vi.fn(),
  resolveIdentity: vi.fn(),
  getWarehouseId: vi.fn(),
  getEvent: vi.fn(),
  listOutstanding: vi.fn(),
  hasUnloadForEvent: vi.fn(),
  listReservations: vi.fn(),
  listBalances: vi.fn(),
  changeEventReservation: vi.fn(),
  recordLoadTrip: vi.fn(),
  recordUnloadTrip: vi.fn(),
  insertItem: vi.fn<(row: { sku: string }) => Promise<unknown>>()
}));

vi.mock('@clerk/express', () => ({ getAuth: mocks.getAuth }));
vi.mock('../../../shared/config/env.js', () => ({ env: { clerkConfigured: true, initialAdminClerkUserIds: [] } }));
vi.mock('../../../container/register.js', () => ({
  container: {
    resolve: () => ({
      listReservationsForEvent: mocks.listReservations,
      listBalances: mocks.listBalances,
      listOutstandingForEvent: mocks.listOutstanding,
      hasUnloadForEvent: mocks.hasUnloadForEvent,
      afterSave: vi.fn()
    })
  }
}));
vi.mock('../../identity/application/resolve-identity.js', () => ({ resolveIdentity: mocks.resolveIdentity }));
vi.mock('../../events/application/get-event.js', () => ({ getEvent: mocks.getEvent }));
vi.mock('../infrastructure/location-model.js', () => ({ getStockWarehouseId: mocks.getWarehouseId }));
vi.mock('../infrastructure/item-model.js', () => ({ ItemModel: { create: mocks.insertItem } }));
vi.mock('../application/record-load-trip.js', () => ({ recordLoadTrip: mocks.recordLoadTrip }));
vi.mock('../application/change-event-reservation.js', () => ({ changeEventReservation: mocks.changeEventReservation }));
vi.mock('../application/record-unload-trip.js', () => ({ recordUnloadTrip: mocks.recordUnloadTrip }));

const app = express();
app.use(express.json(), inventoryRouter, errorHandler);
const server = createServer(app);
let baseUrl: string;

beforeAll(async () => {
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind a port.');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

const warehouseId = '64b000000000000000000001';
const eventId = '64b000000000000000000002';
const itemId = '64b000000000000000000003';
const idempotencyKey = 'warehouse-test-key';
const unload = { eventId, lines: [{ itemId, quantity: 2 }] };

function submit(path: string, body: object, method = 'POST'): Promise<Response> {
  return fetch(baseUrl + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(body)
  });
}

describe('event outstanding stock', () => {
  it.each([false, true])('returns whether the event has a recorded unload (%s)', async (hasRecordedUnload) => {
    vi.resetAllMocks();
    mocks.getAuth.mockReturnValue({ userId: 'user_test' });
    mocks.resolveIdentity.mockResolvedValue({ clerkUserId: 'user_test', role: 'ADMIN' });
    mocks.getEvent.mockResolvedValue({ status: 'ACTIVE' });
    mocks.hasUnloadForEvent.mockResolvedValue(hasRecordedUnload);
    mocks.listOutstanding.mockResolvedValue([]);

    const response = await fetch(`${baseUrl}/events/${eventId}/outstanding`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: [], hasRecordedUnload });
    expect(mocks.hasUnloadForEvent).toHaveBeenCalledWith(eventId);
  });
});

describe('catalog item creation', () => {
  const item = { name: '8 feet counter', unit: 'feets' };

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getAuth.mockReturnValue({ userId: 'user_test' });
    mocks.resolveIdentity.mockResolvedValue({ clerkUserId: 'user_test', role: 'ADMIN' });
    mocks.insertItem.mockImplementation(async (row) => row);
  });

  it('generates distinct SKUs for concurrent items with the same name and unit', async () => {
    const responses = await Promise.all([submit('/items', item), submit('/items', item)]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    const records: unknown[] = await Promise.all(responses.map((response) => response.json()));
    for (const record of records) {
      expect(record).toEqual({ data: { ...item, id: expect.any(String), sku: expect.stringMatching(/^ITEM-[A-F0-9]{24}$/) } });
    }
    const savedSkus = mocks.insertItem.mock.calls.map(([row]) => row.sku);
    expect(new Set(savedSkus).size).toBe(2);
  });

  it('retries if a generated SKU collides with an existing code', async () => {
    mocks.insertItem.mockRejectedValueOnce({ code: 11000 });
    expect((await submit('/items', item)).status).toBe(201);
    expect(mocks.insertItem).toHaveBeenCalledTimes(2);
    const attemptedSkus = mocks.insertItem.mock.calls.map(([row]) => row.sku);
    expect(new Set(attemptedSkus).size).toBe(2);
  });

  it('rejects a caller-supplied SKU', async () => {
    expect((await submit('/items', { ...item, sku: 'MANUAL' })).status).toBe(400);
    expect(mocks.insertItem).not.toHaveBeenCalled();
  });
});

describe('fixed stock warehouse', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getAuth.mockReturnValue({ userId: 'user_test' });
    mocks.resolveIdentity.mockResolvedValue({ clerkUserId: 'user_test', role: 'DRIVER' });
    mocks.getWarehouseId.mockResolvedValue(warehouseId);
    mocks.getEvent.mockResolvedValue({ status: 'ACTIVE' });
    mocks.recordLoadTrip.mockResolvedValue({ replayed: false, trip: { id: 'load-trip' } });
    mocks.recordUnloadTrip.mockResolvedValue({ replayed: false, trip: { id: 'trip' } });
  });

  it('still records loads for an assigned driver', async () => {
    const lines = [{ itemId, quantity: 2 }];
    expect((await submit('/load-trips', { eventId, lines })).status).toBe(201);
    expect(mocks.getEvent).toHaveBeenCalledWith(eventId, 'DRIVER', 'user_test', expect.any(Object));
    expect(mocks.recordLoadTrip).toHaveBeenCalledExactlyOnceWith({
      eventId, locationId: warehouseId, lines, idempotencyKey, actorClerkUserId: 'user_test'
    }, expect.any(Object));
  });

  it('resolves both warehouses on the server with the original request key', async () => {
    expect((await submit('/unload-trips', unload)).status).toBe(201);

    expect(mocks.recordUnloadTrip).toHaveBeenCalledWith({
      eventId,
      locationId: warehouseId,
      returnLocationId: warehouseId,
      returnCreditTiming: 'EVENT_CLOSE',
      lines: [{ itemId, quantity: 2, damagedQuantity: 0, missingQuantity: 0 }],
      idempotencyKey,
      actorClerkUserId: 'user_test',
      actorRole: 'DRIVER'
    }, expect.any(Object));
  });

  it('rejects a different warehouse before recording the unload', async () => {
    expect((await submit('/unload-trips', { ...unload, returnLocationId: itemId })).status).toBe(404);
    expect(mocks.recordUnloadTrip).not.toHaveBeenCalled();
  });

  it('keeps warehouse management routes disabled', async () => {
    mocks.resolveIdentity.mockResolvedValue({ clerkUserId: 'user_test', role: 'ADMIN' });
    expect((await fetch(baseUrl + '/locations')).status).toBe(404);
    expect((await submit('/locations', { code: 'OTHER', name: 'Other' })).status).toBe(404);
    expect((await submit(`/locations/${warehouseId}`, { code: 'OTHER', name: 'Other' }, 'PATCH')).status).toBe(404);
  });
});

describe('event stock allocation', () => {
  it.each(['UPCOMING', 'ACTIVE'] as const)('lets an admin allocate stock for an %s event', async (status) => {
    vi.resetAllMocks();
    mocks.getAuth.mockReturnValue({ userId: 'user_admin' });
    mocks.resolveIdentity.mockResolvedValue({ clerkUserId: 'user_admin', role: 'ADMIN' });
    mocks.getEvent.mockResolvedValue({ status });
    mocks.getWarehouseId.mockResolvedValue(warehouseId);
    mocks.changeEventReservation.mockResolvedValue({ movement: { id: 'allocation' }, replayed: false });

    const input = { action: 'RESERVE', itemId, quantity: 2, reason: 'Stock allocation' };
    const response = await submit(`/events/${eventId}/reservations`, input);
    expect(response.status).toBe(201);
    expect(mocks.changeEventReservation).toHaveBeenCalledExactlyOnceWith({
      ...input, eventId, locationId: warehouseId, idempotencyKey, actorClerkUserId: 'user_admin'
    }, expect.any(Object));
  });
});

describe('shared event checklist access', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getAuth.mockReturnValue({ userId: 'user_driver' });
    mocks.resolveIdentity.mockResolvedValue({ clerkUserId: 'user_driver', role: 'DRIVER' });
    mocks.getEvent.mockResolvedValue({ status: 'ACTIVE' });
    mocks.listReservations.mockResolvedValue({ reservations: [], nextCursor: null });
  });

  it('lists allocations after checking the driver assignment', async () => {
    expect((await fetch(`${baseUrl}/events/${eventId}/reservations`)).status).toBe(200);
    expect(mocks.getEvent).toHaveBeenCalledWith(eventId, 'DRIVER', 'user_driver', expect.any(Object));
    expect(mocks.listReservations).toHaveBeenCalledOnce();
  });

  it('rejects an assigned driver before reading warehouse-wide balances', async () => {
    const response = await fetch(`${baseUrl}/events/${eventId}/available-stock`);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: 'ADMIN_REQUIRED' } });
    expect(mocks.getEvent).not.toHaveBeenCalled();
    expect(mocks.listBalances).not.toHaveBeenCalled();
  });

  it('returns the warehouse balance page to an administrator', async () => {
    mocks.resolveIdentity.mockResolvedValue({ clerkUserId: 'user_admin', role: 'ADMIN' });
    mocks.getAuth.mockReturnValue({ userId: 'user_admin' });
    mocks.getWarehouseId.mockResolvedValue(warehouseId);
    const balance = { itemId, locationId: warehouseId, available: 10, reserved: 4, outOnEvent: 2, damaged: 1, missing: 1 };
    mocks.listBalances.mockResolvedValue({ balances: [balance], nextCursor: itemId });

    const response = await fetch(`${baseUrl}/events/${eventId}/available-stock?limit=1`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: [balance], pagination: { nextCursor: itemId } });
    expect(mocks.getEvent).toHaveBeenCalledWith(eventId, 'ADMIN', 'user_admin', expect.any(Object));
    expect(mocks.listBalances).toHaveBeenCalledExactlyOnceWith(warehouseId, 1, undefined);
  });

  it('keeps another event’s checklist and allocation writes out of driver access', async () => {
    mocks.getEvent.mockRejectedValue(new AppError(404, 'EVENT_NOT_FOUND', 'Event not found.'));
    expect((await fetch(`${baseUrl}/events/${eventId}/reservations`)).status).toBe(404);
    expect(mocks.listReservations).not.toHaveBeenCalled();
    expect((await submit(`/events/${eventId}/reservations`, { itemId, quantity: 2, action: 'RESERVE', reason: 'Test' })).status).toBe(403);
  });
});
