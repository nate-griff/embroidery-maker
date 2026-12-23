import { defineConfig, devices } from '@playwright/test';

const PORT = 5199;

export default defineConfig({
  testDir: 'e2e',
  outputDir: '../../test-results',
  timeout: 90_000,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  // A failed test keeps its trace (in outputDir), which CI uploads, so a CI-only failure can be
  // replayed with `npx playwright show-trace` (#13).
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  projects: [
    // The two Pages-style production builds that pwa.spec.ts serves. Only the pwa-* projects
    // depend on it, so a run without pwa.spec.ts skips the builds, and a broken build fails only
    // pwa.spec.ts (#39).
    { name: 'pwa-build', testMatch: 'pwa.setup.ts' },
    // The phone-layout test is tagged @phone: it runs only in the mobile project.
    {
      name: 'chromium',
      testIgnore: 'pwa.spec.ts',
      use: { ...devices['Desktop Chrome'] },
      grepInvert: /@phone/,
    },
    {
      name: 'webkit',
      testIgnore: ['visual.spec.ts', 'pwa.spec.ts'], // the legacy visual diff runs on Chromium only
      use: { ...devices['Desktop Safari'] },
      grepInvert: /@phone/,
    },
    {
      name: 'pwa-chromium',
      testMatch: 'pwa.spec.ts',
      dependencies: ['pwa-build'],
      use: { ...devices['Desktop Chrome'] },
      grepInvert: /@phone/,
    },
    {
      name: 'pwa-webkit',
      testMatch: 'pwa.spec.ts',
      dependencies: ['pwa-build'],
      use: { ...devices['Desktop Safari'] },
      grepInvert: /@phone/,
    },
    {
      name: 'mobile',
      testMatch: [
        'editor.spec.ts',
        'export.spec.ts',
        'machine.spec.ts',
        'dialin.spec.ts',
        'pictures.spec.ts',
      ],
      grep: /@phone/,
      use: {
        ...devices['Desktop Safari'],
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        hasTouch: true,
        isMobile: true,
      },
    },
  ],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    // The same URL the tests use, so the readiness check resolves localhost as they do (#13).
    url: `http://localhost:${PORT}/`,
    env: { E2E: '1' },
    reuseExistingServer: !process.env.CI,
  },
});
