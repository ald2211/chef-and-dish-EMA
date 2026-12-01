import { once } from 'node:events';
import { createServer } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../../shared/http/error-handler.js';
import { eventsRouter } from './routes.js';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  getAuth: vi.fn(),
  resolveIdentity: vi.fn(),
  findById: vi.fn(),
  findOneAndUpdate: vi.fn()
}));

vi.mock('@clerk/express', () => ({ getAuth: mocks.getAuth }));
vi.mock('../../../shared/config/env.js', () => ({ env: { clerkConfigured: true, initialAdminClerkUserIds: [] } }));
vi.mock('../../identity/application/resolve-identity.js', () => ({ resolveIdentity: mocks.resolveIdentity }));
vi.mock('../infrastructure/event-model.js', () => ({
  EventModel: { create: mocks.create, findById: mocks.findById, findOneAndUpdate: mocks.findOneAndUpdate }
}));

const app = express();
app.use(express.json(), eventsRouter, errorHandler);
const server = createServer(app);
const eventId = '64b000000000000000000001';
const driverId = 'user_driver';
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

function removeDriver(clerkUserId = driverId) {
  return fetch(`${baseUrl}/${eventId}/drivers/${clerkUserId}`, { method: 'DELETE' });
}

function eventRow(status?: 'UPCOMING' | 'ACTIVE' | 'CLOSED', assignedDriverClerkUserIds = ['user_other']) {
  return {
    _id: { toHexString: () => eventId },
    name: 'Dinner',
    startsAt: new Date('2026-12-01T18:00:00.000Z'),
    location: 'Hall',
    status,
    assignedDriverClerkUserIds
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getAuth.mockReturnValue({ userId: 'user_admin' });
  mocks.resolveIdentity.mockResolvedValue({ clerkUserId: 'user_admin', role: 'ADMIN' });
  mocks.findOneAndUpdate.mockReturnValue({ lean: () => ({ exec: async () => null }) });
  mocks.findById.mockReturnValue({ lean: () => ({ exec: async () => null }) });
});

describe('DELETE /:eventId/drivers/:clerkUserId', () => {
  it('removes only the selected driver with one status-conditional write, including legacy upcoming events', async () => {
    mocks.findOneAndUpdate.mockReturnValue({ lean: () => ({ exec: async () => eventRow() }) });
    const response = await removeDriver();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { status: 'UPCOMING', assignedDriverClerkUserIds: ['user_other'] } });
    expect(mocks.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: expect.anything(), $or: [{ status: 'UPCOMING' }, { status: { $exists: false } }] },
      { $pull: { assignedDriverClerkUserIds: driverId } },
      { returnDocument: 'after', runValidators: true }
    );
    expect(mocks.findById).not.toHaveBeenCalled();
    expect((await removeDriver()).status).toBe(200);
  });

  it.each(['ACTIVE', 'CLOSED'] as const)('returns a conflict when the guarded write cannot match an %s event', async (status) => {
    mocks.findById.mockReturnValue({ lean: () => ({ exec: async () => eventRow(status) }) });
    const response = await removeDriver();
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: 'EVENT_NOT_UPCOMING' } });
    expect(mocks.findOneAndUpdate).toHaveBeenCalledTimes(1);
  });

  it('returns not found when the event is missing', async () => {
    const response = await removeDriver();
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: { code: 'EVENT_NOT_FOUND' } });
  });

  it('rejects drivers before attempting the write', async () => {
    mocks.resolveIdentity.mockResolvedValue({ clerkUserId: driverId, role: 'DRIVER' });
    const response = await removeDriver();
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: 'ADMIN_REQUIRED' } });
    expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects malformed driver IDs before attempting the write', async () => {
    expect((await removeDriver('invalid')).status).toBe(400);
    expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe('event activation', () => {
  const input = { name: 'Dinner', startsAt: '2026-12-01T18:00:00.000Z', location: 'Hall', status: 'ACTIVE' };

  function sendEvent(path: string, method: 'POST' | 'PATCH') {
    return fetch(baseUrl + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  }

  it('rejects creating an active event without a driver', async () => {
    const response = await sendEvent('/', 'POST');
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: 'EVENT_DRIVER_REQUIRED' } });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('checks the driver assignment inside the activation write', async () => {
    mocks.findById.mockReturnValue({ lean: () => ({ exec: async () => eventRow('UPCOMING') }) });
    mocks.findOneAndUpdate.mockReturnValue({ lean: () => ({ exec: async () => eventRow('ACTIVE') }) });
    const response = await sendEvent(`/${eventId}`, 'PATCH');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { status: 'ACTIVE', assignedDriverClerkUserIds: ['user_other'] } });
    expect(mocks.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ 'assignedDriverClerkUserIds.0': { $exists: true } }),
      { $set: { ...input, startsAt: new Date(input.startsAt) } },
      { returnDocument: 'after', runValidators: true }
    );
  });

  it.each([
    { scenario: 'no drivers were assigned', initialAssignments: [] },
    { scenario: 'the last driver was removed concurrently', initialAssignments: [driverId] }
  ])('rejects activation when $scenario', async ({ initialAssignments }) => {
    mocks.findById
      .mockReturnValueOnce({ lean: () => ({ exec: async () => eventRow('UPCOMING', initialAssignments) }) })
      .mockReturnValueOnce({ lean: () => ({ exec: async () => eventRow('UPCOMING', []) }) });
    const response = await sendEvent(`/${eventId}`, 'PATCH');
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: 'EVENT_DRIVER_REQUIRED' } });
  });
});
