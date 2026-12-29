import { defineConfig } from '@playwright/test';

/** Tests of the desktop program itself (npm run test:desktop). One at a time. */
export default defineConfig({
  testDir: './e2e-desktop',
  timeout: 180_000,
  expect: { timeout: 30_000 },
  workers: 1,
  retries: 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
});
