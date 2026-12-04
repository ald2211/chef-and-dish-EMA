import { describe, expect, it, vi } from 'vitest';
import { sendNotification } from 'web-push';
import { createBrowserPush } from './browser-push.js';

vi.mock('web-push', () => ({ sendNotification: vi.fn() }));

const transport = createBrowserPush({ subject: 'mailto:push@example.test', publicKey: 'test-public', privateKey: 'test-private' });
const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/test', keys: { p256dh: 'test-key', auth: 'test-auth' } };
const eventId = '64b000000000000000000001';

describe('browser push payload', () => {
  it('includes the text and event URL for workers that read notification fields directly', async () => {
    await expect(transport.send(subscription, { kind: 'driver-assigned', eventId })).resolves.toBe('accepted');
    const [, value] = vi.mocked(sendNotification).mock.calls[0] ?? [];
    expect(typeof value).toBe('string');
    expect(JSON.parse(String(value))).toEqual({
      kind: 'driver-assigned', eventId, title: 'New event assignment', body: 'Tap to view the event.',
      url: `/notifications?notificationEvent=${eventId}`
    });
  });
});
