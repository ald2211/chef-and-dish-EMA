import type { AuthorizedIdentityUser, IdentityUser } from '../../identity/domain/user.js';

export const pushKinds = ['driver-assigned', 'driver-removed', 'event-schedule-changed', 'reconciliation-ready'] as const;
export type PushKind = (typeof pushKinds)[number];

export interface PushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushSubscriptionRepository {
  save(clerkUserId: string, subscription: PushSubscription): Promise<void>;
  remove(clerkUserId: string, endpoint: string): Promise<void>;
  list(clerkUserIds: string[]): Promise<Array<{ clerkUserId: string; subscription: PushSubscription }>>;
}

export interface PushTransport {
  send(subscription: PushSubscription, notification: { kind: PushKind; eventId: string }): Promise<'accepted' | 'expired'>;
}

type PushUsers = {
  findByClerkUserIds(ids: string[]): Promise<IdentityUser[]>;
  listNotificationAdmins(): Promise<AuthorizedIdentityUser[]>;
};

export class WorkspacePush {
  constructor(
    private readonly transport: PushTransport | undefined,
    private readonly subscriptions: PushSubscriptionRepository,
    private readonly users: PushUsers,
    private readonly reportFailure: (requestId: string | undefined, errorName: string) => void
  ) {}

  afterSave(requestId: unknown, job: () => Promise<void>): void {
    if (!this.transport) return;
    const id = typeof requestId === 'string' || typeof requestId === 'number' ? String(requestId) : undefined;
    void job().catch((error: unknown) => this.reportFailure(id, error instanceof Error ? error.name : 'UnknownError'));
  }

  async notifyDrivers(kind: Exclude<PushKind, 'reconciliation-ready'>, eventId: string, ids: string[]) {
    if (!ids.length) return;
    const drivers = await this.users.findByClerkUserIds(ids);
    await this.deliver(kind, eventId, drivers, 'DRIVER');
  }

  async notifyReconciliationReady(eventId: string, eligibility: {
    ready(id: string): Promise<boolean>;
    claim(id: string): Promise<boolean>;
  }) {
    if (!await eligibility.ready(eventId)) return;
    const admins = await this.users.listNotificationAdmins();
    await this.deliver('reconciliation-ready', eventId, admins, 'ADMIN', () => eligibility.claim(eventId));
  }

  private async deliver(kind: PushKind, eventId: string, candidates: IdentityUser[], role: AuthorizedIdentityUser['role'], claim?: () => Promise<boolean>) {
    const transport = this.transport;
    if (!transport) return;
    const recipients = candidates.filter((user) => user.active && user.verified && !user.blocked && user.role === role);
    const devices = await this.subscriptions.list(recipients.map(({ clerkUserId }) => clerkUserId));
    if (!devices.length || (claim && !await claim())) return;
    const results = await Promise.allSettled(devices.map(async ({ clerkUserId, subscription }) => {
      if (await transport.send(subscription, { kind, eventId }) === 'expired') {
        await this.subscriptions.remove(clerkUserId, subscription.endpoint);
      }
    }));
    if (results.some(({ status }) => status === 'rejected')) throw new Error('One or more browser push deliveries failed.');
  }
}
