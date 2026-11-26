import { expect, test, type Page } from '@playwright/test';
import { clerk } from '@clerk/testing/playwright';

declare const process: { env: { CLERK_TEST_ADMIN_EMAIL?: string; CLERK_TEST_DRIVER_EMAIL?: string; CLERK_TEST_SECOND_DRIVER_EMAIL?: string } };
const adminEmail = process.env.CLERK_TEST_ADMIN_EMAIL ?? '';
const driverEmail = process.env.CLERK_TEST_DRIVER_EMAIL ?? '';
const secondDriverEmail = process.env.CLERK_TEST_SECOND_DRIVER_EMAIL;
const runId = `${Date.now()}`;
const sku = `E2E-${runId}`;
const itemName = `E2E Dinner Plate ${runId}`;
const locationCode = `E2E-${runId}`;
const locationName = `E2E Warehouse ${runId}`;
const returnLocationCode = `E2E-RETURN-${runId}`;
const returnLocationName = `E2E Return Warehouse ${runId}`;
const eventName = `E2E Catering ${runId}`;

async function addDriverToRoster(page: Page, email: string) {
  const driverRoster = page.locator('section.panel').filter({ has: page.getByRole('heading', { name: 'Drivers', exact: true }) });
  await expect(driverRoster).toBeVisible();
  if (await driverRoster.getByText(email, { exact: true }).count() > 0) return;
  await page.getByLabel('Search Clerk users').fill(email);
  const driverCandidate = page.locator('.driver-search-results li').filter({ hasText: email });
  await expect(driverCandidate).toBeVisible();
  await driverCandidate.getByRole('button', { name: 'Add to roster' }).click();
  await expect(driverRoster.getByText(email, { exact: true })).toBeVisible();
}

test('admin and assigned driver complete an event stock lifecycle', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await page.goto('/');
  await clerk.signIn({ page, emailAddress: adminEmail });
  await expect(page.getByRole('heading', { name: 'Operations overview' })).toBeVisible();

  await page.getByRole('button', { name: 'Stock management' }).click();
  await page.getByRole('tab', { name: 'Locations' }).click();
  await page.getByLabel('Location name').fill(locationName);
  await page.getByLabel('Location code').fill(locationCode);
  await page.getByRole('button', { name: 'Add location' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Stock location added.' })).toBeVisible();
  await page.getByLabel('Location name').fill(returnLocationName);
  await page.getByLabel('Location code').fill(returnLocationCode);
  await page.getByRole('button', { name: 'Add location' }).click();
  await expect(page.getByText(returnLocationName, { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Stock management' }).click();
  await page.getByRole('tab', { name: 'Add item' }).click();
  await page.getByLabel('Item name').fill(itemName);
  await page.getByLabel('Unique SKU').fill(sku);
  await page.getByLabel('Unit').fill('piece');
  await page.getByLabel('Opening location').selectOption({ label: `${locationName} (${locationCode})` });
  await page.getByLabel('Opening quantity').fill('5');
  await page.getByRole('button', { name: 'Add item' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Item added.' })).toBeVisible();

  await page.getByRole('button', { name: 'Events', exact: true }).click();
  await page.getByRole('button', { name: 'Add event' }).click();
  await page.getByLabel('Event name').fill(eventName);
  await page.getByLabel('Starts at').fill(new Date(Date.now() + 86_400_000).toISOString().slice(0, 16));
  await page.getByLabel('Location').fill(`E2E venue ${runId}`);
  await page.getByRole('button', { name: 'Save event' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Event created.' })).toBeVisible();

  await page.getByRole('button', { name: 'Drivers', exact: true }).click();
  const driverEmails = secondDriverEmail ? [driverEmail, secondDriverEmail] : [driverEmail];
  for (const email of driverEmails) await addDriverToRoster(page, email);

  await page.getByRole('button', { name: 'Events', exact: true }).click();
  const eventCard = page.locator('.managed-event-card').filter({ hasText: eventName });
  await expect(eventCard).toBeVisible();
  let firstDriverName = '';
  for (const email of driverEmails) {
    await eventCard.getByLabel('Search drivers').fill(email);
    const driverOption = eventCard.getByLabel('Driver').locator('option').filter({ hasText: email });
    await expect(driverOption).toHaveCount(1);
    const driverId = await driverOption.getAttribute('value');
    if (!driverId) throw new Error('Driver option did not contain an application account ID.');
    const label = await driverOption.textContent() ?? '';
    if (email === driverEmail) firstDriverName = label.replace(` · ${email}`, '').trim();
    await eventCard.getByLabel('Driver').selectOption(driverId);
    await eventCard.getByRole('button', { name: 'Assign' }).click();
    await expect(driverOption).toHaveCount(0);
  }
  await eventCard.getByRole('button', { name: 'Open event' }).click();
  await page.getByRole('button', { name: 'Make active' }).click();
  await expect(page.locator('.status-badge.active')).toBeVisible();
  await page.getByRole('button', { name: '← All events' }).click();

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
    await driverPage.getByLabel('Load location').selectOption({ label: `${locationName} (${locationCode})` });
    await driverPage.getByLabel('Item 1').selectOption({ label: `${sku} · ${itemName} (piece)` });
    await driverPage.getByLabel('Loaded quantity').fill('4');
    await driverPage.getByRole('button', { name: 'Record load trip' }).click();
    await expect(driverPage.getByRole('status').filter({ hasText: 'LOAD trip recorded' })).toBeVisible();
    const expectedAuthor = firstDriverName && firstDriverName !== driverEmail ? firstDriverName : 'Name unavailable';
    await expect(driverPage.getByText(`Recorded by ${expectedAuthor}`, { exact: true })).toBeVisible();
    if (observer) {
      await observer.bringToFront();
      await expect(observer.getByText(`Recorded by ${expectedAuthor}`, { exact: true })).toBeVisible({ timeout: 25_000 });
      await expect(observer.getByRole('button', { name: 'Correct this trip' })).toHaveCount(0);
      await driverPage.bringToFront();
    }

    await driverPage.getByRole('button', { name: 'Unload return' }).click();
    await driverPage.getByLabel('Original load location').selectOption({ label: `${locationName} (${locationCode})` });
    const returnWarehouse = driverPage.getByLabel('Return warehouse');
    await expect(returnWarehouse).toHaveValue(await driverPage.getByLabel('Original load location').inputValue());
    await returnWarehouse.selectOption({ label: `${returnLocationName} (${returnLocationCode})` });
    await driverPage.getByLabel('Item 1').selectOption({ label: `${sku} · ${itemName} (piece)` });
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
    await expect(driverPage.getByRole('status').filter({ hasText: 'UNLOAD trip recorded' })).toBeVisible();
    expect(unloadStatuses.sort()).toEqual([200, 201]);
    await expect(driverPage.getByText(`Loaded from ${locationName} · Returned to ${returnLocationName}`)).toBeVisible();
  } finally {
    await observerContext?.close();
    await driverContext.close();
  }

  await page.getByRole('button', { name: 'Events', exact: true }).click();
  await page.locator('.managed-event-card').filter({ hasText: eventName }).getByRole('button', { name: 'Open event' }).click();
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect(page.getByRole('row').filter({ hasText: itemName })).toContainText('4');
  await page.getByRole('tab', { name: 'Reconciliation' }).click();
  const reconciliationPanel = page.locator('section.panel').filter({ has: page.getByRole('heading', { name: 'Review damaged and missing items' }) });
  const outstandingRow = reconciliationPanel.locator('.reconciliation-row').filter({ hasText: itemName });
  await expect(outstandingRow).toBeVisible();
  await expect(outstandingRow.locator('span').first()).toHaveText('1');
  await outstandingRow.getByLabel('Damaged quantity').fill('0');
  await outstandingRow.getByLabel('Missing quantity').fill('1');
  await reconciliationPanel.getByRole('button', { name: 'Finalize reconciliation' }).click();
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
  await page.getByRole('tab', { name: 'Stock management' }).click();
  await page.getByLabel('Search items').fill(sku);
  const stockRow = page.getByRole('row').filter({ hasText: sku });
  await expect(stockRow.locator('td').nth(1)).toHaveText('5');
  await expect(stockRow.locator('td').nth(2)).toHaveText('4');
  await expect(stockRow.locator('td').nth(3)).toHaveText('4');
  await expect(stockRow.locator('td').nth(4)).toHaveText('0');
  await stockRow.getByRole('button', { name: itemName }).click();
  const originalBalance = page.getByRole('row').filter({ hasText: locationName });
  const returnBalance = page.getByRole('row').filter({ hasText: returnLocationName });
  await expect(originalBalance.locator('td').nth(1)).toHaveText('1');
  await expect(originalBalance.locator('td').nth(3)).toHaveText('0');
  await expect(returnBalance.locator('td').nth(1)).toHaveText('3');
});
