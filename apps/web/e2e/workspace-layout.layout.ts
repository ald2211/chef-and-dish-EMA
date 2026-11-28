import { expect, test, type Page } from '@playwright/test';

const widths = [360, 390, 768, 1024, 1440];
const eventId = '64b000000000000000000001';
const itemId = '64b000000000000000000002';
const locationId = '64b000000000000000000003';
const secondItemId = '64b000000000000000000004';
const event = { id: eventId, name: 'Riverside reception', startsAt: '2026-11-26T12:00:00Z', location: 'Riverside Banquet Hall, Bengaluru', status: 'ACTIVE', assignedDriverClerkUserIds: ['layout-user'] };
const upcomingEvent = { ...event, id: '64b000000000000000000006', name: 'Garden dinner', status: 'UPCOMING', startsAt: '2026-11-28T12:00:00Z' };
const item = { id: itemId, name: 'White dinner plate', sku: 'PLATE-001', unit: 'piece' };
const secondItem = { id: secondItemId, name: 'Glass water jug', sku: 'JUG-001', unit: 'piece' };
const pagination = { nextCursor: null };
const overview = {
  generatedAt: '2026-11-26T12:00:00Z',
  events: { count: 2 },
  stock: { balanceCount: 2, available: 84, reserved: 0, outOnEvent: 12, damaged: 0, missing: 0 },
  invoices: { currency: 'INR', issuedCount: 3, totalMinor: 1200000, paidMinor: 450000, creditedMinor: 0, dueMinor: 750000 },
  workforce: { currency: 'INR', workerCount: 6, earnedMinor: 500000, additionsMinor: 0, advancesMinor: 0, paymentsMinor: 200000, deductionsMinor: 0, pendingMinor: 300000 }
};

function stockBalance(id: string) {
  return { itemId: id, locationId, available: 42, reserved: 0, outOnEvent: 6, damaged: 0, missing: 0 };
}

async function mockWorkspace(page: Page, role: 'ADMIN' | 'DRIVER', options: { empty?: boolean } = {}) {
  const trips: Array<Record<string, unknown>> = [];
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/me') return route.fulfill({ json: { data: { clerkUserId: 'layout-user', role } } });
    if (path === '/api/v1/reports/overview') return route.fulfill({ json: { data: overview } });
    if (path === '/api/v1/events') return route.fulfill({ json: { data: options.empty ? [] : role === 'ADMIN' ? [upcomingEvent, event] : [event] } });
    if (path === '/api/v1/events/manage') return route.fulfill({ json: { data: [event], pagination } });
    if (path === '/api/v1/drivers') return route.fulfill({ json: { data: [] } });
    if (path === '/api/v1/inventory/items') return route.fulfill({ json: { data: [item, secondItem], pagination } });
    if (path === '/api/v1/inventory/items/stock-summary') return route.fulfill({ json: {
      data: [{ ...item, ...stockBalance(itemId), current: 48, total: 48 }], pagination
    } });
    if (path === '/api/v1/inventory/balances') return route.fulfill({ json: { data: [stockBalance(itemId)], pagination } });
    if (path === '/api/v1/inventory/movements') return route.fulfill({ json: { data: [], pagination } });
    if (path === `/api/v1/reports/events/${eventId}/audit` || path === `/api/v1/reports/events/${upcomingEvent.id}/audit`) {
      const empty = path.includes(upcomingEvent.id);
      const hasNextTrip = new URL(route.request().url()).searchParams.has('tripAfter');
      return route.fulfill({ json: { data: {
        event: empty ? upcomingEvent : event,
        stock: {
          trips: {
            data: empty ? [] : [{
              id: hasNextTrip ? 'older-trip' : 'layout-trip',
              eventId, locationId, actorClerkUserId: 'layout-user',
              actorDisplayName: hasNextTrip ? 'Noor Shah' : 'Dev Rao',
              operation: 'LOAD', createdAt: '2026-11-26T13:00:00Z', lines: [{ itemId, quantity: 12 }]
            }],
            pagination: { nextCursor: empty || hasNextTrip ? null : '64b000000000000000000007' }
          },
          movements: { data: [], pagination },
          reconciliation: null
        },
        invoices: { data: empty ? [] : [{
          id: 'layout-invoice', status: 'ISSUED', invoiceNumber: 'INV-002', totalMinor: 900000,
          paidMinor: 150000, dueMinor: 750000, paymentStatus: 'PARTIALLY_PAID', createdAt: '2026-11-26T13:30:00Z'
        }], pagination },
        payments: { data: [], pagination },
        workforceLedger: { data: [], pagination }
      } } });
    }
    if (path === `/api/v1/inventory/events/${eventId}/available-stock`) return route.fulfill({ json: { data: [stockBalance(itemId), stockBalance(secondItemId)], pagination } });
    if (path === `/api/v1/inventory/events/${eventId}/outstanding`) return route.fulfill({ json: { data: [{ itemId, locationId, quantity: 6 }] } });
    if (path === `/api/v1/inventory/events/${eventId}/trips`) return route.fulfill({ json: { data: trips } });
    if (path === '/api/v1/inventory/load-trips' || path === '/api/v1/inventory/unload-trips') {
      const body: unknown = route.request().postDataJSON();
      const trip = { id: 'layout-trip', ...(typeof body === 'object' && body !== null ? body : {}), locationId, actorClerkUserId: 'layout-user', actorDisplayName: 'Layout Driver', operation: path.endsWith('/load-trips') ? 'LOAD' : 'UNLOAD', createdAt: '2026-11-26T13:00:00Z' };
      trips.unshift(trip);
      return route.fulfill({ status: 201, json: { data: trip } });
    }
    await route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Missing layout test fixture', requestId: 'test' } } });
  });
}

async function assertNoPageOverflow(page: Page) {
  await expect.poll(() => page.locator('html').evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);
}

test('admin adds an item with a generated SKU and a custom unit', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'ADMIN');
  const counter = { name: '8 feet counter', unit: 'feets' };
  const sku = 'ITEM-64B000000000000000000002';
  await page.route('**/inventory/items', (route) => route.fulfill({ status: 201, json: { data: { id: itemId, sku, ...counter } } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Stock management', exact: true }).click();
  await page.getByRole('tab', { name: 'Add item' }).click();
  await expect(page.getByLabel('Unique SKU')).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Item name' }).fill(counter.name);
  await page.getByRole('textbox', { name: 'Unit' }).fill(counter.unit);
  const submission = page.waitForRequest('**/inventory/items');
  await page.getByRole('button', { name: 'Add item', exact: true }).click();
  expect((await submission).postDataJSON()).toEqual(counter);
  await expect(page.getByRole('heading', { name: counter.name })).toBeVisible();
  await expect(page.getByText(`${sku} · counted in ${counter.unit}`)).toBeVisible();
  await assertNoPageOverflow(page);
});

test('admin adjusts stock without choosing a warehouse', async ({ page }) => {
  await mockWorkspace(page, 'ADMIN');
  await page.route('**/inventory/stock-adjustments', (route) => route.fulfill({ status: 201, json: { data: { id: 'adjustment' } } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Stock management', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Locations' })).toHaveCount(0);
  await expect(page.getByLabel('Location', { exact: true })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Item', exact: true }).selectOption(itemId);
  await page.getByLabel('Quantity').fill('2');
  await page.getByLabel('Reason').fill('Opening stock count');
  const submission = page.waitForRequest('**/inventory/stock-adjustments');
  await page.getByRole('button', { name: 'Add stock', exact: true }).click();
  expect((await submission).postDataJSON()).toEqual({ itemId, quantityDelta: 2, reason: 'Opening stock count' });
  await expect(page.getByRole('status')).toContainText('Stock update recorded in history.');
});

test('driver loads and unloads without choosing a warehouse', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'DRIVER');
  await page.goto('/');
  await page.getByRole('button', { name: /Riverside reception/ }).click();
  await expect(page.getByLabel('Load location')).toHaveCount(0);
  await page.getByLabel('Item 1').selectOption(itemId);
  const load = page.waitForRequest('**/inventory/load-trips');
  await page.getByRole('button', { name: 'Record load trip' }).click();
  expect((await load).postDataJSON()).toEqual({ eventId, lines: [{ itemId, quantity: 1 }] });
  await expect(page.getByRole('status').filter({ hasText: 'LOAD trip recorded' })).toBeVisible();

  await page.getByRole('button', { name: 'Unload return' }).click();
  await expect(page.getByLabel('Return warehouse')).toHaveCount(0);
  await page.getByLabel('Item 1').selectOption(itemId);
  const unload = page.waitForRequest('**/inventory/unload-trips');
  await page.getByRole('button', { name: 'Record unload trip' }).click();
  expect((await unload).postDataJSON()).toEqual({ eventId, lines: [{ itemId, quantity: 1, damagedQuantity: 0, missingQuantity: 0 }] });
  await expect(page.getByRole('status').filter({ hasText: 'UNLOAD trip recorded' })).toBeVisible();
  await assertNoPageOverflow(page);
});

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
      await expect(page.getByRole('region', { name: 'Operations totals' }).getByRole('article')).toHaveCount(5);
      await expect(page.getByRole('combobox', { name: 'Choose event' })).toHaveValue('');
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
      await nav.getByRole('button', { name: 'Stock management', exact: true }).click();
      const itemStock = width < 768 ? page.getByRole('list', { name: 'Item stock' }) : page.getByRole('region', { name: 'Item stock' });
      const itemButton = itemStock.getByRole('button', { name: /White dinner plate/ });
      await expect(itemButton).toBeVisible();
      await page.getByRole('searchbox', { name: 'Search items' }).fill('wrong SKU');
      await expect(page.getByText('No items match your search')).toBeVisible();
      await page.getByRole('button', { name: 'Clear search' }).click();
      if (width < 768) {
        await expect(itemButton).toContainText('42 available');
        await expect(page.getByRole('table')).toHaveCount(0);
        await expect.poll(() => itemStock.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
        await itemButton.click();
        const locationList = page.getByRole('list', { name: 'Stock by location' });
        await locationList.getByText('Stock breakdown').click();
        await expect(locationList.getByText('Reserved')).toBeVisible();
      } else {
        await expect(itemStock.getByRole('columnheader', { name: 'Total quantity' })).toBeVisible();
        await expect(itemStock.getByRole('cell', { name: '42' })).toHaveCSS('text-align', 'right');
      }
      await assertNoPageOverflow(page);

      if (width < 1024) await menu.click();
      await nav.getByRole('button', { name: 'Events', exact: true }).click();
      const addEvent = page.getByRole('button', { name: 'Add event' });
      await addEvent.click();
      const dialog = page.getByRole('dialog', { name: 'Add event' });
      await expect(dialog.getByLabel('Event name')).toBeVisible();
      const box = await dialog.boundingBox();
      expect(box?.x).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? Infinity)).toBeLessThanOrEqual(width);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(addEvent).toBeFocused();
      expect(errors).toEqual([]);
    });

    test(`driver event and trip controls at ${width}px`, async ({ page }, testInfo) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
      await mockWorkspace(page, 'DRIVER');
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'Your events' })).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Workspace navigation' })).toHaveCount(0);
      await page.getByRole('button', { name: /Riverside reception/ }).click();
      await expect(page.getByLabel('Load location')).toHaveCount(0);
      const search = page.getByRole('searchbox', { name: 'Search trip items' });
      await search.fill('jug');
      const picker = page.getByRole('combobox', { name: 'Item 1', exact: true });
      await expect(picker.locator('option')).toHaveCount(2);
      await expect(picker.locator('option').last()).toHaveText(/Glass water jug/);
      await search.fill('plate');
      await picker.selectOption(itemId);
      const quantity = page.getByRole('spinbutton', { name: 'Loaded quantity' });
      await page.getByRole('button', { name: 'Increase loaded quantity' }).click();
      await expect(quantity).toHaveValue('2');
      await expect(quantity).toHaveAttribute('inputmode', 'numeric');
      const submit = page.getByRole('button', { name: 'Record load trip' });
      for (const control of [submit, quantity, page.getByRole('button', { name: 'Decrease loaded quantity' }), page.getByRole('button', { name: 'Increase loaded quantity' })]) {
        expect((await control.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(48);
      }
      if (width < 640) await expect(submit.locator('..')).toHaveCSS('position', 'sticky');
      await assertNoPageOverflow(page);
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        window.scrollTo(0, 0);
      });
      await page.screenshot({ path: testInfo.outputPath('driver.png'), fullPage: true });
      await submit.click();
      await expect(page.getByRole('status').filter({ hasText: 'Load trip recorded' })).toBeVisible();
      await page.getByRole('button', { name: 'Unload return' }).click();
      await expect(page.getByRole('button', { name: 'Unload return' })).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByLabel('Return warehouse')).toHaveCount(0);
      await expect(page.getByRole('spinbutton', { name: 'Returned intact' })).toBeVisible();
      await assertNoPageOverflow(page);
      expect(errors).toEqual([]);
    });
  });
}

test('admin loading and retry states and driver empty state', async ({ page }) => {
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
    await expect(page.getByRole('status').filter({ hasText: 'Loading operations totals' })).toBeVisible();
  } finally {
    sendError();
  }
  await expect(page.getByRole('alert').filter({ hasText: 'Could not load operations totals' })).toBeVisible({ timeout: 15_000 });
  unavailable = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('region', { name: 'Operations totals' })).toBeVisible();
  await page.unroute('**/api/v1/**');
  await mockWorkspace(page, 'DRIVER', { empty: true });
  await page.reload();
  await expect(page.getByText('No events assigned yet')).toBeVisible();
});

test('operations overview loads activity after choosing an event and resets pagination on change', async ({ page }) => {
  await mockWorkspace(page, 'ADMIN');
  await page.goto('/');
  const activity = page.getByRole('region', { name: 'Event activity' });
  const picker = activity.getByRole('combobox', { name: 'Choose event' });
  await expect(picker).toHaveValue('');
  await expect(activity.getByRole('heading', { name: 'Stock trips' })).toHaveCount(0);
  await picker.selectOption(eventId);
  await expect(activity.getByText(/by Dev Rao/)).toBeVisible();
  await expect(activity.getByText(/INV-002/)).toBeVisible();
  await activity.getByRole('button', { name: 'Load next page', exact: true }).click();
  await expect(activity.getByText(/by Noor Shah/)).toBeVisible();
  await picker.selectOption(upcomingEvent.id);
  await expect(activity.getByText('No records yet.').first()).toBeVisible();
  await picker.selectOption(eventId);
  await expect(activity.getByText(/by Dev Rao/)).toBeVisible();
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
  await page.getByRole('combobox', { name: 'Item 1' }).selectOption(itemId);
  const quantity = page.getByRole('spinbutton', { name: 'Loaded quantity' });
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
  await expect(page.getByRole('combobox', { name: 'Item 1' })).toHaveValue(itemId);
  await record.click();
  await expect(page.getByRole('status').filter({ hasText: 'Load trip recorded' })).toBeVisible();
  expect(keys).toEqual([expect.any(String), keys[0]]);
});
