import { once } from 'node:events';
import { createServer } from 'node:http';
import type * as ClerkExpress from '@clerk/express';
import type { RequestHandler } from 'express';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { app } from './app.js';
import { logger } from './shared/logging/logger.js';

const mocks = vi.hoisted(() => ({
  databaseReady: vi.fn<() => boolean>(),
  getAuth: vi.fn(),
  captureException: vi.fn()
}));

vi.mock('@sentry/node', () => ({ captureException: mocks.captureException }));
vi.mock('./infrastructure/database/mongoose.js', () => ({ databaseReady: mocks.databaseReady }));
vi.mock('./shared/config/env.js', () => ({
  env: { NODE_ENV: 'test', clerkConfigured: true, corsOrigins: [], SENTRY_DSN: '' }
}));
vi.mock('@clerk/express', async (importOriginal) => {
  const actual = await importOriginal<typeof ClerkExpress>();
  const passThrough: RequestHandler = (_request, _response, next) => next();
  return { ...actual, clerkMiddleware: () => passThrough, getAuth: mocks.getAuth };
});

const server = createServer(app);
let baseUrl: string;

beforeAll(async () => {
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind a port.');
  baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

it('keeps probes available and skips identity lookup until MongoDB is ready', async () => {
  mocks.databaseReady.mockReturnValue(false);
  const offline = await fetch(baseUrl + '/me');
  expect(offline.status).toBe(503);
  expect(await offline.json()).toMatchObject({ error: { code: 'DATABASE_UNAVAILABLE', requestId: expect.any(String) } });
  expect(mocks.getAuth).not.toHaveBeenCalled();
  expect((await fetch(baseUrl + '/health/live')).status).toBe(200);
  expect((await fetch(baseUrl + '/health/ready')).status).toBe(503);

  mocks.databaseReady.mockReturnValue(true);
  mocks.getAuth.mockReturnValue({ userId: null });
  expect((await fetch(baseUrl + '/health/ready')).status).toBe(200);
  expect((await fetch(baseUrl + '/me')).status).toBe(401);
  expect(mocks.getAuth).toHaveBeenCalledOnce();
});

it.each(['GET', 'POST'])('returns 404 for the retired workers endpoint (%s)', async (method) => {
  mocks.databaseReady.mockReturnValue(true);
  const response = await fetch(baseUrl + '/workers', { method });
  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
});

it.each([
  { status: 400, code: 'INVALID_JSON', body: '{"fixture":"sample-private-value"' },
  { status: 413, code: 'REQUEST_BODY_TOO_LARGE', body: JSON.stringify({ fixture: 'x'.repeat(100 * 1024) }) }
])('returns $status for invalid request bodies without reporting the error', async ({ status, code, body }) => {
  const logError = vi.spyOn(logger, 'error');
  mocks.captureException.mockClear();
  try {
    const response = await fetch(baseUrl + '/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'json-parser-test' },
      body
    });
    expect(response.status).toBe(status);
    expect(response.headers.get('x-request-id')).toBe('json-parser-test');
    expect(await response.json()).toEqual({ error: { code, message: expect.any(String), requestId: 'json-parser-test' } });
    expect(logError).not.toHaveBeenCalled();
    expect(mocks.captureException).not.toHaveBeenCalled();
  } finally {
    logError.mockRestore();
  }
});
