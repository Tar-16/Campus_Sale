import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

// The end-to-end run brings its own API, web build and database, on ports next
// to the development ones, so `npm run dev:*` can stay up and its data is never
// touched. It shares only the Docker services: Postgres, Redis and Mailpit.

const API_URL = 'http://localhost:4100';
const WEB_URL = 'http://localhost:5174';
const DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? 'postgresql://campus:campus@localhost:5433/campus_sale_e2e';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const secret = () => randomBytes(32).toString('hex');

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  // The tests share one database and follow one order through its life.
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: WEB_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: devices['Desktop Chrome'] }],
  webServer: [
    {
      // Creates the database if needed, fills it with the demo data, then serves it
      // with the compiled API, the one a host runs.
      command: [
        `npx tsx "${path('./prepareDatabase.ts')}"`,
        'npx tsx src/scripts/demo/reset.ts',
        'npm run build',
        'node dist/src/index.js',
      ].join(' && '),
      cwd: path('../api'),
      url: `${API_URL}/health`,
      timeout: 120_000,
      stdout: 'pipe',
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
      env: {
        NODE_ENV: 'development',
        DEMO_MODE: 'false',
        DATABASE_URL,
        REDIS_URL: process.env.E2E_REDIS_URL ?? 'redis://localhost:6379/1',
        API_PORT: '4100',
        API_PUBLIC_URL: API_URL,
        WEB_ORIGIN: WEB_URL,
        ALLOWED_EMAIL_DOMAINS: 'e2e.example.edu',
        JWT_SECRET: secret(),
        AUTH_HASH_SECRET: secret(),
        MOCK_WEBHOOK_SECRET: secret(),
        // Every test signs in from the same address.
        RATE_LIMIT_MAX_REQUESTS: '1000',
        OTP_RESEND_COOLDOWN_SECONDS: '0',
        UPLOAD_DIR: path('./.build/uploads'),
        SMTP_HOST: 'localhost',
        SMTP_PORT: '1026',
      },
    },
    {
      // The production build, not the dev server: it is what users would get.
      command: [
        `npx vite build --outDir "${path('./.build/web')}" --emptyOutDir`,
        `npx vite preview --outDir "${path('./.build/web')}" --port 5174 --strictPort`,
      ].join(' && '),
      cwd: path('../web'),
      url: WEB_URL,
      timeout: 120_000,
      env: { VITE_API_URL: API_URL },
    },
  ],
});
