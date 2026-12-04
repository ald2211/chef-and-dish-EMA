const messages = {
  'driver-assigned': ['New event assignment', 'Tap to view the event.'],
  'driver-removed': ['Event assignment removed', 'Tap to view your events.'],
  'event-schedule-changed': ['Event schedule updated', 'Tap to check the latest event details.'],
  'reconciliation-ready': ['Event ready for reconciliation', 'Tap to review returns and shortages.']
};
const eventIdPattern = /^[0-9a-f]{24}$/i;

self.addEventListener('install', (event) => { event.waitUntil(self.skipWaiting()); });
self.addEventListener('activate', (event) => { event.waitUntil(self.clients.claim()); });

self.addEventListener('push', (event) => {
  let payload;
  try {
    payload = event.data?.json();
  } catch {
    return;
  }
  if (!payload || !Object.hasOwn(messages, payload.kind) || typeof payload.eventId !== 'string' || !eventIdPattern.test(payload.eventId)) return;
  const [title, body] = messages[payload.kind];
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: '/brand/app-icon-192.png',
    tag: `${payload.kind}:${payload.eventId}`,
    data: { kind: payload.kind, eventId: payload.eventId }
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { kind, eventId } = event.notification.data ?? {};
  const url = new URL('/notifications', self.location.origin);
  if (kind === 'driver-removed') url.searchParams.set('notice', 'assignment-removed');
  else if (typeof eventId === 'string' && eventIdPattern.test(eventId)) {
    url.searchParams.set('notificationEvent', eventId);
    if (kind === 'reconciliation-ready') url.searchParams.set('notificationTab', 'reconciliation');
  }
  event.waitUntil(self.clients.openWindow(url.href));
});
