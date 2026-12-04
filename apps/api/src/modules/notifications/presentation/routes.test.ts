import { once } from 'node:events';
import { createServer } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../../shared/http/error-handler.js';
import { notificationsRouter } from './routes.js';

const mocks = vi.hoisted(() => ({ auth: vi.fn(), resolveIdentity: vi.fn(), save: vi.fn(), remove: vi.fn() }));
vi.mock('@clerk/express', () => ({ getAuth: mocks.auth }));
vi.mock('../../../shared/config/env.js', () => ({
  env: { clerkConfigured: true, webPushConfigured: true, WEB_PUSH_PUBLIC_KEY: 'public', initialAdminClerkUserIds: new Set() }
}));
vi.mock('../../../container/register.js', () => ({
  container: { resolve: (name: string) => name === 'pushSubscriptions' ? { save: mocks.save, remove: mocks.remove } : {} }
}));
vi.mock('../../identity/application/resolve-identity.js', () => ({ resolveIdentity: mocks.resolveIdentity }));

const server = createServer(express().use(express.json(), notificationsRouter, errorHandler));
const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/example', keys: { p256dh: `B${'a'.repeat(86)}`, auth: 'a'.repeat(22) } };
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
beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockReturnValue({ userId: 'user_driver' });
  mocks.resolveIdentity.mockResolvedValue({ clerkUserId: 'user_driver', role: 'DRIVER' });
});

function write(method: 'PUT' | 'DELETE', input: object) {
  return fetch(`${baseUrl}/push-subscription`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
}

describe('browser push subscription routes', () => {
  it('registers or removes only the signed-in user’s subscription', async () => {
    expect((await write('PUT', subscription)).status).toBe(204);
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith('user_driver', subscription);
    expect((await write('DELETE', { endpoint: subscription.endpoint })).status).toBe(204);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('user_driver', subscription.endpoint);
  });

  it.each(['http://127.0.0.1/device', 'https://fcm.googleapis.com.evil.test/device', 'https://fcm.googleapis.com:8443/device'])(
    'rejects unsupported push endpoints %s', async (endpoint) => {
      expect((await write('PUT', { ...subscription, endpoint })).status).toBe(400);
      expect(mocks.save).not.toHaveBeenCalled();
    }
  );

  it('requires auth and rejects a client-supplied owner', async () => {
    expect((await write('DELETE', { endpoint: subscription.endpoint, clerkUserId: 'user_other' })).status).toBe(400);
    mocks.auth.mockReturnValue({ userId: null });
    expect((await write('PUT', subscription)).status).toBe(401);
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('shares a quota between registration and removal for one account', async () => {
    mocks.auth.mockReturnValue({ userId: 'user_busy' });
    mocks.resolveIdentity.mockResolvedValue({ clerkUserId: 'user_busy', role: 'DRIVER' });
    for (let attempt = 0; attempt < 20; attempt += 1) {
      expect((await write('PUT', subscription)).status).toBe(204);
    }

    const response = await write('DELETE', { endpoint: subscription.endpoint });
    expect(response.status).toBe(429);
    expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(mocks.remove).not.toHaveBeenCalled();

    mocks.auth.mockReturnValue({ userId: 'user_other' });
    expect((await write('DELETE', { endpoint: subscription.endpoint })).status).toBe(204);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('user_other', subscription.endpoint);
  });
});
