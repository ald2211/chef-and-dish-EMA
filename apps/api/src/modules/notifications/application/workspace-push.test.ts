import { describe, expect, it, vi } from 'vitest';
import type { AuthorizedIdentityUser } from '../../identity/domain/user.js';
import { WorkspacePush, type PushTransport } from './workspace-push.js';

const driver: AuthorizedIdentityUser = { clerkUserId: 'user_driver', role: 'DRIVER', active: true, verified: true, blocked: false };
const admin: AuthorizedIdentityUser = { ...driver, clerkUserId: 'user_admin', role: 'ADMIN' };
const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/device', keys: { p256dh: 'key', auth: 'secret' } };
const eventId = '64b000000000000000000001';

function setup() {
  const list = vi.fn(async (ids: string[]) => ids.map((clerkUserId) => ({ clerkUserId, subscription })));
  const remove = vi.fn(async () => {});
  const send = vi.fn<PushTransport['send']>().mockResolvedValue('accepted');
  const failure = vi.fn();
  const push = new WorkspacePush({ send }, { list, remove, save: vi.fn() }, {
    findByClerkUserIds: async () => [driver, { ...driver, clerkUserId: 'user_blocked', blocked: true }],
    listNotificationAdmins: async () => [admin]
  }, failure);
  return { push, list, remove, send, failure };
}

describe('workspace push delivery', () => {
  it('sends only to active, verified recipients and drops an expired device', async () => {
    const { push, list, remove, send } = setup();
    send.mockResolvedValue('expired');
    await push.notifyDrivers('driver-assigned', eventId, ['user_driver', 'user_blocked']);
    expect(list).toHaveBeenCalledWith(['user_driver']);
    expect(send).toHaveBeenCalledExactlyOnceWith(subscription, { kind: 'driver-assigned', eventId });
    expect(remove).toHaveBeenCalledExactlyOnceWith('user_driver', subscription.endpoint);
  });

  it('does not claim reconciliation until the event is ready and delivers only the claim winner', async () => {
    const { push, send } = setup();
    const ready = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const claim = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    await push.notifyReconciliationReady(eventId, { ready, claim });
    expect(claim).not.toHaveBeenCalled();
    await Promise.all([
      push.notifyReconciliationReady(eventId, { ready, claim }),
      push.notifyReconciliationReady(eventId, { ready, claim })
    ]);
    expect(send).toHaveBeenCalledExactlyOnceWith(subscription, { kind: 'reconciliation-ready', eventId });
  });

  it('reports delivery errors without exposing provider details or failing the saved operation', async () => {
    const { push, failure } = setup();
    push.afterSave('test-request', async () => { throw new Error('provider payload'); });
    await vi.waitFor(() => expect(failure).toHaveBeenCalledExactlyOnceWith('test-request', 'Error'));
  });
});
