import { once } from 'node:events';
import { createServer } from 'node:http';
import type { Request, RequestHandler } from 'express';
import express from 'express';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { errorHandler } from './error-handler.js';
import { createUserRateLimit } from './user-rate-limit.js';

vi.mock('../config/env.js', () => ({ env: { clerkConfigured: true, NODE_ENV: 'test' } }));
vi.mock('@clerk/express', () => ({
  getAuth: (request: Request) => ({ userId: request.get('X-Test-User') ?? null })
}));

let now = 0;
const limit = createUserRateLimit(2, () => now);
const handleRequest = vi.fn<RequestHandler>((_request, response) => { response.sendStatus(204); });
const app = express();
app.get(['/first', '/second'], limit, handleRequest);
app.use(errorHandler);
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

function request(path: string, userId: string) {
  return fetch(baseUrl + path, { headers: { 'X-Test-User': userId } });
}

it('shares the quota across routes for one user and resets after a minute', async () => {
  expect((await request('/first', 'user_a')).status).toBe(204);
  expect((await request('/second', 'user_a')).status).toBe(204);

  now = 59_001;
  const limited = await request('/first', 'user_a');
  expect(limited.status).toBe(429);
  expect(limited.headers.get('Retry-After')).toBe('1');
  expect(limited.headers.get('Cache-Control')).toBe('no-store');
  expect(await limited.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } });
  expect(handleRequest).toHaveBeenCalledTimes(2);

  expect((await request('/first', 'user_b')).status).toBe(204);
  now = 60_000;
  expect((await request('/first', 'user_a')).status).toBe(204);
});
