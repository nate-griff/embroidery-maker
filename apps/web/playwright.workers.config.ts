// Playwright against the app on Cloudflare Workers' asset handling (e2e/workers.e2e.ts). It serves
// apps/web/dist with `wrangler dev` (wrangler.jsonc at the repo root), so build first, at the root
// path: `E2E=1 npm run build` (the E2E build adds the GEOS smoke page). CI's `workers` job runs it.
import { defineConfig, devices } from '@playwright/test';

const PORT = 8788;

export default defineConfig({
  testDir: 'e2e',
  testMatch: 'workers.e2e.ts',
  outputDir: '../../test-results/workers',
  timeout: 90_000,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    command: `npm run cf:dev -- --port ${PORT} --ip 127.0.0.1`,
    cwd: '../..',
    url: `http://127.0.0.1:${PORT}/`,
    timeout: 120_000,
    reuseExistingServer: !process.env.CI,
  },
});
