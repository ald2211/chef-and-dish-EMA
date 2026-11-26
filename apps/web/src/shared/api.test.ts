import { afterEach, expect, it, vi } from 'vitest';
import { apiRequest, apiRequestNoContent, identityResponseSchema } from './api.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('preserves the access error code and message from the API', async () => {
  const error = {
    code: 'USER_NOT_PROVISIONED',
    message: 'This account is not authorized to use the application.',
    requestId: 'test-request'
  };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ error }, { status: 403 })));

  await expect(apiRequest('/me', 'test-token', identityResponseSchema)).rejects.toMatchObject({
    status: 403,
    code: error.code,
    message: error.message
  });
});

it('keeps the generic message when a failing response has no API error details', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })));

  await expect(apiRequestNoContent('/test', 'test-token')).rejects.toMatchObject({
    status: 503,
    message: 'The request could not be completed.'
  });
});
