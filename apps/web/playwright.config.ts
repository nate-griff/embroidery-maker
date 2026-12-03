import { defineConfig, devices } from '@playwright/test';

const PORT = 5199;

export default defineConfig({
  testDir: 'e2e',
  // Builds the two Pages-style production builds that pwa.spec.ts serves.
  globalSetup: './e2e/pwaBuild.ts',
  outputDir: '../../test-results',
  timeout: 90_000,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { baseURL: `http://localhost:${PORT}` },
  projects: [
    // The phone-layout test is tagged @phone: it runs only in the mobile project.
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, grepInvert: /@phone/ },
    {
      name: 'webkit',
      testIgnore: 'visual.spec.ts', // the legacy visual diff runs on Chromium only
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
    port: PORT,
    env: { E2E: '1' },
    reuseExistingServer: !process.env.CI,
  },
});
