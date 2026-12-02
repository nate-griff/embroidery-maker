// The app as Cloudflare Workers serves it (wrangler.jsonc): an `E2E=1` build at the root path,
// served by `wrangler dev` (playwright.workers.config.ts), which runs Workers' static asset
// handling locally: the single-page-app fallback and the header rules in public/_headers. Named
// .e2e.ts so the main Playwright config (Pages-style builds under /embroidery-maker/) skips it.
import { expect, test, type Page } from '@playwright/test';
import { strings } from '../src/strings';

test.beforeEach(({ page }) => {
  page.on('console', (m) => {
    if (m.type() === 'warning' || m.type() === 'error')
      console.log(`[page ${m.type()}] ${m.text()}`);
  });
});

/** Open the app at the root and wait until a service worker is active and controls the page. */
async function openControlled(page: Page): Promise<void> {
  await page.goto('/');
  await page.locator('#board').waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, {
    timeout: 30_000,
  });
  await page.evaluate(() => navigator.serviceWorker.ready);
}

test('the manifest and the service worker are scoped to the root', async ({ page, request }) => {
  await openControlled(page);
  const origin = new URL(page.url()).origin;
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  const manifestUrl = new URL(href!, page.url()).href;
  expect(new URL(manifestUrl).pathname).toBe('/manifest.webmanifest');
  const m = (await (await request.get(manifestUrl)).json()) as { start_url: string; scope: string };
  expect(new URL(m.start_url, manifestUrl).href).toBe(`${origin}/`);
  expect(new URL(m.scope, manifestUrl).href).toBe(`${origin}/`);
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  expect(scope).toBe(`${origin}/`);
});

test('hashed assets are cached for a year; the page and the worker are always rechecked', async ({
  page,
  request,
}) => {
  await page.goto('/');
  const script = await page.locator('script[type="module"][src]').first().getAttribute('src');
  expect(script).toMatch(/^\/assets\//);
  const asset = await request.get(script!);
  expect(asset.status()).toBe(200);
  expect(asset.headers()['cache-control']).toBe('public, max-age=31536000, immutable');

  const sw = await request.get('/sw.js');
  expect(sw.status()).toBe(200);
  expect(sw.headers()['cache-control']).toBe('no-cache');

  const html = await request.get('/');
  expect(html.status()).toBe(200);
  expect(html.headers()['cache-control']).toMatch(/max-age=0|no-cache/);
  // The header rules themselves are never served.
  expect(await (await request.get('/_headers')).text()).not.toContain('immutable');
});

test('a deep link opens the app (single-page-app fallback)', async ({ page }) => {
  const res = await page.goto('/some/deep/link');
  expect(res?.status()).toBe(200);
  await expect(page.locator('#board')).toBeVisible({ timeout: 30_000 });
});

test('offline after one visit: the app reloads and GEOS still loads', async ({ page, context }) => {
  test.slow();
  await openControlled(page);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#board')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(strings.top.brand, { exact: true })).toBeVisible();

  await page.goto('/e2e/geos.html');
  await page.waitForFunction(() => (window as unknown as { __geos?: unknown }).__geos, undefined, {
    timeout: 60_000,
  });
  const geos = await page.evaluate(
    () => (window as unknown as { __geos: { ok: boolean; error?: string } }).__geos,
  );
  expect(geos.error).toBeUndefined();
  expect(geos.ok).toBe(true);
});
