import { sendNotification } from 'web-push';
import type { PushKind, PushTransport } from '../application/workspace-push.js';

const pushHosts = new Set(['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com']);

const messages = {
  'driver-assigned': { title: 'New event assignment', body: 'Tap to view the event.' },
  'driver-removed': { title: 'Event assignment removed', body: 'Tap to view your events.' },
  'event-schedule-changed': { title: 'Event schedule updated', body: 'Tap to check the latest event details.' },
  'reconciliation-ready': { title: 'Event ready for reconciliation', body: 'Tap to review returns and shortages.' }
} satisfies Record<PushKind, { title: string; body: string }>;

function pushPayload(notification: { kind: PushKind; eventId: string }) {
  const { kind, eventId } = notification;
  const params = new URLSearchParams();
  if (kind === 'driver-removed') params.set('notice', 'assignment-removed');
  else {
    params.set('notificationEvent', eventId);
    if (kind === 'reconciliation-ready') params.set('notificationTab', 'reconciliation');
  }
  return { ...notification, ...messages[kind], url: `/notifications?${params.toString()}` };
}

export function isBrowserPushEndpoint(endpoint: string): boolean {
  const url = URL.parse(endpoint);
  return Boolean(url && url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash
    && (pushHosts.has(url.hostname) || url.hostname.endsWith('.notify.windows.com')));
}

export function createBrowserPush(cred: { subject: string; publicKey: string; privateKey: string }): PushTransport {
  return {
    async send(subscription, notification) {
      if (!isBrowserPushEndpoint(subscription.endpoint)) return 'expired';
      try {
        await sendNotification(subscription, JSON.stringify(pushPayload(notification)), {
          vapidDetails: cred, TTL: 3600, timeout: 3000, urgency: 'normal'
        });
        return 'accepted';
      } catch (error) {
        if (error instanceof Error && 'statusCode' in error && (error.statusCode === 404 || error.statusCode === 410)) return 'expired';
        throw error;
      }
    }
  };
}
