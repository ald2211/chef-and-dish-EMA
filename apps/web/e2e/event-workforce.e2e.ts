import { clerk } from '@clerk/testing/playwright';
import { expect, test } from '@playwright/test';

declare const process: { env: { CLERK_TEST_ADMIN_EMAIL?: string } };

test('records and reviews payroll from an event without choosing the event again', async ({ page }) => {
  const runId = Date.now();
  const eventName = `E2E Payroll ${runId}`;
  const workerName = `E2E Worker ${runId}`;

  await page.goto('/');
  await clerk.signIn({ page, emailAddress: process.env.CLERK_TEST_ADMIN_EMAIL ?? '' });
  await page.getByRole('button', { name: 'Events', exact: true }).click();
  await page.getByRole('button', { name: 'Add event' }).click();
  await page.getByLabel('Event name').fill(eventName);
  await page.getByLabel('Starts at').fill(new Date(Date.now() + 86_400_000).toISOString().slice(0, 16));
  await page.getByLabel('Location', { exact: true }).fill('Payroll test venue');
  await page.getByRole('button', { name: 'Save event' }).click();
  await page.locator('.managed-event-card').filter({ hasText: eventName }).getByRole('button', { name: 'Open event' }).click();
  await page.getByRole('button', { name: 'Workers & earnings' }).click();

  const balances = page.getByRole('group', { name: 'Worker balances' });
  await expect(balances.locator('span')).toHaveText(['Earned', 'Additions', 'Advances', 'Payments', 'Approved deductions', 'Pending payable']);
  await expect(balances.getByText('—', { exact: true })).toHaveCount(6);

  const addWorker = page.locator('form').filter({ has: page.getByRole('button', { name: 'Add worker' }) });
  await addWorker.getByLabel('Name').fill(workerName);
  await addWorker.getByRole('button', { name: 'Add worker' }).click();

  const payroll = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Record worker transaction' }) });
  await expect(payroll.getByLabel('Balance')).toBeVisible();
  await expect(balances.getByText('—', { exact: true })).toHaveCount(0);
  await expect(payroll.getByLabel('Event (required for earnings)')).toHaveCount(0);
  await expect(payroll.getByLabel('Transaction').locator('option')).toHaveText([
    'Earned amount', 'Additional amount', 'Advance', 'Payment to worker', 'Proposed deduction'
  ]);

  await payroll.getByLabel('Amount (INR)').fill('100');
  await payroll.getByLabel('Reason').fill('Event shift');
  await payroll.getByRole('button', { name: 'Record entry' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Event shift' })).toContainText(workerName);

  await payroll.getByLabel('Transaction').selectOption('DEDUCTION');
  await payroll.getByLabel('Amount (INR)').fill('10');
  await payroll.getByLabel('Reason').fill('Deduction proposal');
  await payroll.getByRole('button', { name: 'Record entry' }).click();

  const proposal = page.locator('.worker-ledger-row').filter({ hasText: 'Deduction proposal' });
  await proposal.getByLabel('Decision reason').fill('Reviewed event deduction');
  await proposal.getByRole('button', { name: 'Approve deduction' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Reviewed event deduction' })).toContainText('DEDUCTION APPROVAL');
  await expect(proposal.getByRole('button', { name: 'Approve deduction' })).toHaveCount(0);
});
