import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const indiaDay = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Asia/Kolkata' });

function eventPickerPage<T extends { id: string; name: string; location: string; startsAt: string }>(
  events: readonly T[], params: URLSearchParams
) {
  const search = params.get('search')?.toLowerCase() ?? '';
  const nameOnly = params.get('searchBy') === 'name';
  const from = params.get('from');
  const to = params.get('to');
  const after = params.get('after');
  const limit = Number(params.get('limit') ?? 50);
  const matching = events.filter((entry) => {
    const day = indiaDay.format(new Date(entry.startsAt));
    return (!from || day >= from) && (!to || day <= to) && (!after || entry.id < after)
      && (entry.name.toLowerCase().includes(search) || (!nameOnly && entry.location.toLowerCase().includes(search)));
  }).sort((left, right) => right.id.localeCompare(left.id));
  const data = matching.slice(0, limit);
  return { data, pagination: { nextCursor: matching.length > limit ? data.at(-1)?.id ?? null : null } };
}

async function expectDisclosureMotion(trigger: Locator, open: boolean) {
  const opacities = await trigger.evaluate(async (button) => {
    if (!(button instanceof HTMLButtonElement)) throw new Error('Disclosure trigger is missing.');
    button.click();
    const samples: number[] = [];
    for (let frame = 0; frame < 24; frame += 1) {
      await new Promise(requestAnimationFrame);
      const content = document.getElementById(button.getAttribute('aria-controls') ?? '');
      if (content) samples.push(Number(getComputedStyle(content).opacity));
    }
    return samples;
  });
  expect(opacities.some((opacity) => opacity > 0 && opacity < 1)).toBe(true);
  expect(opacities.at(-1)).toBe(open ? 1 : 0);
  await expect(trigger).toHaveAttribute('aria-expanded', String(open));
}

const widths = [360, 390, 768, 1024, 1440];
const eventId = '64b000000000000000000001';
const itemId = '64b000000000000000000002';
const locationId = '64b000000000000000000003';
const secondItemId = '64b000000000000000000004';
const event = { id: eventId, name: 'Riverside reception', startsAt: '2026-11-26T12:00:00Z', location: 'Riverside Banquet Hall, Bengaluru', status: 'ACTIVE', assignedDriverClerkUserIds: ['layout-user'] };
const upcomingEvent = { ...event, id: '64b000000000000000000006', name: 'Garden dinner', status: 'UPCOMING', startsAt: '2026-11-28T12:00:00Z' };
const newerEvents = Array.from({ length: 50 }, (_, index) => ({
  ...upcomingEvent, id: (BigInt(`0x${upcomingEvent.id}`) + BigInt(index + 1)).toString(16), name: `Newer event ${index + 1}`
}));
const item = { id: itemId, name: 'White dinner plate', sku: 'PLATE-001', unit: 'piece' };
const secondItem = { id: secondItemId, name: 'Glass water jug', sku: 'JUG-001', unit: 'piece' };
const pagination = { nextCursor: null };
const eventPagination = { ...pagination, page: 1, totalPages: 1 };
const overview = {
  generatedAt: '2026-11-26T12:00:00Z',
  events: { count: 2 },
  stock: { balanceCount: 2, available: 84, reserved: 0, outOnEvent: 12, damaged: 0, missing: 0 },
  invoices: { currency: 'INR', issuedCount: 3, totalMinor: 1200000, paidMinor: 450000, creditedMinor: 0, dueMinor: 750000 }
};
const dashboardInsights = {
  schedule: Array.from({ length: 7 }, (_, index) => ({
    date: `2026-11-${24 + index}`,
    count: index === 2 ? 1 : 0,
    events: index === 2 ? [event] : []
  })),
  collections: {
    currency: 'INR',
    weeks: Array.from({ length: 12 }, (_, index) => ({
      startsOn: new Date(Date.UTC(2026, 8, 7 + index * 7)).toISOString().slice(0, 10),
      paidMinor: index === 11 ? 150000 : 0,
      waivedMinor: index === 11 ? 10000 : 0
    }))
  },
  attention: {
    unassigned: { count: 1, events: [upcomingEvent] },
    awaitingReturns: { count: 1, events: [event] },
    readyToReconcile: { count: 0, events: [] },
    awaitingVerification: 2
  }
};

function stockBalance(id: string) {
  return { itemId: id, locationId, available: 42, reserved: 0, outOnEvent: 6, damaged: 0, missing: 0 };
}

async function mockWorkspace(page: Page, role: 'ADMIN' | 'DRIVER', options: { empty?: boolean; missingStock?: number; reconciled?: boolean } = {}) {
  const trips: Array<Record<string, unknown>> = [];
  const allocationChanges: Array<Record<string, unknown>> = [];
  const balance = { ...stockBalance(itemId), missing: options.missingStock ?? 0 };
  let remaining = role === 'DRIVER' ? 50 : 0;
  let loadedQuantity = 0;
  let reportedMissingQuantity = 0;
  let awaitingCloseQuantity = 0;
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/me') return route.fulfill({ json: { data: { clerkUserId: 'layout-user', role } } });
    if (path === '/api/v1/reports/overview') return route.fulfill({ json: { data: overview } });
    if (path === '/api/v1/reports/dashboard') return route.fulfill({ json: { data: dashboardInsights } });
    if (path === '/api/v1/events') return route.fulfill({ json: { data: options.empty ? [] : role === 'ADMIN' ? [upcomingEvent, event] : [event], pagination } });
    if (path === '/api/v1/events/manage') {
      const params = new URL(route.request().url()).searchParams;
      return route.fulfill({ json: params.has('page') ? { data: [event], pagination: eventPagination }
        : eventPickerPage(options.empty ? [] : [event, upcomingEvent], params) });
    }
    if (path === `/api/v1/events/${eventId}`) return route.fulfill({ json: { data: event } });
    if (path === `/api/v1/events/${upcomingEvent.id}`) return role === 'DRIVER'
      ? route.fulfill({ status: 404, json: { error: { code: 'EVENT_NOT_FOUND', message: 'Event not found.', requestId: 'test' } } })
      : route.fulfill({ json: { data: upcomingEvent } });
    if (path === '/api/v1/drivers') return route.fulfill({ json: { data: [] } });
    if (path === '/api/v1/inventory/items') return route.fulfill({ json: { data: [item, secondItem], pagination } });
    if (path === '/api/v1/inventory/items/stock-summary') return route.fulfill({ json: {
      data: [{ ...item, ...balance, current: 48, total: 48 + balance.missing }], pagination
    } });
    if (path === '/api/v1/inventory/balances') return route.fulfill({ json: { data: [balance], pagination } });
    if (path === '/api/v1/inventory/movements') return route.fulfill({ json: { data: [], pagination } });
    if (path.endsWith('/missing-stock')) return route.fulfill({ json: { data: {
      status: 'REPORTED', remainingQuantity: 0, restoredQuantity: 0, items: [], history: { data: [], pagination }
    } } });
    if (path === `/api/v1/reports/events/${eventId}/audit` || path === `/api/v1/reports/events/${upcomingEvent.id}/audit`) {
      const empty = path.includes(upcomingEvent.id);
      const hasNextTrip = new URL(route.request().url()).searchParams.has('tripAfter');
      const hasNextInvoice = new URL(route.request().url()).searchParams.has('invoiceAfter');
      return route.fulfill({ json: { data: {
        event: empty ? upcomingEvent : event,
        stock: {
          items: empty ? [] : [item],
          trips: {
            data: empty ? [] : [{
              id: hasNextTrip ? 'older-trip' : 'layout-trip',
              eventId, locationId, actorClerkUserId: 'layout-user',
              actorDisplayName: hasNextTrip ? 'Noor Shah' : 'Dev Rao',
              operation: 'LOAD', createdAt: '2026-11-26T13:00:00Z', lines: [{ itemId, quantity: 12 }]
            }],
            pagination: { nextCursor: empty || hasNextTrip ? null : '64b000000000000000000007' }
          },
          movements: { data: empty ? [] : allocationChanges, pagination },
          reconciliation: options.reconciled ? { id: 'reconciliation', createdAt: event.startsAt, lines: [
            { itemId, itemName: item.name, locationId, quantity: 2, damagedQuantity: 0, missingQuantity: 2 }
          ] } : null
        },
        invoices: { data: empty ? [] : [{
          id: hasNextInvoice ? 'older-invoice' : 'layout-invoice', status: 'ISSUED',
          invoiceNumber: hasNextInvoice ? 'INV-003' : 'INV-002', totalMinor: hasNextInvoice ? 50000 : 900000,
          paidMinor: hasNextInvoice ? 0 : 150000, creditedMinor: hasNextInvoice ? 0 : 100000, dueMinor: hasNextInvoice ? 50000 : 650000,
          paymentStatus: hasNextInvoice ? 'UNPAID' : 'PARTIALLY_PAID', createdAt: '2026-11-26T13:30:00Z'
        }], pagination: { nextCursor: empty || hasNextInvoice ? null : '64b000000000000000000008' } },
        invoiceSummary: empty
          ? { currency: 'INR', issuedCount: 0, totalMinor: 0, paidMinor: 0, creditedMinor: 0, dueMinor: 0 }
          : { currency: 'INR', issuedCount: 2, totalMinor: 950000, paidMinor: 150000, creditedMinor: 100000, dueMinor: 700000 },
        payments: { data: [], pagination }
      } } });
    }
    if (path === `/api/v1/inventory/events/${eventId}/reservations`) {
      if (route.request().method() === 'POST') {
        const body: unknown = route.request().postDataJSON();
        if (typeof body === 'object' && body !== null && 'quantity' in body && typeof body.quantity === 'number') {
          const release = 'action' in body && body.action === 'RELEASE';
          remaining += release ? -body.quantity : body.quantity;
          allocationChanges.unshift({ id: `allocation-${allocationChanges.length}`, operation: release ? 'RELEASE' : 'RESERVE',
            itemId, locationId, quantityDelta: release ? body.quantity : -body.quantity, reason: 'Event stock update',
            actorDisplayName: 'Dev Rao', createdAt: '2026-11-26T13:00:00Z' });
        }
        return route.fulfill({ status: 201, json: { data: { id: 'layout-allocation' } } });
      }
      return route.fulfill({ json: { data: remaining + loadedQuantity ? [{ itemId, locationId, quantity: remaining, loadedQuantity, item }] : [], pagination } });
    }
    if (path === `/api/v1/inventory/events/${eventId}/outstanding`) return route.fulfill({ json: { data: [{
      itemId, locationId, quantity: 6 - awaitingCloseQuantity, remainingToReturnQuantity: 6 - awaitingCloseQuantity - reportedMissingQuantity,
      reportedMissingQuantity, reportedDamagedQuantity: 0, awaitingCloseQuantity
    }] } });
    if (path === `/api/v1/inventory/events/${eventId}/trips`) return route.fulfill({ json: { data: trips } });
    if (path === '/api/v1/inventory/load-trips' || path === '/api/v1/inventory/unload-trips') {
      const body: unknown = route.request().postDataJSON();
      const isLoad = path.endsWith('/load-trips');
      if (typeof body === 'object' && body !== null && 'lines' in body && Array.isArray(body.lines)) {
        for (const value of body.lines) {
          const line: unknown = value;
          if (typeof line === 'object' && line !== null && 'itemId' in line && line.itemId === itemId && 'quantity' in line && typeof line.quantity === 'number') {
            if (isLoad) {
              remaining -= line.quantity;
              loadedQuantity += line.quantity;
            } else {
              awaitingCloseQuantity += line.quantity;
              if ('missingQuantity' in line && typeof line.missingQuantity === 'number') reportedMissingQuantity += line.missingQuantity;
            }
          }
        }
      }
      const trip = { id: `layout-trip-${trips.length}`, ...(typeof body === 'object' && body !== null ? body : {}), locationId, actorClerkUserId: 'layout-user', actorDisplayName: 'Layout Driver', operation: isLoad ? 'LOAD' : 'UNLOAD', createdAt: '2026-11-26T13:00:00Z' };
      trips.unshift(trip);
      return route.fulfill({ status: 201, json: { data: trip } });
    }
    await route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Missing layout test fixture', requestId: 'test' } } });
  });
}

async function assertNoPageOverflow(page: Page) {
  await expect.poll(() => page.locator('html').evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);
}

test('push settings toggle this driver device from the bell', async ({ page }, testInfo) => {
  await mockWorkspace(page, 'DRIVER');
  await page.addInitScript(() => {
    let permission: NotificationPermission = localStorage.getItem('layout-push-permission') === 'granted' ? 'granted' : 'default';
    let subscribed = localStorage.getItem('layout-push-subscribed') === '1';
    const endpoint = 'https://fcm.googleapis.com/fcm/send/layout-device';
    const subscription = {
      endpoint,
      toJSON: () => ({ endpoint, keys: { p256dh: `B${'a'.repeat(86)}`, auth: 'a'.repeat(22) } }),
      unsubscribe: async () => { subscribed = false; localStorage.removeItem('layout-push-subscribed'); return true; }
    };
    const registration = {
      pushManager: {
        getSubscription: async () => subscribed ? subscription : null,
        subscribe: async () => { subscribed = true; localStorage.setItem('layout-push-subscribed', '1'); return subscription; }
      }
    };
    Object.defineProperty(window, 'PushManager', { value: class {} });
    Object.defineProperty(window.Notification, 'permission', { get: () => permission });
    Object.defineProperty(window.Notification, 'requestPermission', { value: async () => {
      permission = 'granted'; localStorage.setItem('layout-push-permission', permission); return permission;
    } });
    Object.defineProperty(navigator, 'serviceWorker', {
      value: { getRegistration: async () => registration, register: async (url: string, options: { updateViaCache?: string }) => {
        const count = Number(localStorage.getItem('layout-push-registrations') ?? 0);
        if (url === '/push-worker.js' && options.updateViaCache === 'none') localStorage.setItem('layout-push-registrations', String(count + 1));
        return registration;
      }, ready: Promise.resolve(registration) }
    });
  });
  let configRequests = 0;
  await page.route('**/notifications/push-config', (route) => {
    configRequests += 1;
    return route.fulfill({ json: { data: { publicKey: `B${'a'.repeat(86)}` } } });
  });
  let releaseSubscription = () => {};
  const waitForSubscription = new Promise<void>((resolve) => { releaseSubscription = resolve; });
  const requests: Array<{ method: string; data: unknown }> = [];
  await page.route('**/notifications/push-subscription', async (route) => {
    requests.push({ method: route.request().method(), data: route.request().postDataJSON() });
    if (route.request().method() === 'PUT') await waitForSubscription;
    await route.fulfill({ status: 204 });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Your events' })).toBeVisible();
  await expect(page.getByText('Live stock limits')).toHaveCount(0);
  const bell = page.getByRole('button', { name: 'Push notifications', exact: true });
  await expect(bell).toHaveAttribute('aria-pressed', 'false');
  expect(configRequests).toBe(0);
  try {
    await bell.evaluate((button) => { button.click(); button.click(); });
    await expect(bell).toHaveAttribute('aria-busy', 'true');
    await expect(bell.locator('[data-slot="spinner"]')).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Push notifications' })).toHaveCount(0);
    await expect.poll(() => requests.length).toBe(1);
  } finally {
    releaseSubscription();
  }
  await expect(bell).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect.poll(() => page.evaluate(() => Number(localStorage.getItem('layout-push-registrations')))).toBeGreaterThan(1);
  await expect(bell).toHaveAttribute('aria-pressed', 'true');
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await expect(bell).toBeInViewport({ ratio: 1 });
    const bounds = await bell.boundingBox();
    expect(bounds?.width).toBeGreaterThanOrEqual(width < 1024 ? 44 : 40);
    await assertNoPageOverflow(page);
    if (width === 390 || width === 1440) await page.locator('.driver-topbar').screenshot({ path: testInfo.outputPath(`push-settings-${width}.png`) });
  }
  await bell.press('Enter');
  await expect(bell).toHaveAttribute('aria-pressed', 'false');
  expect(configRequests).toBe(1);
  expect(requests).toEqual([
    { method: 'PUT', data: { endpoint: 'https://fcm.googleapis.com/fcm/send/layout-device', keys: expect.any(Object) } },
    { method: 'DELETE', data: { endpoint: 'https://fcm.googleapis.com/fcm/send/layout-device' } }
  ]);
});

test('push links open reconciliation and return to Events when the target is unavailable', async ({ page }) => {
  await mockWorkspace(page, 'ADMIN');
  await page.goto(`/notifications?notificationEvent=${eventId}&notificationTab=reconciliation`);
  await expect(page.getByRole('heading', { name: event.name, exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Reconciliation', exact: true })).toHaveAttribute('aria-selected', 'true');
  const deletedEvent = '64b000000000000000000fff';
  await page.route(`**/api/v1/events/${deletedEvent}`, (route) => route.fulfill({
    status: 404, json: { error: { code: 'EVENT_NOT_FOUND', message: 'Event not found.', requestId: 'test' } }
  }));
  await page.goto(`/?notificationEvent=${deletedEvent}`);
  await expect(page.getByRole('heading', { name: 'Events', exact: true })).toBeVisible();
  await expect(page.getByText('This event is no longer available.')).toBeVisible();
});

test('the notification worker refreshes and shows a title with a safe workspace destination', async ({ request }) => {
  const response = await request.get('/push-worker.js');
  expect(response.ok()).toBe(true);
  const listeners = new Map<string, (event: unknown) => void>();
  const destinations: string[] = [];
  const shown: Array<{ title: string; body: string }> = [];
  const lifecycle: string[] = [];
  runInNewContext(await response.text(), { URL, self: {
    addEventListener: (name: string, listener: (event: unknown) => void) => listeners.set(name, listener),
    skipWaiting: async () => { lifecycle.push('skipWaiting'); },
    clients: { openWindow: async (url: string) => { destinations.push(url); }, claim: async () => { lifecycle.push('claim'); } },
    registration: { showNotification: async (title: string, { body }: { body: string }) => { shown.push({ title, body }); } },
    location: { origin: 'https://workspace.example.test' }
  } });
  const waitUntil = () => {};
  listeners.get('install')?.({ waitUntil });
  listeners.get('activate')?.({ waitUntil });
  listeners.get('push')?.({ data: { json: () => ({ kind: 'driver-assigned', eventId }) }, waitUntil });
  expect(lifecycle).toEqual(['skipWaiting', 'claim']);
  expect(shown).toEqual([{ title: 'New event assignment', body: 'Tap to view the event.' }]);
  for (const data of [
    { kind: 'driver-assigned', eventId },
    { kind: 'reconciliation-ready', eventId },
    { kind: 'driver-removed', eventId },
    { kind: 'driver-assigned', eventId: 'https://example.com' }
  ]) {
    listeners.get('notificationclick')?.({ notification: { data, close() {} }, waitUntil() {} });
  }
  expect(destinations).toEqual([
    `https://workspace.example.test/notifications?notificationEvent=${eventId}`,
    `https://workspace.example.test/notifications?notificationEvent=${eventId}&notificationTab=reconciliation`,
    'https://workspace.example.test/notifications?notice=assignment-removed',
    'https://workspace.example.test/notifications'
  ]);
});

for (const role of ['ADMIN', 'DRIVER'] as const) {
  test(`workspace back and forward history works for ${role}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      const matchMedia = window.matchMedia.bind(window);
      window.matchMedia = (query) => {
        const result = matchMedia(query);
        if (query === '(display-mode: standalone)') Object.defineProperty(result, 'matches', { value: true });
        return result;
      };
    });
    await mockWorkspace(page, role);
    await page.goto('/');
    if (role === 'ADMIN') await page.getByRole('navigation', { name: 'Quick navigation' }).getByRole('button', { name: 'Events', exact: true }).click();
    const list = page.getByRole('heading', { name: role === 'ADMIN' ? 'Events' : 'Your events', exact: true });
    const eventCard = page.getByRole('button', { name: event.name, exact: role === 'ADMIN' });
    await eventCard.click();
    const detail = page.getByRole('heading', { name: event.name, exact: true });
    await expect(detail).toBeVisible();

    await page.evaluate(() => history.back());
    await expect(list).toBeVisible();
    await expect(eventCard).toBeFocused();
    await page.evaluate(() => history.forward());
    await expect(detail).toBeVisible();

    async function swipe(dx: number, dy: number) {
      await page.locator('#workspace-main').evaluate((target, movement) => {
        const touch = (clientX: number, clientY: number) => new Touch({ identifier: 1, target, clientX, clientY });
        const start = touch(28, 120);
        const end = touch(28 + movement.dx, 120 + movement.dy);
        target.dispatchEvent(new TouchEvent('touchstart', { touches: [start], bubbles: true, cancelable: true }));
        target.dispatchEvent(new TouchEvent('touchmove', { touches: [end], bubbles: true, cancelable: true }));
        target.dispatchEvent(new TouchEvent('touchend', { changedTouches: [end], bubbles: true, cancelable: true }));
      }, { dx, dy });
    }
    await swipe(10, 110);
    await expect(detail).toBeVisible();
    await swipe(120, 10);
    await expect(list).toBeVisible();
    if (role === 'ADMIN') {
      await swipe(120, 10);
      await expect(page.getByRole('heading', { name: 'Operations overview', exact: true })).toBeVisible();
    }
  });
}

test('notification links without event details open the Events list', async ({ page }) => {
  await mockWorkspace(page, 'ADMIN');
  await page.goto('/notifications');
  await expect(page.getByRole('heading', { name: 'Events', exact: true })).toBeVisible();
  await page.goto('/notification?eventId=https%3A%2F%2Fexample.com');
  await expect(page.getByRole('heading', { name: 'Events', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/\?notice=notification-opened$/);
});

test('a signed-out driver can sign in and continue to the event from a notification', async ({ page }) => {
  await mockWorkspace(page, 'DRIVER');
  await page.addInitScript(() => {
    if (sessionStorage.getItem('notification-layout-test-visited')) return;
    sessionStorage.setItem('notification-layout-test-visited', '1');
    sessionStorage.setItem('chef-and-dish-layout-signed-out', '1');
  });
  await page.goto(`/notification?eventId=${eventId}`);
  await expect(page).toHaveURL(new RegExp(`/sign-in\\?notificationEvent=${eventId}$`));
  await page.getByLabel('Email address').fill('driver@example.test');
  await page.getByLabel('Password').fill('layout-password');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: event.name, exact: true })).toBeVisible();
});

test('driver push links fall back to assigned Events when access has changed', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 844 });
  await mockWorkspace(page, 'DRIVER');
  await page.goto(`/?notificationEvent=${eventId}`);
  await expect(page.getByRole('heading', { name: event.name, exact: true })).toBeVisible();
  await assertNoPageOverflow(page);
  await page.goto(`/notification?notificationEvent=${upcomingEvent.id}`);
  await expect(page.getByRole('heading', { name: 'Your events', exact: true })).toBeVisible();
  await expect(page.getByText('This event is no longer available.')).toBeVisible();
});

for (const width of [390, 1440]) {
  test(`driver events load by cursor and older notifications open directly at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await mockWorkspace(page, 'DRIVER');
    const cursors: Array<string | null> = [];
    await page.route('**/api/v1/events?*', (route) => {
      const params = new URL(route.request().url()).searchParams;
      expect(params.get('limit')).toBe('50');
      cursors.push(params.get('after'));
      return route.fulfill({ json: eventPickerPage([event, ...newerEvents], params) });
    });

    await page.goto(`/notifications?notificationEvent=${eventId}`);
    await expect(page.getByRole('heading', { name: event.name, exact: true })).toBeVisible();
    expect(cursors).toEqual([]);

    await page.getByRole('button', { name: 'All events' }).click();
    const cards = page.locator('.driver-event-card');
    await expect(cards).toHaveCount(50);
    await expect(cards.first()).toContainText('Newer event 50');
    await expect(page.getByRole('button', { name: /Riverside reception/ })).toHaveCount(0);
    const loadMore = page.getByRole('button', { name: 'Load more events' });
    await loadMore.scrollIntoViewIfNeeded();
    await assertNoPageOverflow(page);
    expect((await loadMore.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await loadMore.screenshot({ path: testInfo.outputPath('driver-event-pagination.png') });
    await loadMore.click();
    await expect(cards).toHaveCount(51);
    await expect(loadMore).toHaveCount(0);
    expect(cursors).toEqual([null, newerEvents[0]?.id]);
    await page.getByRole('button', { name: /Riverside reception/ }).click();
    await expect(page.getByRole('heading', { name: event.name, exact: true })).toBeVisible();
  });
}

test('operations dashboard charts fit on phones and open relevant event details', async ({ page }, testInfo) => {
  await mockWorkspace(page, 'ADMIN');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const schedule = page.getByRole('region', { name: 'Event schedule' });
  const payments = page.getByRole('region', { name: 'Payments received' });
  const attention = page.getByRole('region', { name: 'Needs attention' });
  await expect(page.getByRole('heading', { level: 2 }).filter({ hasText: /^(Event activity|Needs attention)/ }))
    .toHaveText([/^Event activity$/, /^Needs attention/]);
  const unassigned = attention.getByRole('button', { name: /Events without a driver/ });
  const garden = attention.getByRole('button', { name: /Garden dinner/ });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expectDisclosureMotion(unassigned, true);
  await expect(garden).toBeVisible();
  await expectDisclosureMotion(unassigned, false);
  await expect(garden).toHaveCount(0);
  await expectDisclosureMotion(unassigned, true);
  await expect(garden).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await unassigned.press('Enter');
  await expect(unassigned).toHaveAttribute('aria-expanded', 'false');
  const scheduleHelp = schedule.getByRole('button', { name: 'About event schedule' });
  await expect(scheduleHelp).toHaveAttribute('aria-expanded', 'false');
  await scheduleHelp.click();
  await expect(schedule.getByText(/Each bar counts the events/)).toBeVisible();
  await scheduleHelp.press('Escape');
  await expect(schedule.getByText(/Each bar counts the events/)).toBeHidden();
  await expect(scheduleHelp).toBeFocused();
  const paymentsHelp = payments.getByRole('button', { name: 'About payments received' });
  await paymentsHelp.click();
  await expect(payments.getByText(/Striped bars show amounts waived separately/)).toBeVisible();
  await expect(attention.getByText('Users awaiting verification')).toBeVisible();
  await expect(payments.getByRole('button', { name: /Week of/ })).toHaveCount(4);
  await expect(payments.getByText('₹1,500.00', { exact: true })).toBeVisible();
  await expect(payments.getByText('₹100.00', { exact: true })).toBeVisible();
  await payments.getByRole('button', { name: '12 weeks' }).click();
  await expect(payments.getByRole('button', { name: /Week of/ })).toHaveCount(12);
  await schedule.getByRole('button', { name: /26 Nov, 1 event/ }).click();
  await expect(schedule.getByRole('button', { name: /Riverside reception/ })).toBeVisible();
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await assertNoPageOverflow(page);
    await expect(paymentsHelp).toHaveCSS('width', '44px');
    await expect(paymentsHelp).toHaveCSS('min-height', '44px');
    if (width === 390 || width === 1440) await page.locator('.dashboard-insights').screenshot({ path: testInfo.outputPath(`operations-dashboard-${width}.png`) });
  }
  await paymentsHelp.click();
  await expect(paymentsHelp).toHaveAttribute('aria-expanded', 'false');
  await unassigned.press('Enter');
  await garden.click();
  await expect(page.getByRole('heading', { name: 'Garden dinner', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Drivers', exact: true })).toHaveAttribute('aria-selected', 'true');
});

for (const width of widths) {
  test(`auth pages fit at ${width}px and link to each other`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await page.addInitScript(() => sessionStorage.setItem('chef-and-dish-layout-signed-out', '1'));
    await page.goto('/');

    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(page).toHaveTitle('Sign in | Chef & Dish');
    const form = page.getByRole('main');
    await expect(form.getByRole('heading', { name: 'Sign in to Chef & Dish' })).toBeVisible();
    const email = form.getByLabel('Email address');
    await expect(email).toHaveCSS('min-height', '46px');
    await expect(email).toHaveCSS('border-top-width', '1px');
    await expect(email).toHaveCSS('box-shadow', 'none');
    await expect(form.getByLabel('Password')).toHaveAttribute('autocomplete', 'current-password');
    await page.keyboard.press('Tab');
    await expect(form.getByRole('button', { name: 'Dark mode' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(email).toBeFocused();
    await expect(email).toHaveCSS('outline-width', '2px');
    await expect(email).toHaveCSS('box-shadow', 'none');
    await assertNoPageOverflow(page);
    if (width === 390 || width === 1440) await page.screenshot({ path: testInfo.outputPath('sign-in.png') });

    await form.getByRole('link', { name: 'Sign up' }).click();
    await expect(page).toHaveURL(/\/sign-up$/);
    await expect(page).toHaveTitle('Create an account | Chef & Dish');
    await expect(form.getByLabel('Password')).toHaveAttribute('autocomplete', 'new-password');
    await assertNoPageOverflow(page);
    await form.getByRole('button', { name: 'Dark mode' }).click();
    await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
    if (width === 390 || width === 1440) await page.screenshot({ path: testInfo.outputPath('sign-up-dark.png') });
    await form.getByRole('link', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
  });
}

test('auth pages preserve invitation parameters from a workspace link', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('chef-and-dish-layout-signed-out', '1'));
  await page.goto('/?__clerk_ticket=test-ticket&__clerk_status=sign_up#verify');
  await expect(page).toHaveURL(/\/sign-up\?.*__clerk_ticket=test-ticket.*#verify$/);
  await page.goto('/?__clerk_ticket=test-ticket&__clerk_status=sign_in');
  await expect(page).toHaveURL(/\/sign-in\?.*__clerk_ticket=test-ticket/);
});

test('auth pages send a signed-in user through the workspace access check', async ({ page }) => {
  await mockWorkspace(page, 'ADMIN');
  await page.goto('/sign-up');
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { name: 'Operations overview', exact: true })).toBeVisible();
});

test('auth pages keep accounts awaiting verification out of the workspace', async ({ page }) => {
  await page.route('**/api/v1/me', (route) => route.fulfill({
    status: 403,
    json: { error: { code: 'USER_NOT_PROVISIONED', message: 'Awaiting administrator verification.', requestId: 'test' } },
  }));
  await page.goto('/sign-in');
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { name: 'Your account is under verification' })).toBeVisible();
});

async function selectOverviewEvent(page: Page, name: string) {
  await page.getByRole('button', { name: /^Choose event/ }).click();
  await page.getByRole('option').filter({ has: page.getByText(name, { exact: true }) }).click();
}

for (const width of widths) {
  test(`dark mode follows the device and remembers the toggle at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 880 });
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'no-preference' });
    await mockWorkspace(page, 'ADMIN');
    await page.goto('/');

    const root = page.locator('html');
    const toggle = page.getByRole('button', { name: 'Dark mode' });
    const surface = page.locator('.metric-card').first();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).toHaveCSS('min-height', width < 1024 ? '44px' : '32px');
    await expect(toggle).toHaveCSS('border-top-width', '0px');
    await expect(toggle).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(root).toHaveCSS('color-scheme', 'dark');
    await expect(surface).toHaveCSS('background-color', 'rgb(34, 28, 24)');
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#171310');
    await expect(toggle.locator('.theme-moon')).toHaveCSS('opacity', '1');
    await expect(toggle.locator('.theme-moon')).toHaveCSS('transition-duration', '0.18s, 0.22s');
    await assertNoPageOverflow(page);
    if (width === 390 || width === 1440) await page.screenshot({ path: testInfo.outputPath('dark-mode.png'), fullPage: true });

    await page.emulateMedia({ colorScheme: 'light' });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');

    await toggle.focus();
    await expect(page.getByRole('tooltip')).toHaveText('Switch to light mode');
    await toggle.press('Enter');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(surface).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(toggle.locator('.theme-sun')).toHaveCSS('opacity', '1');
    await page.reload();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(root).toHaveCSS('color-scheme', 'light');

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(toggle.locator('.theme-sun')).toHaveCSS('transition-duration', '0s');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await assertNoPageOverflow(page);
  });
}

test('branded mobile workspace supports quick navigation and serves home-screen assets', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'ADMIN');
  await page.goto('/');

  const logo = page.locator('.workspace-topbar .brand-mark');
  await expect.poll(() => logo.evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/brand/chef-and-dish-logo.ico');
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', '/brand/app-icon-192.png');
  expect((await page.request.get('/brand/chef-and-dish-logo.ico')).ok()).toBe(true);
  const manifest = await page.request.get('/manifest.webmanifest');
  expect(manifest.ok()).toBe(true);
  expect(await manifest.json()).toMatchObject({ name: 'Chef & Dish', start_url: '/', display: 'standalone' });
  const iconSizes = await page.evaluate(async () => Promise.all([192, 512].map(async (size) => {
    const response = await fetch(`/brand/app-icon-${size}.png`);
    const bitmap = await createImageBitmap(await response.blob());
    const dimensions = [bitmap.width, bitmap.height];
    bitmap.close();
    return dimensions;
  })));
  expect(iconSizes).toEqual([[192, 192], [512, 512]]);

  const quickNav = page.getByRole('navigation', { name: 'Quick navigation' });
  await expect(quickNav.getByRole('button', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(quickNav.getByRole('button', { name: 'Stock', exact: true })).toHaveCSS('min-height', '52px');
  await assertNoPageOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('branded-mobile.png'), fullPage: true });
  await quickNav.getByRole('button', { name: 'Events', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Events', exact: true })).toBeVisible();
  await expect(page.getByRole('main')).toBeFocused();
  await quickNav.getByRole('button', { name: 'Stock', exact: true }).click();
  const stockList = page.getByRole('list', { name: 'Item stock' });
  const stockItem = stockList.getByRole('button', { name: /^White dinner plate/ });
  await expect(stockItem).toContainText('42');
  await expect(stockItem).toContainText('Available');
  await assertNoPageOverflow(page);
  await stockItem.click();
  await expect(page.getByRole('heading', { name: item.name, exact: true })).toBeVisible();

  await quickNav.getByRole('button', { name: 'Open navigation' }).click();
  const drawer = page.getByRole('dialog', { name: 'Chef & Dish navigation' });
  await expect(drawer.getByRole('button', { name: 'Customers & billing' })).toBeVisible();
  await expect(drawer.getByRole('button', { name: 'User management' })).toBeVisible();
});

for (const width of widths) {
  test(`page not found provides keyboard recovery at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 880 });
    await mockWorkspace(page, 'ADMIN');
    const missingPath = '/events/old-link';
    await page.goto(missingPath);
    const heading = page.getByRole('heading', { name: 'Page not found' });
    await expect(heading).toBeFocused();
    await expect(page).toHaveTitle('Page not found | Chef & Dish');
    await expect(page).toHaveURL(missingPath);
    await page.reload();
    await expect(heading).toBeFocused();
    await assertNoPageOverflow(page);
    if (width === 390 || width === 1440) await page.screenshot({ path: testInfo.outputPath('page-not-found.png') });

    const workspaceLink = page.getByRole('link', { name: 'Go to workspace' });
    await page.keyboard.press('Tab');
    await expect(workspaceLink).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL('/');
    await expect(page).toHaveTitle('Chef & Dish');
    await expect(page.getByRole('heading', { name: 'Operations overview' })).toBeVisible();
  });
}

test('event date filter validates, combines with other filters, and resets pagination', async ({ page }, testInfo) => {
  await mockWorkspace(page, 'ADMIN');
  await page.setViewportSize({ width: 390, height: 844 });
  const requests: URLSearchParams[] = [];
  await page.route('**/api/v1/events/manage?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    requests.push(params);
    const filteredByDate = params.has('from') || params.has('to');
    return route.fulfill({ json: { data: [event], pagination: {
      page: Number(params.get('page')), totalPages: filteredByDate ? 1 : 2
    } } });
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Quick navigation' }).getByRole('button', { name: 'Events', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search events' }).fill('Riverside');
  await page.getByRole('button', { name: 'Filter by status' }).click();
  await page.getByRole('menuitemradio', { name: 'Active' }).click();
  const pages = page.getByRole('navigation', { name: 'Events pagination' });
  await pages.getByRole('button', { name: 'Next page' }).click();
  await expect(pages.locator('[aria-current="page"]')).toHaveText('2');

  const trigger = page.getByRole('button', { name: 'Filter by date' });
  const dialog = page.getByRole('dialog', { name: 'Filter by date' });
  await trigger.click();
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await assertNoPageOverflow(page);
    await expect(dialog).toBeInViewport({ ratio: 1 });
    if (width === 390 || width === 1440) await dialog.screenshot({ path: testInfo.outputPath(`event-date-filter-${width}.png`) });
  }
  await dialog.getByLabel('From date').fill('2026-11-26');
  await dialog.getByLabel('To date').fill('2026-11-25');
  await dialog.getByRole('button', { name: 'Apply filter' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('End date must be on or after the start date.');
  expect(requests.some((params) => params.has('from') || params.has('to'))).toBe(false);
  await dialog.getByLabel('To date').fill('2026-11-26');
  await dialog.getByRole('button', { name: 'Apply filter' }).click();
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(pages.locator('[aria-current="page"]')).toHaveText('1');
  expect(Object.fromEntries(requests.at(-1) ?? [])).toMatchObject({
    from: '2026-11-26', to: '2026-11-26', search: 'Riverside', status: 'ACTIVE', page: '1'
  });
  const clear = page.getByRole('button', { name: 'Clear date filter for 26/11/2026' });
  await clear.click();
  await expect(clear).toBeHidden();
  await expect(page.getByRole('searchbox', { name: 'Search events' })).toHaveValue('Riverside');
  const cleared = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return url.pathname === '/api/v1/events/manage' && url.searchParams.get('search') === 'reception';
  });
  await page.getByRole('searchbox', { name: 'Search events' }).fill('reception');
  const clearedParams = new URL((await cleared).url()).searchParams;
  expect(clearedParams.get('status')).toBe('ACTIVE');
  expect(clearedParams.has('from')).toBe(false);
  expect(clearedParams.has('to')).toBe(false);
  await expect(clear).toBeHidden();
});

test('events list opens cards, separates search and status, and jumps to the first and last pages', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'ADMIN');
  const requests: URLSearchParams[] = [];
  let finishLastPage = () => {};
  const lastPageReady = new Promise<void>((resolve) => { finishLastPage = resolve; });
  await page.route('**/api/v1/events/manage?*', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    requests.push(params);
    const limit = Number(params.get('limit'));
    const requestedPage = Number(params.get('page'));
    expect(limit).toBeGreaterThan(0);
    expect(requestedPage).toBeGreaterThan(0);
    const allEvents = [{ ...event, status: 'UPCOMING' }, ...Array.from({ length: limit * 2 - 1 }, (_, index) => ({
      ...event, id: (index + 32).toString(16).padStart(24, '0'), name: `Catering event ${index + 2}`
    })), upcomingEvent];
    const search = params.get('search')?.toLowerCase() ?? '';
    const status = params.get('status');
    if (requestedPage === 3) await lastPageReady;
    const matching = allEvents.filter((entry) => (!status || entry.status === status) && `${entry.name} ${entry.location}`.toLowerCase().includes(search));
    const totalPages = Math.max(1, Math.ceil(matching.length / limit));
    const pageNumber = Math.min(requestedPage, totalPages);
    const start = (pageNumber - 1) * limit;
    return route.fulfill({ json: { data: matching.slice(start, start + limit), pagination: { page: pageNumber, totalPages } } });
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Quick navigation' }).getByRole('button', { name: 'Events', exact: true }).click();
  const results = page.getByRole('region', { name: 'Event results' });
  const pages = page.getByRole('navigation', { name: 'Events pagination' });
  const cards = results.getByRole('article');
  const card = cards.filter({ has: page.getByRole('heading', { name: event.name, exact: true }) });
  await expect.poll(() => requests.length).toBeGreaterThan(0);
  const pageSize = Number(requests[0]?.get('limit'));
  await expect(cards).toHaveCount(pageSize);
  const previous = pages.getByRole('button', { name: 'Previous page' });
  const next = pages.getByRole('button', { name: 'Next page' });
  const first = pages.getByRole('button', { name: 'First page' });
  const last = pages.getByRole('button', { name: 'Last page' });
  const currentPage = pages.locator('[aria-current="page"]');
  await expect(previous).toBeDisabled();
  await expect(first).toBeDisabled();
  await expect(last).toBeEnabled();
  await expect(previous).toHaveText('');
  await expect(next).toHaveText('');
  await expect(currentPage).toHaveText('1');
  const searchBox = page.getByRole('searchbox', { name: 'Search events' });
  const filter = page.getByRole('button', { name: 'Filter by status' });
  const statusMenu = page.getByRole('menu', { name: 'Event status' });
  const add = page.getByRole('button', { name: 'Add event' });
  await expect(filter).toHaveText('');

  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await assertNoPageOverflow(page);
    const [resultsBounds, pageBounds] = await Promise.all([results.boundingBox(), pages.boundingBox()]);
    if (!resultsBounds || !pageBounds) throw new Error('Pagination is missing.');
    expect(Math.abs(resultsBounds.x + resultsBounds.width - (pageBounds.x + pageBounds.width))).toBeLessThan(2);
    const [searchBounds, filterBounds, addBounds] = await Promise.all([searchBox.boundingBox(), filter.boundingBox(), add.boundingBox()]);
    if (!searchBounds || !filterBounds || !addBounds) throw new Error('Events toolbar controls are missing.');
    expect(searchBounds.x + searchBounds.width).toBeLessThan(filterBounds.x);
    expect(filterBounds.x + filterBounds.width).toBeLessThan(addBounds.x);
    expect(Math.abs(filterBounds.y + filterBounds.height / 2 - (addBounds.y + addBounds.height / 2))).toBeLessThan(2);
    await filter.click();
    await expect(statusMenu).toHaveCSS('width', '176px');
    await expect(statusMenu.getByRole('menuitemradio')).toHaveText(['Any status', 'Upcoming', 'Active', 'Closed']);
    await expect(statusMenu).toBeInViewport({ ratio: 1 });
    if (width === 390 || width === 1440) await page.screenshot({ path: testInfo.outputPath(`events-list-${width}.png`) });
    await page.getByRole('heading', { name: 'Events', exact: true }).click();
    await expect(statusMenu).toHaveCount(0);
  }
  await filter.hover();
  await expect(page.getByRole('tooltip')).toHaveText('Filter by status');
  await page.mouse.move(500, 120, { steps: 10 });
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await expect(add).toHaveText('');
  await add.hover();
  await expect(page.getByRole('tooltip')).toHaveText('Add event');
  const edit = card.getByRole('button', { name: `Edit ${event.name}` });
  await expect(edit).toHaveText('');
  await edit.focus();
  await expect(page.getByRole('tooltip')).toHaveText('Edit event');
  await edit.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Edit event' })).toBeVisible();
  await page.getByRole('dialog', { name: 'Edit event' }).getByRole('button', { name: 'Cancel' }).click();
  const remove = card.getByRole('button', { name: `Delete ${event.name}` });
  await expect(remove).toHaveText('');
  await remove.click();
  await expect(page.getByRole('dialog', { name: 'Delete event?' })).toContainText(event.name);
  await page.getByRole('dialog', { name: 'Delete event?' }).getByRole('button', { name: 'Cancel' }).click();

  const venue = await card.getByText(event.location, { exact: true }).boundingBox();
  if (!venue) throw new Error('Event location is missing from the card.');
  await page.mouse.click(venue.x + 10, venue.y + venue.height / 2);
  await expect(page.getByRole('heading', { name: event.name, exact: true })).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await page.getByRole('button', { name: 'All events' }).click();
  await expect(card.getByRole('button', { name: event.name, exact: true })).toBeFocused();

  const lastRequest = page.waitForRequest((request) => new URL(request.url()).searchParams.get('page') === '3');
  await last.click();
  try {
    await lastRequest;
    expect(requests.some((request) => request.get('page') === '2')).toBe(false);
    const loading = results.getByRole('status').filter({ hasText: 'Loading events' });
    await expect(loading.locator('.event-card-skeleton')).toHaveCount(3);
    await expect(loading.locator('.event-skeleton-name').first()).toHaveCSS('animation-name', 'none');
    await expect(results.getByText('No events found')).toHaveCount(0);
    await expect(previous).toBeDisabled();
    await expect(next).toBeDisabled();
    await expect(first).toBeDisabled();
  } finally { finishLastPage(); }
  await expect(cards).toHaveCount(1);
  await expect(cards.getByRole('heading', { name: upcomingEvent.name })).toBeVisible();
  await expect(currentPage).toHaveText('3');
  await expect(next).toBeDisabled();
  await expect(last).toBeDisabled();
  await previous.click();
  await expect(currentPage).toHaveText('2');
  await expect(cards).toHaveCount(pageSize);
  await first.click();
  await expect(currentPage).toHaveText('1');
  await pages.getByRole('button', { name: 'Page 2', exact: true }).click();
  await expect(cards).toHaveCount(pageSize);
  await next.click();
  await expect(cards).toHaveCount(1);
  expect(requests.filter((request) => request.get('page') === '3')).toHaveLength(1);

  await searchBox.pressSequentially('Garden', { delay: 25 });
  await expect(currentPage).toHaveText('1');
  await expect(cards).toHaveCount(1);
  expect(requests.flatMap((request) => request.get('search') ?? [])).toEqual(['Garden']);
  await filter.press('ArrowDown');
  const anyStatus = statusMenu.getByRole('menuitemradio', { name: 'Any status' });
  const activeStatus = statusMenu.getByRole('menuitemradio', { name: 'Active' });
  await expect(anyStatus).toBeFocused();
  await anyStatus.press('ArrowDown');
  await statusMenu.getByRole('menuitemradio', { name: 'Upcoming' }).press('ArrowDown');
  await expect(activeStatus).toBeFocused();
  await activeStatus.press('Enter');
  await expect(filter).toBeFocused();
  await expect(results.getByText('No events found')).toBeVisible();
  await filter.click();
  await expect(activeStatus).toHaveAttribute('aria-checked', 'true');
  await activeStatus.press('Escape');
  await expect(filter).toBeFocused();
  const empty = results.getByRole('status').filter({ hasText: 'No events found' });
  const clear = results.getByRole('button', { name: 'Clear filters' });
  await expect(empty.getByText('Try another search or adjust your filters.')).toBeVisible();
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await assertNoPageOverflow(page);
    const [resultsBounds, messageBounds, actionBounds] = await Promise.all([results.boundingBox(), empty.boundingBox(), clear.boundingBox()]);
    if (!resultsBounds || !messageBounds || !actionBounds) throw new Error('Events empty state is missing.');
    const center = resultsBounds.x + resultsBounds.width / 2;
    expect(Math.abs(messageBounds.x + messageBounds.width / 2 - center)).toBeLessThan(2);
    expect(Math.abs(actionBounds.x + actionBounds.width / 2 - center)).toBeLessThan(2);
    expect(actionBounds.y).toBeGreaterThan(messageBounds.y + messageBounds.height);
    if (width === 390 || width === 1440) await page.screenshot({ path: testInfo.outputPath(`events-empty-${width}.png`) });
  }
  await clear.click();
  await expect(searchBox).toBeFocused();
  await expect(cards).toHaveCount(pageSize);
});

test('add and edit event validate each field and preserve values after a failed save', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'ADMIN');
  const { pastStart, futureStart, futureDate, futureTime, startIso } = await page.evaluate(() => {
    function localTime(date: Date) {
      return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    }
    const dateField = (value: string) => value.slice(0, 10).split('-').reverse().join('/');
    const pastStart = dateField(localTime(new Date(Date.now() - 86_400_000)));
    const futureStart = localTime(new Date(Date.now() + 86_400_000));
    return { pastStart, futureStart: dateField(futureStart), futureDate: futureStart.slice(0, 10),
      futureTime: futureStart.slice(11), startIso: new Date(futureStart).toISOString() };
  });
  const created = { ...upcomingEvent, name: 'Archive dinner', startsAt: startIso, location: 'City hall' };
  const existing = { ...event, status: 'UPCOMING', startsAt: '2024-02-29T12:00:17.456Z' };
  let createRequests = 0;
  let editRequests = 0;
  let rejectSave = () => {};
  const firstSave = new Promise<void>((resolve) => { rejectSave = resolve; });
  await page.route('**/api/v1/events/manage?*', (route) => {
    const status = new URL(route.request().url()).searchParams.get('status');
    const events = createRequests >= 2 ? [created, existing] : [existing];
    return route.fulfill({ json: { data: status ? events.filter((entry) => entry.status === status) : events, pagination: eventPagination } });
  });
  await page.route(/\/api\/v1\/events$/, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    createRequests += 1;
    expect(route.request().postDataJSON()).toEqual({ name: created.name, startsAt: startIso, location: created.location, status: 'UPCOMING' });
    if (createRequests === 1) {
      await firstSave;
      return route.fulfill({ status: 503, json: { error: { code: 'TEMPORARY_FAILURE', message: 'Event could not be saved. Try again.', requestId: 'layout-request' } } });
    }
    return route.fulfill({ status: 201, json: { data: created } });
  });
  await page.route(`**/api/v1/events/${event.id}`, async (route) => {
    expect(route.request().method()).toBe('PATCH');
    editRequests += 1;
    expect(route.request().postDataJSON()).toEqual({ name: existing.name, startsAt: existing.startsAt, location: 'Updated hall', status: 'UPCOMING' });
    return route.fulfill({ json: { data: { ...existing, location: 'Updated hall' } } });
  });

  await page.goto('/');
  await page.getByRole('navigation', { name: 'Quick navigation' }).getByRole('button', { name: 'Events', exact: true }).click();
  const filter = page.getByRole('button', { name: 'Filter by status' });
  await filter.click();
  await page.getByRole('menuitemradio', { name: 'Active' }).click();
  await page.getByRole('button', { name: 'Add event' }).click();
  const add = page.getByRole('dialog', { name: 'Add event' });
  const name = add.getByLabel('Event name');
  const start = add.getByLabel('Start date', { exact: true });
  const time = add.getByLabel('Start time', { exact: true });
  const location = add.getByLabel('Location');
  await name.fill('   ');
  await add.getByRole('button', { name: 'Save event' }).click();
  await expect(name).toBeFocused();
  await expect(name).toHaveAccessibleDescription('Enter an event name.');
  await expect(start).toHaveAccessibleDescription('Enter a valid start date and time.');
  await expect(location).toHaveAccessibleDescription('Enter a venue or address.');
  expect(createRequests).toBe(0);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await assertNoPageOverflow(page);
    if (width === 390 || width === 1440) await add.screenshot({ path: testInfo.outputPath(`event-validation-${width}.png`) });
  }
  await page.setViewportSize({ width: 390, height: 844 });

  await name.fill('  Archive dinner  ');
  await location.fill('  City hall  ');
  await expect(name).not.toHaveAttribute('aria-invalid', 'true');
  await add.getByRole('button', { name: 'Save event' }).click();
  await expect(start).toBeFocused();
  await expect(location).toHaveValue('  City hall  ');
  await start.fill(futureStart);
  await add.getByRole('button', { name: 'Save event' }).click();
  await expect(time).toBeFocused();
  await time.fill(futureTime);
  await start.fill('29/02/2025');
  await add.getByRole('button', { name: 'Save event' }).click();
  await expect(start).toHaveAccessibleDescription('Enter a valid start date and time.');
  expect(createRequests).toBe(0);
  await start.fill(pastStart);
  await add.getByRole('button', { name: 'Save event' }).click();
  await expect(start).toHaveAccessibleDescription('Choose a start date and time in the future.');
  expect(createRequests).toBe(0);
  const calendar = add.getByLabel('Choose a date from the calendar');
  // Some iOS versions expose showPicker() without opening the native date picker.
  await calendar.evaluate((input) => {
    Object.defineProperty(input, 'showPicker', { value: () => {} });
    input.addEventListener('click', (event) => {
      event.preventDefault();
      input.dataset.directClick = String(event.isTrusted);
    }, { once: true });
  });
  await add.locator('.event-calendar-control').click();
  await expect(calendar).toHaveAttribute('data-direct-click', 'true');
  await calendar.fill(futureDate);
  await expect(start).toHaveValue(futureStart);
  await add.getByRole('button', { name: 'Save event' }).click();
  try {
    const saving = add.getByRole('button', { name: 'Saving…' });
    await expect(saving).toBeDisabled();
    await expect(saving.locator('[data-slot="spinner"]')).toBeVisible();
    await expect(add.getByRole('button', { name: 'Close', exact: true })).toBeDisabled();
  } finally { rejectSave(); }
  await expect(add.getByRole('alert')).toHaveText('Event could not be saved. Try again.');
  await expect(name).toHaveValue('  Archive dinner  ');
  await expect(start).toHaveValue(futureStart);
  await expect(time).toHaveValue(futureTime);
  await expect(location).toHaveValue('  City hall  ');
  await add.getByRole('button', { name: 'Save event' }).click();
  await expect(add).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Event results' }).getByRole('article').first().getByRole('heading')).toHaveText(created.name);
  expect(createRequests).toBe(2);

  await page.getByRole('button', { name: event.name, exact: true }).click();
  await page.getByRole('button', { name: 'Edit event', exact: true }).click();
  const edit = page.getByRole('dialog', { name: 'Edit event' });
  const editStart = edit.getByLabel('Start date', { exact: true });
  const originalStart = await editStart.inputValue();
  expect(originalStart).toBe('29/02/2024');
  await expect(edit.getByLabel('Choose a date from the calendar')).toHaveValue('2024-02-29');
  const editLocation = edit.getByLabel('Location');
  await editLocation.fill('   ');
  await edit.getByRole('button', { name: 'Save event' }).click();
  await expect(editLocation).toBeFocused();
  await expect(editLocation).toHaveAccessibleDescription('Enter a venue or address.');
  await expect(edit.getByLabel('Event name')).toHaveValue(event.name);
  expect(editRequests).toBe(0);
  await editLocation.fill('  Updated hall  ');
  await editStart.fill(pastStart);
  await edit.getByRole('button', { name: 'Save event' }).click();
  await expect(editStart).toHaveAccessibleDescription('Choose a start date and time in the future.');
  expect(editRequests).toBe(0);
  await editStart.fill(originalStart);
  await edit.getByRole('button', { name: 'Save event' }).click();
  await expect(edit).toHaveCount(0);
  await expect(page.locator('.event-detail-meta').getByText('Updated hall')).toBeVisible();
  await expect(page.locator('.event-detail-meta time')).toContainText(originalStart);
  expect(editRequests).toBe(1);
});

test('admin adds an item with a generated SKU and a custom unit', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'ADMIN');
  const counter = { name: '8 feet counter', unit: 'feets' };
  const sku = 'ITEM-64B000000000000000000002';
  await page.route('**/inventory/items', (route) => route.fulfill({ status: 201, json: { data: { id: itemId, sku, ...counter } } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Stock management', exact: true }).click();
  await page.getByRole('button', { name: 'Add item', exact: true }).click();
  const add = page.getByRole('dialog', { name: 'Add item' });
  await expect(add.getByLabel('Unique SKU')).toHaveCount(0);
  await add.getByLabel('Item name').fill('   ');
  await add.getByLabel('Unit', { exact: true }).fill(`  ${counter.unit}  `);
  await add.getByLabel('Opening quantity').fill('1.5');
  await add.getByRole('button', { name: 'Add item', exact: true }).click();
  await expect(add.getByLabel('Item name')).toHaveAccessibleDescription('Enter an item name.');
  await expect(add.getByLabel('Opening quantity')).toHaveAccessibleDescription('Enter a whole number.');
  await add.getByLabel('Item name').fill(`  ${counter.name}  `);
  await add.getByLabel('Opening quantity').fill('0');
  await assertNoPageOverflow(page);
  const submission = page.waitForRequest('**/inventory/items');
  await add.getByRole('button', { name: 'Add item', exact: true }).click();
  expect((await submission).postDataJSON()).toEqual(counter);
  await expect(add).toHaveCount(0);
  await expect(page.getByRole('heading', { name: counter.name })).toBeVisible();
  await expect(page.getByText(sku, { exact: true })).toBeVisible();
  await expect(page.locator('.stock-detail-unit')).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByText(`counted in ${counter.unit}`)).toBeVisible();
  await assertNoPageOverflow(page);
});

test('admin adjusts stock without choosing a warehouse', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, 'ADMIN', { missingStock: 3 });
  await page.route('**/inventory/stock-adjustments', (route) => route.fulfill({ status: 201, json: { data: { id: 'adjustment' } } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Stock management', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Locations' })).toHaveCount(0);
  await expect(page.getByLabel('Location', { exact: true })).toHaveCount(0);
  const itemRow = page.getByRole('row', { name: new RegExp(item.name) });
  await expect(page.getByRole('columnheader', { name: 'Missing', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Damaged', exact: true })).toHaveCount(0);
  await expect(itemRow.getByRole('cell', { name: '3', exact: true })).toBeVisible();
  await itemRow.getByRole('button', { name: `Update stock for ${item.name}` }).click();
  const update = page.getByRole('dialog', { name: 'Update stock' });
  await expect(update.getByRole('button', { name: `Item ${item.name}` })).toBeVisible();
  await update.getByLabel('Update type').selectOption('REMOVE');
  await update.getByLabel('Quantity').fill('43');
  await update.getByLabel('Reason').fill('   ');
  await update.getByRole('button', { name: 'Remove stock', exact: true }).click();
  await expect(update.getByLabel('Reason')).toHaveAccessibleDescription('Enter a reason for this update.');
  await update.getByLabel('Reason').fill('  Opening stock count  ');
  await update.getByRole('button', { name: 'Remove stock', exact: true }).click();
  await expect(update.getByLabel('Quantity')).toHaveAccessibleDescription('Only 42 units are available.');
  await update.getByLabel('Update type').selectOption('ADD');
  await update.getByLabel('Quantity').fill('2');
  const submission = page.waitForRequest('**/inventory/stock-adjustments');
  await update.getByRole('button', { name: 'Add stock', exact: true }).click();
  expect((await submission).postDataJSON()).toEqual({ itemId, quantityDelta: 2, reason: 'Opening stock count' });
  await expect(update).toHaveCount(0);
  const notices = page.getByRole('region', { name: /Notifications/ });
  await expect(notices.getByText('Stock update recorded in history.')).toBeVisible();
  await notices.getByRole('button', { name: 'Close toast' }).click();
  await expect(notices.getByText('Stock update recorded in history.')).toHaveCount(0);
  await itemRow.getByRole('button', { name: new RegExp(`^${item.name}`) }).click();
  await expect(page.getByRole('columnheader', { name: 'Missing', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Damaged', exact: true })).toHaveCount(0);
  await expect(page.getByRole('table').locator('tbody td').last()).toHaveText('3');
  await expect(page.getByText('Damaged', { exact: true })).toHaveCount(0);
  await assertNoPageOverflow(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await assertNoPageOverflow(page);
});

test('admin restores missing stock and sees the event name in item history', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'ADMIN', { missingStock: 3 });
  const reason = 'Found during warehouse count';
  const movement = {
    id: 'restore-movement', operation: 'RESTORE', idempotencyKey: 'restore-request',
    itemId, locationId, eventId, eventName: event.name, quantityDelta: 2, missingDelta: -2,
    availableBefore: 42, availableAfter: 44, reason, actorClerkUserId: 'layout-user',
    createdAt: '2026-11-30T12:00:00Z'
  };
  const historyCursor = '64b000000000000000000035';
  const olderMovement = { ...movement, id: 'load-movement', operation: 'LOAD', quantityDelta: 0, missingDelta: 0, reason: 'Loaded for event' };
  let restored = false;
  await page.route('**/inventory/stock-restorations/sources?*', (route) => route.fulfill({ json: {
    data: [{ eventId, eventName: event.name, startsAt: event.startsAt, quantity: restored ? 1 : 3 }], pagination
  } }));
  await page.route('**/inventory/stock-restorations', (route) => {
    restored = true;
    return route.fulfill({ status: 201, json: { data: movement } });
  });
  await page.route('**/inventory/movements?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get('limit')).toBe('20');
    if (params.get('after') === historyCursor) return route.fulfill({ json: { data: [olderMovement], pagination } });
    return route.fulfill({ json: { data: restored ? [movement] : [], pagination: { nextCursor: historyCursor } } });
  });
  await page.route('**/inventory/items/stock-summary?*', (route) => route.fulfill({ json: {
    data: [{ ...item, ...stockBalance(itemId), available: restored ? 44 : 42, current: restored ? 50 : 48, missing: restored ? 1 : 3, total: 51 }], pagination
  } }));
  await page.route('**/inventory/balances?*', (route) => route.fulfill({ json: {
    data: [{ ...stockBalance(itemId), available: restored ? 44 : 42, missing: restored ? 1 : 3 }], pagination
  } }));

  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Stock management', exact: true }).click();
  await page.getByRole('button', { name: 'Update stock', exact: true }).click();
  const update = page.getByRole('dialog', { name: 'Update stock' });
  await update.getByRole('button', { name: 'Item Choose item' }).click();
  const search = update.getByRole('combobox', { name: 'Search by name or SKU' });
  await search.fill(item.sku);
  await expect(update.getByRole('option', { name: new RegExp(item.name) })).toBeVisible();
  await search.press('Enter');
  await update.getByRole('combobox', { name: 'Update type', exact: true }).selectOption('RESTORE');
  await update.getByRole('combobox', { name: 'Event', exact: true }).selectOption(eventId);
  await expect(update.getByText('3 still missing from this event.')).toBeVisible();
  const quantity = update.getByRole('spinbutton', { name: /Quantity/ });
  await expect(quantity).toHaveAttribute('max', '3');
  await quantity.fill('2');
  await update.getByLabel('Reason').fill(reason);
  await assertNoPageOverflow(page);
  const submission = page.waitForRequest('**/inventory/stock-restorations');
  await update.getByRole('button', { name: 'Restore stock', exact: true }).click();
  const request = await submission;
  expect(request.postDataJSON()).toEqual({ itemId, eventId, quantity: 2, reason });
  expect(request.headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
  await expect(page.getByRole('region', { name: /Notifications/ }).getByText(`2 restored from ${event.name}.`)).toBeVisible();
  const stockItem = page.getByRole('list', { name: 'Item stock' }).getByRole('button', { name: new RegExp(`^${item.name}`) });
  await expect(stockItem).toContainText('Missing 1');
  await stockItem.click();
  const historyEntry = page.getByRole('article').filter({ hasText: 'Missing stock restored' });
  await expect(historyEntry).toContainText(`Event: ${event.name}`);
  await expect(historyEntry).toContainText('+2');
  await expect(historyEntry).toContainText(reason);
  const historyPages = page.getByRole('navigation', { name: 'Stock history pagination' });
  await historyPages.getByRole('button', { name: 'Next page' }).click();
  await expect(historyPages.locator('[aria-current="page"]')).toHaveText('2');
  await expect(page.getByText('No change', { exact: true })).toBeVisible();
  await expect(historyEntry).toHaveCount(0);
  await expect(historyPages.getByRole('button', { name: 'Next page' })).toBeDisabled();
  await historyPages.getByRole('button', { name: 'First page' }).click();
  await expect(historyEntry).toBeVisible();
  await assertNoPageOverflow(page);
});

test('admin loads event items into an invoice draft and enters one total discount', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'ADMIN');
  await page.route('**/api/v1/events/manage?*', (route) => route.fulfill({
    json: eventPickerPage([event, ...newerEvents], new URL(route.request().url()).searchParams)
  }));
  const customerId = '64b000000000000000000009';
  const invoice = {
    id: '64b000000000000000000008', customerId, eventId, currency: 'INR', status: 'DRAFT',
    lines: [{ description: item.name, quantity: 100, linePriceMinor: 50000, discountRateBps: 0, lineSubtotalMinor: 50000, discountMinor: 0 }],
    subtotalMinor: 50000, discountMinor: 2500, invoiceDiscountRateBps: 500, taxRateBps: 1800, taxMinor: 8550, totalMinor: 56050,
    paidMinor: 0, creditedMinor: 0, dueMinor: 0, paymentStatus: 'NOT_PAYABLE', createdAt: '2026-11-30T12:00:00Z'
  };
  let saved = false;
  await page.route('**/customers?*', (route) => route.fulfill({ json: { data: [{ id: customerId, name: 'Riverside' }], pagination } }));
  await page.route('**/invoices?*', (route) => route.fulfill({ json: { data: saved ? [invoice] : [], pagination } }));
  await page.route(`**/invoices/${invoice.id}`, (route) => route.fulfill({ json: { data: invoice } }));
  await page.route('**/invoices', (route) => {
    saved = true;
    return route.fulfill({ status: 201, json: { data: invoice } });
  });
  await page.route('**/loaded-items?*', (route) => route.fulfill({ json: {
    data: [{ itemId, name: item.name, quantity: 100 }], pagination
  } }));

  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Customers & billing' }).click();
  const form = page.getByRole('group', { name: 'Invoice draft' });
  const create = page.getByRole('button', { name: 'Create invoice draft' });
  await expect(form).toHaveCount(0);
  await create.click();
  await form.getByRole('button', { name: 'Customer Choose a customer' }).click();
  await form.getByRole('combobox', { name: 'Search customers by name or email' }).fill('river');
  await form.getByRole('option', { name: 'Riverside', exact: true }).click();
  await form.getByRole('button', { name: 'Event (optional) No event' }).click();
  await expect(form.getByRole('option', { name: 'Newer event 50', exact: true })).toBeVisible();
  await expect(form.getByRole('option', { name: event.name, exact: true })).toHaveCount(0);
  await form.getByRole('combobox', { name: 'Search events', exact: true }).fill(event.name);
  await form.getByRole('option', { name: event.name, exact: true }).click();
  const load = form.getByRole('button', { name: 'Load event items' });
  await load.click();
  await expect(form.getByRole('textbox', { name: 'Description' })).toHaveValue(item.name);
  const quantity = form.getByRole('spinbutton', { name: 'Qty' });
  const price = form.getByRole('spinbutton', { name: 'Line price (INR)' });
  await expect(quantity).toHaveValue('100');
  await expect(price).toHaveValue('');
  await expect(load).toBeDisabled();
  await expect(form.getByLabel('Discount (%)', { exact: true })).toHaveCount(0);
  await price.fill('500');
  await form.getByRole('spinbutton', { name: 'Tax rate (%)' }).fill('18');
  const discount = form.getByRole('textbox', { name: 'Total discount (INR)' });
  const save = form.getByRole('button', { name: 'Save invoice draft' });
  await quantity.fill('1.5');
  await save.click();
  await expect(form.getByText('Line 1: enter a positive whole quantity.')).toBeVisible();
  await quantity.fill('100');
  await discount.fill('501');
  await save.click();
  await expect(form.getByText('The total discount cannot exceed the invoice subtotal.')).toBeVisible();
  await discount.fill('25');
  await expect(form.getByText('₹560.50')).toBeVisible();
  await quantity.fill('50');
  await expect(form.getByText('₹560.50')).toBeVisible();
  await quantity.fill('100');
  const percentage = form.getByRole('button', { name: 'Percentage (%)' });
  const percentageInput = form.getByRole('textbox', { name: 'Total discount (%)' });
  await percentage.click();
  await expect(percentageInput).toHaveValue('');
  await percentageInput.fill('101');
  await save.click();
  await expect(form.getByText('Enter a discount percentage from 0 to 100', { exact: false })).toBeVisible();
  await percentageInput.fill('5');
  await expect(form.getByText('₹25.00')).toBeVisible();
  await expect(form.getByText('₹560.50')).toBeVisible();
  await form.getByRole('button', { name: 'Amount (₹)' }).click();
  await expect(discount).toHaveValue('25');
  await percentage.click();
  await expect(percentageInput).toHaveValue('5');
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await assertNoPageOverflow(page);
  }
  const submission = page.waitForRequest('**/invoices');
  await save.click();
  expect((await submission).postDataJSON()).toEqual({
    customerId, eventId, taxRateBps: 1800, invoiceDiscountRateBps: 500,
    lines: [{ description: item.name, quantity: 100, linePriceMinor: 50000 }]
  });
  await expect(page.getByRole('region', { name: /Notifications/ }).getByText('Invoice draft saved.', { exact: false })).toBeVisible();
  await expect(form).toHaveCount(0);
  await page.getByRole('button', { name: 'Open draft for Riverside' }).click();
  await page.getByRole('button', { name: 'Edit draft' }).click();
  await expect(percentage).toHaveAttribute('aria-pressed', 'true');
  await expect(percentageInput).toHaveValue('5');
  await expect(price).toHaveValue('500.00');
  await expect(form.getByRole('textbox', { name: 'Description' })).toHaveValue(item.name);
  await expect(load).toBeDisabled();
});

test('admin adds a named missing item to an invoice draft for a closed event', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'ADMIN', { reconciled: true });
  await page.route('**/api/v1/events/manage?*', (route) => route.fulfill({ json: { data: [{ ...event, status: 'CLOSED' }], pagination: eventPagination } }));
  const customerId = '64b000000000000000000009';
  const description = `${item.name} (missing)`;
  const line = { description, quantity: 2, linePriceMinor: 3000, shortageSource: { itemId, locationId } };
  await page.route('**/customers?*', (route) => route.fulfill({ json: { data: [{ id: customerId, name: 'Riverside' }], pagination } }));
  await page.route('**/invoices?*', (route) => route.fulfill({ json: { data: [], pagination } }));
  await page.route('**/loaded-items?*', (route) => route.fulfill({ json: { data: [], pagination } }));
  await page.route('**/invoices', (route) => route.fulfill({ status: 201, json: { data: {
    id: 'missing-stock-invoice', customerId, eventId, currency: 'INR', status: 'DRAFT',
    lines: [{ ...line, lineSubtotalMinor: 3000, discountMinor: 0 }],
    subtotalMinor: 3000, discountMinor: 0, taxRateBps: 0, taxMinor: 0, totalMinor: 3000,
    paidMinor: 0, creditedMinor: 0, dueMinor: 0, paymentStatus: 'NOT_PAYABLE', createdAt: event.startsAt
  } } }));

  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Customers & billing' }).click();
  const form = page.getByRole('group', { name: 'Invoice draft' });
  await page.getByRole('button', { name: 'Create invoice draft' }).click();
  await form.getByRole('button', { name: 'Customer Choose a customer' }).click();
  await form.getByRole('option', { name: 'Riverside', exact: true }).click();
  await form.getByRole('button', { name: 'Event (optional) No event' }).click();
  await form.getByRole('option', { name: event.name, exact: true }).click();
  await expect(form.getByText(`${description} · Qty 2`)).toBeVisible();
  await form.getByRole('button', { name: 'Add charge line' }).click();
  await expect(form.getByRole('textbox', { name: 'Description' })).toHaveValue(description);
  await assertNoPageOverflow(page);
  await form.getByRole('spinbutton', { name: 'Line price (INR)' }).fill('30');
  const submission = page.waitForRequest('**/invoices');
  await form.getByRole('button', { name: 'Save invoice draft' }).click();
  expect((await submission).postDataJSON()).toMatchObject({ eventId, lines: [line] });
  await expect(page.getByRole('region', { name: /Notifications/ }).getByText('Invoice draft saved.', { exact: false })).toBeVisible();
});

test('admin searches country codes and saves a customer phone in international format', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'ADMIN');
  const customerId = '64b000000000000000000009';
  await page.route('**/customers?*', (route) => route.fulfill({ json: { data: [], pagination } }));
  await page.route('**/invoices?*', (route) => route.fulfill({ json: { data: [], pagination } }));
  await page.route('**/customers', (route) => route.fulfill({ status: 201, json: { data: { id: customerId, name: 'Riverside' } } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Customers & billing' }).click();

  await page.getByRole('tab', { name: 'Customers' }).click();
  const add = page.getByRole('button', { name: 'Add customer', exact: true });
  await expect(add).toHaveText('');
  await expect(add).toHaveAttribute('aria-expanded', 'false');
  await add.click();
  const form = page.locator('.customer-add-editor').locator('form');
  const defaultCode = page.getByRole('button', { name: 'Country code +91, India' });
  await defaultCode.click();
  const search = page.getByRole('searchbox', { name: 'Search countries or codes' });
  await expect(search).toBeFocused();
  await search.fill('no matching country');
  await expect(page.getByText('No countries match your search.')).toBeVisible();
  await search.press('Escape');
  await expect(defaultCode).toBeFocused();

  await defaultCode.click();
  await search.fill('UK');
  await expect(page.getByRole('button', { name: 'United Kingdom +44' })).toBeVisible();
  await search.fill('+44');
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await assertNoPageOverflow(page);
  }
  await page.getByRole('button', { name: 'United Kingdom +44' }).click();
  const phone = page.getByRole('textbox', { name: 'Phone', exact: true });
  await expect(phone).toBeFocused();
  await expect(page.getByRole('button', { name: 'Country code +44, United Kingdom' })).toBeVisible();
  const name = form.getByRole('textbox', { name: 'Name', exact: true });
  const email = form.getByRole('textbox', { name: 'Billing email', exact: true });
  await name.fill('    ');
  await email.fill('invalid-address');
  await phone.fill('+91 98765 43210');
  const save = form.getByRole('button', { name: 'Save customer', exact: true });
  await save.click();
  await expect(name).toBeFocused();
  await expect(name).toHaveAccessibleDescription('Enter the customer name.');
  await expect(email).toHaveAccessibleDescription('Enter a valid billing email.');
  await expect(phone).toHaveAccessibleDescription('Enter a phone number that matches the selected country code.');
  await name.fill('  Riverside  ');
  await email.fill('');
  await phone.clear();
  await save.click();
  await expect(phone).toHaveAccessibleDescription('Enter a phone number.');
  await phone.fill('020 7946 0958');
  const submission = page.waitForRequest('**/customers');
  await save.click();
  expect((await submission).postDataJSON()).toEqual({ name: 'Riverside', phone: '+442079460958' });
  await expect(page.getByText('Customer created.')).toBeVisible();
  await expect(add).toHaveAttribute('aria-expanded', 'false');
});

test('admin can edit draft-only customers and open a customer invoice list', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'ADMIN');
  const editable = { id: '64b000000000000000000009', name: 'Riverside', billingEmail: 'old@example.test', phone: '+442079460958', billingLocked: false };
  const locked = { id: '64b000000000000000000010', name: 'Garden Hall', billingLocked: true };
  const invoice = {
    id: '64b000000000000000000018', customerId: locked.id, currency: 'INR', status: 'ISSUED',
    invoiceNumber: 'INV-2026-018', lines: [{ description: item.name, quantity: 1, lineSubtotalMinor: 50000, discountMinor: 0 }],
    subtotalMinor: 50000, discountMinor: 0, taxRateBps: 0, taxMinor: 0, totalMinor: 50000,
    paidMinor: 50000, creditedMinor: 0, dueMinor: 0, paymentStatus: 'PAID', createdAt: event.startsAt
  };
  let savedProfile = editable;
  let updates = 0;
  await page.route('**/customers?*', (route) => route.fulfill({ json: { data: [savedProfile, locked], pagination } }));
  await page.route(`**/customers/${editable.id}`, (route) => {
    updates += 1;
    expect(route.request().method()).toBe('PUT');
    expect(route.request().postDataJSON()).toEqual({ name: 'Riverside Catering', phone: editable.phone });
    savedProfile = { ...editable, name: 'Riverside Catering', billingEmail: '' };
    return route.fulfill({ json: { data: savedProfile } });
  });
  await page.route('**/invoices?*', (route) => {
    const customerId = new URL(route.request().url()).searchParams.get('customerId');
    return route.fulfill({ json: { data: customerId === locked.id ? [invoice, { ...invoice, id: '64b000000000000000000019', invoiceNumber: 'INV-2026-019' }] : [], pagination } });
  });
  await page.route('**/invoices/*/payments?*', (route) => route.fulfill({ json: { data: [], pagination } }));
  await page.route('**/invoices/*/credit-notes?*', (route) => route.fulfill({ json: { data: [], pagination } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Customers & billing' }).click();
  const tabs = page.getByRole('tablist', { name: 'Customers and billing sections' });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (const name of ['Customers', 'Invoices']) {
    const tab = tabs.getByRole('tab', { name, exact: true });
    const animated = await tab.evaluate(async (button) => {
      if (!(button instanceof HTMLButtonElement)) return false;
      button.click();
      await new Promise(requestAnimationFrame);
      const panel = document.getElementById(button.getAttribute('aria-controls') ?? '');
      return panel?.getAnimations().some((animation) => animation.playState === 'running') ?? false;
    });
    expect(animated).toBe(true);
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('tab', { name: 'Customers' }).click();
  const customers = page.getByRole('list', { name: 'Customer list' });
  await expect(page.getByRole('tabpanel', { name: 'Customers' })).toHaveCSS('animation-name', 'none');
  await expect(customers.getByText('Billing locked')).toBeVisible();
  await expect(customers.getByRole('button', { name: 'Edit customer Garden Hall' })).toHaveCount(0);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await assertNoPageOverflow(page);
    if (width === 390 || width === 1440) await customers.screenshot({ path: testInfo.outputPath(`customers-${width}.png`) });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await customers.getByRole('button', { name: 'Edit customer Riverside' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit customer' });
  await expect(editor.getByRole('button', { name: 'Country code +44, United Kingdom' })).toBeVisible();
  await editor.getByLabel('Name', { exact: true }).fill('   ');
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await expect(editor.getByLabel('Name', { exact: true })).toHaveAccessibleDescription('Enter the customer name.');
  const editPhone = editor.getByLabel('Phone', { exact: true });
  await editPhone.clear();
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await expect(editPhone).toHaveAccessibleDescription('Enter a phone number.');
  expect(updates).toBe(0);
  await editPhone.fill(editable.phone);
  await editor.getByLabel('Name', { exact: true }).fill('  Riverside Catering  ');
  await editor.getByLabel('Billing email').fill('');
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await expect(editor).toHaveCount(0);
  await expect(customers.getByRole('button', { name: 'View invoices for Riverside Catering' })).toBeVisible();
  expect(updates).toBe(1);
  const register = page.getByRole('region', { name: 'Invoices and payments' });
  await customers.getByRole('button', { name: 'View invoices for Riverside Catering' }).click();
  await expect(register.getByText('This customer has no invoices yet.')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Invoices' })).toHaveAttribute('aria-selected', 'true');
  const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText('Riverside Catering');
  await assertNoPageOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('customer-empty-invoices-390.png') });
  await register.getByRole('button', { name: 'Start a draft' }).click();
  await expect(page.getByRole('group', { name: 'Invoice draft' }).getByRole('button', { name: 'Customer Riverside Catering' })).toBeVisible();
  await assertNoPageOverflow(page);
  await breadcrumb.getByRole('button', { name: 'Back to customers' }).click();
  await customers.getByRole('button', { name: 'View invoices for Garden Hall' }).click();
  await expect(register.getByRole('heading', { name: 'Invoices and payments' })).toBeFocused();
  await register.getByRole('button', { name: 'Filters 1 active' }).click();
  await expect(register.getByRole('button', { name: 'Customer Garden Hall' })).toBeVisible();
  await expect(register.getByRole('button', { name: /^Open invoice INV-/ })).toHaveCount(2);
  await assertNoPageOverflow(page);
});

test('admin shares an issued invoice through WhatsApp', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'ADMIN');
  const customerId = '64b000000000000000000009';
  const invoice = {
    id: '64b000000000000000000008', customerId, currency: 'INR', status: 'ISSUED', invoiceNumber: 'INV-2026-001',
    lines: [{ description: item.name, quantity: 100, lineSubtotalMinor: 50000, discountMinor: 0 }],
    subtotalMinor: 50000, discountMinor: 0, taxRateBps: 0, taxMinor: 0, totalMinor: 50000,
    paidMinor: 0, creditedMinor: 0, dueMinor: 50000, paymentStatus: 'UNPAID', createdAt: event.startsAt, issuedAt: event.startsAt
  };
  let issued = false;
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'canShare', { value: ({ files }: ShareData) => files?.[0]?.type === 'application/pdf' });
    Object.defineProperty(navigator, 'share', { value: async ({ files }: ShareData) => {
      const file = files?.[0];
      if (!file || !await file.slice(0, 8).text().then((header) => header.startsWith('%PDF'))) throw new Error('Expected an invoice PDF');
      document.documentElement.dataset.sharedInvoice = file.name;
    } });
  });
  await page.route('**/customers?*', (route) => route.fulfill({ json: { data: [{ id: customerId, name: 'Riverside', phone: '98765 43210' }], pagination } }));
  await page.route('**/invoices?*', (route) => route.fulfill({ json: { data: [issued ? invoice : {
    ...invoice, status: 'DRAFT', paymentStatus: 'NOT_PAYABLE'
  }], pagination } }));
  await page.route(`**/invoices/${invoice.id}`, (route) => route.fulfill({ json: { data: issued ? invoice : {
    ...invoice, status: 'DRAFT', paymentStatus: 'NOT_PAYABLE'
  } } }));
  await page.route('**/invoices/*/issue', (route) => {
    issued = true;
    return route.fulfill({ status: 201, json: { data: invoice } });
  });
  await page.route('**/invoices/*/payments?*', (route) => route.fulfill({ json: { data: [], pagination } }));
  await page.route('**/invoices/*/credit-notes?*', (route) => route.fulfill({ json: { data: [], pagination } }));
  await page.context().route('https://wa.me/**', (route) => route.fulfill({ body: 'WhatsApp test fixture' }));

  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Customers & billing' }).click();
  await page.getByRole('button', { name: 'Open draft for Riverside' }).click();
  const share = page.getByRole('button', { name: 'Share on WhatsApp' });
  await expect(share).toHaveCount(0);
  await page.getByRole('button', { name: 'Issue invoice' }).click();
  await page.getByText('Invoice documents', { exact: true }).click();
  await page.getByRole('button', { name: 'Preview invoice' }).click();
  const preview = page.getByRole('dialog', { name: 'Invoice preview' });
  await expect(preview.getByText('Paid', { exact: true })).toHaveCount(0);
  await expect(preview.getByText('Amount waived', { exact: true })).toHaveCount(0);
  await expect(preview.getByText('Balance due', { exact: true })).toHaveCount(1);
  await preview.getByRole('button', { name: 'Close', exact: true }).click();
  await share.click();
  const dialog = page.getByRole('dialog', { name: 'Share invoice on WhatsApp' });
  const number = dialog.getByRole('textbox', { name: 'Customer WhatsApp number' });
  await expect(number).toHaveValue('+919876543210');
  await number.fill('123');
  await expect(dialog.getByRole('button', { name: 'Open WhatsApp and download PDF' })).toBeDisabled();
  await number.fill('+91 (98765) 43210');
  const chat = dialog.getByRole('link', { name: 'Open WhatsApp and download PDF' });
  const url = new URL((await chat.getAttribute('href')) ?? '');
  expect(url.origin + url.pathname).toBe('https://wa.me/919876543210');
  expect(url.searchParams.get('text')).toContain(invoice.invoiceNumber);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await assertNoPageOverflow(page);
    await expect(chat).toBeInViewport();
  }
  const [download, popup] = await Promise.all([
    page.waitForEvent('download'), page.waitForEvent('popup'), chat.click()
  ]);
  expect(download.suggestedFilename()).toBe('INV-2026-001.pdf');
  await expect(popup.getByText('WhatsApp test fixture')).toBeVisible();
  await popup.close();

  await dialog.getByRole('button', { name: 'Share PDF', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-shared-invoice', 'INV-2026-001.pdf');
  await expect(dialog).toHaveCount(0);
});

test('billing pages customers and invoices within the current search and filters', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'ADMIN');
  const firstCustomer = { id: '64b000000000000000000028', name: 'Riverside', phone: '+919876543210' };
  const nextCustomer = { id: '64b000000000000000000029', name: 'Garden Banquets', phone: '+919876543211' };
  const firstInvoice = {
    id: '64b000000000000000000030', customerId: firstCustomer.id, currency: 'INR', status: 'ISSUED', invoiceNumber: 'INV-2026-030',
    lines: [{ description: item.name, quantity: 1, lineSubtotalMinor: 50000, discountMinor: 0 }],
    subtotalMinor: 50000, discountMinor: 0, taxRateBps: 0, taxMinor: 0, totalMinor: 50000,
    paidMinor: 0, creditedMinor: 0, dueMinor: 50000, paymentStatus: 'UNPAID', createdAt: event.startsAt
  };
  const nextInvoice = { ...firstInvoice, id: '64b000000000000000000031', invoiceNumber: 'INV-2026-031' };
  const pendingRequests: string[] = [];
  await page.route('**/customers?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.has('search')) {
      expect(params.get('search')).toBe('Garden');
      expect(params.has('after')).toBe(false);
      return route.fulfill({ json: { data: [nextCustomer], pagination } });
    }
    if (params.get('after') === firstCustomer.id) return route.fulfill({ json: { data: [nextCustomer], pagination } });
    return route.fulfill({ json: { data: [firstCustomer], pagination: { nextCursor: firstCustomer.id } } });
  });
  await page.route('**/invoices?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('balance') === 'PENDING') pendingRequests.push(params.get('after') ?? 'first');
    if (params.get('after') === firstInvoice.id) return route.fulfill({ json: { data: [nextInvoice], pagination } });
    return route.fulfill({ json: { data: [firstInvoice], pagination: { nextCursor: firstInvoice.id } } });
  });
  await page.route(`**/invoices/${nextInvoice.id}`, (route) => route.fulfill({ json: { data: nextInvoice } }));
  await page.route('**/invoices/*/payments?*', (route) => route.fulfill({ json: { data: [], pagination } }));
  await page.route('**/invoices/*/credit-notes?*', (route) => route.fulfill({ json: { data: [], pagination } }));

  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Customers & billing' }).click();
  const invoices = page.getByRole('navigation', { name: 'Invoices pagination' });
  const next = invoices.getByRole('button', { name: 'Next page' });
  await next.click();
  await expect(invoices.locator('[aria-current="page"]')).toHaveText('2');
  await expect(next).toBeDisabled();
  await expect(page.getByRole('button', { name: `Open invoice ${firstInvoice.invoiceNumber}` })).toHaveCount(0);
  await page.getByRole('button', { name: `Open invoice ${nextInvoice.invoiceNumber}` }).click();
  await page.getByRole('button', { name: 'Back to invoices' }).click();
  await expect(invoices.locator('[aria-current="page"]')).toHaveText('2');
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await page.getByRole('combobox', { name: 'Balance' }).selectOption('PENDING');
  await expect(invoices.locator('[aria-current="page"]')).toHaveText('1');
  await next.click();
  await expect(invoices.locator('[aria-current="page"]')).toHaveText('2');
  expect(pendingRequests).toEqual(['first', firstInvoice.id]);
  await invoices.getByRole('button', { name: 'Previous page' }).click();
  await expect(invoices.locator('[aria-current="page"]')).toHaveText('1');

  await page.getByRole('tab', { name: 'Customers' }).click();
  const customers = page.getByRole('navigation', { name: 'Customers pagination' });
  await customers.getByRole('button', { name: 'Next page' }).click();
  await expect(customers.locator('[aria-current="page"]')).toHaveText('2');
  await expect(page.getByRole('button', { name: 'View invoices for Garden Banquets' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'View invoices for Riverside', exact: true })).toHaveCount(0);
  await customers.getByRole('button', { name: 'First page' }).click();
  await expect(customers.locator('[aria-current="page"]')).toHaveText('1');
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await assertNoPageOverflow(page);
    if (width === 390 || width === 1440) await page.screenshot({ path: testInfo.outputPath(`billing-pagination-${width}.png`) });
  }
  await page.getByRole('searchbox', { name: 'Search customers' }).fill('Garden');
  await expect(page.getByRole('button', { name: 'View invoices for Garden Banquets' })).toBeVisible();
  await expect(customers).toHaveCount(0);
});

test.describe('mobile invoice taps', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('selecting a filter or invoice never downloads the PDF', async ({ page }, testInfo) => {
    await mockWorkspace(page, 'ADMIN');
    const customer = { id: '64b000000000000000000009', name: 'Riverside Catering', billingAddress: 'Riverside Banquet Hall, Bengaluru',
      billingEmail: 'accounts@example.test', phone: '+919876543210' };
    const invoice = {
      id: '64b000000000000000000008', customerId: customer.id, eventId, currency: 'INR', status: 'ISSUED',
      invoiceNumber: 'INV-2026-010', lines: [
        { description: 'Dinner plate hire', quantity: 100, lineSubtotalMinor: 500000, discountMinor: 0 },
        { description: 'Glass jug hire', quantity: 25, lineSubtotalMinor: 125000, discountMinor: 0 },
        { description: 'Delivery and collection', quantity: 1, lineSubtotalMinor: 75000, discountMinor: 0 }
      ],
      subtotalMinor: 700000, discountMinor: 0, taxRateBps: 0, taxMinor: 0, totalMinor: 700000,
      paidMinor: 200000, creditedMinor: 50000, dueMinor: 450000, paymentStatus: 'PARTIALLY_PAID', createdAt: event.startsAt
    };
    await page.addInitScript(() => { window.print = () => { document.documentElement.dataset.invoicePrintReady = 'true'; }; });
    await page.route('**/customers?*', (route) => route.fulfill({ json: { data: [customer], pagination } }));
    await page.route('**/invoices?*', (route) => route.fulfill({ json: { data: [invoice], pagination } }));
    await page.route(`**/invoices/${invoice.id}`, (route) => route.fulfill({ json: { data: invoice } }));
    await page.route('**/invoices/*/payments?*', (route) => route.fulfill({ json: { data: [], pagination } }));
    await page.route('**/invoices/*/credit-notes?*', (route) => route.fulfill({ json: { data: [], pagination } }));
    const downloads: string[] = [];
    page.on('download', (download) => downloads.push(download.suggestedFilename()));
    await page.goto('/');
    await page.getByRole('button', { name: 'Open navigation' }).tap();
    await page.getByRole('button', { name: 'Customers & billing' }).tap();
    const filters = page.getByRole('button', { name: /^Filters/ });
    const customerFilter = page.getByRole('button', { name: 'Customer All customers' });
    await expect(filters).toHaveAttribute('aria-expanded', 'false');
    await expect(customerFilter).toBeHidden();
    await page.setViewportSize({ width: 1440, height: 844 });
    await expect(filters).toBeHidden();
    await expect(customerFilter).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expectDisclosureMotion(filters, true);
    await expect(customerFilter).toBeVisible();
    await assertNoPageOverflow(page);
    await page.screenshot({ path: testInfo.outputPath('mobile-invoice-filters.png') });
    await expectDisclosureMotion(filters, false);
    await expect(customerFilter).toBeHidden();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.locator('div.billing-filters > .allocation-editor-content')).toHaveCSS('transition-duration', '0s');
    await filters.tap();
    await page.getByRole('button', { name: 'Customer All customers' }).tap();
    await page.getByRole('option', { name: new RegExp(`^${customer.name}`) }).tap();
    await expect(filters).toHaveAccessibleName('Filters 1 active');
    await page.getByRole('button', { name: `Open invoice ${invoice.invoiceNumber}` }).tap();
    const detail = page.getByRole('region', { name: `Invoice ${invoice.invoiceNumber}` });
    await expect(detail.getByRole('heading', { name: customer.name })).toBeVisible();
    const save = detail.getByRole('button', { name: 'Save to PDF', exact: true });
    await expect(save).toBeHidden();
    expect(downloads).toEqual([]);
    await detail.getByText('Invoice documents', { exact: true }).tap();
    await expect(save).toBeVisible();
    await detail.getByRole('button', { name: 'Preview invoice' }).tap();
    const preview = page.getByRole('dialog', { name: 'Invoice preview' });
    await expect(preview.getByText('Paid', { exact: true })).toHaveCount(1);
    await expect(preview.getByText('Amount waived', { exact: true })).toHaveCount(1);
    const previewPage = preview.getByRole('img', { name: `Invoice ${invoice.invoiceNumber}, page 1 of 1` });
    const previewClose = preview.getByRole('button', { name: 'Close', exact: true });
    const source = await previewPage.getAttribute('src');
    if (!source?.startsWith('data:image/jpeg;base64,')) throw new Error('Invoice preview has no rendered page.');
    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      await assertNoPageOverflow(page);
      if (width === 390 || width === 1440) {
        const outer = await preview.boundingBox();
        const close = await previewClose.boundingBox();
        expect((close?.x ?? 0) + (close?.width ?? 0)).toBeGreaterThan((outer?.x ?? 0) + (outer?.width ?? Infinity) - 32);
        await preview.screenshot({ path: testInfo.outputPath(`invoice-preview-${width}.png`) });
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await previewClose.tap();
    await detail.getByRole('button', { name: 'Print', exact: true }).tap();
    await expect(page.locator('html')).toHaveAttribute('data-invoice-print-ready', 'true');
    expect(await page.locator('.invoice-print-sheet img').getAttribute('src') === source).toBe(true);
    const printed = await page.pdf({ preferCSSPageSize: true });
    expect(printed.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(1);
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    expect(downloads).toEqual([]);
    const [file] = await Promise.all([page.waitForEvent('download'), save.tap()]);
    expect(file.suggestedFilename()).toBe('INV-2026-010.pdf');
    const filePath = await file.path();
    expect((await readFile(filePath)).includes(Buffer.from(source.split(',')[1] ?? '', 'base64'))).toBe(true);
    expect(downloads).toEqual(['INV-2026-010.pdf']);
  });
});

test('admin confirms a balance waiver and sees waiver history in Billing and Events', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'ADMIN');
  const customerId = '64b000000000000000000009';
  const invoice = {
    id: '64b000000000000000000008', eventId, customerId, currency: 'INR', status: 'ISSUED',
    invoiceNumber: 'INV-2026-001', lines: [{ description: item.name, quantity: 1, lineSubtotalMinor: 50000, discountMinor: 0 }],
    subtotalMinor: 50000, discountMinor: 0, taxRateBps: 0, taxMinor: 0, totalMinor: 50000,
    paidMinor: 10000, creditedMinor: 5000, dueMinor: 35000, paymentStatus: 'PARTIALLY_PAID', createdAt: event.startsAt
  };
  const firstNote = { id: 'note-1', invoiceId: invoice.id, creditNoteNumber: 'CN-2026-000001', amountMinor: 5000,
    reason: 'Original goodwill adjustment', recordedByClerkUserId: 'layout-user', createdAt: event.startsAt };
  const notes = [firstNote];
  let attempts = 0;
  await page.route('**/customers?*', (route) => route.fulfill({ json: { data: [{ id: customerId, name: 'Riverside' }], pagination } }));
  await page.route('**/invoices?*', (route) => route.fulfill({ json: { data: [invoice], pagination } }));
  await page.route(`**/invoices/${invoice.id}`, (route) => route.fulfill({ json: { data: invoice } }));
  await page.route('**/invoices/*/payments?*', (route) => route.fulfill({ json: { data: [], pagination } }));
  await page.route('**/invoices/*/credit-notes**', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { data: notes, pagination } });
    attempts += 1;
    expect(route.request().headers()['idempotency-key']).toBeTruthy();
    expect(route.request().postDataJSON()).toEqual({ amountMinor: 35000, reason: 'Approved final waiver' });
    const note = { ...firstNote, id: 'note-2', creditNoteNumber: 'CN-2026-000002', amountMinor: 35000, reason: 'Approved final waiver' };
    notes.push(note);
    Object.assign(invoice, { creditedMinor: 40000, dueMinor: 0, paymentStatus: 'CREDITED' });
    return route.fulfill({ status: 201, json: { data: note, invoice } });
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Customers & billing' }).click();
  await page.getByRole('button', { name: `Open invoice ${invoice.invoiceNumber}` }).click();
  await expect(page.getByText(/₹50.00 waived · Original goodwill adjustment/)).toBeVisible();
  await page.getByText('Balance waiver', { exact: true }).click();
  await page.getByRole('spinbutton', { name: 'Amount to waive (INR)' }).fill('350');
  const review = page.getByRole('button', { name: 'Review waiver' });
  await page.getByRole('textbox', { name: 'Waiver reason' }).fill('   ');
  await review.click();
  await expect(page.getByText('Enter a reason for waiving this amount.')).toBeVisible();
  await page.getByRole('textbox', { name: 'Waiver reason' }).fill('Approved final waiver');
  await review.click();
  const confirmation = page.getByRole('dialog', { name: 'Waive invoice balance?' });
  await expect(confirmation.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await confirmation.press('Escape');
  await expect(confirmation).toHaveCount(0);
  await expect(review).toBeFocused();
  expect(attempts).toBe(0);
  await review.click();
  const close = confirmation.getByRole('button', { name: 'Close', exact: true });
  await expect(close).toHaveText('');
  await expect(close).toHaveCSS('border-top-width', '0px');
  await close.click();
  await expect(confirmation).toHaveCount(0);
  await expect(review).toBeFocused();
  expect(attempts).toBe(0);
  await review.click();
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await assertNoPageOverflow(page);
    await expect(confirmation.getByRole('button', { name: 'Waive balance' })).toBeInViewport();
    if (width === 390 || width === 1440) await page.screenshot({ path: testInfo.outputPath(`waiver-confirmation-${width}.png`) });
  }
  await confirmation.getByRole('button', { name: 'Waive balance' }).click();
  await expect(page.getByText('Settled · Due ₹0.00')).toBeVisible();
  await expect(page.getByText('Waived ₹400.00', { exact: true })).toBeVisible();
  await expect(page.getByText(/₹350.00 waived · Approved final waiver/)).toBeVisible();
  await expect(review).toHaveCount(0);
  expect(attempts).toBe(1);

  await page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('button', { name: 'Events', exact: true }).click();
  await page.locator('article').filter({ has: page.getByRole('heading', { name: event.name }) })
    .getByRole('button', { name: event.name, exact: true }).click();
  await page.getByRole('tab', { name: 'Invoices', exact: true }).click();
  const eventInvoice = page.locator('.event-invoice-card').first();
  for (const label of ['Print', 'Save to PDF', 'Share on WhatsApp']) {
    await expect(eventInvoice.getByRole('button', { name: label, exact: true })).toHaveText('');
  }
  await expect(eventInvoice.getByText(/\d+ lines? ·/)).toHaveCount(0);
  await expect(page.getByText('Waived ₹400.00', { exact: true })).toBeVisible();
  await expect(page.getByText(/₹350.00 waived · Approved final waiver/)).toBeVisible();
});

for (const width of widths) {
  test(`admin can remove a driver only from an upcoming event at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 880 });
    await mockWorkspace(page, 'ADMIN');
    const driver = { clerkUserId: 'user_remove', displayName: 'Dev Rao', emailAddress: 'dev@example.test' };
    const otherDriver = { clerkUserId: 'user_keep', displayName: 'Noor Shah', emailAddress: null };
    const assigned = { ...upcomingEvent, assignedDriverClerkUserIds: [driver.clerkUserId, otherDriver.clerkUserId] };
    let removalRequests = 0;
    let assignmentRequests = 0;
    await page.route('**/api/v1/drivers', (route) => route.fulfill({ json: { data: [driver, otherDriver] } }));
    await page.route('**/api/v1/events/manage?*', (route) => route.fulfill({ json: { data: [assigned, event], pagination: eventPagination } }));
    await page.route(`**/api/v1/events/${assigned.id}/drivers/${driver.clerkUserId}`, async (route) => {
      expect(route.request().method()).toBe('DELETE');
      removalRequests += 1;
      assigned.assignedDriverClerkUserIds = [otherDriver.clerkUserId];
      await route.fulfill({ json: { data: assigned } });
    });
    await page.route(`**/api/v1/events/${assigned.id}/drivers`, async (route) => {
      expect(route.request().method()).toBe('POST');
      expect(route.request().postDataJSON()).toEqual({ clerkUserId: driver.clerkUserId });
      assignmentRequests += 1;
      if (width === 390 && assignmentRequests === 1) {
        await route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Try assigning again.', requestId: 'test' } } });
        return;
      }
      assigned.assignedDriverClerkUserIds.push(driver.clerkUserId);
      await route.fulfill({ status: 204 });
    });
    await page.goto('/');
    if (width < 1024) await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('button', { name: 'Events', exact: true }).click();
    const card = (name: string) => page.locator('article').filter({ has: page.getByRole('heading', { name, exact: true }) });
    const driversTab = page.getByRole('tablist', { name: 'Event details sections' }).getByRole('tab', { name: 'Drivers', exact: true });
    await card(assigned.name).getByRole('button', { name: assigned.name, exact: true }).click();
    await driversTab.click();

    const remove = page.getByRole('button', { name: 'Remove Dev Rao', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Remove this driver?' });
    await remove.click();
    await expect(dialog).toContainText('Dev Rao will lose access to this event.');
    await assertNoPageOverflow(page);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(removalRequests).toBe(0);
    await remove.click();
    await dialog.getByRole('button', { name: 'Remove driver' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('region', { name: /Notifications/ }).getByText('Driver removed.')).toBeVisible();
    await expect(remove).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Remove Noor Shah' })).toBeVisible();
    expect(removalRequests).toBe(1);

    await page.getByRole('button', { name: 'All events' }).click();
    const assignedCard = card(assigned.name);
    await expect(assignedCard.getByText('Drivers: Noor Shah', { exact: true })).toBeVisible();
    const showAssignment = assignedCard.getByRole('button', { name: `Assign driver for ${assigned.name}` });
    if (width === 1440) {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      const assignmentToggle = assignedCard.getByRole('button', { name: /^(Assign driver|Hide driver assignment) for / });
      await expectDisclosureMotion(assignmentToggle, true);
      await expectDisclosureMotion(assignmentToggle, false);
      await expect(assignedCard.getByRole('button', { name: /^Driver / })).toHaveCount(0);
      await page.emulateMedia({ reducedMotion: 'reduce' });
    }
    await showAssignment.click();
    const picker = assignedCard.getByRole('button', { name: /^Driver / });
    await picker.click();
    const options = assignedCard.getByRole('listbox', { name: 'Available drivers' });
    await expect(options.getByRole('option')).toHaveCount(1);
    await assignedCard.getByRole('combobox', { name: 'Search by name or email' }).fill(driver.emailAddress);
    await assertNoPageOverflow(page);
    if (width === 390 || width === 1440) {
      await page.screenshot({ path: testInfo.outputPath(`events-driver-picker-${width}.png`),
        style: '[data-sonner-toaster] { visibility: hidden; }' });
    }
    await options.getByRole('option', { name: /Dev Rao/ }).click();
    expect(assignmentRequests).toBe(0);
    const confirm = assignedCard.getByRole('button', { name: 'Assign driver', exact: true });
    await confirm.click();
    if (width === 390) {
      await expect(assignedCard.getByRole('alert')).toHaveText('Try assigning again.');
      await expect(picker).toHaveAccessibleName('Driver Dev Rao');
      await confirm.click();
    }
    await expect(assignedCard.locator('.managed-event-metadata')).toContainText('Drivers: Noor Shah, Dev Rao');
    expect(assignmentRequests).toBe(width === 390 ? 2 : 1);
    await card(event.name).getByRole('button', { name: event.name, exact: true }).click();
    await driversTab.click();
    await expect(page.getByText('Assigned', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(0);
  });
}

for (const width of widths) {
  test(`admin can activate an event after assigning its first driver at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 880 });
    await mockWorkspace(page, 'ADMIN');
    const driver = { clerkUserId: 'user_driver', displayName: 'Dev Rao', emailAddress: 'dev@example.test' };
    const otherDriver = { clerkUserId: 'user_other', displayName: 'Noor Shah', emailAddress: 'noor@example.test' };
    const scheduledEvent: typeof upcomingEvent = { ...upcomingEvent, assignedDriverClerkUserIds: [] };
    await page.route('**/api/v1/drivers', (route) => route.fulfill({ json: { data: [driver, otherDriver] } }));
    await page.route('**/api/v1/events/manage?*', (route) => route.fulfill({ json: { data: [scheduledEvent], pagination: eventPagination } }));
    await page.route(`**/api/v1/inventory/events/${scheduledEvent.id}/outstanding`, (route) => route.fulfill({ json: { data: [] } }));
    await page.route(`**/api/v1/events/${scheduledEvent.id}/drivers`, async (route) => {
      expect(route.request().method()).toBe('POST');
      expect(route.request().postDataJSON()).toEqual({ clerkUserId: driver.clerkUserId });
      scheduledEvent.assignedDriverClerkUserIds = [driver.clerkUserId];
      await route.fulfill({ status: 204 });
    });
    await page.route(`**/api/v1/events/${scheduledEvent.id}/drivers/${driver.clerkUserId}`, async (route) => {
      expect(route.request().method()).toBe('DELETE');
      scheduledEvent.assignedDriverClerkUserIds = [];
      await route.fulfill({ json: { data: scheduledEvent } });
    });
    await page.route(`**/api/v1/events/${scheduledEvent.id}`, async (route) => {
      expect(route.request().method()).toBe('PATCH');
      expect(route.request().postDataJSON()).toMatchObject({ status: 'ACTIVE' });
      expect(scheduledEvent.assignedDriverClerkUserIds).toEqual([driver.clerkUserId]);
      scheduledEvent.status = 'ACTIVE';
      await route.fulfill({ json: { data: scheduledEvent } });
    });
    await page.goto('/');
    if (width < 1024) await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('button', { name: 'Events', exact: true }).click();
    await page.getByRole('button', { name: scheduledEvent.name, exact: true }).click();
    const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
    await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText(scheduledEvent.name);
    const sections = page.getByRole('tablist', { name: 'Event details sections' });
    const overview = sections.getByRole('tab', { name: 'Overview', exact: true });
    const header = page.locator('.event-detail-hero');
    expect((await breadcrumb.boundingBox())?.x).toBe((await header.boundingBox())?.x);
    const activate = page.getByRole('button', { name: 'Make active' });
    await expect(sections).toHaveCSS('scrollbar-width', 'none');
    const guidance = page.getByText('Assign at least one driver in the Drivers tab to make this event active.');
    await expect(activate).toBeDisabled();
    await expect(guidance).toBeVisible();
    await assertNoPageOverflow(page);

    if (width <= 600) {
      const editBounds = await header.getByRole('button', { name: 'Edit event', exact: true }).boundingBox();
      const detailsBounds = await header.locator('.event-detail-meta').boundingBox();
      const actionBounds = await activate.boundingBox();
      if (!editBounds || !detailsBounds || !actionBounds) throw new Error('Event actions or details are missing.');
      expect(editBounds.y + editBounds.height).toBeLessThan(detailsBounds.y);
      expect(actionBounds.y).toBeGreaterThan(detailsBounds.y + detailsBounds.height);
      expect(actionBounds.width).toBeCloseTo(detailsBounds.width, 0);
    }
    if (width === 390 || width === 1440) {
      const empty = page.getByRole('tabpanel', { name: 'Overview' }).locator('.data-empty-centered');
      await expect(empty).toContainText('No items have been recorded for this event yet.');
      await expect(empty).toHaveCSS('text-align', 'center');
      await overview.focus();
      await overview.press('ArrowRight');
      const allocation = sections.getByRole('tab', { name: 'Stock allocation' });
      await expect(allocation).toBeFocused();
      await expect(allocation).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('tabpanel', { name: 'Stock allocation' })).toBeVisible();
      if (width === 390) {
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await expect(sections).toHaveCSS('scroll-behavior', 'smooth');
        const positions = await sections.evaluate(async (strip) => {
          const samples = [strip.scrollLeft];
          document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
          for (let frame = 0; frame < 32; frame += 1) {
            await new Promise(requestAnimationFrame);
            samples.push(strip.scrollLeft);
          }
          return samples;
        });
        const first = positions[0] ?? 0;
        const last = positions.at(-1) ?? 0;
        expect(positions.some((position) => position > first && position < last)).toBe(true);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await expect(sections).toHaveCSS('scroll-behavior', 'auto');
      } else {
        await allocation.press('End');
      }
      await expect(sections.getByRole('tab', { name: 'Reconciliation' })).toBeFocused();
      if (width === 390) expect(await sections.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
      await sections.getByRole('tab', { name: 'Reconciliation' }).press('Home');
      await expect(overview).toBeFocused();
    }
    await sections.getByRole('tab', { name: 'Drivers', exact: true }).click();
    const picker = page.getByRole('button', { name: /^Driver / });
    const searchDrivers = page.getByRole('combobox', { name: 'Search by name or email' });
    const options = page.getByRole('listbox', { name: 'Available drivers' });
    const confirmAssignment = page.getByRole('button', { name: 'Assign driver', exact: true });
    if (width === 390 || width === 1440) {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await expectDisclosureMotion(picker, true);
      await expectDisclosureMotion(picker, false);
      await expect(searchDrivers).toHaveCount(0);
      await page.emulateMedia({ reducedMotion: 'reduce' });
    }
    const assign = async () => {
      await expect(confirmAssignment).toBeDisabled();
      await picker.click();
      await expect(searchDrivers).toBeFocused();
      await searchDrivers.fill('no-such-driver');
      await expect(page.getByText('No drivers match your search.')).toBeVisible();
      await searchDrivers.press('Enter');
      await expect(confirmAssignment).toBeDisabled();
      await searchDrivers.fill('DEV@EXAMPLE');
      await expect(options.getByRole('option')).toHaveCount(1);
      await expect(options.getByRole('option')).toContainText(driver.emailAddress);
      await assertNoPageOverflow(page);
      if (width === 390) {
        const resultBounds = await options.boundingBox();
        const navigationBounds = await page.getByRole('navigation', { name: 'Quick navigation' }).boundingBox();
        if (!resultBounds || !navigationBounds) throw new Error('Driver search or mobile navigation is missing.');
        expect(resultBounds.y + resultBounds.height).toBeLessThan(navigationBounds.y);
      }
      if (width === 390 || width === 1440) {
        await options.screenshot({ path: testInfo.outputPath(`driver-picker-${width}.png`) });
      }
      await searchDrivers.press('ArrowDown');
      await searchDrivers.press('Enter');
      await expect(picker).toBeFocused();
      await expect(picker).toHaveAccessibleName('Driver Dev Rao');
      await expect(activate).toBeDisabled();
      await confirmAssignment.click();
    };
    await assign();
    await expect(activate).toBeEnabled();
    const assignmentForm = page.locator('.driver-assign-form');
    const assignedDrivers = page.locator('.event-driver-list');
    await expect(assignedDrivers).toContainText(driver.displayName);
    const formBounds = await assignmentForm.boundingBox();
    const listBounds = await assignedDrivers.boundingBox();
    if (!formBounds || !listBounds) throw new Error('Driver assignment or assigned-driver list is missing.');
    expect(formBounds.y + formBounds.height).toBeLessThan(listBounds.y);
    if (width === 390 || width === 1440) {
      await page.getByRole('tabpanel', { name: 'Drivers' }).screenshot({ path: testInfo.outputPath(`assigned-drivers-${width}.png`) });
    }
    await picker.click();
    await expect(options.getByRole('option')).toHaveCount(1);
    await expect(options.getByRole('option')).toContainText(otherDriver.displayName);
    await searchDrivers.press('Escape');
    await expect(picker).toBeFocused();
    await page.getByRole('button', { name: 'Remove Dev Rao' }).click();
    const dialog = page.getByRole('dialog', { name: 'Remove this driver?' });
    await dialog.getByRole('button', { name: 'Remove driver' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(activate).toBeDisabled();
    await assign();
    await expect(activate).toBeEnabled();
    await expect(guidance).toHaveCount(0);
    if (width === 390 || width === 1440) {
      await overview.click();
      await expect(page.getByRole('status').filter({ hasText: 'Loading event stock' })).toHaveCount(0);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: testInfo.outputPath(`event-details-${width}.png`), style: '[data-sonner-toaster] { visibility: hidden; }' });
      await activate.focus();
      await expect(page.getByRole('tooltip')).toHaveText('Make this event active');
    }
    await activate.click();
    await expect(page.locator('.event-detail-hero').getByText('Active', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit event', exact: true })).toBeDisabled();
  });
}

test('closed events lock edit, delete, and allocation controls while keeping invoices available', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, 'ADMIN');
  const closed = { ...upcomingEvent, status: 'CLOSED' };
  await page.route('**/api/v1/events/manage?*', (route) => route.fulfill({ json: { data: [event, closed], pagination: eventPagination } }));
  await page.route('**/api/v1/invoices?*', (route) => route.fulfill({ json: { data: [], pagination } }));
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('button', { name: 'Events', exact: true }).click();
  for (const entry of [event, closed]) {
    await expect(page.getByRole('button', { name: `Edit ${entry.name}`, exact: true })).toBeDisabled();
    const deleteButton = page.getByRole('button', { name: `Delete ${entry.name}`, exact: true });
    if (entry.status === 'CLOSED') await expect(deleteButton).toBeDisabled();
    else await expect(deleteButton).toBeEnabled();
    await page.getByRole('button', { name: entry.name, exact: true }).click();
    await expect(page.getByRole('button', { name: 'Edit event', exact: true })).toBeDisabled();
    await page.getByRole('tab', { name: 'Stock allocation' }).click();
    const allocation = page.getByRole('button', { name: 'Manage allocation' });
    if (entry.status === 'CLOSED') {
      await expect(allocation).toHaveCount(0);
      await expect(page.getByText('This event is closed. You can review its allocation history.')).toBeVisible();
      await page.getByRole('tab', { name: 'Invoices', exact: true }).click();
      await expect(page.getByRole('heading', { name: `Invoices for ${entry.name}` })).toBeVisible();
    } else await expect(allocation).toBeEnabled();
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('button', { name: 'All events' }).click();
  }
});

test('admin allocates stock and releases unused quantities for an active event', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, 'ADMIN');
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('button', { name: 'Events', exact: true }).click();
  await page.getByRole('button', { name: event.name, exact: true }).click();
  await expect(page.getByRole('tablist', { name: 'Event details sections' }).getByRole('tab', { name: 'Workers & earnings' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Stock allocation' }).click();
  const share = page.getByRole('link', { name: 'Share on WhatsApp' });
  await expect(page.getByText('No stock has been allocated to this event.', { exact: false })).toBeVisible();
  await expect(share).toHaveCount(0);
  const manage = page.getByRole('button', { name: 'Manage allocation', exact: true });
  const quantityField = page.getByRole('spinbutton', { name: 'Quantity' });
  await expect(quantityField).toBeHidden();
  const editor = page.locator('.event-allocation-editor');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const toggleAndSample = () => editor.evaluate(async (element) => {
    const content = element.querySelector('.allocation-editor-content');
    if (!content) throw new Error('Allocation editor content is missing.');
    const heights = [content.clientHeight];
    element.querySelector('button')?.click();
    for (let frame = 0; frame < 24; frame += 1) {
      await new Promise(requestAnimationFrame);
      heights.push(content.clientHeight);
    }
    return heights;
  });
  const opening = await toggleAndSample();
  expect(opening.some((height) => height > 0 && height < (opening.at(-1) ?? 0))).toBe(true);
  await expect(manage).toHaveAttribute('aria-expanded', 'true');
  const closing = await toggleAndSample();
  expect(closing.some((height) => height > 0 && height < (closing[0] ?? 0))).toBe(true);
  expect(closing.at(-1)).toBe(0);
  await expect(quantityField).toBeHidden();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(editor.locator('.allocation-editor-content')).toHaveCSS('transition-duration', '0s');
  await page.setViewportSize({ width: 390, height: 844 });
  await manage.press('Enter');
  await expect(quantityField).toBeEnabled();
  await expect(quantityField).toHaveAccessibleDescription('Choose an item to see its quantity limit.');
  const allocate = page.getByRole('button', { name: 'Allocate stock', exact: true });
  await quantityField.pressSequentially('6');
  await expect(quantityField).toHaveValue('6');
  await expect(allocate).toBeDisabled();
  const writes: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/reservations') && request.method() === 'POST') writes.push(request.url());
  });
  await page.getByRole('combobox', { name: 'Item', exact: true }).selectOption(itemId);
  await expect(quantityField).toHaveValue('6');
  for (const [value, message] of [
    ['', 'Enter a quantity.'],
    ['0', 'Enter a whole number greater than zero.'],
    ['-2', 'Enter a whole number greater than zero.'],
    ['1.5', 'Enter a whole number greater than zero.'],
    ['43', 'Only 42 available to allocate.']
  ] as const) {
    await quantityField.fill(value);
    await allocate.click();
    await expect(quantityField).toBeFocused();
    await expect(quantityField).toHaveAccessibleDescription(message);
  }
  expect(writes).toHaveLength(0);
  await quantityField.fill('25');
  await manage.click();
  await expect(quantityField).toBeHidden();
  await manage.click();
  await expect(quantityField).toHaveValue('25');
  const allocation = page.waitForRequest((request) => request.url().includes('/reservations') && request.method() === 'POST');
  await allocate.click();
  expect((await allocation).postDataJSON()).toEqual({ action: 'RESERVE', itemId, quantity: 25, reason: 'Event stock allocation' });
  await expect(page.getByRole('list', { name: 'Allocated items' })).toContainText('0 loaded · 25 remaining');
  await quantityField.fill('5');
  await page.getByRole('combobox', { name: 'Action' }).selectOption('RELEASE');
  await expect(quantityField).toHaveValue('5');
  await page.getByRole('combobox', { name: 'Item', exact: true }).selectOption(itemId);
  await quantityField.fill('26');
  await page.getByRole('button', { name: 'Release stock', exact: true }).click();
  await expect(quantityField).toHaveAccessibleDescription('Only 25 reserved units can be released.');
  expect(writes).toHaveLength(1);
  await quantityField.fill('5');
  await page.getByRole('button', { name: 'Release stock', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Allocated items' })).toContainText('0 loaded · 20 remaining');
  await expect(share).toBeVisible();
  await expect(share).toHaveText('');
  await share.focus();
  await expect(page.getByRole('tooltip')).toHaveText('Share on WhatsApp');
  await expect(page.locator('.event-allocation-history')).toContainText(`25 pieces of ${item.name} allocated by Dev Rao (`);
  await expect(page.locator('.event-allocation-history')).toContainText(`5 pieces of ${item.name} released by Dev Rao (`);
  await expect(page.locator('.event-allocation-history time').first()).toHaveAttribute('datetime', '2026-11-26T13:00:00Z');
  const shareUrl = new URL((await share.getAttribute('href')) ?? '');
  expect(shareUrl.origin).toBe('https://wa.me');
  expect(shareUrl.searchParams.get('text')).toBe(
    `*${event.name}*\n26 Nov 2026\n\n${item.name}: 20`
  );
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await expect(share).toBeVisible();
    await expect(quantityField).toBeVisible();
    await expect(page.getByRole('list', { name: 'Allocated items' })).toContainText('20 remaining to load');
    await assertNoPageOverflow(page);
    if (width === 390 || width === 1440) {
      await page.locator('.event-allocation-editor').screenshot({ path: testInfo.outputPath(`allocation-editor-${width}.png`) });
    }
  }
});

test('WhatsApp stock allocation sharing formats quantities from every checklist page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'ADMIN');
  await page.route('**/events/manage?*', (route) => route.fulfill({ json: {
    data: [{ ...event, startsAt: '2026-11-26T20:00:00Z' }], pagination: eventPagination
  } }));
  await page.route('**/reservations?*', (route) => {
    const next = new URL(route.request().url()).searchParams.has('after');
    return route.fulfill({ json: next ? {
      data: [{ itemId: secondItemId, locationId, quantity: 0, loadedQuantity: 4, item: secondItem }], pagination
    } : {
      data: [{ itemId, locationId, quantity: 25, loadedQuantity: 25, item }], pagination: { nextCursor: itemId }
    } });
  });
  await page.context().route('https://wa.me/**', (route) => route.fulfill({ body: 'WhatsApp checklist test fixture' }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('button', { name: 'Events', exact: true }).click();
  await page.getByRole('button', { name: event.name, exact: true }).click();
  await page.getByRole('tab', { name: 'Stock allocation' }).click();
  const share = page.getByRole('link', { name: 'Share on WhatsApp' });
  await expect(page.getByRole('list', { name: 'Allocated items' })).toContainText('25 loaded · 25 remaining');
  await expect(share).toHaveCount(0);
  await page.getByRole('button', { name: 'Show more allocations' }).click();
  await expect(share).toBeVisible();
  const [popup] = await Promise.all([page.waitForEvent('popup'), share.click()]);
  await expect(popup.getByText('WhatsApp checklist test fixture')).toBeVisible();
  const url = new URL(popup.url());
  expect(url.origin + url.pathname).toBe('https://wa.me/');
  expect(url.searchParams.get('text')).toBe([
    `*${event.name}*`,
    '27 Nov 2026',
    '',
    `${item.name}: 50`,
    `${secondItem.name}: 4`
  ].join('\n'));
  await popup.close();
  await assertNoPageOverflow(page);
});

test('driver checks the latest shared trip before correcting and preserves a stale draft', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'DRIVER');
  const original = {
    id: '64b000000000000000000040', eventId, locationId, actorClerkUserId: 'layout-user',
    actorDisplayName: 'Layout Driver', operation: 'LOAD', createdAt: '2026-11-26T13:00:00Z', lines: [{ itemId, quantity: 4 }]
  };
  const newer = { ...original, id: '64b000000000000000000041', createdAt: '2026-11-26T13:01:00Z' };
  const otherDriverTrip = {
    ...original, id: '64b000000000000000000042', createdAt: '2026-11-26T13:02:00Z',
    actorClerkUserId: 'other-driver', actorDisplayName: 'Dev Rao'
  };
  let serverTrips = [original];
  let writes = 0;
  await page.route(`**/inventory/events/${eventId}/trips?*`, (route) => route.fulfill({ json: { data: serverTrips } }));
  await page.route(`**/inventory/trips/${newer.id}/corrections`, async (route) => {
    writes += 1;
    serverTrips = [otherDriverTrip, newer, original];
    await route.fulfill({ status: 409, json: { error: { code: 'TRIP_NOT_LATEST', message: 'Only the latest trip for this event can be corrected.', requestId: 'layout-test' } } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /Riverside reception/ }).click();
  const history = page.locator('.event-trip-list');
  await history.locator('summary').first().click();
  const correct = page.getByRole('button', { name: 'Correct this trip' });
  await expect(correct).toBeEnabled();
  serverTrips = [newer, original];
  await correct.click();
  await expect(page.getByText('A newer trip was recorded. Review the latest entry in Trip History.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save correction' })).toHaveCount(0);
  expect(writes).toBe(0);

  await history.locator('summary').first().click();
  await correct.click();
  const reason = page.getByLabel('Why are you correcting this trip?');
  await reason.fill('Count checked again');
  const quantity = page.getByLabel('Loaded quantity');
  await quantity.fill('3');
  const save = page.getByRole('button', { name: 'Save correction' });
  await save.click();
  await expect(page.getByText('A newer trip was recorded for this event. Cancel this correction and review the latest entry in Trip History.')).toBeVisible();
  await expect(history.locator('summary').first()).toContainText('Dev Rao');
  await expect(reason).toHaveValue('Count checked again');
  await expect(quantity).toHaveValue('3');
  await expect(save).toBeDisabled();
  expect(writes).toBe(1);
  await page.getByRole('button', { name: 'Cancel correction' }).click();
  await expect(correct).toHaveCount(0);
});

test('driver records partial and completed checklist loads and reports missing items', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'DRIVER');
  await page.goto('/');
  await page.getByRole('button', { name: /Riverside reception/ }).click();
  const checklist = page.getByRole('list', { name: 'Load checklist' });
  await expect(checklist).toContainText('0 of 50 loaded · 50 remaining');
  const plate = checklist.getByRole('checkbox', { name: item.name });
  await plate.check();
  const quantity = checklist.getByRole('spinbutton', { name: /Quantity to load/ });
  await expect(quantity).toHaveValue('50');
  await checklist.getByRole('button', { name: `Decrease quantity for ${item.name}` }).click();
  await expect(quantity).toHaveValue('49');
  await checklist.getByRole('button', { name: `Increase quantity for ${item.name}` }).click();
  await expect(quantity).toHaveValue('50');
  await quantity.fill('25');
  const load = page.waitForRequest('**/inventory/load-trips');
  await page.getByRole('button', { name: 'Record load trip' }).click();
  expect((await load).postDataJSON()).toEqual({ eventId, lines: [{ itemId, quantity: 25 }] });
  await expect(page.getByRole('region', { name: /Notifications/ }).getByText('Load trip recorded.')).toBeVisible();
  await expect(checklist).toContainText('25 of 50 loaded · 25 remaining');

  await plate.check();
  await expect(quantity).toHaveValue('25');
  await page.getByRole('button', { name: 'Record load trip' }).click();
  await expect(page.getByText('No items are left to load.')).toBeVisible();
  await expect(checklist).toBeHidden();
  await expect(page.getByRole('button', { name: 'Record load trip' })).toBeHidden();

  await page.getByRole('button', { name: 'Unload return' }).click();
  await expect(page.getByLabel('Damaged', { exact: true })).toHaveCount(0);
  const itemPick = page.getByLabel('Item 1');
  const returned = page.getByLabel('Returned intact');
  const missing = page.getByLabel('Reported missing');
  const saveReturn = page.getByRole('button', { name: 'Record unload trip' });
  const writes: string[] = [];
  page.on('request', (request) => { if (request.url().endsWith('/unload-trips') && request.method() === 'POST') writes.push(request.url()); });
  await saveReturn.click();
  await expect(itemPick).toHaveAccessibleDescription('Choose an item to unload.');
  await itemPick.selectOption(itemId);
  await returned.fill('');
  await saveReturn.click();
  await expect(returned).toHaveAccessibleDescription('Enter a whole number of 0 or more.');
  await returned.fill('0');
  await missing.fill('0');
  await saveReturn.click();
  await expect(returned).toHaveAccessibleDescription('Enter at least one returned or missing unit.');
  await returned.fill('1');
  await missing.fill('1.5');
  await saveReturn.click();
  await expect(missing).toHaveAccessibleDescription('Enter a whole number of 0 or more.');
  await returned.fill('6');
  await missing.fill('1');
  await page.getByText('Unload checklist', { exact: true }).click();
  await expect(returned).toBeHidden();
  await saveReturn.click();
  await expect(returned).toBeFocused();
  await expect(returned).toHaveAccessibleDescription('Returned and missing quantities combined cannot exceed 6 still to return.');
  await returned.fill('1');
  await page.getByRole('button', { name: 'Add item', exact: true }).click();
  await page.getByLabel('Item 2').selectOption(itemId);
  await saveReturn.click();
  await expect(page.getByLabel('Item 2')).toHaveAccessibleDescription('Choose each item only once per trip.');
  expect(writes).toHaveLength(0);
  await page.getByRole('button', { name: 'Remove item line 2' }).click();
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await expect(returned).toHaveValue('1');
    await assertNoPageOverflow(page);
    if (width === 390 || width === 1440) {
      await page.locator('.driver-unload-items').screenshot({ path: testInfo.outputPath(`unload-${width}.png`) });
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel('Reported missing').fill('1');
  const unload = page.waitForRequest('**/inventory/unload-trips');
  await page.getByRole('button', { name: 'Record unload trip' }).click();
  expect((await unload).postDataJSON()).toEqual({ eventId, lines: [{ itemId, quantity: 1, missingQuantity: 1 }] });
  await expect(page.getByRole('region', { name: /Notifications/ }).getByText('Unload trip recorded.')).toBeVisible();
  await expect(page.locator('.driver-unload-status dd')).toHaveText(['4', '1', '1']);
  await expect(page.getByText('0 damaged', { exact: false })).toHaveCount(0);
  await assertNoPageOverflow(page);
});

test('driver hides an empty unload and can expand trip history to correct it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'DRIVER');
  await page.route(`**/inventory/events/${eventId}/outstanding`, (route) => route.fulfill({ json: { hasRecordedUnload: true, data: [{
    itemId, locationId, quantity: 5, remainingToReturnQuantity: 0, reportedMissingQuantity: 5, reportedDamagedQuantity: 0, awaitingCloseQuantity: 10
  }] } }));
  await page.route(`**/inventory/events/${eventId}/trips?*`, (route) => route.fulfill({ json: { data: [{
    id: '64b000000000000000000040', eventId, locationId, actorClerkUserId: 'layout-user', actorDisplayName: 'Layout Driver',
    operation: 'UNLOAD', createdAt: '2026-11-26T13:00:00Z', lines: [{ itemId, quantity: 10, missingQuantity: 5 }]
  }] } }));
  await page.goto('/');
  await page.getByRole('button', { name: /Riverside reception/ }).click();
  await page.getByRole('button', { name: 'Unload return' }).click();
  await expect(page.getByText('No items are left to unload.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Items on this unload' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Record unload trip' })).toBeHidden();
  await expect(page.locator('.driver-unload-status dd')).toHaveText(['0', '5', '10']);

  const history = page.getByRole('region', { name: 'Trip history' });
  const historyToggle = history.locator('.driver-checklist-disclosure > summary');
  const trip = history.locator('.event-trip').first();
  await expect(trip).toBeVisible();
  await historyToggle.press('Enter');
  await expect(trip).toBeHidden();
  await historyToggle.click();
  await trip.locator('summary').click();
  await trip.getByRole('button', { name: 'Correct this trip' }).click();
  await expect(page.getByText('0 currently still to return for this item')).toBeVisible();
  await expect(page.getByText('Original trip: 10 returned · 5 reported missing')).toBeVisible();
  await expect(page.getByLabel('Returned intact')).toHaveValue('10');
  await expect(page.getByLabel('Reported missing')).toHaveValue('5');
  await assertNoPageOverflow(page);
});

for (const width of [390, 1440]) {
  test(`reconciliation refreshes stock and distinguishes allocations from loads at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 880 });
    await mockWorkspace(page, 'ADMIN');
    let quantity = 0;
    let awaitingCloseQuantity = 0;
    let stockGate: Promise<void> | undefined;
    await page.route(`**/events/${eventId}/outstanding`, async (route) => {
      await stockGate;
      await route.fulfill({ json: { hasRecordedUnload: awaitingCloseQuantity > 0, data: quantity || awaitingCloseQuantity ? [{
        itemId, locationId, quantity, remainingToReturnQuantity: quantity,
        reportedMissingQuantity: 0, reportedDamagedQuantity: 0, awaitingCloseQuantity
      }] : [] } });
    });
    await page.goto('/');
    if (width < 1024) await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('button', { name: 'Events', exact: true }).click();
    await page.getByRole('button', { name: event.name, exact: true }).click();
    const tabs = page.getByRole('tablist', { name: 'Event details sections' });
    const overviewTab = tabs.getByRole('tab', { name: 'Overview' });
    const reconciliationTab = tabs.getByRole('tab', { name: 'Reconciliation' });
    const finalize = page.getByRole('button', { name: 'Finalize event stock', exact: true });
    await reconciliationTab.click();
    const waitingForUnload = page.getByText('Record an unload trip before finalizing reconciliation.', { exact: false });
    await expect(waitingForUnload).toBeVisible();
    await expect(finalize).toHaveCount(0);
    await assertNoPageOverflow(page);

    await overviewTab.click();
    quantity = 6;
    let releaseStock = () => {};
    stockGate = new Promise<void>((resolve) => { releaseStock = resolve; });
    try {
      await reconciliationTab.click();
      await expect(page.getByRole('status').filter({ hasText: 'Checking outstanding stock' })).toBeVisible();
      await expect(finalize).toHaveCount(0);
      await expect(waitingForUnload).toHaveCount(0);
    } finally {
      releaseStock();
    }
    await expect(page.getByText('6 still to return', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve and finalize stock' })).toBeDisabled();

    await overviewTab.click();
    quantity = 4;
    awaitingCloseQuantity = 2;
    await reconciliationTab.click();
    await expect(page.getByText('4 still to return', { exact: true })).toBeVisible();
    await expect(page.getByRole('spinbutton', { name: 'Missing quantity to finalize' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Approve and finalize stock' })).toBeDisabled();

    await overviewTab.click();
    quantity = 0;
    awaitingCloseQuantity = 6;
    await reconciliationTab.click();
    await expect(page.getByText('No stock remains to reconcile.', { exact: false })).toBeVisible();
    await expect(finalize).toBeEnabled();
    await assertNoPageOverflow(page);
  });
}

test('event driver activity fits long correction details at mobile widths', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 360, height: 844 });
  await mockWorkspace(page, 'ADMIN');
  const driverName = 'Alexandria Lakshminarayanan Narayanaswamy';
  const itemName = 'DinnerPlate'.repeat(12);
  const reason = 'ReturnReference'.repeat(15);
  const emptyPage = { data: [], pagination };
  await page.route(`**/api/v1/reports/events/${eventId}/audit?*`, (route) => route.fulfill({ json: { data: {
    event,
    stock: {
      items: [item],
      trips: { pagination, data: [{
        id: 'return-correction', eventId, locationId, actorClerkUserId: 'layout-user', actorDisplayName: driverName,
        operation: 'UNLOAD', createdAt: event.startsAt, correctsTripId: 'original-return', correctionReason: reason,
        damageApprovalStatus: 'PENDING', lines: [{ itemId, quantity: 1275, damagedQuantity: 3, missingQuantity: 9 }]
      }] },
      movements: emptyPage, reconciliation: null
    },
    invoices: emptyPage, payments: emptyPage
  } } }));
  await page.route('**/api/v1/inventory/items?*', (route) => route.fulfill({ json: { data: [{ ...item, name: itemName }], pagination } }));
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Quick navigation' }).getByRole('button', { name: 'Events', exact: true }).click();
  await page.getByRole('button', { name: event.name, exact: true }).click();
  await page.getByRole('tab', { name: 'Driver activity' }).click();
  const panel = page.getByRole('tabpanel');
  const trip = panel.locator('.event-trip');
  const summary = trip.locator('summary');
  await expect(summary).toContainText(driverName);
  await expect(summary).toContainText('Correction');
  await expect(trip.getByText(itemName, { exact: true })).toBeHidden();
  await summary.press('Enter');
  await expect(trip.getByText(itemName, { exact: true })).toBeVisible();
  await expect(trip.getByText('1275 returned', { exact: true })).toBeVisible();
  await expect(trip.getByText('9 reported missing', { exact: true })).toBeVisible();
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await assertNoPageOverflow(page);
    expect(await panel.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    if (width === 390 || width === 1440) await panel.screenshot({ path: testInfo.outputPath(`driver-activity-${width}.png`) });
  }
});

test('event overview and reconciliation separate missing reports from returns', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'ADMIN');
  const longName = `${item.name} with an extra-wide rim for the outdoor catering service`;
  await page.route('**/api/v1/inventory/items?*', (route) => route.fulfill({ json: { data: [{ ...item, name: longName }], pagination } }));
  await page.route(`**/events/${eventId}/outstanding`, (route) => route.fulfill({ json: { hasRecordedUnload: true, data: [{
    itemId, locationId, quantity: 10, remainingToReturnQuantity: 0, reportedMissingQuantity: 10, reportedDamagedQuantity: 0, awaitingCloseQuantity: 4
  }] } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('button', { name: 'Events', exact: true }).click();
  await page.getByRole('button', { name: event.name, exact: true }).click();
  const summary = page.getByRole('region', { name: 'Event Stock Summary' });
  const mobileList = summary.getByRole('list', { name: 'Event stock items' });
  const itemDetails = mobileList.locator('details').first();
  const table = summary.getByRole('table');
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    if (width < 768) {
      await expect(table).toBeHidden();
      await expect(itemDetails.locator('summary')).toContainText(longName);
      await expect(mobileList.getByText('10 reported missing', { exact: true })).toBeVisible();
      await expect(itemDetails.locator('summary')).toContainText('12 Loaded');
      await expect(itemDetails.locator('summary')).toContainText('0 Returned');
      await expect(itemDetails.getByText('Still to return', { exact: true })).toBeHidden();
      await itemDetails.locator('summary').press('Enter');
      const breakdown = itemDetails.locator('dl > div');
      await expect(breakdown).toHaveText(['Awaiting close4', 'Reported missing10', 'Confirmed missing0', 'Still to return0']);
      if (width === 390) await summary.screenshot({ path: testInfo.outputPath('stock-summary-mobile.png') });
      await itemDetails.locator('summary').click();
      await expect(itemDetails.getByText('Still to return', { exact: true })).toBeHidden();
    } else {
      await expect(mobileList).toBeHidden();
      await expect(table.getByRole('row', { name: new RegExp(longName) }).getByRole('cell')).toHaveText(['12', '0', '4', '10', '0', '0']);
      await expect(table.getByRole('columnheader', { name: /damaged/i })).toHaveCount(0);
      if (width === 1440) await summary.screenshot({ path: testInfo.outputPath('stock-summary-desktop.png') });
    }
    await assertNoPageOverflow(page);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const closeout = page.locator('.event-closeout');
  await expect(closeout).toContainText('Before closing the event, open the Reconciliation tab to review driver returns and confirm any missing items.');
  expect((await closeout.boundingBox())?.width).toBe((await page.locator('.event-detail-metrics').boundingBox())?.width);
  await page.getByRole('tab', { name: 'Driver activity' }).click();
  const trip = page.locator('.event-trip').first();
  await expect(trip.locator('summary')).toContainText('Dev Rao');
  await expect(trip.getByText(item.name)).toBeHidden();
  await trip.locator('summary').press('Enter');
  await expect(trip.getByText(item.name)).toBeVisible();
  await trip.locator('summary').click();
  await expect(trip.getByText(item.name)).toBeHidden();
  await page.getByRole('tab', { name: 'Overview', exact: true }).click();
  await closeout.getByRole('button', { name: 'Reconciliation' }).click();
  await expect(page.getByRole('spinbutton', { name: 'Missing quantity to finalize' })).toHaveValue('10');
  await expect(page.getByRole('button', { name: 'Approve and finalize stock' })).toBeEnabled();
  await expect(page.getByRole('spinbutton', { name: /damaged/i })).toHaveCount(0);
  await assertNoPageOverflow(page);
});

for (const width of widths) {
  test(`user management verifies and manages account access at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 880 });
    await mockWorkspace(page, 'ADMIN');
    let account = {
      clerkUserId: 'user_pending', displayName: 'Dev Rao', emailAddress: 'driver@example.test',
      role: null as 'DRIVER' | null, verified: false, active: true, blocked: false,
      lastSignedInAt: '2026-11-26T12:00:00Z'
    };
    await page.route('**/api/v1/users?*', async (route) => {
      const query = new URL(route.request().url()).searchParams.get('query');
      const matches = !query || account.emailAddress.includes(query);
      await route.fulfill({ json: { data: matches ? [account] : [], pagination: { nextOffset: null } } });
    });
    const saved: unknown[] = [];
    await page.route('**/api/v1/users/user_pending', async (route) => {
      expect(route.request().method()).toBe('PATCH');
      const body: unknown = route.request().postDataJSON();
      if (!body || typeof body !== 'object') throw new Error('Expected a user access change.');
      saved.push(body);
      account = {
        ...account,
        role: 'role' in body && body.role === 'DRIVER' ? 'DRIVER' : account.role,
        verified: 'verified' in body && body.verified === true ? true : account.verified,
        active: 'active' in body && typeof body.active === 'boolean' ? body.active : account.active,
        blocked: 'blocked' in body && typeof body.blocked === 'boolean' ? body.blocked : account.blocked
      };
      await route.fulfill({ json: { data: account } });
    });
    await page.goto('/');
    if (width < 1024) await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.getByRole('button', { name: 'User management', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'User Management', exact: true })).toBeVisible();
    const directory = page.getByRole('region', { name: 'User directory' });
    const accounts = directory.getByRole(width < 768 ? 'list' : 'table', { name: 'Application user accounts' });
    await expect(accounts.getByText('Under verification', { exact: true })).toBeVisible();
    await expect(accounts.getByText('Unassigned', { exact: true })).toBeVisible();
    await expect(accounts.getByText(account.emailAddress, { exact: true })).toBeVisible();
    await expect(directory.getByRole(width < 768 ? 'table' : 'list', { name: 'Application user accounts' })).toHaveCount(0);
    await expect(directory.locator(width < 768 ? '.account-table' : '.account-mobile-list')).toHaveCount(0);
    const toolbar = directory.getByRole('search', { name: 'User search' });
    const search = toolbar.getByRole('searchbox', { name: 'Search users' });
    const refresh = toolbar.getByRole('button', { name: 'Refresh users' });
    expect((await refresh.boundingBox())?.x ?? 0).toBeGreaterThan((await search.boundingBox())?.x ?? Infinity);
    await assertNoPageOverflow(page);
    if (width === 390 || width === 1440) await page.screenshot({ path: testInfo.outputPath('user-directory.png') });

    const actions = accounts.getByLabel('Actions for Dev Rao');
    const openAction = async (name: string) => {
      await actions.click();
      await accounts.getByRole('button', { name, exact: true }).click();
      const dialog = page.getByRole('dialog', { name, exact: true });
      await expect(dialog).toBeVisible();
      return dialog;
    };
    const confirm = async (name: string) => {
      const dialog = await openAction(name);
      await dialog.getByRole('button', { name, exact: true }).click();
      await expect(dialog).toHaveCount(0);
    };
    const detail = await openAction('View details');
    await expect(detail.getByText('user_pending')).toBeVisible();
    await detail.getByRole('button', { name: 'Close' }).click();
    await actions.press('Enter');
    await expect(accounts.getByRole('button', { name: 'Verify account' })).toBeVisible();
    await expect(accounts.getByRole('button', { name: 'Edit role' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(accounts.getByRole('button', { name: 'Verify account' })).toHaveCount(0);
    await confirm('Verify account');
    await expect(page.getByRole('region', { name: /Notifications/ }).getByText('User access updated')).toBeVisible();
    await expect(accounts.getByText('Verified', { exact: true })).toBeVisible();
    await expect(accounts.getByText('Unassigned', { exact: true })).toBeVisible();

    const edit = await openAction('Edit role');
    await edit.getByRole('combobox', { name: 'Workspace role' }).selectOption('DRIVER');
    if (width === 390) {
      const reason = edit.getByRole('textbox', { name: /^Reason/ });
      await reason.fill('a');
      await edit.getByRole('button', { name: 'Save role' }).click();
      await expect(reason).toHaveAccessibleDescription('Use at least 3 characters for the reason.');
      await reason.clear();
    }
    await edit.getByRole('button', { name: 'Save role' }).click();
    await expect(accounts.getByText('Active', { exact: true })).toBeVisible();
    await expect(accounts.getByText('Driver', { exact: true })).toBeVisible();
    await confirm('Block');
    await expect(accounts.getByText('Blocked', { exact: true })).toBeVisible();
    await confirm('Deactivate');
    await confirm('Unblock');
    await expect(accounts.getByText('Inactive', { exact: true })).toBeVisible();
    await confirm('Activate');
    await expect(accounts.getByText('Active', { exact: true })).toBeVisible();
    expect(saved).toEqual([
      { verified: true, reason: 'Verify account' }, { role: 'DRIVER', reason: 'Edit role' },
      { blocked: true, reason: 'Block' }, { active: false, reason: 'Deactivate' },
      { blocked: false, reason: 'Unblock' }, { active: true, reason: 'Activate' }
    ]);
    await search.fill('missing@example.test');
    await expect(directory.getByText('No matching accounts')).toBeVisible();
    await directory.getByRole('button', { name: 'Clear search' }).click();
    await expect(accounts.getByText(account.emailAddress, { exact: true })).toBeVisible();
    await assertNoPageOverflow(page);
  });
}

test('user directory debounces search and pages through server results', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 880 });
  await mockWorkspace(page, 'ADMIN');
  const first = { clerkUserId: 'user_first', displayName: 'First person', emailAddress: 'first@example.test', role: null, verified: false, active: true, blocked: false, lastSignedInAt: null };
  const next = { ...first, clerkUserId: 'user_next', displayName: 'Second person', emailAddress: 'second@example.test' };
  const requests: Array<{ query: string; offset: string | null }> = [];
  let invitationRequests = 0;
  await page.route('**/api/v1/users/invitations', (route) => { invitationRequests++; return route.fulfill({ json: { data: [] } }); });
  await page.route('**/api/v1/users?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const query = params.get('query') ?? '';
    const offset = params.get('offset');
    requests.push({ query, offset });
    expect(params.get('limit')).toBe('25');
    const firstPage = offset === '0';
    return route.fulfill({ json: { data: [firstPage ? first : next], pagination: { nextOffset: firstPage ? 25 : null } } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'User management', exact: true }).click();
  const directory = page.getByRole('region', { name: 'User directory' });
  const pager = directory.getByRole('navigation', { name: 'Users pagination' });
  await expect(directory.getByText(first.displayName)).toBeVisible();
  await pager.getByRole('button', { name: 'Next page' }).click();
  await expect(directory.getByText(next.displayName)).toBeVisible();
  await expect(pager.locator('[aria-current="page"]')).toHaveText('2');
  await expect(pager.getByRole('button', { name: 'Next page' })).toBeDisabled();
  await expect(directory.getByText(first.displayName)).toHaveCount(0);
  const search = directory.getByRole('searchbox', { name: 'Search users' });
  await search.evaluate(async (input) => {
    if (!(input instanceof HTMLInputElement)) return;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    for (const value of ['s', 'se', 'second']) {
      set?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    }
  });
  await expect.poll(() => requests.filter(({ query }) => query).map(({ query }) => query)).toEqual(['second']);
  await expect(pager.locator('[aria-current="page"]')).toHaveText('1');
  await directory.getByRole('button', { name: 'Refresh users' }).click();
  await expect.poll(() => requests.filter(({ query, offset }) => query === 'second' && offset === '0').length).toBe(2);
  await pager.getByRole('button', { name: 'Next page' }).click();
  await expect(directory.getByText(next.displayName)).toBeVisible();
  expect(requests.at(-1)).toEqual({ query: 'second', offset: '25' });
  await pager.getByRole('button', { name: 'First page' }).click();
  await expect(pager.locator('[aria-current="page"]')).toHaveText('1');
  await expect(directory.getByText(first.displayName)).toBeVisible();
  expect(invitationRequests).toBe(0);
  await assertNoPageOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('user-directory-pagination.png') });
});

for (const width of widths) {
  test(`User Management supports selectable email and WhatsApp invitations at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 880 });
    if (width === 1440) await page.emulateMedia({ reducedMotion: 'no-preference' });
    await mockWorkspace(page, 'ADMIN');
    const invitation = { id: 'inv_layout', displayName: 'Taylor Shah', emailAddress: 'taylor@example.test', status: 'pending' };
    let pending = false;
    let sends = 0;
    let revocations = 0;
    await page.route('**/api/v1/users/invitations', async (route) => {
      if (route.request().method() === 'POST') {
        expect(route.request().postDataJSON()).toEqual({ displayName: invitation.displayName, emailAddress: invitation.emailAddress });
        sends += 1;
        pending = true;
        return route.fulfill({ status: 201, json: { data: invitation } });
      }
      return route.fulfill({ json: { data: pending ? [invitation] : [] } });
    });
    await page.route('**/api/v1/users/invitations/inv_layout/revoke', async (route) => {
      expect(route.request().method()).toBe('POST');
      revocations += 1;
      pending = false;
      await route.fulfill({ status: 204 });
    });
    await page.goto('/');
    if (width < 1024) await page.getByRole('button', { name: 'Open navigation' }).click();
    const navigation = page.getByRole('navigation', { name: 'Workspace navigation' });
    await expect(navigation.getByRole('button', { name: 'Drivers', exact: true })).toHaveCount(0);
    await navigation.getByRole('button', { name: 'User management', exact: true }).click();
    await page.getByRole('tab', { name: 'Users', exact: true }).press('ArrowRight');
    const inviteTab = page.getByRole('tab', { name: 'Invite users' });
    const panel = page.getByRole('tabpanel', { name: 'Invite users' });
    await expect(inviteTab).toBeFocused();
    await expect(inviteTab).toHaveAttribute('aria-selected', 'true');
    const emailOption = panel.getByRole('radio', { name: 'Email', exact: true });
    await expect(emailOption).toBeChecked();
    await expect(panel.locator('.invitation-toggle')).toHaveText('');
    await expect(panel.locator('.invitation-toggle')).toHaveCSS('height', width < 768 ? '46px' : '32px');
    await expect(panel.locator('.invitation-toggle-indicator')).toHaveCSS('transition-duration', width === 1440 ? '0.18s' : '0s');

    const name = panel.getByLabel('Name', { exact: true });
    const email = panel.getByLabel('Email address', { exact: true });
    const send = panel.getByRole('button', { name: 'Send email invitation' });
    await expect(send).toHaveText('');
    if (width === 390 || width === 1440) {
      const buttonPosition = () => send.evaluate((button) =>
        button.getBoundingClientRect().top - (button.closest('form')?.getBoundingClientRect().top ?? 0)
      );
      const beforeValidation = await buttonPosition();
      await name.fill('   ');
      await email.fill('invalid email');
      await send.click();
      await expect(name).toBeFocused();
      await expect(name).toHaveAccessibleDescription('Enter a name.');
      await expect(email).toHaveAccessibleDescription('Enter a valid email address.');
      expect(await buttonPosition()).toBeCloseTo(beforeValidation);
      await page.screenshot({ path: testInfo.outputPath('invitation-validation.png') });
      expect(sends).toBe(0);
    }
    await name.fill(`  ${invitation.displayName}  `);
    await email.fill(invitation.emailAddress);
    await send.click();
    const pendingList = panel.getByRole('region', { name: 'Pending email invitations' });
    await expect(pendingList.getByText(invitation.emailAddress)).toBeVisible();
    expect(sends).toBe(1);
    await pendingList.getByRole('button', { name: 'Revoke invitation for Taylor Shah' }).click();
    const dialog = page.getByRole('dialog', { name: 'Revoke email invitation?' });
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(revocations).toBe(0);
    await pendingList.getByRole('button', { name: 'Revoke invitation for Taylor Shah' }).click();
    await dialog.getByRole('button', { name: 'Revoke invitation', exact: true }).click();
    await expect(pendingList.getByText(invitation.emailAddress)).toHaveCount(0);
    expect(revocations).toBe(1);
    await assertNoPageOverflow(page);

    await emailOption.press('ArrowRight');
    await expect(panel.getByRole('radio', { name: 'WhatsApp' })).toBeChecked();
    await expect(panel.getByLabel('Email address', { exact: true })).toHaveCount(0);
    const mobile = panel.getByRole('textbox', { name: 'Mobile number' });
    await mobile.fill('1234');
    await expect(mobile).toHaveAccessibleDescription('Enter a valid number for the selected country code.');
    await expect(panel.getByRole('button', { name: 'Open WhatsApp' })).toBeDisabled();
    await panel.getByRole('button', { name: /Country code/ }).click();
    await panel.getByRole('searchbox', { name: 'Search countries or codes' }).fill('United Kingdom');
    await panel.getByRole('button', { name: 'United Kingdom +44', exact: true }).click();
    await mobile.fill('7700 900123');
    await expect(panel.getByRole('textbox', { name: 'Workspace address' })).toHaveCount(0);
    const chat = panel.getByRole('link', { name: 'Open WhatsApp' });
    await expect(chat).toBeVisible();
    await expect(chat).toHaveText('');
    const mobileBounds = await mobile.boundingBox();
    const chatBounds = await chat.boundingBox();
    if (!mobileBounds || !chatBounds) throw new Error('Missing phone input or WhatsApp action.');
    expect(chatBounds.x).toBeGreaterThanOrEqual(mobileBounds.x + mobileBounds.width);
    expect(chatBounds.y + chatBounds.height).toBeCloseTo(mobileBounds.y + mobileBounds.height);
    const url = new URL((await chat.getAttribute('href')) ?? '');
    expect(url.origin).toBe('https://wa.me');
    expect(url.pathname).toBe('/447700900123');
    expect(url.searchParams.get('text')?.split('\n')).toContain('https://workspace.example.com/');
    expect(url.searchParams.get('text')).toContain('An administrator will verify your workspace access');
    expect(sends).toBe(1);
    await assertNoPageOverflow(page);
    if (width === 390 || width === 1440) await page.screenshot({ path: testInfo.outputPath('user-invitations.png') });
    await inviteTab.press('ArrowLeft');
    await expect(page.getByRole('tabpanel', { name: 'Users', exact: true })).toBeVisible();
  });
}

test('admin navigation animates in both directions when motion is enabled', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1440, height: 880 });
  await mockWorkspace(page, 'ADMIN');
  await page.goto('/');
  const shell = page.locator('.admin-shell');
  const panel = page.locator('.workspace-drawer-panel');
  for (const [target, property] of [[shell, 'grid-template-columns'], [panel, 'transform']] as const) {
    await target.evaluate((element, propertyName) => {
      let transitions = 0;
      element.addEventListener('transitionstart', (event) => {
        if (event.target === element && event instanceof TransitionEvent && event.propertyName === propertyName) {
          element.setAttribute('data-test-transitions', String(++transitions));
        }
      });
    }, property);
  }

  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(shell).toHaveAttribute('data-test-transitions', '1');
  const sidebar = page.getByRole('complementary', { name: 'Admin sidebar' });
  await expect(sidebar).toHaveCSS('width', '76px');
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await expect(shell).toHaveAttribute('data-test-transitions', '2');
  await expect(sidebar).toHaveCSS('width', '248px');

  await page.setViewportSize({ width: 390, height: 844 });
  const menu = page.getByRole('button', { name: 'Open navigation' });
  await menu.click();
  await expect(panel).toHaveAttribute('data-test-transitions', '1');
  await expect(panel).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveAttribute('data-test-transitions', '2');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(menu).toBeFocused();
});

for (const width of [1024, 1440]) {
  test(`desktop sidebar stays in view and scrolls independently at ${width}px`, async ({ page }, testInfo) => {
    const height = 360;
    await page.setViewportSize({ width, height });
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await mockWorkspace(page, 'ADMIN');
    await page.goto('/');
    const sidebar = page.getByRole('complementary', { name: 'Admin sidebar' });
    const nav = sidebar.getByRole('navigation');
    const collapse = sidebar.getByRole('button', { name: 'Collapse sidebar' });
    await expect(collapse).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 150));
    const pageScroll = await page.evaluate(() => window.scrollY);
    expect(pageScroll).toBeGreaterThan(0);
    expect(await sidebar.boundingBox()).toMatchObject({ y: 0, height });

    await nav.hover();
    await page.mouse.wheel(0, 500);
    await expect.poll(() => nav.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(pageScroll);
    await expect(collapse).toBeInViewport();
    await expect(nav.getByRole('button', { name: 'User management' })).toBeInViewport();

    const sidebarWidth = (await sidebar.boundingBox())?.width ?? 0;
    await collapse.click();
    expect((await sidebar.boundingBox())?.width).toBeLessThan(sidebarWidth);
    const copy = sidebar.getByRole('button', { name: 'Copy site URL' });
    await expect(copy).toBeInViewport();
    await copy.click();
    await expect(sidebar.getByRole('status')).toHaveText('Link copied');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('https://workspace.example.com/');
    await expect(nav.getByRole('button', { name: 'Operations overview' })).toHaveAttribute('aria-current', 'page');
    await nav.getByRole('button', { name: 'Events', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Events', exact: true })).toBeVisible();
    await sidebar.getByRole('button', { name: 'Expand sidebar' }).click();
    expect((await sidebar.boundingBox())?.width).toBe(sidebarWidth);
    await assertNoPageOverflow(page);
    if (width === 1440) await page.screenshot({ path: testInfo.outputPath('desktop-sidebar.png') });
  });
}

for (const width of [360, 390, 768]) {
  test.describe(`${width}px touch viewport`, () => {
    test.use({ viewport: { width, height: 360 }, isMobile: true, hasTouch: true });

    test('mobile navigation drawer opens and scrolls', async ({ page }, testInfo) => {
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await mockWorkspace(page, 'ADMIN');
      await page.goto('/');
      await expect(page.getByRole('complementary', { name: 'Admin sidebar' })).toHaveCount(0);
      const menu = page.getByRole('button', { name: 'Open navigation' });
      await menu.press('Enter');
      const drawer = page.getByRole('dialog', { name: 'Chef & Dish navigation' });
      await expect(drawer.getByRole('button', { name: 'Close' })).toBeFocused();
      await expect(drawer.getByRole('button', { name: 'Events', exact: true })).toHaveCSS('min-height', '44px');
      const nav = drawer.getByRole('navigation');
      await nav.hover();
      await page.mouse.wheel(0, 500);
      await expect.poll(() => nav.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
      await expect(nav.getByRole('button', { name: 'User management' })).toBeInViewport();
      const copy = drawer.getByRole('button', { name: 'Copy site URL' });
      await expect(copy).toBeInViewport();
      await copy.tap();
      await expect(drawer.getByRole('status')).toHaveText('Link copied');
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('https://workspace.example.com/');
      await assertNoPageOverflow(page);
      if (width === 390) await page.screenshot({ path: testInfo.outputPath('mobile-drawer.png') });

      await page.keyboard.press('Escape');
      await expect(drawer).toHaveCount(0);
      await expect(menu).toBeFocused();
      await page.evaluate(() => window.scrollTo(0, 150));
      await expect(menu).toBeInViewport();
      await menu.tap();
      await page.touchscreen.tap(width - 10, 100);
      await expect(drawer).toHaveCount(0);
      await menu.tap();
      await drawer.getByRole('button', { name: 'Events', exact: true }).tap();
      await expect(drawer).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Events', exact: true })).toBeVisible();
      await menu.tap();
      await page.setViewportSize({ width: 1024, height: 360 });
      await expect(drawer).toHaveCount(0);
      await expect(page.getByRole('complementary', { name: 'Admin sidebar' })).toBeVisible();
    });
  });
}

for (const width of widths) {
  test.describe(`${width}px viewport`, () => {
    test.use({ viewport: { width, height: 880 }, isMobile: width <= 768, hasTouch: width <= 768 });

    test(`admin navigation, table and dialog at ${width}px`, async ({ page }, testInfo) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
      await mockWorkspace(page, 'ADMIN');
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'Operations overview' })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Operations totals' })).toContainText('7,500.00');
      await expect(page.getByRole('region', { name: 'Operations totals' }).locator('.metric-card')).toHaveCount(5);
      await expect(page.getByRole('button', { name: 'Choose event All events' })).toBeVisible();
      await assertNoPageOverflow(page);
      await page.screenshot({ path: testInfo.outputPath('admin.png'), fullPage: true });
      const skip = page.getByRole('link', { name: 'Skip to content' });
      await skip.press('Enter');
      await expect(page.getByRole('main')).toBeFocused();

      const nav = page.getByRole('navigation', { name: 'Workspace navigation' });
      const menu = page.getByRole('button', { name: 'Open navigation' });
      if (width < 1024) {
        await menu.press('Enter');
        const drawer = page.getByRole('dialog', { name: 'Chef & Dish navigation' });
        await expect(drawer).toBeVisible();
        await expect(drawer.getByRole('button', { name: 'Close' })).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(drawer).toHaveCount(0);
        await expect(menu).toBeFocused();
        await menu.click();
      } else {
        const sidebar = page.getByRole('complementary', { name: 'Admin sidebar' });
        const initialWidth = (await sidebar.boundingBox())?.width ?? 0;
        await page.getByRole('button', { name: 'Collapse sidebar' }).click();
        await expect.poll(async () => (await sidebar.boundingBox())?.width ?? 0).toBeLessThan(initialWidth);
        await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
        await expect(menu).toHaveCount(0);
      }
      await expect(nav.getByRole('button', { name: 'Workforce ledger' })).toHaveCount(0);
      await nav.getByRole('button', { name: 'Stock management', exact: true }).click();
      const itemStock = width < 768 ? page.getByRole('list', { name: 'Item stock' }) : page.getByRole('table');
      const itemButton = itemStock.getByRole('button', { name: /^White dinner plate/ });
      await expect(itemButton).toBeVisible();
      await page.getByRole('searchbox', { name: 'Search items' }).fill('wrong SKU');
      await expect(page.getByText('No stock items found')).toBeVisible();
      await page.getByRole('searchbox', { name: 'Search items' }).clear();
      if (width < 768) {
        await expect(itemButton).toContainText('Available 42');
        await expect(itemButton).toContainText('Missing 0');
        await expect(itemButton).toContainText(item.sku);
        await expect(itemButton).not.toContainText(item.unit);
        await expect(page.getByRole('table')).toHaveCount(0);
      } else {
        await expect(itemStock.getByRole('columnheader', { name: 'Total quantity' })).toBeVisible();
        await expect(itemStock.getByRole('cell', { name: '42', exact: true })).toBeVisible();
      }
      await assertNoPageOverflow(page);
      if (width === 390 || width === 1440) await page.screenshot({ path: testInfo.outputPath(`stock-list-${width}.png`) });
      await itemStock.getByRole('button', { name: `Update stock for ${item.name}` }).click();
      const updateStock = page.getByRole('dialog', { name: 'Update stock' });
      await expect(updateStock.getByRole('button', { name: `Item ${item.name}` })).toBeVisible();
      await assertNoPageOverflow(page);
      if (width === 390 || width === 1440) await page.screenshot({ path: testInfo.outputPath(`stock-update-${width}.png`) });
      await updateStock.getByRole('button', { name: 'Close', exact: true }).click();
      await page.getByRole('button', { name: 'Add item', exact: true }).click();
      const addStockItem = page.getByRole('dialog', { name: 'Add item' });
      await expect(addStockItem.getByLabel('Opening quantity')).toBeVisible();
      await assertNoPageOverflow(page);
      if (width === 390 || width === 1440) await page.screenshot({ path: testInfo.outputPath(`stock-add-${width}.png`) });
      await addStockItem.getByRole('button', { name: 'Close', exact: true }).click();
      await itemButton.click();
      const stockBreadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
      await expect(stockBreadcrumb.locator('[aria-current="page"]')).toHaveText(item.name);
      const stockTitle = page.getByRole('heading', { name: item.name, exact: true });
      expect((await stockBreadcrumb.boundingBox())?.x).toBe((await stockTitle.boundingBox())?.x);
      await expect(page.getByRole('heading', { name: 'Current quantities' })).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'Reserved', exact: true })).toBeVisible();
      await assertNoPageOverflow(page);
      if (width === 390 || width === 1440) await stockBreadcrumb.screenshot({ path: testInfo.outputPath(`stock-breadcrumb-${width}.png`) });
      await stockBreadcrumb.getByRole('button', { name: 'Stock management', exact: true }).click();
      await expect(itemButton).toBeVisible();

      if (width < 1024) await menu.click();
      await nav.getByRole('button', { name: 'Events', exact: true }).click();
      const addEvent = page.getByRole('button', { name: 'Add event' });
      await addEvent.click();
      const dialog = page.getByRole('dialog', { name: 'Add event' });
      await expect(dialog.getByLabel('Event name')).toBeVisible();
      const box = await dialog.boundingBox();
      expect(box?.x).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? Infinity)).toBeLessThanOrEqual(width);
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(addEvent).toBeVisible();
      expect(errors).toEqual([]);
    });

    test(`driver event and trip controls at ${width}px`, async ({ page }, testInfo) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
      await mockWorkspace(page, 'DRIVER');
      await page.route('**/api/v1/events?*', (route) => route.fulfill({ json: { data: [{ ...upcomingEvent, startsAt: '2026-11-25T12:00:00Z' }, event], pagination } }));
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'Your events' })).toBeVisible();
      await expect(page.getByRole('complementary', { name: 'Admin sidebar' })).toHaveCount(0);
      await expect(page.locator('.driver-event-card').first()).toContainText(upcomingEvent.name);
      const eventCard = page.getByRole('button', { name: /Riverside reception/ });
      await eventCard.click();
      const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
      await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText(event.name);
      const eventSummary = page.getByRole('region', { name: event.name });
      await expect(eventSummary.getByRole('heading', { name: event.name })).toBeFocused();
      await expect(eventSummary.locator('time')).toHaveAttribute('datetime', event.startsAt);
      await expect(eventSummary.getByText(event.location)).toBeVisible();
      await expect(page.getByLabel('Load location')).toHaveCount(0);
      const plate = page.getByRole('checkbox', { name: item.name });
      await plate.check();
      const quantity = page.getByRole('spinbutton', { name: /Quantity to load/ });
      await expect(quantity).toHaveValue('50');
      await quantity.fill('2');
      await expect(quantity).toHaveAttribute('inputmode', 'numeric');
      const submit = page.getByRole('button', { name: 'Record load trip' });
      const disclosure = page.locator('.trip-form .driver-checklist-disclosure');
      const toggleChecklist = disclosure.locator('summary');
      const checklist = page.getByRole('list', { name: 'Load checklist' });
      await expect(toggleChecklist).toContainText('1 selected');
      await toggleChecklist.press('Enter');
      await expect(checklist).toBeHidden();
      await toggleChecklist.click();
      await expect(quantity).toHaveValue('2');
      if (width === 390) {
        await quantity.fill('');
        await toggleChecklist.click();
        await expect(checklist).toBeHidden();
        await submit.click();
        await expect(quantity).toBeFocused();
        await quantity.fill('2');
        expect((await quantity.boundingBox())?.y ?? 0).toBeGreaterThan((await plate.boundingBox())?.y ?? 0);
      }
      for (const control of [submit, quantity]) {
        expect((await control.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(48);
      }
      if (width < 640) await expect(submit).toHaveCSS('position', 'sticky');
      await assertNoPageOverflow(page);
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        window.scrollTo(0, 0);
      });
      await page.screenshot({ path: testInfo.outputPath('driver.png'), fullPage: true });
      await submit.click();
      await expect(page.getByRole('region', { name: /Notifications/ }).getByText('Load trip recorded.')).toBeVisible();
      const trip = page.locator('.driver-event-detail .event-trip').first();
      const tripHeading = trip.locator('summary');
      await expect(tripHeading).toContainText('Recorded by Layout Driver');
      await expect(trip.getByText(item.name)).toBeHidden();
      expect((await tripHeading.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await tripHeading.press('Enter');
      await expect(trip.getByText(item.name)).toBeVisible();
      await expect(trip.getByText('2 loaded', { exact: true })).toBeVisible();
      await assertNoPageOverflow(page);
      if (width === 390 || width === 1440) {
        await trip.screenshot({ path: testInfo.outputPath('driver-trip-expanded.png'), style: '[data-sonner-toaster] { visibility: hidden; }' });
      }
      await tripHeading.click();
      await expect(trip.getByText(item.name)).toBeHidden();
      await tripHeading.click();
      await trip.getByRole('button', { name: 'Correct this trip' }).click();
      await expect(page.getByRole('heading', { name: 'Review trip details' })).toBeVisible();
      await expect(page.getByRole('spinbutton', { name: 'Loaded quantity' })).toHaveValue('2');
      await page.getByRole('button', { name: 'Cancel correction' }).click();
      await page.getByRole('button', { name: 'Unload return' }).click();
      await expect(page.getByRole('button', { name: 'Unload return' })).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByLabel('Return warehouse')).toHaveCount(0);
      await expect(page.getByRole('spinbutton', { name: 'Returned intact' })).toBeVisible();
      await assertNoPageOverflow(page);
      await breadcrumb.getByRole('button', { name: 'All events' }).click();
      await expect(eventCard).toBeFocused();
      expect(errors).toEqual([]);
    });
  });
}

test('admin loading and retry states and driver empty state', async ({ page }, testInfo) => {
  await mockWorkspace(page, 'ADMIN');
  let unavailable = true;
  let sendError = () => {};
  const firstResponse = new Promise<void>((resolve) => { sendError = resolve; });
  await page.route('**/api/v1/reports/overview', async (route) => {
    await firstResponse;
    if (!unavailable) return route.fallback();
    return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Try again shortly', requestId: 'layout-test' } } });
  });
  await page.goto('/');
  try {
    const loader = page.getByRole('status').filter({ hasText: 'Loading operations totals' });
    await expect(loader).toBeVisible();
    await expect(loader.locator('.skeleton-metric')).toHaveCount(4);
    await expect(loader.getByRole('button')).toHaveCount(0);
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await assertNoPageOverflow(page);
      await page.screenshot({ path: testInfo.outputPath(`overview-loading-${width}.png`) });
    }
  } finally {
    sendError();
  }
  await expect(page.getByRole('alert').filter({ hasText: 'Could not load operations totals' })).toBeVisible({ timeout: 15_000 });
  unavailable = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('region', { name: 'Operations totals' }).getByText('View events')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Loading operations totals' })).toHaveCount(0);
  await page.unroute('**/api/v1/**');
  await mockWorkspace(page, 'DRIVER', { empty: true });
  await page.reload();
  await expect(page.getByText('No events assigned yet')).toBeVisible();
});

test('icon-only refresh shows a tooltip on hover and keyboard focus and keeps existing totals while refreshing', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, 'ADMIN');
  let completeRefresh = () => {};
  const response = new Promise<void>((resolve) => { completeRefresh = resolve; });
  let requests = 0;
  await page.route('**/api/v1/reports/overview', async (route) => {
    requests += 1;
    if (requests > 1) await response;
    return route.fallback();
  });
  await page.goto('/');
  const refresh = page.getByRole('button', { name: 'Refresh overview' });
  await expect(refresh).toBeEnabled();
  await expect(refresh).toHaveText('');
  await expect(refresh).toHaveCSS('width', '32px');
  await expect(refresh).toHaveCSS('border-top-width', '0px');
  await refresh.hover();
  await expect(refresh).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toHaveText('Refresh overview');
  await page.getByRole('heading', { name: 'Operations overview' }).hover();
  await page.mouse.move(420, 265, { steps: 5 });
  await expect(tooltip).toHaveCount(0);
  await refresh.focus();
  await expect(tooltip).toHaveText('Refresh overview');
  await page.keyboard.press('Escape');
  await expect(tooltip).toHaveCount(0);
  await expect(refresh).toBeFocused();
  await refresh.press('Enter');
  try {
    await expect(refresh).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByRole('region', { name: 'Operations totals' }).getByText('View events')).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Loading operations totals' })).toHaveCount(0);
  } finally {
    completeRefresh();
  }
  await expect(refresh).toBeEnabled();
  expect(requests).toBe(2);
});

test('overview event picker pages 1,000 events and searches beyond the loaded results', async ({ page }, testInfo) => {
  await mockWorkspace(page, 'ADMIN');
  await page.setViewportSize({ width: 390, height: 844 });
  const requests: URLSearchParams[] = [];
  let fullListRequests = 0;
  const records = Array.from({ length: 1000 }, (_, index) => ({
    ...event, id: (index + 1).toString(16).padStart(24, '0'),
    name: index === 0 ? 'Archived reception' : `Scheduled event ${index + 1}`,
    startsAt: index === 0 ? '2026-11-27T18:30:00.000Z' : event.startsAt
  }));
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/v1/events') fullListRequests++;
  });
  await page.route('**/api/v1/events/manage?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    requests.push(params);
    return route.fulfill({ json: eventPickerPage(records, params) });
  });
  await page.goto('/');
  const trigger = page.getByRole('button', { name: /^Choose event/ });
  await expect(trigger).toBeVisible();
  expect(requests).toHaveLength(0);
  await trigger.click();
  const results = page.getByRole('listbox', { name: 'Events' });
  const options = results.getByRole('option');
  await expect(options).toHaveCount(51);
  expect(requests).toHaveLength(1);
  expect(requests[0]?.get('limit')).toBe('50');
  await expect(options.nth(1)).toHaveText('Scheduled event 1000');
  const loadMore = page.getByRole('button', { name: 'Load more events' });
  const surface = page.locator('.overview-event-picker .searchable-picker-surface');
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(loadMore).toBeVisible();
    await expect.poll(() => loadMore.evaluate((button) => {
      const { left, width, top, bottom } = button.getBoundingClientRect();
      return [top + 2, bottom - 2].every((y) => button.contains(document.elementFromPoint(left + width / 2, y)));
    })).toBe(true);
    await surface.screenshot({ path: testInfo.outputPath(`event-picker-paging-${width}.png`) });
  }
  await page.setViewportSize({ width: 390, height: 844 });

  await results.evaluate((list) => { list.scrollTop = list.scrollHeight; });
  await expect(options).toHaveCount(101);
  expect(requests[1]?.get('after')).toBe(records[950]?.id);
  await loadMore.press('Enter');
  await expect(options).toHaveCount(151);
  expect(requests[2]?.get('after')).toBe(records[900]?.id);

  const search = page.getByRole('combobox', { name: 'Search events' });
  await search.pressSequentially('Archived reception', { delay: 20 });
  await expect(options).toHaveText(['Archived reception']);
  expect(requests.filter((request) => request.has('search')).map((request) => request.get('search'))).toEqual(['Archived reception']);
  expect(requests.at(-1)?.get('searchBy')).toBe('name');
  expect(requests.at(-1)?.has('after')).toBe(false);
  await search.fill('');
  await page.getByLabel('Filter events by date', { exact: true }).fill('2026-11-28');
  await expect(options).toHaveText(['Archived reception']);
  expect(Object.fromEntries(requests.at(-1) ?? [])).toMatchObject({ from: '2026-11-28', to: '2026-11-28', limit: '50' });
  expect(requests.at(-1)?.has('after')).toBe(false);
  expect(fullListRequests).toBe(0);
  await assertNoPageOverflow(page);
});

test('overview event picker searches, supports keyboard selection, and fits mobile and desktop', async ({ page }, testInfo) => {
  await mockWorkspace(page, 'ADMIN');
  await page.route('**/api/v1/events/manage?*', (route) => route.fulfill({
    json: eventPickerPage([event, { ...upcomingEvent, startsAt: '2026-11-27T18:30:00.000Z' }], new URL(route.request().url()).searchParams)
  }));
  await page.goto('/');
  const trigger = page.getByRole('button', { name: /^Choose event/ });
  const search = page.getByRole('combobox', { name: 'Search events' });
  const date = page.getByLabel('Filter events by date', { exact: true });
  const results = page.getByRole('listbox', { name: 'Events' });
  await expect(trigger).toBeEnabled();
  await trigger.press('ArrowDown');
  await expect(search).toBeFocused();
  await search.fill('no matching event');
  await expect(page.getByText('No events match your search.')).toBeVisible();
  await search.fill('riverside reception');
  const option = results.getByRole('option', { name: /Riverside reception/ });
  await expect(results.getByRole('option')).toHaveCount(1);
  await search.press('ArrowDown');
  await expect(search).toHaveAttribute('aria-activedescendant', (await option.getAttribute('id')) ?? '');
  await search.press('Enter');
  await expect(trigger).toHaveAccessibleName(`Choose event ${event.name}`);
  await expect(trigger).toBeFocused();

  for (const width of widths) {
    await page.setViewportSize({ width, height: 864 });
    await trigger.click();
    await expect(option).toHaveAttribute('aria-selected', 'true');
    await expect(option).toHaveAccessibleName(event.name);
    await expect(option).toBeInViewport();
    await expect(trigger).toHaveCSS('min-height', width < 768 ? '44px' : '34px');
    await expect(trigger).toHaveCSS('width', '248px');
    await expect(trigger).toHaveCSS('border-radius', '13px');
    await assertNoPageOverflow(page);
    if (width === 390 || width === 1440) await page.screenshot({ path: testInfo.outputPath(`event-picker-${width}.png`) });
    await date.fill('2026-11-28');
    await expect(results.getByRole('option')).toHaveText([upcomingEvent.name]);
    await expect(trigger).toHaveAccessibleName(`Choose event ${event.name}`);
    await assertNoPageOverflow(page);
    if (width === 390 || width === 1440) await page.locator('.overview-event-picker').locator('.searchable-picker-surface')
      .screenshot({ path: testInfo.outputPath(`event-picker-date-${width}.png`) });
    await page.getByRole('button', { name: 'Clear date filter', exact: true }).click();
    await expect(date).toBeFocused();
    await search.press('Escape');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(trigger).toBeFocused();
  }

  await trigger.click();
  await date.fill('2026-11-28');
  await search.fill('Riverside');
  await expect(page.getByText('No events match your search.')).toBeVisible();
  await search.fill('');
  await date.fill('2026-11-29');
  await expect(page.getByText('No events scheduled for this date.')).toBeVisible();
  await date.press('Escape');
  await trigger.click();
  await expect(date).toHaveValue('2026-11-29');
  await page.getByRole('button', { name: 'Clear date filter', exact: true }).click();
  await expect(results.getByRole('option')).toHaveCount(3);
  await page.getByRole('heading', { name: 'Operations overview' }).click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await selectOverviewEvent(page, 'All events');
  await expect(trigger).toHaveAccessibleName('Choose event All events');
});

test('operations overview loads activity after choosing an event and resets pagination on change', async ({ page }) => {
  await mockWorkspace(page, 'ADMIN');
  await page.goto('/');
  const activity = page.getByRole('region', { name: 'Event activity' });
  const picker = page.getByRole('button', { name: /^Choose event/ });
  const balance = page.getByRole('button', { name: /^Invoice balance due/ });
  await expect(picker).toContainText('All events');
  await expect(balance).toContainText('₹7,500.00');
  await expect(activity.getByRole('heading', { name: 'Stock trips' })).toHaveCount(0);
  await selectOverviewEvent(page, event.name);
  await expect(activity.getByText(/by Dev Rao/)).toBeVisible();
  await expect(activity.getByText(/INV-002/)).toBeVisible();
  await expect(activity.getByText(/Waived ₹1,000.00/)).toBeVisible();
  await expect(balance).toContainText('₹7,000.00');
  await expect(activity.getByRole('heading', { name: 'Workforce ledger' })).toHaveCount(0);
  await activity.locator('.audit-card').filter({ has: page.getByRole('heading', { name: 'Stock trips' }) })
    .getByRole('button', { name: 'Load next page', exact: true }).click();
  await expect(activity.getByText(/by Noor Shah/)).toBeVisible();
  await activity.locator('.audit-card').filter({ has: page.getByRole('heading', { name: 'Invoices', exact: true }) })
    .getByRole('button', { name: 'Load next page', exact: true }).click();
  await expect(activity.getByText(/INV-003/)).toBeVisible();
  await expect(balance).toContainText('₹7,000.00');
  await selectOverviewEvent(page, upcomingEvent.name);
  await expect(activity.getByText('No records yet.').first()).toBeVisible();
  await expect(balance).toContainText('₹0.00');
  await selectOverviewEvent(page, event.name);
  await expect(activity.getByText(/by Dev Rao/)).toBeVisible();
  await selectOverviewEvent(page, 'All events');
  await expect(balance).toContainText('₹7,500.00');
});

for (const width of [390, 1440]) {
  test(`invoice balance card opens one invoice directly or offers a choice at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await mockWorkspace(page, 'ADMIN');
    const customerId = '64b000000000000000000009';
    const invoice = {
      id: '64b000000000000000000008', eventId, customerId, currency: 'INR', status: 'ISSUED', invoiceNumber: 'INV-2026-002',
      lines: [{ description: item.name, quantity: 1, lineSubtotalMinor: 700000, discountMinor: 0 }],
      subtotalMinor: 700000, discountMinor: 0, taxRateBps: 0, taxMinor: 0, totalMinor: 700000,
      paidMinor: 0, creditedMinor: 0, dueMinor: 700000, paymentStatus: 'UNPAID', createdAt: event.startsAt
    };
    const otherInvoice = { ...invoice, id: '64b000000000000000000013', eventId: upcomingEvent.id, invoiceNumber: 'INV-2026-003' };
    const payment = { id: 'shortcut-payment', amountMinor: 700000, paymentMethod: 'UPI', createdAt: event.startsAt };
    await page.route('**/api/v1/events/manage?*', (route) => route.fulfill({ json: { data: [{ ...event, status: 'CLOSED' }], pagination: eventPagination } }));
    await page.route('**/customers?*', (route) => route.fulfill({ json: { data: [{ id: customerId, name: 'Riverside' }], pagination } }));
    await page.route('**/invoices?*', (route) => {
      const params = new URL(route.request().url()).searchParams;
      const matches = params.has('eventId') ? [invoice] : [invoice, otherInvoice];
      return route.fulfill({ json: { data: matches.filter((row) => params.get('balance') !== 'PENDING' || row.dueMinor > 0), pagination } });
    });
    await page.route(`**/invoices/${invoice.id}`, (route) => route.fulfill({ json: { data: invoice } }));
    await page.route(`**/invoices/${otherInvoice.id}`, (route) => route.fulfill({ json: { data: otherInvoice } }));
    await page.route('**/invoices/*/payments?*', (route) => route.fulfill({ json: { data: [], pagination } }));
    await page.route(`**/invoices/${invoice.id}/payments`, (route) => {
      expect(route.request().postDataJSON()).toMatchObject({ amountMinor: payment.amountMinor });
      Object.assign(invoice, { paidMinor: invoice.totalMinor, dueMinor: 0, paymentStatus: 'PAID' });
      return route.fulfill({ status: 201, json: { data: payment, invoice } });
    });
    await page.route('**/invoices/*/credit-notes?*', (route) => route.fulfill({ json: { data: [], pagination } }));
    await page.goto('/');

    const balance = page.getByRole('button', { name: /^Invoice balance due/ });
    const register = page.getByRole('region', { name: 'Invoices and payments' });
    const overviewNav = width === 390
      ? page.getByRole('navigation', { name: 'Quick navigation' }).getByRole('button', { name: 'Overview', exact: true })
      : page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('button', { name: 'Operations overview', exact: true });

    for (const selectedEvent of ['', eventId]) {
      if (selectedEvent) await selectOverviewEvent(page, event.name);
      const requested = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/v1/invoices');
      if (selectedEvent) await balance.click();
      else await balance.press('Enter');
      const params = new URL((await requested).url()).searchParams;
      expect(params.get('eventId')).toBe(selectedEvent || null);
      expect(params.get('balance')).toBe('PENDING');
      if (!selectedEvent) {
        await expect(register.getByRole('heading', { name: 'Invoices and payments' })).toBeFocused();
        await expect(register.getByRole('button', { name: new RegExp(`Open invoice ${invoice.invoiceNumber}`) })).toBeVisible();
        await register.getByRole('button', { name: new RegExp(`Open invoice ${otherInvoice.invoiceNumber}`) }).click();
      }
      const detailName = `Invoice ${selectedEvent ? invoice.invoiceNumber : otherInvoice.invoiceNumber}`;
      const detail = page.getByRole('region', { name: detailName, exact: true });
      const heading = detail.getByRole('heading', { name: detailName, exact: true });
      await expect(heading).toBeFocused();
      await expect(heading).toBeInViewport();
      await expect(detail.getByText('Payment', { exact: true })).toBeVisible();
      const backToInvoices = page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('button', { name: 'Back to invoices' });
      await expect(backToInvoices).toBeInViewport();
      await assertNoPageOverflow(page);
      if (selectedEvent) await page.screenshot({ path: testInfo.outputPath('invoice-balance-shortcut.png') });
      if (selectedEvent && width === 390) {
        await detail.getByText('Payment', { exact: true }).click();
        await detail.getByRole('spinbutton', { name: 'Payment (INR)' }).fill('7001');
        await detail.getByRole('button', { name: 'Record payment' }).click();
        await expect(detail.getByText('Enter a payment from', { exact: false })).toBeVisible();
        await detail.getByRole('spinbutton', { name: 'Payment (INR)' }).fill('7000');
        await detail.getByRole('button', { name: 'Record payment' }).click();
        await expect(detail.getByText(/Due ₹0.00/)).toBeVisible();
      }
      await backToInvoices.click();
      if (width === 390) {
        await register.getByRole('button', { name: `Filters ${selectedEvent ? '2' : '1'} active` }).click();
      }
      await expect(register.getByRole('button', { name: `Event ${selectedEvent ? event.name : 'All events'}`, exact: true })).toBeVisible();
      await expect(register.getByRole('combobox', { name: 'Balance', exact: true })).toHaveValue('PENDING');
      await overviewNav.click();
    }

    if (width === 390) await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.getByRole('button', { name: 'Customers & billing', exact: true }).click();
    if (width === 390) await register.getByRole('button', { name: 'Filters', exact: true }).click();
    await expect(register.getByRole('button', { name: 'Event All events', exact: true })).toBeVisible();
    await expect(register.getByRole('combobox', { name: 'Balance', exact: true })).toHaveValue('');
  });
}

for (const invoiceKind of ['settled', 'draft', 'none'] as const) {
  test(`invoice balance shortcut checks all invoices for an event with no pending balance (${invoiceKind})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockWorkspace(page, 'ADMIN');
    const selectedEvent = { ...upcomingEvent, name: 'Event 5' };
    const invoice = {
      id: '64b000000000000000000014', eventId: selectedEvent.id, customerId: 'customer-5', currency: 'INR',
      status: invoiceKind === 'draft' ? 'DRAFT' : 'ISSUED', invoiceNumber: invoiceKind === 'draft' ? undefined : 'INV-2026-005',
      lines: [{ description: item.name, quantity: 1, lineSubtotalMinor: 50000, discountMinor: 0 }],
      subtotalMinor: 50000, discountMinor: 0, taxRateBps: 0, taxMinor: 0, totalMinor: 50000,
      paidMinor: invoiceKind === 'draft' ? 0 : 50000, creditedMinor: 0, dueMinor: invoiceKind === 'draft' ? 50000 : 0,
      paymentStatus: invoiceKind === 'draft' ? 'NOT_PAYABLE' : 'PAID', createdAt: event.startsAt
    };
    await page.route(/\/api\/v1\/events$/, (route) => route.fulfill({ json: { data: [selectedEvent] } }));
    await page.route('**/api/v1/events/manage?*', (route) => route.fulfill({
      json: eventPickerPage([selectedEvent], new URL(route.request().url()).searchParams)
    }));
    await page.route('**/customers?*', (route) => route.fulfill({ json: { data: [], pagination } }));
    const requestedBalances: (string | null)[] = [];
    await page.route('**/invoices?*', (route) => {
      const params = new URL(route.request().url()).searchParams;
      expect(params.get('eventId')).toBe(selectedEvent.id);
      requestedBalances.push(params.get('balance'));
      return route.fulfill({ json: { data: params.has('balance') || invoiceKind === 'none' ? [] : [invoice], pagination } });
    });
    await page.route(`**/invoices/${invoice.id}`, (route) => route.fulfill({ json: { data: invoice } }));
    await page.route('**/invoices/*/payments?*', (route) => route.fulfill({ json: { data: [], pagination } }));
    await page.route('**/invoices/*/credit-notes?*', (route) => route.fulfill({ json: { data: [], pagination } }));
    await page.goto('/');
    await selectOverviewEvent(page, selectedEvent.name);
    const card = page.getByRole('button', { name: /^Invoice balance due/ });
    await expect(card).toContainText('₹0.00');
    await card.click();

    if (invoiceKind === 'none') await expect(page.getByText('No invoices are linked to this event.')).toBeVisible();
    else if (invoiceKind === 'draft') await expect(page.getByRole('region', { name: 'Draft invoice' }).getByRole('button', { name: 'Edit draft' })).toBeVisible();
    else await expect(page.getByRole('region', { name: 'Invoice INV-2026-005' }).getByText(/Due ₹0.00/)).toBeVisible();
    expect(requestedBalances).toEqual(['PENDING', null]);
  });
}

test('event activity shows compact stock sentences with quantities, actors and dates', async ({ page }, testInfo) => {
  await mockWorkspace(page, 'ADMIN');
  const date = '2026-11-30T13:30:00.000Z';
  const trip = { eventId, locationId, actorClerkUserId: 'layout-user', actorDisplayName: 'Dev Rao', createdAt: date };
  const movement = { itemId, locationId, createdAt: date, actorDisplayName: 'Jamal Khan' };
  await page.route(`**/reports/events/${eventId}/audit?*`, (route) => {
    expect(new URL(route.request().url()).searchParams.get('movementView')).toBe('activity');
    return route.fulfill({ json: { data: {
      event,
      stock: {
        items: [item, { ...secondItem, unit: 'boxes' }],
        trips: { data: [
          { ...trip, id: 'load', operation: 'LOAD', lines: [{ itemId, quantity: 50 }, { itemId: secondItemId, quantity: 1 }] },
          { ...trip, id: 'unload', operation: 'UNLOAD', returnCreditTiming: 'EVENT_CLOSE', lines: [{ itemId, quantity: 40, missingQuantity: 10 }] }
        ], pagination },
        movements: { data: [
          { ...movement, id: 'reserve', operation: 'RESERVE', quantityDelta: -50, reservedDelta: 50, reason: 'Event stock allocation' },
          { ...movement, createdAt: '2026-11-30T13:33:00.000Z', id: 'release', operation: 'RETURN_RELEASE', quantityDelta: 40, reason: 'Returned stock released at event close' },
          { ...movement, createdAt: '2026-11-30T13:39:00.000Z', id: 'restore', operation: 'RESTORE', quantityDelta: 10, reason: 'Found at the venue' }
        ], pagination },
        reconciliation: { id: 'reconciliation', actorDisplayName: 'Jamal Khan', createdAt: '2026-11-30T13:31:00.000Z', lines: [{ itemId, locationId, quantity: 10, missingQuantity: 10, damagedQuantity: 0 }] }
      },
      invoiceSummary: overview.invoices,
      invoices: { data: [], pagination },
      payments: { data: [{ id: 'payment', invoiceId: 'invoice', amountMinor: 50000, paymentMethod: 'BANK_TRANSFER', createdAt: date }], pagination }
    } } });
  });
  await page.setViewportSize({ width: 390, height: 880 });
  await page.goto('/');
  await selectOverviewEvent(page, event.name);
  const activity = page.getByRole('region', { name: 'Event activity' });
  const trips = activity.getByRole('region', { name: 'Stock trips' });
  const updates = activity.getByRole('region', { name: 'Stock updates' });
  const loaded = trips.getByRole('listitem').filter({ hasText: '50 pieces White dinner plate loaded by Dev Rao' });
  await expect(loaded).toBeVisible();
  await expect(loaded.locator('strong')).toHaveText(['50 pieces', item.name, 'Dev Rao']);
  await expect(loaded.locator('time')).toHaveAttribute('datetime', date);
  await expect(trips.getByRole('listitem').filter({ hasText: '1 box Glass water jug loaded by Dev Rao' })).toBeVisible();
  await expect(trips.getByRole('listitem').filter({ hasText: '40 pieces White dinner plate unloaded by Dev Rao' })).toContainText('Held until close');
  await expect(trips.getByRole('listitem').filter({ hasText: '10 pieces White dinner plate reported missing by Dev Rao' })).toBeVisible();
  await expect(updates.getByRole('listitem')).toHaveText([
    /50 pieces White dinner plate allocated by Jamal Khan [(]/,
    /10 pieces White dinner plate confirmed missing by Jamal Khan [(]/,
    /40 pieces White dinner plate released at event close by Jamal Khan [(]/,
    /10 pieces White dinner plate restored by Jamal Khan [(].*Found at the venue/
  ]);
  await expect(updates.getByRole('listitem').first().locator('strong')).toHaveText(['50 pieces', item.name, 'Jamal Khan']);
  await expect(updates.getByRole('listitem').first().locator('time')).toHaveAttribute('datetime', date);
  await expect(activity.getByText('Bank transfer', { exact: true })).toBeVisible();
  await expect(activity.getByText(/LOAD · 0|RETURN_RELEASE|-50/)).toHaveCount(0);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await assertNoPageOverflow(page);
    if (width === 390 || width === 1440) await activity.screenshot({ path: testInfo.outputPath(`event-activity-${width}.png`) });
  }
});

test('overview shows event missing items and restoration history and links to Events and Stock management', async ({ page }, testInfo) => {
  await mockWorkspace(page, 'ADMIN');
  const reported = { id: 'reported', type: 'REPORTED', reason: null, createdAt: event.startsAt,
    actorDisplayName: 'Noor Shah', actorRole: 'DRIVER', actorRoleIsCurrent: false,
    items: [{ itemId, itemName: item.name, quantity: 4 }] };
  await page.route(`**/reports/events/${eventId}/missing-stock?*`, (route) => {
    const nextPage = new URL(route.request().url()).searchParams.has('after');
    return route.fulfill({ json: { data: {
      status: 'CONFIRMED', remainingQuantity: 2, restoredQuantity: 3,
      items: [
        { itemId, itemName: item.name, missingQuantity: 4, restoredQuantity: 2, remainingQuantity: 2,
          invoices: [{ id: 'invoice-1', invoiceNumber: 'INV-2026-001', totalMinor: 20000, paidMinor: 12000, creditedMinor: 3000, dueMinor: 5000,
            createdAt: event.startsAt, createdByDisplayName: 'Dev Rao', activity: [
              { id: 'payment-1', type: 'PAYMENT', amountMinor: 12000, actorDisplayName: 'Dev Rao', createdAt: '2026-11-27T11:00:00.000Z' },
              { id: 'waiver-1', type: 'WAIVER', amountMinor: 3000, actorDisplayName: 'Dev Rao', createdAt: '2026-11-27T12:00:00.000Z' }
            ] }] },
        { itemId: secondItemId, itemName: secondItem.name, missingQuantity: 1, restoredQuantity: 1, remainingQuantity: 0,
          invoices: [{ id: 'invoice-2', invoiceNumber: 'INV-2026-002', paidMinor: 0, creditedMinor: 8000, dueMinor: 0 }] }
      ],
      history: {
        data: [nextPage
          ? reported
          : { id: 'latest-restore', type: 'RESTORED', reason: 'Found in the warehouse', createdAt: '2026-11-27T13:00:00.000Z',
            actorDisplayName: 'Dev Rao', actorRole: 'ADMIN', actorRoleIsCurrent: false, items: [{ itemId, itemName: item.name, quantity: 2 }] }],
        pagination: { nextCursor: nextPage ? null : '2026-11-27T13:00:00.000Z~64b000000000000000000011' }
      }
    } } });
  });
  await page.route(`**/reports/events/${upcomingEvent.id}/missing-stock?*`, (route) => route.fulfill({ json: { data: {
    status: 'REPORTED', remainingQuantity: 1, restoredQuantity: 0,
    items: [{ itemId: secondItemId, itemName: secondItem.name, missingQuantity: 1, restoredQuantity: 0, remainingQuantity: 1, invoices: [] }],
    history: { data: [
      { ...reported, id: 'corrected', type: 'CORRECTED', actorRoleIsCurrent: true, reason: 'Count corrected at unloading', items: [{ itemId, itemName: item.name, quantity: 0 }] },
      { ...reported, items: [{ itemId: secondItemId, itemName: secondItem.name, quantity: 1 }] }
    ], pagination }
  } } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const totals = page.getByRole('region', { name: 'Operations totals' });
  const missing = totals.getByRole('button', { name: /^Missing items/ });
  const summaryCounts = missing.locator('.missing-stock-summary strong');
  await expect(missing).toBeDisabled();
  await expect(summaryCounts).toHaveText(['—', '—', '—']);
  await expect(totals.getByRole('article').filter({ hasText: 'Out on event' })).toContainText('Units out or awaiting event close');
  await expect(totals.getByRole('article').filter({ hasText: 'Out on event' })).not.toContainText(/damaged|missing/);
  await selectOverviewEvent(page, event.name);
  await expect(missing.locator('.missing-stock-count-label')).toHaveText(['Total missing', 'Restored', 'Pending restore']);
  await expect(summaryCounts).toHaveText(['5', '3', '2']);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await assertNoPageOverflow(page);
    const tops = await missing.locator('.missing-stock-count').evaluateAll((counts) => counts.map((count) => count.getBoundingClientRect().top));
    expect(new Set(tops).size).toBe(1);
    if (width === 390 || width === 1440) await missing.screenshot({ path: testInfo.outputPath(`missing-stock-summary-${width}.png`) });
  }
  await page.setViewportSize({ width: 390, height: 540 });
  await missing.press('Enter');

  const dialog = page.getByRole('dialog', { name: 'Missing items' });
  await expect(dialog.getByText(event.name, { exact: true })).toBeVisible();
  const balances = dialog.getByRole('region', { name: 'Item balances and billing' });
  const chartHelp = balances.getByRole('button', { name: 'About missing stock by item' });
  await chartHelp.click();
  await expect(balances.getByText(/The solid portion is restored/)).toBeVisible();
  await chartHelp.press('Escape');
  await expect(chartHelp).toHaveAttribute('aria-expanded', 'false');
  await expect(dialog).toBeVisible();
  const chart = balances.getByRole('group', { name: 'Missing stock by item' });
  await chart.getByRole('button', { name: /White dinner plate.*4 missing.*2 restored.*2 pending restore/ }).click();
  await expect(balances.locator('.missing-stock-list > li').first()).toBeFocused();
  await expect(balances.locator('.missing-stock-counts').nth(0).locator('dd')).toHaveText(['4', '2', '2']);
  await expect(balances.locator('.missing-stock-counts').nth(1).locator('dd')).toHaveText(['1', '1', '0']);
  const billed = balances.getByRole('list', { name: 'Invoice INV-2026-001' });
  await expect(billed.getByRole('listitem').filter({ hasText: 'Invoice INV-2026-001 totals ₹200.00 · Created by Dev Rao' }).locator('time')).toHaveAttribute('datetime', event.startsAt);
  await expect(billed.getByRole('listitem').filter({ hasText: '₹120.00 payment received for Invoice INV-2026-001 · Recorded by Dev Rao' }).locator('time')).toHaveAttribute('datetime', '2026-11-27T11:00:00.000Z');
  await expect(billed.getByRole('listitem').filter({ hasText: '₹30.00 waived for Invoice INV-2026-001 · Recorded by Dev Rao' }).locator('time')).toHaveAttribute('datetime', '2026-11-27T12:00:00.000Z');
  const unpaid = balances.getByRole('list', { name: 'Invoice INV-2026-002' });
  await expect(unpaid.getByText('No payment received')).toBeVisible();
  await expect(unpaid.getByText('₹80.00 waived')).toBeVisible();
  await expect(dialog.getByText('Found in the warehouse')).toBeVisible();
  const history = dialog.getByRole('region', { name: 'Missing stock history' });
  const restored = balances.getByRole('list', { name: 'Restorations' }).getByRole('listitem')
    .filter({ hasText: '2 pieces White dinner plate restored by Dev Rao (Admin)' }).locator('time');
  await expect(restored).toHaveAttribute('datetime', '2026-11-27T13:00:00.000Z');
  await dialog.getByRole('button', { name: 'Load more history' }).click();
  await expect(history.getByRole('listitem').filter({ hasText: '4 pieces White dinner plate reported missing by Noor Shah (Driver)' })).toBeVisible();
  const closeIcon = dialog.getByRole('button', { name: 'Close', exact: true });
  await expect(closeIcon).toHaveText('');
  await expect(closeIcon.locator('svg')).toBeVisible();
  await expect(closeIcon).toHaveCSS('border-top-width', '0px');
  const scrollArea = dialog.getByRole('region', { name: 'Missing item details' });
  await expect(scrollArea).toHaveCSS('scrollbar-width', 'none');
  await scrollArea.focus();
  await scrollArea.press('Home');
  await expect.poll(() => scrollArea.evaluate((element) => element.scrollTop)).toBe(0);
  await scrollArea.press('PageDown');
  await expect.poll(() => scrollArea.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await assertNoPageOverflow(page);
    await expect(closeIcon).toBeInViewport();
    const badges = balances.locator('.missing-stock-counts').first().locator('div');
    const badgeTops = await badges.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().top));
    expect(new Set(badgeTops).size).toBe(1);
    if (width === 390 || width === 1440) await page.screenshot({ path: testInfo.outputPath(`missing-stock-${width}.png`) });
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(missing).toBeFocused();
  await expect(summaryCounts).toHaveText(['5', '3', '2']);
  await missing.click();
  await dialog.click({ position: { x: 5, y: 5 } });
  await expect(dialog).toBeVisible();
  await page.mouse.click(2, 2);
  await expect(dialog).toHaveCount(0);
  await expect(missing).toBeFocused();
  await selectOverviewEvent(page, upcomingEvent.name);
  await expect(missing).toContainText('Reported before reconciliation');
  await expect(summaryCounts).toHaveText(['1', '0', '1']);
  await missing.click();
  await expect(history.getByRole('listitem').filter({ hasText: '1 unit Glass water jug reported missing by Noor Shah (Driver)' })).toBeVisible();
  await expect(history.getByRole('listitem').filter({ hasText: '0 units White dinner plate reported missing after correction by Noor Shah (Current role: Driver)' })).toBeVisible();
  await closeIcon.click();
  await expect(dialog).toHaveCount(0);
  await expect(missing).toBeFocused();

  await totals.getByRole('button', { name: /^Events/ }).click();
  await expect(page.getByRole('heading', { name: 'Events', exact: true })).toBeVisible();
  await expect(page.getByRole('main')).toBeFocused();
  await page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('button', { name: 'Operations overview' }).click();
  await totals.getByRole('button', { name: /^Available stock/ }).click();
  await expect(page.getByRole('heading', { name: 'Stock management', exact: true })).toBeVisible();
  await expect(page.getByRole('main')).toBeFocused();
});

test('driver can retry a failed trip without losing the item or quantity', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'DRIVER');
  const keys: Array<string | undefined> = [];
  let failFirst = () => {};
  const firstResponse = new Promise<void>((resolve) => { failFirst = resolve; });
  await page.route('**/api/v1/inventory/load-trips', async (route) => {
    keys.push(route.request().headers()['idempotency-key']);
    if (keys.length > 1) return route.fallback();
    await firstResponse;
    return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Could not record the trip. Try again.', requestId: 'test' } } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /Riverside reception/ }).click();
  await expect(page.getByLabel('Load location')).toHaveCount(0);
  const plate = page.getByRole('checkbox', { name: item.name });
  await plate.check();
  const quantity = page.getByRole('spinbutton', { name: /Quantity to load/ });
  await quantity.fill('3');
  const record = page.getByRole('button', { name: 'Record load trip' });
  await record.click();
  try {
    await expect(page.getByRole('button', { name: 'Saving trip…' })).toBeDisabled();
    await expect(quantity).toBeDisabled();
  } finally {
    failFirst();
  }
  await expect(page.getByRole('status').filter({ hasText: 'Could not record the trip' })).toBeVisible();
  await expect(quantity).toHaveValue('3');
  await expect(plate).toBeChecked();
  await record.click();
  await expect(page.getByRole('region', { name: /Notifications/ }).getByText('Load trip recorded.')).toBeVisible();
  expect(keys).toEqual([expect.any(String), keys[0]]);
});
