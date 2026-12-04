import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('dotenv', () => ({ default: { config: vi.fn() } }));

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('MONGODB_URI', 'mongodb://localhost/chef-and-dish-test');
  vi.stubEnv('CLERK_PUBLISHABLE_KEY', '');
  vi.stubEnv('CLERK_SECRET_KEY', '');
  vi.stubEnv('WEB_PUSH_PUBLIC_KEY', '');
  vi.stubEnv('WEB_PUSH_PRIVATE_KEY', '');
  vi.stubEnv('WEB_PUSH_SUBJECT', '');
});

afterEach(() => { vi.unstubAllEnvs(); });

it.each([
  undefined,
  '',
  ' , ',
  'http://localhost:5173',
  'https://workspace.example.com, *',
  'https://workspace.example.com/',
  'https://workspace.example.com/events',
  'https://workspace.example.com?source=test',
  'https://workspace.example.com#events',
  'https://user@workspace.example.com'
])('rejects invalid production origins (%s)', async (origins) => {
  vi.stubEnv('API_CORS_ORIGINS', origins);
  await expect(import('./env.js')).rejects.toThrow('Invalid environment configuration: API_CORS_ORIGINS');
});

it('accepts exact production origins', async () => {
  vi.stubEnv('API_CORS_ORIGINS', 'https://workspace.example.com, https://admin.example.com:8443');
  const { env } = await import('./env.js');
  expect(env.corsOrigins).toEqual(['https://workspace.example.com', 'https://admin.example.com:8443']);
});

it('keeps the localhost default in development', async () => {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('API_CORS_ORIGINS', undefined);
  const { env } = await import('./env.js');
  expect(env.corsOrigins).toEqual(['http://localhost:5173']);
});
