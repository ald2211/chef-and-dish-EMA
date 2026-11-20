import { clerkSetup } from '@clerk/testing/playwright';
import { test as setup } from '@playwright/test';

setup.describe.configure({ mode: 'serial' });
setup('initialize Clerk test token', async () => {
  await clerkSetup();
});
