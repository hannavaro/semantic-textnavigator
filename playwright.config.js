import { defineConfig, devices } from '@playwright/test';

const externalUrl = process.env.STN_BASE_URL;
const baseURL = externalUrl || 'http://127.0.0.1:8080';

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  reporter: 'list',
  use: { ...devices['Desktop Chrome'], baseURL, locale: 'ru-RU', trace: 'retain-on-failure' },
  webServer: externalUrl ? undefined : {
    command: 'node server.js', url: baseURL + '/health', reuseExistingServer: !process.env.CI,
  },
});
