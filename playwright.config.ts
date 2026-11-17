import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

try {
  for (const name of readdirSync('.weltsicht/tests')) {
    if (name.startsWith('e2e-')) rmSync(join('.weltsicht/tests', name), { recursive: true, force: true });
  }
} catch {}

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  reporter: 'list',
  workers: 4,
  use: { baseURL: 'http://127.0.0.1:4201', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm start -- --port 4201',
    url: 'http://127.0.0.1:4201',
    env: {
      WELTSICHT_PORT: '3002',
      WELTSICHT_DATABASE: `.weltsicht/tests/e2e-${Date.now()}.sqlite`,
      WELTSICHT_FRONTEND_ORIGIN: 'http://127.0.0.1:4201',
    },
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
