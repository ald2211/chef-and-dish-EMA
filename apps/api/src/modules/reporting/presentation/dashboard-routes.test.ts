import { once } from 'node:events';
import { createServer } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../../shared/http/error-handler.js';
import { reportingRouter } from './routes.js';

const mocks = vi.hoisted(() => ({
  getAuth: vi.fn(),
  resolveIdentity: vi.fn(),
  getDashboardInsights: vi.fn()
}));

vi.mock('@clerk/express', () => ({ getAuth: mocks.getAuth }));
vi.mock('../../../shared/config/env.js', () => ({ env: { clerkConfigured: true, initialAdminClerkUserIds: new Set() } }));
vi.mock('../../identity/application/resolve-identity.js', () => ({ resolveIdentity: mocks.resolveIdentity }));
vi.mock('../application/get-dashboard-insights.js', () => ({ getDashboardInsights: mocks.getDashboardInsights }));

const server = createServer(express().use(reportingRouter, errorHandler));
let url: string;

beforeAll(async () => {
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind a port.');
  url = `http://127.0.0.1:${address.port}/dashboard`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getAuth.mockReturnValue({ userId: 'user_admin' });
  mocks.resolveIdentity.mockResolvedValue({ role: 'ADMIN' });
});

describe('dashboard insights access', () => {
  it.each([['DRIVER', 403], [null, 401]] as const)('rejects %s access before reading dashboard data', async (role, status) => {
    mocks.getAuth.mockReturnValue({ userId: role ? 'user_driver' : null });
    mocks.resolveIdentity.mockResolvedValue({ role });
    expect((await fetch(url)).status).toBe(status);
    expect(mocks.getDashboardInsights).not.toHaveBeenCalled();
  });

  it('rejects unknown parameters before reading dashboard data', async () => {
    expect((await fetch(`${url}?days=1000`)).status).toBe(400);
    expect(mocks.getDashboardInsights).not.toHaveBeenCalled();
  });

  it('serves the administrator response with private cache controls', async () => {
    const dashboard = { schedule: [], collections: { currency: 'INR', weeks: [] }, attention: { awaitingVerification: 0 } };
    mocks.getDashboardInsights.mockResolvedValue(dashboard);
    const response = await fetch(url);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ data: dashboard });
  });

  it('shares the report limit across reporting endpoints', async () => {
    mocks.getAuth.mockReturnValue({ userId: 'user_busyadmin' });
    for (let attempt = 0; attempt < 60; attempt += 1) {
      expect((await fetch(`${url}?days=1000`)).status).toBe(400);
    }
    mocks.resolveIdentity.mockClear();
    const response = await fetch(new URL('/overview', url));
    expect(response.status).toBe(429);
    expect(mocks.resolveIdentity).not.toHaveBeenCalled();
  });
});
