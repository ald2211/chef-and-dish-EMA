import { once } from 'node:events';
import { createServer } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../../shared/http/error-handler.js';
import { inventoryRouter } from './routes.js';

const mocks = vi.hoisted(() => ({
  getAuth: vi.fn(),
  resolveIdentity: vi.fn(),
  getWarehouseId: vi.fn(),
  recordUnloadTrip: vi.fn()
}));

vi.mock('@clerk/express', () => ({ getAuth: mocks.getAuth }));
vi.mock('../../../shared/config/env.js', () => ({ env: { clerkConfigured: true, initialAdminClerkUserIds: [] } }));
vi.mock('../../../container/register.js', () => ({ container: { resolve: () => ({}) } }));
vi.mock('../../identity/application/resolve-identity.js', () => ({ resolveIdentity: mocks.resolveIdentity }));
vi.mock('../../events/application/get-event.js', () => ({ getEvent: () => ({ status: 'ACTIVE' }) }));
vi.mock('../infrastructure/location-model.js', () => ({ getStockWarehouseId: mocks.getWarehouseId }));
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

describe('fixed stock warehouse', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getAuth.mockReturnValue({ userId: 'user_test' });
    mocks.resolveIdentity.mockResolvedValue({ clerkUserId: 'user_test', role: 'DRIVER' });
    mocks.getWarehouseId.mockResolvedValue(warehouseId);
    mocks.recordUnloadTrip.mockResolvedValue({ replayed: false, trip: { id: 'trip' } });
  });

  it('resolves both warehouses on the server with the original request key', async () => {
    expect((await submit('/unload-trips', unload)).status).toBe(201);

    expect(mocks.recordUnloadTrip).toHaveBeenCalledWith({
      eventId,
      locationId: warehouseId,
      returnLocationId: warehouseId,
      lines: [{ itemId, quantity: 2, damagedQuantity: 0, missingQuantity: 0 }],
      idempotencyKey,
      actorClerkUserId: 'user_test'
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
