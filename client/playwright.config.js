import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: {
    timeout: 15_000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5173',
    headless: true,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'cd ../server && E2E_PORT=5001 node tests/e2eServer.js',
      url: 'http://localhost:5001/api/health',
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: 'VITE_API_TARGET=http://localhost:5001 npm run dev',
      url: 'http://localhost:5173',
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
});
