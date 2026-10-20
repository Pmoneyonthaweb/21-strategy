/**
 * Browser tests for the customer and owner flows. The web server is the real hosted server in DEV_INMEMORY mode
 * (in-memory credentials, embedded Postgres, engine workers) serving the production build in dist/.
 *   npm run build:hosted && npm run test:e2e
 */
import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 3200;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts/,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: `node --import tsx server/src/index.ts`,
    cwd: ROOT,
    url: `http://127.0.0.1:${PORT}/readyz`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      NODE_ENV: 'development',
      DEV_INMEMORY: '1',
      PORT: String(PORT),
      APP_ORIGIN: `http://127.0.0.1:${PORT}`,
      COOKIE_SECURE: 'false',
      ADMIN_MFA_REQUIRED: 'false',
      ADMIN_PATH: '/owner/0123456789abcdef0123456789abcdef',
      ENGINE_WORKERS: '1',
      LOG_LEVEL: 'warn',
      DEV_PG_PORT: '54395',
      DEV_OWNER_USERNAME: 'owner',
      DEV_OWNER_PASSWORD: 'e2e-owner-password-123',
      DEV_CUSTOMER_USERNAME: 'demo',
      DEV_CUSTOMER_PASSWORD: 'e2e-demo-password-123',
      HEARTBEAT_SECONDS: '5',
      PRESENCE_STALE_SECONDS: '12',
    },
  },
});
