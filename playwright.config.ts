import { defineConfig, devices } from '@playwright/test';

const testDatabaseUri = process.env.MONGODB_TEST_URI;
const clerkSecret = process.env.CLERK_SECRET_KEY;
const clerkServerPublishableKey = process.env.CLERK_PUBLISHABLE_KEY;
const clerkPublishableKey = process.env.VITE_CLERK_PUBLISHABLE_KEY;
const adminEmail = process.env.CLERK_TEST_ADMIN_EMAIL;
const driverEmail = process.env.CLERK_TEST_DRIVER_EMAIL;

if (!testDatabaseUri || !clerkSecret || !clerkServerPublishableKey || !clerkPublishableKey || !adminEmail || !driverEmail) {
  throw new Error('E2E configuration is incomplete. Copy .env.e2e.example to .env.e2e and fill in the dedicated Atlas and Clerk development test values.');
}
const testDatabase = new URL(testDatabaseUri);
if (!testDatabase.hostname.endsWith('.mongodb.net') || decodeURIComponent(testDatabase.pathname.slice(1)) !== 'chef-and-dish-e2e') {
  throw new Error('E2E tests only run against the Atlas database named chef-and-dish-e2e.');
}
if (!clerkSecret.startsWith('sk_test_') || !clerkServerPublishableKey.startsWith('pk_test_') || !clerkPublishableKey.startsWith('pk_test_')) {
  throw new Error('E2E tests require Clerk development-instance test keys.');
}
if (adminEmail.toLowerCase() === driverEmail.toLowerCase()) {
  throw new Error('Use separate Clerk test accounts for the admin and driver journeys.');
}

export default defineConfig({
  testDir: './apps/web/e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5173',
    trace: 'off',
    screenshot: 'off',
    ...devices['Desktop Chrome']
  },
  projects: [
    { name: 'clerk-setup', testMatch: /clerk\.setup\.ts/ },
    {
      name: 'chromium',
      dependencies: ['clerk-setup'],
      testIgnore: /clerk\.setup\.ts/,
      use: { ...devices['Desktop Chrome'] }
    }
  ],
  webServer: [
    {
      command: 'pnpm exec tsx scripts/e2e-server.ts',
      cwd: './apps/api',
      url: 'http://127.0.0.1:3001/api/v1/health/ready',
      reuseExistingServer: false,
      timeout: 120_000
    },
    {
      command: 'pnpm dev -- --host 127.0.0.1 --port 5173 --strictPort',
      cwd: './apps/web',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: false,
      timeout: 60_000
    }
  ]
});
