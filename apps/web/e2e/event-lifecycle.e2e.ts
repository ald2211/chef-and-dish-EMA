import { expect, test, type Page } from '@playwright/test';
import { clerk } from '@clerk/testing/playwright';

declare const process: { env: { CLERK_TEST_ADMIN_EMAIL?: string; CLERK_TEST_DRIVER_EMAIL?: string; CLERK_TEST_SECOND_DRIVER_EMAIL?: string } };
const adminEmail = process.env.CLERK_TEST_ADMIN_EMAIL ?? '';
const driverEmail = process.env.CLERK_TEST_DRIVER_EMAIL ?? '';
const secondDriverEmail = process.env.CLERK_TEST_SECOND_DRIVER_EMAIL;
const runId = `${Date.now()}`;
const itemName = `E2E Dinner Plate ${runId}`;
const eventName = `E2E Catering ${runId}`;

async function addDriverToRoster(page: Page, email: string) {
  const directory = page.getByRole('region', { name: 'User directory' });
  await directory.getByRole('searchbox', { name: 'Search users' }).fill(email);
  await directory.getByRole('button', { name: 'Search', exact: true }).click();
  const account = directory.getByRole('row').filter({ has: page.getByText(email, { exact: true }) });
  await expect(account).toBeVisible();
  if (await account.getByText('Driver', { exact: true }).isVisible()) return;
  const menu = account.locator('summary');
  await menu.click();
  const verify = account.getByRole('button', { name: 'Verify account' });
  if (await verify.isVisible()) {
    await verify.click();
    const dialog = page.getByRole('dialog', { name: 'Verify account' });
    await dialog.getByRole('button', { name: 'Verify account' }).click();
    await expect(account.getByText('Verified', { exact: true })).toBeVisible();
    await menu.click();
  }
  await account.getByRole('button', { name: 'Edit role' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit role' });
  await dialog.getByLabel('Workspace role').selectOption('DRIVER');
  await dialog.getByRole('button', { name: 'Save role' }).click();
  await expect(account.getByText('Driver', { exact: true })).toBeVisible();
}

test('admin and assigned driver complete an event stock lifecycle', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await page.goto('/');
  await clerk.signIn({ page, emailAddress: adminEmail });
  await expect(page.getByRole('heading', { name: 'Operations overview' })).toBeVisible();

  await page.getByRole('button', { name: 'Stock management' }).click();
  await expect(page.getByRole('tab', { name: 'Locations' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add item', exact: true }).click();
  const addItem = page.getByRole('dialog', { name: 'Add item' });
  await addItem.getByLabel('Item name').fill(itemName);
  await addItem.getByLabel('Unit').fill('piece');
  await expect(addItem.getByLabel('Opening location')).toHaveCount(0);
  await addItem.getByLabel('Opening quantity').fill('5');
  await addItem.getByRole('button', { name: 'Add item', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Item added.' })).toBeVisible();

  await page.getByRole('button', { name: 'Events', exact: true }).click();
  await page.getByRole('button', { name: 'Add event' }).click();
  await page.getByLabel('Event name').fill(eventName);
  const start = await page.evaluate(() => {
    const tomorrow = new Date(Date.now() + 86_400_000);
    return new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  });
  await page.getByLabel('Start date', { exact: true }).fill(start.slice(0, 10).split('-').reverse().join('/'));
  await page.getByLabel('Start time', { exact: true }).fill(start.slice(11));
  await page.getByLabel('Location').fill(`E2E venue ${runId}`);
  await page.getByRole('button', { name: 'Save event' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Event created.' })).toBeVisible();

  const driverEmails = secondDriverEmail ? [driverEmail, secondDriverEmail] : [driverEmail];
  for (const email of driverEmails) {
    const context = await browser.newContext();
    try {
      const signingIn = await context.newPage();
      await signingIn.goto('/');
      await clerk.signIn({ page: signingIn, emailAddress: email });
      await expect(signingIn.getByRole('heading', { name: 'Your events' })
        .or(signingIn.getByRole('heading', { name: 'Your account is under verification' }))
        .or(signingIn.getByRole('heading', { name: 'Your account is verified' }))).toBeVisible();
    } finally {
      await context.close();
    }
  }
  await page.getByRole('button', { name: 'User management', exact: true }).click();
  for (const email of driverEmails) await addDriverToRoster(page, email);

  await page.getByRole('button', { name: 'Events', exact: true }).click();
  const eventCard = page.locator('.managed-event-card').filter({ hasText: eventName });
  await expect(eventCard).toBeVisible();
  let firstDriverName = '';
  await eventCard.getByRole('button', { name: `Assign driver for ${eventName}`, exact: true }).click();
  for (const email of driverEmails) {
    await eventCard.getByRole('button', { name: /^Driver / }).click();
    await eventCard.getByRole('combobox', { name: 'Search by name or email' }).fill(email);
    const driverOption = eventCard.getByRole('option').filter({ hasText: email });
    await expect(driverOption).toHaveCount(1);
    const label = (await driverOption.locator('.searchable-picker-name').textContent())?.trim() ?? '';
    if (!label) throw new Error('Driver option did not contain a display name.');
    if (email === driverEmail) firstDriverName = label;
    await driverOption.click();
    await eventCard.getByRole('button', { name: 'Assign driver', exact: true }).click();
    await expect(eventCard.locator('.managed-event-metadata')).toContainText(label);
  }
  await eventCard.getByRole('button', { name: eventName, exact: true }).click();
  await page.getByRole('tab', { name: 'Stock allocation' }).click();
  await page.getByRole('button', { name: 'Manage allocation', exact: true }).click();
  const allocationPicker = page.getByRole('combobox', { name: 'Item', exact: true });
  const itemId = await allocationPicker.getByRole('option').filter({ hasText: itemName }).getAttribute('value');
  if (!itemId) throw new Error('The new item is missing from the allocation picker.');
  await allocationPicker.selectOption(itemId);
  await page.getByRole('spinbutton', { name: 'Quantity' }).fill('4');
  await page.getByRole('button', { name: 'Allocate stock', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Allocated items' })).toContainText('0 loaded · 4 remaining');
  await page.getByRole('button', { name: 'Make active' }).click();
  await expect(page.locator('.status-badge.active')).toBeVisible();
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('button', { name: 'All events' }).click();

  const driverContext = await browser.newContext();
  const observerContext = secondDriverEmail ? await browser.newContext() : undefined;
  try {
    const observer = await observerContext?.newPage();
    if (observer && secondDriverEmail) {
      await observer.goto('/');
      await clerk.signIn({ page: observer, emailAddress: secondDriverEmail });
      await observer.locator('.driver-event-card').filter({ hasText: eventName }).click();
      await expect(observer.getByText('No stock trips yet')).toBeVisible();
    }
    const driverPage = await driverContext.newPage();
    await driverPage.goto('/');
    await clerk.signIn({ page: driverPage, emailAddress: driverEmail });
    await expect(driverPage.getByRole('heading', { name: 'Your events' })).toBeVisible();
    await driverPage.locator('.driver-event-card').filter({ hasText: eventName }).click();
    await expect(driverPage.getByLabel('Load location')).toHaveCount(0);
    const checklist = driverPage.getByRole('list', { name: 'Load checklist' });
    await checklist.getByRole('checkbox', { name: itemName }).check();
    await checklist.getByRole('spinbutton', { name: /Quantity to load/ }).fill(observer ? '2' : '4');
    await driverPage.getByRole('button', { name: 'Record load trip' }).click();
    await expect(driverPage.getByRole('region', { name: /Notifications/ }).getByText('Load trip recorded.')).toBeVisible();
    const expectedAuthor = firstDriverName && firstDriverName !== driverEmail ? firstDriverName : 'Name unavailable';
    await expect(driverPage.getByText(`Recorded by ${expectedAuthor}`, { exact: true })).toBeVisible();
    if (observer) {
      await observer.bringToFront();
      await expect(observer.getByText(`Recorded by ${expectedAuthor}`, { exact: true })).toBeVisible({ timeout: 25_000 });
      const observedTrip = observer.locator('.event-trip').filter({ hasText: `Recorded by ${expectedAuthor}` });
      await observedTrip.locator('summary').click();
      await expect(observedTrip.getByRole('button', { name: 'Correct this trip' })).toHaveCount(0);
      const sharedChecklist = observer.getByRole('list', { name: 'Load checklist' });
      await expect(sharedChecklist).toContainText('2 of 4 loaded · 2 remaining', { timeout: 25_000 });
      await sharedChecklist.getByRole('checkbox', { name: itemName }).check();
      await expect(sharedChecklist.getByRole('spinbutton', { name: /Quantity to load/ })).toHaveValue('2');
      await observer.getByRole('button', { name: 'Record load trip' }).click();
      await expect(observer.getByText('No items are left to load.')).toBeVisible();
      await expect(sharedChecklist).toBeHidden();
      await driverPage.bringToFront();
    }

    await driverPage.getByRole('button', { name: 'Unload return' }).click();
    await expect(driverPage.getByLabel('Return warehouse')).toHaveCount(0);
    await expect(driverPage.getByLabel('Damaged', { exact: true })).toHaveCount(0);
    await driverPage.getByLabel('Item 1').selectOption(itemId);
    await driverPage.getByLabel('Returned intact').fill('3');
    await driverPage.getByLabel('Reported missing').fill('1');
    const unloadStatuses: number[] = [];
    await driverPage.route('**/inventory/unload-trips', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const [first, second] = await Promise.all([route.fetch(), route.fetch()]);
      unloadStatuses.push(first.status(), second.status());
      await route.fulfill({ response: first.status() === 201 ? first : second });
    });
    await driverPage.getByRole('button', { name: 'Record unload trip' }).click();
    await expect(driverPage.getByRole('region', { name: /Notifications/ }).getByText('Unload trip recorded.')).toBeVisible();
    expect(unloadStatuses.sort()).toEqual([200, 201]);
  } finally {
    await observerContext?.close();
    await driverContext.close();
  }

  await page.getByRole('button', { name: 'Events', exact: true }).click();
  await page.locator('.managed-event-card').filter({ hasText: eventName }).getByRole('button', { name: eventName, exact: true }).click();
  await page.getByRole('tab', { name: 'Overview', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: itemName })).toContainText('4');
  await page.getByRole('tab', { name: 'Reconciliation', exact: true }).click();
  const reconciliationPanel = page.locator('section.panel').filter({ has: page.getByRole('heading', { name: 'Approve reports and reconcile stock' }) });
  const outstandingRow = reconciliationPanel.locator('.reconciliation-row').filter({ hasText: itemName });
  await expect(outstandingRow).toBeVisible();
  await expect(outstandingRow.locator('span').first()).toHaveText('1');
  await expect(outstandingRow.getByRole('spinbutton', { name: /damaged/i })).toHaveCount(0);
  await expect(outstandingRow.getByRole('spinbutton', { name: 'Missing quantity to finalize' })).toHaveValue('1');
  await reconciliationPanel.getByRole('button', { name: 'Approve and finalize stock' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Event stock reconciliation finalized.' })).toBeVisible();
  await page.getByRole('button', { name: 'Close event' }).click();
  const closeDialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Close this event?' }) });
  await closeDialog.getByRole('button', { name: 'Close event' }).click();
  await expect(page.locator('.status-badge.closed')).toBeVisible();

  const closedDriverContext = await browser.newContext();
  try {
    const closedDriverPage = await closedDriverContext.newPage();
    await closedDriverPage.goto('/');
    await clerk.signIn({ page: closedDriverPage, emailAddress: driverEmail });
    await closedDriverPage.locator('.driver-event-card').filter({ hasText: eventName }).click();
    await expect(closedDriverPage.getByText('This event is closed')).toBeVisible();
    await expect(closedDriverPage.locator('.trip-panel')).toHaveCount(0);
  } finally {
    await closedDriverContext.close();
  }

  await page.getByRole('button', { name: 'Stock management' }).click();
  await page.getByLabel('Search items').fill(itemName);
  const stockRow = page.getByRole('row').filter({ hasText: itemName });
  await expect(stockRow.locator('td').nth(1)).toHaveText('5');
  await expect(stockRow.locator('td').nth(2)).toHaveText('4');
  await expect(stockRow.locator('td').nth(3)).toHaveText('4');
  await expect(stockRow.locator('td').nth(4)).toHaveText('1');
  await stockRow.getByRole('button', { name: itemName }).click();
  const warehouseBalance = page.locator('table tbody tr').first();
  await expect(warehouseBalance.locator('td').nth(0)).toHaveText('4');
  await expect(warehouseBalance.locator('td').nth(2)).toHaveText('0');
  await expect(warehouseBalance.locator('td').nth(3)).toHaveText('1');
});
