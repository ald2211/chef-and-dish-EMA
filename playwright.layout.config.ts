import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './apps/web/e2e',
  testMatch: 'workspace-layout.layout.ts',
  outputDir: './test-results/layout',
  globalSetup: './apps/web/e2e/layout-server.ts',
  fullyParallel: true,
  workers: 2,
  use: {
    baseURL: 'http://127.0.0.1:5180',
    reducedMotion: 'reduce'
  }
});
