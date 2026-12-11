import { once } from 'node:events';
import { createServer } from 'node:http';
import express from 'express';
import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../../shared/http/error-handler.js';
import { eventsRouter } from './routes.js';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  getAuth: vi.fn(),
  resolveIdentity: vi.fn(),
  find: vi.fn(),
  findOne: vi.fn(),
  countDocuments: vi.fn(),
  findById: vi.fn(),
  findOneAndUpdate: vi.fn(),
  findUser: vi.fn(),
  afterSave: vi.fn(),
  notifyDrivers: vi.fn()
}));

vi.mock('@clerk/express', () => ({ getAuth: mocks.getAuth }));
vi.mock('../../../shared/config/env.js', () => ({ env: { clerkConfigured: true, initialAdminClerkUserIds: [] } }));
vi.mock('../../identity/application/resolve-identity.js', () => ({ resolveIdentity: mocks.resolveIdentity }));
vi.mock('../../identity/infrastructure/mongoose-user-repository.js', () => ({
  MongooseUserRepository: class { findByClerkUserId = mocks.findUser; }
}));
vi.mock('../../../container/register.js', () => ({
  container: { resolve: () => ({ afterSave: mocks.afterSave, notifyDrivers: mocks.notifyDrivers }) }
}));
vi.mock('../infrastructure/event-model.js', () => ({
  EventModel: { create: mocks.create, find: mocks.find, findOne: mocks.findOne, countDocuments: mocks.countDocuments, findById: mocks.findById, findOneAndUpdate: mocks.findOneAndUpdate }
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
  mocks.findUser.mockResolvedValue({ clerkUserId: driverId, role: 'DRIVER', active: true, verified: true, blocked: false });
  mocks.afterSave.mockImplementation((_requestId, publish: () => Promise<void>) => { void publish(); });
  mocks.notifyDrivers.mockResolvedValue(undefined);
});

describe('GET /', () => {
  it('defaults to 50 events and returns a cursor for the next page', async () => {
    const rows = Array.from({ length: 51 }, (_, index) => ({
      ...eventRow('ACTIVE'),
      _id: { toHexString: () => (51 - index).toString(16).padStart(24, '0') }
    }));
    const query = {
      sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(), exec: vi.fn(async () => rows)
    };
    mocks.find.mockReturnValue(query);
    const response = await fetch(baseUrl);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data).toHaveLength(50);
    expect(body.data[0].id).toBe(rows[0]?._id.toHexString());
    expect(body.pagination.nextCursor).toBe(rows[49]?._id.toHexString());
    expect(query.sort).toHaveBeenCalledWith({ _id: -1 });
    expect(query.limit).toHaveBeenCalledWith(51);
  });

  it('keeps the driver assignment filter when resuming from a cursor', async () => {
    mocks.getAuth.mockReturnValue({ userId: driverId });
    mocks.resolveIdentity.mockResolvedValue({ clerkUserId: driverId, role: 'DRIVER' });
    const query = {
      sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(), exec: vi.fn(async () => [eventRow('ACTIVE', [driverId])])
    };
    mocks.find.mockReturnValue(query);
    const cursor = '64b000000000000000000002';
    const response = await fetch(`${baseUrl}?limit=1&after=${cursor}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: [{ id: eventId }], pagination: { nextCursor: null } });
    expect(mocks.find).toHaveBeenCalledExactlyOnceWith({
      assignedDriverClerkUserIds: driverId, _id: { $lt: new Types.ObjectId(cursor) }
    });
    expect(query.sort).toHaveBeenCalledWith({ _id: -1 });
    expect(query.limit).toHaveBeenCalledWith(2);
  });

  it.each(['limit=51', 'after=invalid'])('rejects invalid pagination before reading events (%s)', async (query) => {
    expect((await fetch(`${baseUrl}?${query}`)).status).toBe(400);
    expect(mocks.find).not.toHaveBeenCalled();
  });

  it('opens an assigned event directly and rejects access after removal', async () => {
    mocks.getAuth.mockReturnValue({ userId: driverId });
    mocks.resolveIdentity.mockResolvedValue({ clerkUserId: driverId, role: 'DRIVER' });
    mocks.findOne.mockReturnValueOnce({ lean: () => ({ exec: async () => eventRow('ACTIVE', [driverId]) }) });
    mocks.findOne.mockReturnValueOnce({ lean: () => ({ exec: async () => null }) });
    expect((await fetch(`${baseUrl}/${eventId}`)).status).toBe(200);
    expect((await fetch(`${baseUrl}/${eventId}`)).status).toBe(404);
    expect(mocks.findOne).toHaveBeenCalledWith({ _id: expect.anything(), assignedDriverClerkUserIds: driverId });
    expect(mocks.find).not.toHaveBeenCalled();
  });
});

describe('GET /manage', () => {
  it('can restrict cursor search to literal event names', async () => {
    const query = {
      merge: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
      sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(), exec: vi.fn(async () => [])
    };
    mocks.find.mockReturnValue(query);
    const response = await fetch(`${baseUrl}/manage?search=Garden%2B&searchBy=name&after=${eventId}`);
    expect(response.status).toBe(200);
    expect(query.merge).toHaveBeenCalledWith({ name: { $regex: 'Garden\\+', $options: 'i' } });
    expect(query.merge).toHaveBeenCalledWith({ _id: { $lt: expect.anything() } });
    expect(query.or).not.toHaveBeenCalled();
  });

  it('applies inclusive India-local dates to event results and the numbered page count', async () => {
    const filter = {
      startsAt: { $gte: new Date('2026-11-30T18:30:00Z'), $lt: new Date('2026-12-01T18:30:00Z') },
      status: 'ACTIVE'
    };
    const query = {
      getFilter: vi.fn(() => filter), where: vi.fn().mockReturnThis(), equals: vi.fn().mockReturnThis(),
      sort: vi.fn().mockReturnThis(), skip: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(), exec: vi.fn(async () => [eventRow('ACTIVE')])
    };
    mocks.find.mockReturnValue(query);
    mocks.countDocuments.mockReturnValue({ exec: async () => 1 });
    const response = await fetch(`${baseUrl}/manage?from=2026-12-01&to=2026-12-01&status=ACTIVE&page=1`);
    expect(response.status).toBe(200);
    expect(mocks.find).toHaveBeenCalledWith({ startsAt: filter.startsAt });
    expect(query.equals).toHaveBeenCalledWith('ACTIVE');
    expect(mocks.countDocuments).toHaveBeenCalledWith(filter);
  });

  it.each([
    ['from=2026-12-01', { $gte: new Date('2026-11-30T18:30:00Z') }],
    ['to=2026-12-31', { $lt: new Date('2026-12-31T18:30:00Z') }]
  ])('supports one-sided date filtering with cursor pagination for %s', async (params, startsAt) => {
    const query = {
      merge: vi.fn().mockReturnThis(), sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(), exec: vi.fn(async () => [])
    };
    mocks.find.mockReturnValue(query);
    const response = await fetch(`${baseUrl}/manage?${params}&after=${eventId}`);
    expect(response.status).toBe(200);
    expect(mocks.find).toHaveBeenCalledWith({ startsAt });
    expect(query.merge).toHaveBeenCalledWith({ _id: { $lt: expect.anything() } });
  });

  it.each([
    'from=2026-02-30', 'to=01%2F12%2F2026', 'from=2026-12-02&to=2026-12-01'
  ])('rejects invalid date queries before reading events: %s', async (params) => {
    const response = await fetch(`${baseUrl}/manage?${params}`);
    expect(response.status).toBe(400);
    expect(mocks.find).not.toHaveBeenCalled();
  });

  it('accepts the initial numbered request with a two-event test limit', async () => {
    const query = {
      getFilter: vi.fn(() => ({})), sort: vi.fn().mockReturnThis(), skip: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(), lean: vi.fn().mockReturnThis(), exec: vi.fn(async () => [eventRow('ACTIVE')])
    };
    mocks.find.mockReturnValue(query);
    mocks.countDocuments.mockReturnValue({ exec: async () => 3 });
    const response = await fetch(`${baseUrl}/manage?limit=2&page=1`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ pagination: { page: 1, totalPages: 2 } });
    expect(query.skip).toHaveBeenCalledWith(0);
    expect(query.limit).toHaveBeenCalledWith(2);
  });

  it('jumps directly to the last filtered page and clamps a page beyond the current results', async () => {
    const filter = { status: 'ACTIVE' };
    const query = {
      where: vi.fn().mockReturnThis(), equals: vi.fn().mockReturnThis(), getFilter: vi.fn(() => filter),
      skip: vi.fn().mockReturnThis(), sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(), exec: vi.fn(async () => [eventRow('ACTIVE')])
    };
    mocks.find.mockReturnValue(query);
    mocks.countDocuments.mockReturnValue({ exec: async () => 101 });
    const response = await fetch(`${baseUrl}/manage?status=ACTIVE&page=9&limit=50`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ pagination: { page: 3, totalPages: 3, nextCursor: null } });
    expect(mocks.countDocuments).toHaveBeenCalledWith(filter);
    expect(query.skip).toHaveBeenCalledWith(100);
    expect(query.limit).toHaveBeenCalledWith(50);
  });

  it('returns 50 filtered records and uses the last visible record as the cursor', async () => {
    const rows = Array.from({ length: 51 }, (_, index) => ({
      ...eventRow(), _id: { toHexString: () => (100 - index).toString(16).padStart(24, '0') }
    }));
    const query = {
      and: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(), merge: vi.fn().mockReturnThis(),
      sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), lean: vi.fn().mockReturnThis(), exec: vi.fn(async () => rows)
    };
    mocks.find.mockReturnValue(query);
    const after = (101).toString(16).padStart(24, '0');
    const response = await fetch(`${baseUrl}/manage?status=UPCOMING&search=Hall%2B&after=${after}`);
    expect(response.status).toBe(200);
    expect(query.and).toHaveBeenCalledWith([{ $or: [{ status: 'UPCOMING' }, { status: { $exists: false } }] }]);
    expect(query.or).toHaveBeenCalledWith(['name', 'location'].map((key) => ({ [key]: { $regex: 'Hall\\+', $options: 'i' } })));
    expect(query.merge).toHaveBeenCalledWith({ _id: { $lt: expect.anything() } });
    expect(query.sort).toHaveBeenCalledWith({ _id: -1 });
    expect(query.limit).toHaveBeenCalledWith(51);
    expect(await response.json()).toEqual({
      data: rows.slice(0, 50).map((row) => ({ id: row._id.toHexString(), name: row.name, location: row.location,
        startsAt: row.startsAt.toISOString(), status: 'UPCOMING', assignedDriverClerkUserIds: row.assignedDriverClerkUserIds })),
      pagination: { nextCursor: rows[49]?._id.toHexString() }
    });
  });
});

describe('POST /:eventId/drivers', () => {
  function assignDriver() {
    return fetch(`${baseUrl}/${eventId}/drivers`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clerkUserId: driverId })
    });
  }

  it('queues one push for a new driver assignment and skips a repeated assignment', async () => {
    mocks.findById.mockReturnValue({ lean: () => ({ exec: async () => eventRow('UPCOMING') }) });
    mocks.findOneAndUpdate
      .mockReturnValueOnce({ lean: () => ({ exec: async () => eventRow('UPCOMING') }) })
      .mockReturnValueOnce({ lean: () => ({ exec: async () => eventRow('UPCOMING', ['user_other', driverId]) }) });
    expect((await assignDriver()).status).toBe(204);
    expect((await assignDriver()).status).toBe(204);
    expect(mocks.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: expect.anything(), status: { $ne: 'CLOSED' } },
      { $addToSet: { assignedDriverClerkUserIds: driverId } },
      { returnDocument: 'before', runValidators: true }
    );
    expect(mocks.notifyDrivers).toHaveBeenCalledExactlyOnceWith('driver-assigned', eventId, [driverId]);
  });

  it('sends no push if the event closes before the guarded assignment write', async () => {
    mocks.findById.mockReturnValue({ lean: () => ({ exec: async () => eventRow('ACTIVE') }) });
    expect((await assignDriver()).status).toBe(409);
    expect(mocks.notifyDrivers).not.toHaveBeenCalled();
  });
});

describe('DELETE /:eventId/drivers/:clerkUserId', () => {
  it('removes only the selected driver with one status-conditional write, including legacy upcoming events', async () => {
    mocks.findOneAndUpdate.mockReturnValue({ lean: () => ({ exec: async () => eventRow(undefined, ['user_other', driverId]) }) });
    const response = await removeDriver();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { status: 'UPCOMING', assignedDriverClerkUserIds: ['user_other'] } });
    expect(mocks.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: expect.anything(), $or: [{ status: 'UPCOMING' }, { status: { $exists: false } }] },
      { $pull: { assignedDriverClerkUserIds: driverId } },
      { returnDocument: 'before', runValidators: true }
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

describe('event input validation', () => {
  function sendEvent(path: string, method: 'POST' | 'PATCH', body: Record<string, string>) {
    return fetch(baseUrl + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }

  it('rejects a past start on create before writing to the repository', async () => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString();
    const response = await sendEvent('/', 'POST', { name: 'Dinner', location: 'Hall', startsAt: yesterday });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'EVENT_START_IN_PAST' } });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('trims event fields before saving a new event', async () => {
    const startsAt = new Date(Date.now() + 86_400_000);
    mocks.create.mockResolvedValue({ ...eventRow('UPCOMING', []), startsAt });
    const response = await sendEvent('/', 'POST', { name: '  Dinner  ', location: '  Hall\t ', startsAt: ` ${startsAt.toISOString()} ` });
    expect(response.status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith({ name: 'Dinner', location: 'Hall', status: 'UPCOMING', startsAt, assignedDriverClerkUserIds: [] });
  });

  it('trims an edit to an existing event with a historical start', async () => {
    const startsAt = new Date('2024-02-29T12:00:00Z');
    const existing = { ...eventRow('UPCOMING'), startsAt };
    mocks.findById.mockReturnValue({ lean: () => ({ exec: async () => existing }) });
    mocks.findOneAndUpdate.mockReturnValue({ lean: () => ({ exec: async () => existing }) });
    const response = await sendEvent(`/${eventId}`, 'PATCH', { name: '  Dinner  ', location: '  Updated hall  ', status: 'UPCOMING', startsAt: ` ${startsAt.toISOString()} ` });
    expect(response.status).toBe(200);
    expect(mocks.findOneAndUpdate).toHaveBeenCalledWith(expect.anything(), { $set: { name: 'Dinner', location: 'Updated hall', status: 'UPCOMING', startsAt } }, { returnDocument: 'before', runValidators: true });
  });

  it('rejects moving an upcoming event to a different past start', async () => {
    mocks.findById.mockReturnValue({ lean: () => ({ exec: async () => eventRow('UPCOMING') }) });
    const response = await sendEvent(`/${eventId}`, 'PATCH', { name: 'Dinner', location: 'Hall', status: 'UPCOMING', startsAt: '2024-02-29T12:00:00Z' });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'EVENT_START_IN_PAST' } });
    expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it.each(['ACTIVE', 'CLOSED'] as const)('rejects editing a %s event', async (status) => {
    const existing = eventRow(status);
    mocks.findById.mockReturnValue({ lean: () => ({ exec: async () => existing }) });
    const response = await sendEvent(`/${eventId}`, 'PATCH', { name: 'Dinner', location: 'Updated hall', status, startsAt: existing.startsAt.toISOString() });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: 'EVENT_EDIT_LOCKED' } });
    expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects names and locations that contain only whitespace', async () => {
    const response = await sendEvent('/', 'POST', { name: '  ', location: ' \t ', startsAt: new Date(Date.now() + 86_400_000).toISOString() });
    expect(response.status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });
});

describe('DELETE /:eventId', () => {
  it('returns a conflict for a closed event', async () => {
    mocks.findOne.mockReturnValue({ lean: () => ({ exec: async () => eventRow('CLOSED') }) });
    const response = await fetch(`${baseUrl}/${eventId}`, { method: 'DELETE' });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: 'EVENT_CLOSED' } });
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
      { returnDocument: 'before', runValidators: true }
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
