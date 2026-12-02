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
  invoices: { currency: 'INR', issuedCount: 3, totalMinor: 1200000, paidMinor: 450000, creditedMinor: 0, dueMinor: 750000 }
};

function stockBalance(id: string) {
  return { itemId: id, locationId, available: 42, reserved: 0, outOnEvent: 6, damaged: 0, missing: 0 };
}

async function mockWorkspace(page: Page, role: 'ADMIN' | 'DRIVER', options: { empty?: boolean; missingStock?: number; reconciled?: boolean } = {}) {
  const trips: Array<Record<string, unknown>> = [];
  const balance = { ...stockBalance(itemId), missing: options.missingStock ?? 0 };
  let remaining = role === 'DRIVER' ? 50 : 0;
  let loadedQuantity = 0;
  let reportedMissingQuantity = 0;
  let awaitingCloseQuantity = 0;
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/me') return route.fulfill({ json: { data: { clerkUserId: 'layout-user', role } } });
    if (path === '/api/v1/reports/overview') return route.fulfill({ json: { data: overview } });
    if (path === '/api/v1/events') return route.fulfill({ json: { data: options.empty ? [] : role === 'ADMIN' ? [upcomingEvent, event] : [event] } });
    if (path === '/api/v1/events/manage') return route.fulfill({ json: { data: [event], pagination } });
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
          movements: { data: [], pagination },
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
          remaining += 'action' in body && body.action === 'RELEASE' ? -body.quantity : body.quantity;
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
  const stockItem = stockList.getByRole('button', { name: /White dinner plate/ });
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
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, 'ADMIN', { missingStock: 3 });
  await page.route('**/inventory/stock-adjustments', (route) => route.fulfill({ status: 201, json: { data: { id: 'adjustment' } } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Stock management', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Locations' })).toHaveCount(0);
  await expect(page.getByLabel('Location', { exact: true })).toHaveCount(0);
  const picker = page.getByRole('combobox', { name: 'Item', exact: true });
  await expect(picker.locator('option')).toHaveText(['Choose item', item.name]);
  const itemRow = page.getByRole('row', { name: new RegExp(item.name) });
  await expect(page.getByRole('columnheader', { name: 'Missing', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Damaged', exact: true })).toHaveCount(0);
  await expect(itemRow.getByRole('cell').last()).toHaveText('3');
  await picker.selectOption(itemId);
  await page.getByLabel('Quantity').fill('2');
  await page.getByLabel('Reason').fill('Opening stock count');
  const submission = page.waitForRequest('**/inventory/stock-adjustments');
  await page.getByRole('button', { name: 'Add stock', exact: true }).click();
  expect((await submission).postDataJSON()).toEqual({ itemId, quantityDelta: 2, reason: 'Opening stock count' });
  const notices = page.getByRole('region', { name: /Notifications/ });
  await expect(notices.getByText('Stock update recorded in history.')).toBeVisible();
  await notices.getByRole('button', { name: 'Close toast' }).click();
  await expect(notices.getByText('Stock update recorded in history.')).toHaveCount(0);
  await itemRow.getByRole('button', { name: new RegExp(item.name) }).click();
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
  let restored = false;
  await page.route('**/inventory/stock-restorations/sources?*', (route) => route.fulfill({ json: {
    data: [{ eventId, eventName: event.name, startsAt: event.startsAt, quantity: restored ? 1 : 3 }], pagination
  } }));
  await page.route('**/inventory/stock-restorations', (route) => {
    restored = true;
    return route.fulfill({ status: 201, json: { data: movement } });
  });
  await page.route('**/inventory/movements?*', (route) => route.fulfill({ json: { data: restored ? [movement] : [], pagination } }));
  await page.route('**/inventory/items/stock-summary?*', (route) => route.fulfill({ json: {
    data: [{ ...item, ...stockBalance(itemId), available: restored ? 44 : 42, current: restored ? 50 : 48, missing: restored ? 1 : 3, total: 51 }], pagination
  } }));
  await page.route('**/inventory/balances?*', (route) => route.fulfill({ json: {
    data: [{ ...stockBalance(itemId), available: restored ? 44 : 42, missing: restored ? 1 : 3 }], pagination
  } }));

  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Stock management', exact: true }).click();
  await page.getByRole('combobox', { name: 'Item', exact: true }).selectOption(itemId);
  await page.getByRole('combobox', { name: 'Update type', exact: true }).selectOption('RESTORE');
  await page.getByRole('combobox', { name: 'Event', exact: true }).selectOption(eventId);
  await expect(page.getByText('3 still missing from this event.')).toBeVisible();
  const quantity = page.getByRole('spinbutton', { name: /Quantity/ });
  await expect(quantity).toHaveAttribute('max', '3');
  await quantity.fill('2');
  await page.getByLabel('Reason').fill(reason);
  await assertNoPageOverflow(page);
  const submission = page.waitForRequest('**/inventory/stock-restorations');
  await page.getByRole('button', { name: 'Restore stock', exact: true }).click();
  const request = await submission;
  expect(request.postDataJSON()).toEqual({ itemId, eventId, quantity: 2, reason });
  expect(request.headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
  await expect(page.getByRole('region', { name: /Notifications/ }).getByText(`2 restored from ${event.name}.`)).toBeVisible();
  const stockItem = page.getByRole('list', { name: 'Item stock' }).getByRole('button', { name: new RegExp(item.name) });
  await expect(stockItem).toContainText('Missing 1');
  await stockItem.click();
  const historyEntry = page.getByRole('article').filter({ hasText: 'Missing stock restored' });
  await expect(historyEntry).toContainText(`Event: ${event.name}`);
  await expect(historyEntry).toContainText('+2');
  await expect(historyEntry).toContainText(reason);
  await assertNoPageOverflow(page);
});

test('admin loads event items into an invoice draft and enters one total discount', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'ADMIN');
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
  await form.getByRole('combobox', { name: 'Customer', exact: true }).selectOption(customerId);
  await form.getByRole('combobox', { name: 'Event (optional)', exact: true }).selectOption(eventId);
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
  await page.getByRole('button', { name: 'Edit draft' }).click();
  await expect(percentage).toHaveAttribute('aria-pressed', 'true');
  await expect(percentageInput).toHaveValue('5');
  await expect(price).toHaveValue('500.00');
  await expect(form.getByRole('textbox', { name: 'Description' })).toHaveValue(item.name);
  await expect(load).toBeDisabled();
});

test('admin adds a named missing item to an invoice draft', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'ADMIN', { reconciled: true });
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
  await form.getByRole('combobox', { name: 'Customer', exact: true }).selectOption(customerId);
  await form.getByRole('combobox', { name: 'Event (optional)', exact: true }).selectOption(eventId);
  await expect(form.getByText(`${description} · Qty 2`)).toBeVisible();
  await form.getByRole('button', { name: 'Add charge line' }).click();
  await expect(form.getByRole('textbox', { name: 'Description' })).toHaveValue(description);
  await assertNoPageOverflow(page);
  await form.getByRole('spinbutton', { name: 'Line price (INR)' }).fill('30');
  const submission = page.waitForRequest('**/invoices');
  await form.getByRole('button', { name: 'Save invoice draft' }).click();
  expect((await submission).postDataJSON().lines).toEqual([line]);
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
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Riverside');
  await phone.fill('+91 98765 43210');
  const save = page.getByRole('button', { name: 'Add customer', exact: true });
  await save.click();
  await expect(page.getByText('Enter a phone number that matches the selected country code.')).toBeVisible();
  await phone.fill('020 7946 0958');
  const submission = page.waitForRequest('**/customers');
  await save.click();
  expect((await submission).postDataJSON()).toEqual({ name: 'Riverside', phone: '+442079460958' });
  await expect(page.getByText('Customer created.')).toBeVisible();
  await expect(defaultCode).toBeVisible();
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
  const share = page.getByRole('button', { name: 'Share on WhatsApp' });
  await expect(share).toHaveCount(0);
  await page.getByRole('button', { name: 'Issue invoice' }).click();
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
  await expect(page.getByText(/₹50.00 waived · Original goodwill adjustment/)).toBeVisible();
  await page.getByRole('spinbutton', { name: 'Amount to waive (INR)' }).fill('350');
  await page.getByRole('textbox', { name: 'Waiver reason' }).fill('Approved final waiver');
  const review = page.getByRole('button', { name: 'Review waiver' });
  await review.click();
  const confirmation = page.getByRole('dialog', { name: 'Waive invoice balance?' });
  await expect(confirmation.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await confirmation.press('Escape');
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
    .getByRole('button', { name: 'Open event' }).click();
  await page.getByRole('button', { name: 'Invoices', exact: true }).click();
  await expect(page.getByText('Waived ₹400.00', { exact: true })).toBeVisible();
  await expect(page.getByText(/₹350.00 waived · Approved final waiver/)).toBeVisible();
});

for (const width of widths) {
  test(`admin can remove a driver only from an upcoming event at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 880 });
    await mockWorkspace(page, 'ADMIN');
    const driver = { clerkUserId: 'user_remove', displayName: 'Dev Rao', emailAddress: null };
    const otherDriver = { clerkUserId: 'user_keep', displayName: 'Noor Shah', emailAddress: null };
    const assigned = { ...upcomingEvent, assignedDriverClerkUserIds: [driver.clerkUserId, otherDriver.clerkUserId] };
    let removalRequests = 0;
    await page.route('**/api/v1/drivers', (route) => route.fulfill({ json: { data: [driver, otherDriver] } }));
    await page.route('**/api/v1/events/manage?*', (route) => route.fulfill({ json: { data: [assigned, event], pagination } }));
    await page.route(`**/api/v1/events/${assigned.id}/drivers/${driver.clerkUserId}`, async (route) => {
      expect(route.request().method()).toBe('DELETE');
      removalRequests += 1;
      assigned.assignedDriverClerkUserIds = [otherDriver.clerkUserId];
      await route.fulfill({ json: { data: assigned } });
    });
    await page.goto('/');
    if (width < 1024) await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('button', { name: 'Events', exact: true }).click();
    const card = (name: string) => page.locator('article').filter({ has: page.getByRole('heading', { name, exact: true }) });
    const driversTab = page.getByRole('navigation', { name: 'Event details sections' }).getByRole('button', { name: 'Drivers', exact: true });
    await card(assigned.name).getByRole('button', { name: 'Open event' }).click();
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
    await expect(card(assigned.name).getByText('Drivers: Noor Shah', { exact: true })).toBeVisible();
    await expect(card(assigned.name).getByRole('option', { name: 'Dev Rao', exact: true })).toHaveCount(1);
    await card(event.name).getByRole('button', { name: 'Open event' }).click();
    await driversTab.click();
    await expect(page.getByText('Assigned', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(0);
  });
}

for (const width of widths) {
  test(`admin can activate an event after assigning its first driver at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 880 });
    await mockWorkspace(page, 'ADMIN');
    const driver = { clerkUserId: 'user_driver', displayName: 'Dev Rao', emailAddress: null };
    const scheduledEvent: typeof upcomingEvent = { ...upcomingEvent, assignedDriverClerkUserIds: [] };
    await page.route('**/api/v1/drivers', (route) => route.fulfill({ json: { data: [driver] } }));
    await page.route('**/api/v1/events/manage?*', (route) => route.fulfill({ json: { data: [scheduledEvent], pagination } }));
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
    await page.getByRole('button', { name: 'Open event' }).click();
    const activate = page.getByRole('button', { name: 'Make active' });
    const guidance = page.getByText('Assign at least one driver in the Drivers tab to make this event active.');
    await expect(activate).toBeDisabled();
    await expect(guidance).toBeVisible();
    await assertNoPageOverflow(page);

    await page.getByRole('navigation', { name: 'Event details sections' }).getByRole('button', { name: 'Drivers', exact: true }).click();
    const assign = async () => {
      await page.getByRole('combobox', { name: 'Driver', exact: true }).selectOption(driver.clerkUserId);
      await page.getByRole('button', { name: 'Assign driver' }).click();
    };
    await assign();
    await expect(activate).toBeEnabled();
    await page.getByRole('button', { name: 'Remove Dev Rao' }).click();
    const dialog = page.getByRole('dialog', { name: 'Remove this driver?' });
    await dialog.getByRole('button', { name: 'Remove driver' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(activate).toBeDisabled();
    await assign();
    await expect(activate).toBeEnabled();
    await expect(guidance).toHaveCount(0);
    await activate.click();
    await expect(page.locator('.event-detail-hero').getByText('Active', { exact: true })).toBeVisible();
  });
}

test('admin allocates stock and releases unused quantities from event details', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page, 'ADMIN');
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('button', { name: 'Events', exact: true }).click();
  await page.getByRole('button', { name: 'Open event' }).click();
  await expect(page.getByRole('navigation', { name: 'Event details sections' }).getByRole('button', { name: 'Workers & earnings' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Stock allocation' }).click();
  const share = page.getByRole('link', { name: 'Share on WhatsApp' });
  await expect(page.getByText('No stock has been allocated to this event.', { exact: false })).toBeVisible();
  await expect(share).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Item', exact: true }).selectOption(itemId);
  await page.getByRole('spinbutton', { name: 'Quantity' }).fill('25');
  const allocation = page.waitForRequest((request) => request.url().includes('/reservations') && request.method() === 'POST');
  await page.getByRole('button', { name: 'Allocate stock', exact: true }).click();
  expect((await allocation).postDataJSON()).toEqual({ action: 'RESERVE', itemId, quantity: 25, reason: 'Event stock allocation' });
  await expect(page.getByRole('list', { name: 'Allocated items' })).toContainText('0 loaded · 25 remaining');
  await page.getByRole('combobox', { name: 'Action' }).selectOption('RELEASE');
  await page.getByRole('combobox', { name: 'Item', exact: true }).selectOption(itemId);
  await page.getByRole('spinbutton', { name: 'Quantity' }).fill('5');
  await page.getByRole('button', { name: 'Release stock', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Allocated items' })).toContainText('0 loaded · 20 remaining');
  await expect(share).toBeVisible();
  const shareUrl = new URL((await share.getAttribute('href')) ?? '');
  expect(shareUrl.origin).toBe('https://wa.me');
  expect(shareUrl.searchParams.get('text')).toBe(
    `*${event.name}*\n26 Nov 2026\n\n${item.name}: 20`
  );
  await assertNoPageOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('allocation.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(share).toBeVisible();
  await expect(page.getByRole('list', { name: 'Allocated items' })).toContainText('20 remaining');
  await assertNoPageOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('allocation-mobile.png'), fullPage: true });
});

test('WhatsApp stock allocation sharing formats quantities from every checklist page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'ADMIN');
  await page.route('**/events/manage?*', (route) => route.fulfill({ json: {
    data: [{ ...event, startsAt: '2026-11-26T20:00:00Z' }], pagination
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
  await page.getByRole('button', { name: 'Open event' }).click();
  await page.getByRole('button', { name: 'Stock allocation' }).click();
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

test('driver records partial and completed checklist loads and reports missing items', async ({ page }) => {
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
  await expect(checklist).toContainText('50 of 50 loaded · Done');
  await expect(plate).toBeChecked();
  await expect(plate).toBeDisabled();

  await page.getByRole('button', { name: 'Unload return' }).click();
  await expect(page.getByLabel('Damaged', { exact: true })).toHaveCount(0);
  await page.getByLabel('Item 1').selectOption(itemId);
  await page.getByLabel('Reported missing').fill('1');
  const unload = page.waitForRequest('**/inventory/unload-trips');
  await page.getByRole('button', { name: 'Record unload trip' }).click();
  expect((await unload).postDataJSON()).toEqual({ eventId, lines: [{ itemId, quantity: 1, missingQuantity: 1 }] });
  await expect(page.getByRole('region', { name: /Notifications/ }).getByText('Unload trip recorded.')).toBeVisible();
  await expect(page.getByText('4 still to return · 1 reported missing · 1 returned and awaiting close')).toBeVisible();
  await expect(page.getByText('0 damaged', { exact: false })).toHaveCount(0);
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
    await page.getByRole('button', { name: 'Open event' }).click();
    const tabs = page.getByRole('navigation', { name: 'Event details sections' });
    const overviewTab = tabs.getByRole('button', { name: 'Overview' });
    const reconciliationTab = tabs.getByRole('button', { name: 'Reconciliation' });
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

test('event overview and reconciliation separate missing reports from returns', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, 'ADMIN');
  await page.route(`**/events/${eventId}/outstanding`, (route) => route.fulfill({ json: { hasRecordedUnload: true, data: [{
    itemId, locationId, quantity: 10, remainingToReturnQuantity: 0, reportedMissingQuantity: 10, reportedDamagedQuantity: 0, awaitingCloseQuantity: 4
  }] } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('button', { name: 'Events', exact: true }).click();
  await page.getByRole('button', { name: 'Open event' }).click();
  const itemRow = page.getByRole('row', { name: /White dinner plate/ });
  await expect(itemRow.getByRole('cell').last()).toHaveText('0');
  await expect(page.getByText('10 reported missing', { exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: /damaged/i })).toHaveCount(0);
  await page.getByRole('button', { name: 'Reconciliation', exact: true }).click();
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
    await directory.getByRole('searchbox', { name: 'Search users' }).fill('missing@example.test');
    await directory.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(directory.getByText('No matching accounts')).toBeVisible();
    await directory.getByRole('button', { name: 'Clear search' }).click();
    await expect(accounts.getByText(account.emailAddress, { exact: true })).toBeVisible();
    await assertNoPageOverflow(page);
  });
}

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
    await expect(panel.locator('.invitation-toggle')).toHaveCSS('height', '32px');
    await expect(panel.locator('.invitation-toggle-indicator')).toHaveCSS('transition-duration', width === 1440 ? '0.18s' : '0s');

    await panel.getByLabel('Name', { exact: true }).fill(invitation.displayName);
    await panel.getByLabel('Email address', { exact: true }).fill(invitation.emailAddress);
    await panel.getByRole('button', { name: 'Send email invitation' }).click();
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
    await expect(panel.getByRole('button', { name: 'Open WhatsApp' })).toBeDisabled();
    await panel.getByRole('button', { name: /Country code/ }).click();
    await panel.getByRole('searchbox', { name: 'Search countries or codes' }).fill('United Kingdom');
    await panel.getByRole('button', { name: 'United Kingdom +44', exact: true }).click();
    await mobile.fill('7700 900123');
    await expect(panel.getByRole('textbox', { name: 'Workspace address' })).toHaveCount(0);
    const chat = panel.getByRole('link', { name: 'Open WhatsApp' });
    await expect(chat).toBeVisible();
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
      await expect(nav.getByRole('button', { name: 'Workforce ledger' })).toHaveCount(0);
      await nav.getByRole('button', { name: 'Stock management', exact: true }).click();
      const itemStock = width < 768 ? page.getByRole('list', { name: 'Item stock' }) : page.getByRole('table');
      const itemButton = itemStock.getByRole('button', { name: /White dinner plate/ });
      await expect(itemButton).toBeVisible();
      await page.getByRole('searchbox', { name: 'Search items' }).fill('wrong SKU');
      await expect(page.getByText('No stock items found')).toBeVisible();
      await page.getByRole('searchbox', { name: 'Search items' }).clear();
      if (width < 768) {
        await expect(itemButton).toContainText('Available');
        await expect(itemButton).toContainText('42');
        await expect(page.getByRole('table')).toHaveCount(0);
      } else {
        await expect(itemStock.getByRole('columnheader', { name: 'Total quantity' })).toBeVisible();
        await expect(itemStock.getByRole('cell', { name: '42', exact: true })).toBeVisible();
      }
      await itemButton.click();
      await expect(page.getByRole('heading', { name: 'Current quantities' })).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'Reserved', exact: true })).toBeVisible();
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
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'Your events' })).toBeVisible();
      await expect(page.getByRole('complementary', { name: 'Admin sidebar' })).toHaveCount(0);
      await page.getByRole('button', { name: /Riverside reception/ }).click();
      await expect(page.getByLabel('Load location')).toHaveCount(0);
      const plate = page.getByRole('checkbox', { name: item.name });
      await plate.check();
      const quantity = page.getByRole('spinbutton', { name: /Quantity to load/ });
      await expect(quantity).toHaveValue('50');
      await quantity.fill('2');
      await expect(quantity).toHaveAttribute('inputmode', 'numeric');
      const submit = page.getByRole('button', { name: 'Record load trip' });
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
      await page.getByRole('button', { name: 'Unload return' }).click();
      await expect(page.getByRole('button', { name: 'Unload return' })).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByLabel('Return warehouse')).toHaveCount(0);
      await expect(page.getByRole('spinbutton', { name: 'Returned intact' })).toBeVisible();
      await assertNoPageOverflow(page);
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
    await expect(loader.locator('.skeleton-metric')).toHaveCount(3);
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
  await refresh.hover();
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

test('operations overview loads activity after choosing an event and resets pagination on change', async ({ page }) => {
  await mockWorkspace(page, 'ADMIN');
  await page.goto('/');
  const activity = page.getByRole('region', { name: 'Event activity' });
  const picker = page.getByRole('combobox', { name: 'Choose event' });
  const balance = page.getByRole('region', { name: 'Operations totals' }).getByRole('article').filter({ hasText: 'Invoice balance due' });
  await expect(picker).toHaveValue('');
  await expect(balance).toContainText('₹7,500.00');
  await expect(activity.getByRole('heading', { name: 'Stock trips' })).toHaveCount(0);
  await picker.selectOption(eventId);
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
  await picker.selectOption(upcomingEvent.id);
  await expect(activity.getByText('No records yet.').first()).toBeVisible();
  await expect(balance).toContainText('₹0.00');
  await picker.selectOption(eventId);
  await expect(activity.getByText(/by Dev Rao/)).toBeVisible();
  await picker.selectOption('');
  await expect(balance).toContainText('₹7,500.00');
});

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
  await page.getByRole('combobox', { name: 'Choose event' }).selectOption(eventId);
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
          invoices: [{ id: 'invoice-1', invoiceNumber: 'INV-2026-001', paidMinor: 12000, creditedMinor: 3000, dueMinor: 5000 }] },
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
    history: { data: [{ ...reported, items: [{ itemId: secondItemId, itemName: secondItem.name, quantity: 1 }] }], pagination }
  } } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const totals = page.getByRole('region', { name: 'Operations totals' });
  const missing = totals.getByRole('button', { name: /^Missing items/ });
  await expect(missing).toBeDisabled();
  await expect(totals.getByRole('article').filter({ hasText: 'Out on event' })).toContainText('Units out or awaiting event close');
  await expect(totals.getByRole('article').filter({ hasText: 'Out on event' })).not.toContainText(/damaged|missing/);
  const picker = totals.getByRole('combobox', { name: 'Choose event' });
  await picker.selectOption(eventId);
  await expect(missing).toContainText('3 restored');
  await missing.press('Enter');

  const dialog = page.getByRole('dialog', { name: 'Missing items' });
  await expect(dialog.getByText(event.name, { exact: true })).toBeVisible();
  await expect(dialog.getByText('2 still missing', { exact: true })).toBeVisible();
  await expect(dialog.getByText('0 still missing', { exact: true })).toBeVisible();
  await expect(dialog.getByText(/INV-2026-001.*Payment received ₹120.00/)).toBeVisible();
  await expect(dialog.getByText(/INV-2026-002.*No payment received/)).toBeVisible();
  await expect(dialog.getByText('₹80.00 waived · Due ₹0.00')).toBeVisible();
  await expect(dialog.getByText('Found in the warehouse')).toBeVisible();
  const history = dialog.getByRole('region', { name: 'Missing stock history' });
  await expect(history.getByText('Dev Rao · Admin')).toBeVisible();
  await expect(history.getByText('2 restored', { exact: true })).toBeVisible();
  await expect(history.locator('time')).toHaveAttribute('datetime', '2026-11-27T13:00:00.000Z');
  await dialog.getByRole('button', { name: 'Load more history' }).click();
  await expect(history.getByText('Noor Shah · Driver')).toBeVisible();
  await expect(history.getByText('4 reported missing')).toBeVisible();
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await assertNoPageOverflow(page);
    await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeInViewport();
    if (width === 390 || width === 1440) await page.screenshot({ path: testInfo.outputPath(`missing-stock-${width}.png`) });
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(missing).toBeFocused();
  await expect(missing).toContainText('3 restored');
  await picker.selectOption(upcomingEvent.id);
  await expect(missing).toContainText('Reported before reconciliation');
  await missing.click();
  await expect(history.getByText('1 reported missing', { exact: true })).toBeVisible();
  await expect(history.getByText('Noor Shah · Driver')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();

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
