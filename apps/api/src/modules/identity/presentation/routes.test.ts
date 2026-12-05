import { once } from 'node:events';
import { createServer } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../../shared/http/error-handler.js';
import { identityRouter } from './routes.js';

const mocks = vi.hoisted(() => ({
  getAuth: vi.fn(),
  getUser: vi.fn(),
  getUserList: vi.fn(),
  getInvitationList: vi.fn(),
  createInvitation: vi.fn(),
  revokeInvitation: vi.fn(),
  findById: vi.fn(),
  findByIds: vi.fn(),
  register: vi.fn(),
  change: vi.fn()
}));

vi.mock('@clerk/express', () => ({
  getAuth: mocks.getAuth,
  clerkClient: {
    users: { getUser: mocks.getUser, getUserList: mocks.getUserList },
    invitations: {
      getInvitationList: mocks.getInvitationList,
      createInvitation: mocks.createInvitation,
      revokeInvitation: mocks.revokeInvitation
    }
  }
}));
vi.mock('../../../shared/config/env.js', () => ({
  env: {
    clerkConfigured: true,
    initialAdminClerkUserIds: new Set(),
    corsOrigins: ['https://workspace.example.test', 'https://preview.example.test']
  }
}));
vi.mock('../infrastructure/mongoose-user-repository.js', () => ({
  MongooseUserRepository: class {
    findByClerkUserId = mocks.findById;
    findByClerkUserIds = mocks.findByIds;
    registerSignedInUser = mocks.register;
    changeUserAccess = mocks.change;
  }
}));

const app = express();
app.use(express.json(), identityRouter, errorHandler);
const server = createServer(app);
let baseUrl: string;
const admin = { clerkUserId: 'user_admin', role: 'ADMIN', verified: true, active: true, blocked: false };
const pending = { clerkUserId: 'user_new', role: 'DRIVER', verified: false, active: true, blocked: false };
const signedInAt = Date.UTC(2026, 11, 1);
const clerkProfile = {
  id: pending.clerkUserId, firstName: 'Taylor', lastName: 'Shah', primaryEmailAddress: { emailAddress: 'taylor@example.test' },
  lastSignInAt: signedInAt, publicMetadata: { chefAndDishDriver: { role: 'DRIVER' } }
};

beforeAll(async () => {
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind a port.');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getAuth.mockReturnValue({ userId: admin.clerkUserId });
  mocks.findById.mockImplementation(async (id: string) => id === admin.clerkUserId ? admin : null);
  mocks.findByIds.mockResolvedValue([]);
  mocks.getUser.mockResolvedValue(clerkProfile);
  mocks.register.mockResolvedValue(pending);
});

describe('sign-in and user management', () => {
  it('registers a first sign-in and grants Driver access only after verification', async () => {
    mocks.getAuth.mockReturnValue({ userId: pending.clerkUserId });
    const response = await fetch(baseUrl + '/me');
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: 'USER_NOT_PROVISIONED' } });
    expect(mocks.register).toHaveBeenCalledWith(pending.clerkUserId, {
      displayName: 'Taylor Shah', emailAddress: 'taylor@example.test'
    });
    expect(mocks.change).not.toHaveBeenCalled();

    mocks.findById.mockResolvedValue({ ...pending, verified: true });
    const verifiedResponse = await fetch(baseUrl + '/me');
    expect(verifiedResponse.status).toBe(200);
    expect(await verifiedResponse.json()).toEqual({ data: { clerkUserId: pending.clerkUserId, role: 'DRIVER' } });
    expect(mocks.register).toHaveBeenCalledOnce();
  });

  it.each([
    { overrides: { verified: true, role: null }, code: 'USER_ROLE_REQUIRED' },
    { overrides: { verified: true, role: 'DRIVER', active: false }, code: 'USER_INACTIVE' },
    { overrides: { verified: true, role: 'DRIVER', blocked: true }, code: 'USER_BLOCKED' }
  ])('denies workspace access with $code', async ({ overrides, code }) => {
    mocks.getAuth.mockReturnValue({ userId: pending.clerkUserId });
    mocks.findById.mockResolvedValue({ ...pending, ...overrides });
    const response = await fetch(baseUrl + '/me');
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code } });
    expect(mocks.register).not.toHaveBeenCalled();
  });

  it('lists historical sign-ins and excludes Clerk accounts with no sign-in evidence', async () => {
    mocks.getUserList.mockResolvedValue({ totalCount: 7, data: [
      clerkProfile, { ...clerkProfile, id: 'user_never', lastSignInAt: null, lastActiveAt: null },
      { ...clerkProfile, id: 'user_local', lastSignInAt: null }
    ] });
    mocks.findByIds.mockResolvedValue([{ ...pending, clerkUserId: 'user_local', verified: true, blocked: true }]);
    const response = await fetch(baseUrl + '/users?query=taylor&offset=2&limit=3');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: [
        { ...pending, role: null, displayName: 'Taylor Shah', lastSignedInAt: new Date(signedInAt).toISOString() },
        { ...pending, clerkUserId: 'user_local', verified: true, blocked: true, lastSignedInAt: null }
      ],
      pagination: { nextOffset: 5 }
    });
    expect(mocks.getUserList).toHaveBeenCalledWith({ query: 'taylor', limit: 3, offset: 2, orderBy: '-created_at' });
    expect(mocks.register).not.toHaveBeenCalled();
  });

  it('materializes a historical sign-in when an administrator verifies it', async () => {
    mocks.getUserList.mockResolvedValue({ data: [clerkProfile] });
    mocks.change.mockResolvedValue({ ...pending, verified: true });
    const response = await fetch(baseUrl + '/users/' + pending.clerkUserId, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ verified: true, reason: 'Confirmed account owner' })
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { ...pending, verified: true } });
    expect(mocks.register).toHaveBeenCalledOnce();
    expect(mocks.change).toHaveBeenCalledWith(admin.clerkUserId, pending.clerkUserId, { verified: true }, 'Confirmed account owner');
  });

  it('denies user management to signed-in drivers', async () => {
    mocks.getAuth.mockReturnValue({ userId: 'user_driver' });
    mocks.findById.mockResolvedValue({ ...pending, role: 'DRIVER', verified: true });
    const response = await fetch(baseUrl + '/users');
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: 'ADMIN_REQUIRED' } });
    expect(mocks.getUserList).not.toHaveBeenCalled();
  });
});

describe('workspace email invitations', () => {
  const profile = { displayName: 'Taylor Shah', emailAddress: 'taylor@example.test' };
  const legacy = { id: 'inv_legacy', emailAddress: profile.emailAddress, status: 'pending', publicMetadata: { chefAndDishDriver: { ...profile, role: 'DRIVER' } } };
  const workspace = { ...legacy, id: 'inv_workspace', publicMetadata: { chefAndDishInvitation: profile } };
  const send = (input: object, origin?: string) => fetch(baseUrl + '/users/invitations', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify(input)
  });

  it.each([
    [undefined, 'https://workspace.example.test/'],
    ['https://preview.example.test', 'https://preview.example.test/'],
    ['https://untrusted.example.test', 'https://workspace.example.test/']
  ])('creates a role-free email invitation with an allowed redirect (%s)', async (origin, redirectUrl) => {
    mocks.getUserList.mockResolvedValue({ data: [] });
    mocks.getInvitationList.mockResolvedValue({ data: [] });
    mocks.createInvitation.mockResolvedValue(workspace);

    const response = await send({ ...profile, emailAddress: 'Taylor@example.test' }, origin);
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ data: { id: workspace.id, emailAddress: profile.emailAddress, status: 'pending' } });
    expect(mocks.createInvitation).toHaveBeenCalledWith({
      emailAddress: profile.emailAddress, notify: true, ignoreExisting: false, redirectUrl,
      publicMetadata: { chefAndDishInvitation: profile }
    });
    expect(mocks.register).not.toHaveBeenCalled();
  });

  it('lists and revokes earlier driver invites from the new location', async () => {
    mocks.getInvitationList.mockResolvedValue({ data: [workspace, legacy, { ...legacy, id: 'inv_other', publicMetadata: {} }] });
    const response = await fetch(baseUrl + '/users/invitations');
    expect(await response.json()).toEqual({ data: [workspace, legacy].map(({ id, emailAddress, status }) => ({
      id, emailAddress, status, displayName: profile.displayName
    })) });
    const revoked = await fetch(baseUrl + '/users/invitations/inv_legacy/revoke', { method: 'POST' });
    expect(revoked.status).toBe(204);
    expect(mocks.revokeInvitation).toHaveBeenCalledWith('inv_legacy');
  });

  it('keeps the previous email invitation endpoint usable', async () => {
    mocks.getInvitationList.mockResolvedValue({ data: [workspace] });
    const response = await fetch(baseUrl + '/drivers/invitations');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: [{ id: workspace.id }] });
  });

  it('shares the invitation write limit with revocation through the legacy route', async () => {
    const busyAdmin = { ...admin, clerkUserId: 'user_busyadmin' };
    mocks.getAuth.mockReturnValue({ userId: busyAdmin.clerkUserId });
    mocks.findById.mockResolvedValue(busyAdmin);
    mocks.getUserList.mockResolvedValue({ data: [] });
    mocks.getInvitationList.mockResolvedValue({ data: [] });
    mocks.createInvitation.mockResolvedValue(workspace);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      expect((await send(profile)).status).toBe(201);
    }

    const response = await fetch(baseUrl + '/drivers/invitations/inv_legacy/revoke', { method: 'POST' });
    expect(response.status).toBe(429);
    expect(mocks.revokeInvitation).not.toHaveBeenCalled();
    expect((await fetch(baseUrl + '/users/invitations')).status).toBe(200);
  });

  it('rejects a client-specified role and denies invitation actions to drivers', async () => {
    expect((await send({ ...profile, role: 'DRIVER' })).status).toBe(400);
    mocks.getAuth.mockReturnValue({ userId: pending.clerkUserId });
    mocks.findById.mockResolvedValue({ ...pending, role: 'DRIVER', verified: true });
    expect((await send(profile)).status).toBe(403);
    expect(mocks.createInvitation).not.toHaveBeenCalled();
  });
});
