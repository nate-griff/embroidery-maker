import { expect, test, type Page } from '@playwright/test';

interface GeosResult {
  ok: boolean;
  version: string;
  ops: number;
  ms: number;
  error?: string;
}

async function runSmoke(page: Page): Promise<GeosResult> {
  await page.goto('/e2e/geos.html');
  await page.waitForFunction(() => (window as unknown as { __geos?: unknown }).__geos, undefined, {
    timeout: 60_000,
  });
  return page.evaluate(() => (window as unknown as { __geos: GeosResult }).__geos);
}

function expectGood(r: GeosResult) {
  expect(r.error).toBeUndefined();
  expect(r.ok).toBe(true);
  expect(r.version.startsWith('3.13')).toBe(true);
  expect(r.ops).toBe(2000);
}

test('GEOS stress test runs in a module worker', async ({ page }) => {
  expectGood(await runSmoke(page));
});

test('a second page load in the same context also succeeds', async ({ page, context }) => {
  expectGood(await runSmoke(page));
  const second = await context.newPage();
  expectGood(await runSmoke(second));
});
