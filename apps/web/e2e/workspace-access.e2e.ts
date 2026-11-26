import { clerk } from '@clerk/testing/playwright';
import { expect, test } from '@playwright/test';

declare const process: { env: { CLERK_TEST_ADMIN_EMAIL?: string } };

test('shows an access notice and opens the workspace after access is confirmed', async ({ page }) => {
  let accessGranted = false;
  await page.route('**/api/v1/me', async (route) => {
    if (route.request().method() !== 'GET' || accessGranted) return route.continue();
    await route.fulfill({
      status: 403,
      headers: { 'access-control-allow-origin': new URL(page.url()).origin },
      json: {
        error: {
          code: 'USER_NOT_PROVISIONED',
          message: 'This account is not authorized to use the application.',
          requestId: 'workspace-access-test'
        }
      }
    });
  });
  await page.goto('/');
  await clerk.signIn({ page, emailAddress: process.env.CLERK_TEST_ADMIN_EMAIL ?? '' });

  const notice = page.getByRole('status').filter({ has: page.getByRole('heading', { name: 'Your account is under verification' }) });
  await expect(notice).toContainText('Ask your Chef & Dish administrator');
  await expect(page.getByRole('navigation', { name: 'Workspace navigation' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();

  accessGranted = true;
  await page.getByRole('button', { name: 'Check access again' }).click();
  await expect(page.getByRole('navigation', { name: 'Workspace navigation' })).toBeVisible();
  await expect(notice).toHaveCount(0);
});
