import { expect, test, type Locator } from '@playwright/test';
import { clerk } from '@clerk/testing/playwright';

const adminEmail = process.env.CLERK_TEST_ADMIN_EMAIL ?? '';
const driverEmail = process.env.CLERK_TEST_DRIVER_EMAIL ?? '';
const runId = `${Date.now()}`;
const sku = `E2E-${runId}`;
const itemName = `E2E Dinner Plate ${runId}`;
const locationCode = `E2E-${runId}`;
const locationName = `E2E Warehouse ${runId}`;
const eventName = `E2E Catering ${runId}`;

async function selectOptionContaining(select: Locator, text: string): Promise<void> {
  const option = select.locator('option').filter({ hasText: text });
  await expect(option).toHaveCount(1);
  const value = await option.getAttribute('value');
  if (!value) throw new Error(`No option value found for ${text}.`);
  await select.selectOption(value);
}

test('admin and assigned driver complete an event stock lifecycle', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await page.goto('/');
  await clerk.signIn({ page, emailAddress: adminEmail });
  await expect(page.getByRole('heading', { name: 'Operations overview' })).toBeVisible();

  await page.getByRole('button', { name: 'Inventory & reconciliation' }).click();
  await page.getByLabel('SKU').fill(sku);
  await page.getByLabel('Item name').fill(itemName);
  await page.getByLabel('Stock unit').fill('piece');
  await page.getByRole('button', { name: 'Add item' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Inventory item added.' })).toBeVisible();

  await page.getByLabel('Location code').fill(locationCode);
  await page.getByLabel('Location name').fill(locationName);
  await page.getByRole('button', { name: 'Add location' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Stock location added.' })).toBeVisible();

  const adjustment = page.locator('form.inventory-form').first();
  await adjustment.getByLabel('Stock location').selectOption({ label: `${locationName} (${locationCode})` });
  await adjustment.getByLabel('Item').selectOption({ label: `${sku} · ${itemName}` });
  await adjustment.getByLabel('Quantity change').fill('5');
  await adjustment.getByLabel('Reason').fill('E2E opening stock');
  await adjustment.getByRole('button', { name: 'Record adjustment' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Stock adjustment recorded.' })).toBeVisible();
  await expect(adjustment.getByLabel('Quantity change')).toHaveValue('');

  await page.getByRole('button', { name: 'Operations overview' }).click();
  await page.getByLabel('Event name').fill(eventName);
  await page.getByLabel('Starts at').fill(new Date(Date.now() + 86_400_000).toISOString().slice(0, 16));
  await page.getByLabel('Location', { exact: true }).fill(`E2E venue ${runId}`);
  await page.getByRole('button', { name: 'Create event' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Event created.' })).toBeVisible();

  await page.getByRole('button', { name: 'Drivers', exact: true }).click();
  const driverRoster = page.locator('section.panel').filter({ has: page.getByRole('heading', { name: 'Drivers', exact: true }) });
  const driverAlreadyAdded = await driverRoster.getByText(driverEmail, { exact: true }).count() > 0;
  if (!driverAlreadyAdded) {
    await page.getByLabel('Search Clerk users').fill(driverEmail);
    const driverCandidate = page.locator('.driver-search-results li').filter({ hasText: driverEmail });
    await expect(driverCandidate).toBeVisible();
    await driverCandidate.getByRole('button', { name: 'Add to roster' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'added to the driver roster.' })).toBeVisible();
  }

  await page.getByRole('button', { name: 'Operations overview' }).click();
  const eventRow = page.locator('.event-row').filter({ hasText: eventName });
  await expect(eventRow).toBeVisible();
  await eventRow.getByLabel('Search drivers').fill(driverEmail);
  const driverOption = eventRow.locator('select[aria-label^="Select driver for"] option').filter({ hasText: driverEmail });
  await expect(driverOption).toHaveCount(1);
  const driverId = await driverOption.getAttribute('value');
  if (!driverId) throw new Error('Driver option did not contain an application account ID.');
  await eventRow.getByLabel(`Select driver for ${eventName}`).selectOption(driverId);
  await eventRow.getByRole('button', { name: 'Assign' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Driver assigned to event.' })).toBeVisible();

  await page.getByRole('button', { name: 'Inventory & reconciliation' }).click();
  const reservationPanel = page.locator('section.panel').filter({ has: page.getByRole('heading', { name: 'Reserve stock before dispatch' }) });
  await selectOptionContaining(reservationPanel.locator('.event-picker select'), eventName);
  const reservationForm = reservationPanel.locator('form.inventory-form');
  await reservationForm.getByLabel('Stock location').selectOption({ label: `${locationName} (${locationCode})` });
  await reservationForm.getByLabel('Item').selectOption({ label: `${sku} · ${itemName}` });
  await reservationForm.getByLabel('Whole units').fill('4');
  await reservationForm.getByLabel('Reason').fill('E2E event reservation');
  await reservationForm.getByRole('button', { name: 'Reserve stock' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Event reservation updated.' })).toBeVisible();

  const driverContext = await browser.newContext();
  try {
    const driverPage = await driverContext.newPage();
    await driverPage.goto('/');
    await clerk.signIn({ page: driverPage, emailAddress: driverEmail });
    await expect(driverPage.getByRole('heading', { name: 'Event stock trips' })).toBeVisible();
    await selectOptionContaining(driverPage.getByLabel('Assigned event'), eventName);
    await driverPage.getByLabel('Load location').selectOption({ label: `${locationName} (${locationCode})` });
    await driverPage.getByLabel('Item 1').selectOption({ label: `${sku} · ${itemName} (piece)` });
    await driverPage.getByLabel('Quantity').fill('4');
    await driverPage.getByRole('button', { name: 'Record load trip' }).click();
    await expect(driverPage.getByRole('status').filter({ hasText: 'LOAD trip recorded' })).toBeVisible();

    await driverPage.getByRole('button', { name: 'Unload return' }).click();
    await selectOptionContaining(driverPage.getByLabel('Assigned event'), eventName);
    await driverPage.getByLabel('Original load location').selectOption({ label: `${locationName} (${locationCode})` });
    await driverPage.getByLabel('Item 1').selectOption({ label: `${sku} · ${itemName} (piece)` });
    await driverPage.getByLabel('Quantity').fill('3');
    await driverPage.getByRole('button', { name: 'Record unload trip' }).click();
    await expect(driverPage.getByRole('status').filter({ hasText: 'UNLOAD trip recorded' })).toBeVisible();
  } finally {
    await driverContext.close();
  }

  await page.getByRole('button', { name: 'Inventory & reconciliation' }).click();
  const reconciliationPanel = page.locator('section.panel').filter({ has: page.getByRole('heading', { name: 'Reconcile outstanding stock' }) });
  await selectOptionContaining(reconciliationPanel.locator('.event-picker select'), eventName);
  const outstandingRow = reconciliationPanel.locator('.reconciliation-row').filter({ hasText: itemName });
  await expect(outstandingRow).toBeVisible();
  await expect(outstandingRow.locator('span').first()).toHaveText('1');
  await outstandingRow.getByLabel('Damaged quantity').fill('0');
  await outstandingRow.getByLabel('Missing quantity').fill('1');
  await reconciliationPanel.getByRole('button', { name: 'Finalize reconciliation' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Event stock reconciliation finalized.' })).toBeVisible();

  const balancePanel = page.locator('section.panel').filter({ has: page.getByRole('heading', { name: 'Balances by location' }) });
  await balancePanel.getByLabel('Stock location').selectOption({ label: `${locationName} (${locationCode})` });
  await balancePanel.getByLabel('Item filter').selectOption({ label: `${sku} · ${itemName}` });
  const balanceRow = balancePanel.getByRole('row').filter({ hasText: sku });
  await expect(balanceRow.locator('td').nth(0)).toHaveText('4');
  await expect(balanceRow.locator('td').nth(1)).toHaveText('0');
  await expect(balanceRow.locator('td').nth(2)).toHaveText('0');
  await expect(balanceRow.locator('td').nth(3)).toHaveText('0');
  await expect(balanceRow.locator('td').nth(4)).toHaveText('1');
});
