// The installable, offline app (Stage 10): the manifest, the service worker, an offline reload and
// the update prompt, against production builds served like GitHub Pages under /embroidery-maker/.
// The builds come from pwaBuild.ts (Playwright global setup).
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { strings } from '../src/strings';
import { presetMachine } from './presetMachine';
import { PWA_BUILDS } from './pwaBuild';
import { startPwaServer, type PwaServer } from './pwaServer';

// Mirrors PRECACHED_LETTERING and LETTERING_CACHE in pwa.config.ts (not imported: this project's
// tsconfig does not include the Node-side config). test/pwa/manifest.test.ts pins the config side.
const PRECACHED_LETTERING = [
  'fonts/inkstitch/catalog.json',
  'fonts/inkstitch/caffeine_KOR/font.json',
  'fonts/inkstitch/caffeine_KOR/glyphs.json',
  'fonts/inkstitch/caffeine_KOR/LICENSE',
];
const LETTERING_CACHE = 'em-lettering-fonts-v1';

let server: PwaServer;
const dbg: string[] = [];
test.beforeEach(async ({ page }) => {
  server = await startPwaServer(PWA_BUILDS.v1);
  await presetMachine(page);
  // Registration failures only log a warning in the page: surface them in the test output.
  page.on('console', (m) => {
    dbg.push(`[page ${m.type()}] ${m.text()}`);
  });
});
test.afterEach(async () => {
  await server.close();
});

/** Open the app and wait until a service worker is active and controls the page. */
async function openControlled(page: Page): Promise<void> {
  await page.goto(server.url);
  await page.locator('#board').waitFor({ state: 'visible', timeout: 30_000 });
  expect(await page.evaluate(() => isSecureContext && 'serviceWorker' in navigator)).toBe(true);
  // A controller means the worker installed (precached) and activated; ready then resolves at once.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, {
    timeout: 30_000,
  });
  await page.evaluate(() => navigator.serviceWorker.ready);
}

/** The page's design objects, through the E2E hooks (src/e2eHooks.ts). */
const objectCount = (page: Page) =>
  page.evaluate(() => {
    const em = (window as unknown as { __em?: { state(): { doc: { objects: unknown[] } } } }).__em;
    return em ? em.state().doc.objects.length : -1;
  });

function builtFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split('\\').join('/'));
}

test('the manifest is linked and valid, and its icons load', async ({ page, request }) => {
  await page.goto(server.url);
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBeTruthy();
  const manifestUrl = new URL(href!, page.url()).href;
  const res = await request.get(manifestUrl);
  expect(res.status()).toBe(200);
  const m = (await res.json()) as {
    name: string;
    short_name: string;
    display: string;
    start_url: string;
    scope: string;
    icons: { src: string; sizes: string; purpose?: string }[];
  };
  expect(m.name).toBe(strings.top.brand);
  expect(m.short_name).toBe(strings.pwa.shortName);
  expect(m.display).toBe('standalone');
  expect(new URL(m.start_url, manifestUrl).href).toBe(server.url);
  expect(new URL(m.scope, manifestUrl).href).toBe(server.url);
  expect(m.icons.map((i) => `${i.sizes} ${i.purpose ?? 'any'}`).sort()).toEqual([
    '192x192 any',
    '512x512 any',
    '512x512 maskable',
  ]);
  const links = [
    ...m.icons.map((i) => new URL(i.src, manifestUrl).href),
    new URL((await page.locator('link[rel="apple-touch-icon"]').getAttribute('href'))!, page.url())
      .href,
  ];
  for (const url of links) {
    const icon = await request.get(url);
    expect(icon.status(), url).toBe(200);
    expect(icon.headers()['content-type'], url).toBe('image/png');
  }
});

test('the service worker registers for the project path and controls the page', async ({
  page,
}) => {
  await openControlled(page);
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  expect(scope).toBe(server.url);
  // `ready` can resolve while the worker is still activating (seen on WebKit), so wait for it.
  await expect
    .poll(() => page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state))
    .toBe('activated');
  await page.reload();
  await page.locator('#board').waitFor({ state: 'visible' });
  expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
});

test('the precache holds every built file but the lettering fonts, the lazy GEOS chunk included', async ({
  page,
}) => {
  await openControlled(page);
  const cached = await page.evaluate(async (base) => {
    const urls: string[] = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const req of await cache.keys()) urls.push(new URL(req.url).pathname.slice(base.length));
    }
    return urls;
  }, new URL(server.url).pathname);
  const expected = builtFiles(PWA_BUILDS.v1).filter(
    (f) =>
      f !== 'sw.js' &&
      // Cloudflare Workers' header rules (public/_headers): read by Workers, never served.
      f !== '_headers' &&
      !/^workbox-[\w-]+\.js$/.test(f) &&
      // The lettering bundle is cached at runtime, except the catalog and the default font.
      (!f.startsWith('fonts/inkstitch/') || PRECACHED_LETTERING.includes(f)),
  );
  for (const f of PRECACHED_LETTERING) expect(expected).toContain(f);
  expect(builtFiles(PWA_BUILDS.v1)).toContain('fonts/inkstitch/barstitch_bold/glyphs.json');
  expect(expected).toContain('fonts/legacy/fredoka.woff2');
  expect(expected.some((f) => /^assets\/geos\.esm-.*\.js$/.test(f))).toBe(true);
  expect(cached.sort()).toEqual(expect.arrayContaining(expected.sort()));
  // ...and the other fonts are not (they are 30 MiB; the runtime cache holds them on demand).
  expect(cached.filter((f) => f.startsWith('fonts/inkstitch/')).sort()).toEqual(
    [...PRECACHED_LETTERING].sort(),
  );
});

test('a lettering font fetched once is served from the runtime cache when offline', async ({
  page,
  context,
}) => {
  await openControlled(page);
  const font = 'fonts/inkstitch/barstitch_bold/glyphs.json';
  const url = `${server.url}${font}`;
  const fetchFont = () =>
    page.evaluate(async (u) => {
      const r = await fetch(u);
      return { status: r.status, bytes: (await r.arrayBuffer()).byteLength };
    }, url);
  const online = await fetchFont();
  expect(online.status).toBe(200);
  expect(online.bytes).toBeGreaterThan(0);
  // The worker writes the cache after it answers: wait for the entry.
  await page.waitForFunction(
    async ([name, u]) => (await (await caches.open(name!)).match(u!)) !== undefined,
    [LETTERING_CACHE, url],
  );
  await context.setOffline(true);
  await server.close();
  expect(await fetchFont()).toEqual(online);
});

test('offline after one visit: the app reloads and GEOS still loads', async ({ page, context }) => {
  test.slow();
  await openControlled(page);
  // No network at all: the browser is offline and the server is gone.
  await context.setOffline(true);
  await server.close();
  await page.reload();
  await expect(page.locator('#board')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(strings.top.brand, { exact: true })).toBeVisible();

  await page.goto(`${server.url}e2e/geos.html`);
  await page.waitForFunction(() => (window as unknown as { __geos?: unknown }).__geos, undefined, {
    timeout: 60_000,
  });
  const geos = await page.evaluate(
    () => (window as unknown as { __geos: { ok: boolean; error?: string } }).__geos,
  );
  expect(geos.error).toBeUndefined();
  expect(geos.ok).toBe(true);
});

test('a new version waits for a tap, keeps the design, then reloads into it', async ({ page }) => {
  test.slow();
  await openControlled(page);
  await expect(page.locator('html')).toHaveAttribute('data-build', 'v1');
  const prompt = page.getByRole('button', { name: strings.update.ready });
  await expect(prompt).toHaveCount(0);

  // Something to keep across the update. (Autosave may write it before the tap; that the tap saves
  // first is pinned by test/pwa/register.test.ts.)
  await page.getByRole('button', { name: strings.tools.text, exact: true }).click();
  await expect.poll(() => objectCount(page)).toBe(1);
  // Marks this page load, and counts takeovers: a silent swap would show up in either.
  await page.evaluate(() => {
    const w = window as unknown as { __stillHere: boolean; __takeovers: number };
    w.__stillHere = true;
    w.__takeovers = 0;
    navigator.serviceWorker.addEventListener('controllerchange', () => w.__takeovers++);
  });

  // Publish v2 and let the worker find it, as its hourly check or the next visit would.
  server.setRoot(PWA_BUILDS.v2);
  await page.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration();
    await r!.update();
  });
  await expect(prompt).toBeVisible({ timeout: 30_000 });

  // Nothing has switched, even a moment later: same page, same build, no takeover, the new worker
  // still waiting.
  await page.waitForTimeout(1000);
  expect(
    await page.evaluate(() => (window as unknown as { __takeovers: number }).__takeovers),
  ).toBe(0);
  expect(
    await page.evaluate(() => (window as unknown as { __stillHere?: boolean }).__stillHere),
  ).toBe(true);
  await expect(page.locator('html')).toHaveAttribute('data-build', 'v1');
  expect(
    await page.evaluate(
      async () => (await navigator.serviceWorker.getRegistration())!.waiting !== null,
    ),
  ).toBe(true);

  const t0cdp = Date.now();
  const swInstr = async () => {
    for (const sw of page.context().serviceWorkers()) {
      await sw
        .evaluate(() => {
          const g = self as unknown as Record<string, unknown> & { serviceWorker?: { state: string } };
          if (g.__log) return;
          const log: string[] = [];
          g.__log = log;
          const inflight = new Map<number, string>();
          g.__inflight = inflight;
          let id = 0;
          const t0 = performance.now();
          const note = (s: string) => log.push(`${Math.round(performance.now() - t0)}ms ${s}`);
          const FE = (self as unknown as { FetchEvent: { prototype: { respondWith: (p: unknown) => void } } }).FetchEvent;
          const orig = FE.prototype.respondWith;
          FE.prototype.respondWith = function (this: { request: Request }, p: unknown) {
            const k = ++id;
            const u = this.request.url.slice(-50);
            inflight.set(k, 'fetch ' + u);
            Promise.resolve(p).then(
              () => { inflight.delete(k); note('settled ' + u); },
              (e) => { inflight.delete(k); note('rejected ' + u + ' ' + String(e)); },
            );
            return orig.call(this, p);
          };
          const EE = (self as unknown as { ExtendableEvent: { prototype: { waitUntil: (p: unknown) => void } } }).ExtendableEvent;
          const ow = EE.prototype.waitUntil;
          EE.prototype.waitUntil = function (this: { type: string }, p: unknown) {
            const k = ++id;
            const t = this.type;
            inflight.set(k, 'waitUntil ' + t);
            note('waitUntil ' + t);
            Promise.resolve(p).then(
              () => { inflight.delete(k); note('waitUntil done ' + t); },
              () => { inflight.delete(k); note('waitUntil rejected ' + t); },
            );
            return ow.call(this, p);
          };
          self.addEventListener('message', (e) => note('message ' + JSON.stringify((e as MessageEvent).data)));
          self.addEventListener('fetch', (e) => note('fetch ' + (e as unknown as { request: Request }).request.url.slice(-50)));
          self.addEventListener('activate', () => note('activate event'));
          note('instrumented state=' + g.serviceWorker?.state);
        })
        .catch((err: unknown) => dbg.push(`instr failed ${String(err)}`));
    }
  };
  const swDump = async (label: string) => {
    for (const sw of page.context().serviceWorkers()) {
      const r = await sw
        .evaluate(() => {
          const g = self as unknown as { __log?: string[]; __inflight?: Map<number, string>; serviceWorker?: { state: string } };
          return { state: g.serviceWorker?.state, log: g.__log ?? null, inflight: g.__inflight ? [...g.__inflight.values()] : null };
        })
        .catch((err: unknown) => String(err));
      dbg.push(`SWDUMP ${label} ${JSON.stringify(r)}`);
    }
  };
  dbg.push(`${Date.now() - t0cdp}ms sw targets ${page.context().serviceWorkers().length}`);
  await swInstr();
  page.on('request', (r) => {
    if (Date.now() - t0cdp >= 0) dbg.push(`${Date.now() - t0cdp}ms req ${r.url().slice(-60)} sw=${r.serviceWorker() ? 1 : 0}`);
  });
  page.on('requestfinished', (r) => dbg.push(`${Date.now() - t0cdp}ms done ${r.url().slice(-60)}`));
  page.on('worker', (wk) => dbg.push(`${Date.now() - t0cdp}ms worker ${wk.url().slice(-50)}`));
  await page.evaluate(() => {
    const w = window as unknown as { __dbg: string[] };
    w.__dbg = [];
    const t0 = performance.now();
    const note = (s: string) => w.__dbg.push(`${Math.round(performance.now() - t0)}ms ${s}`);
    navigator.serviceWorker.addEventListener('controllerchange', () =>
      note(`controllerchange ${navigator.serviceWorker.controller?.scriptURL}`),
    );
    void navigator.serviceWorker.getRegistration().then((r) => {
      note(`reg active=${r?.active?.state} waiting=${r?.waiting?.state} installing=${r?.installing?.state}`);
      r?.waiting?.addEventListener('statechange', (e) => note(`waiting -> ${(e.target as ServiceWorker).state}`));
    });
    addEventListener('pagehide', () => {
      note('pagehide');
      sessionStorage.setItem('__dbg', JSON.stringify(w.__dbg));
    });
  });
  await prompt.click();
  const snap = page.waitForTimeout(8000).then(() => swDump('8s'));
  try {
    await expect(page.locator('html')).toHaveAttribute('data-build', 'v2', { timeout: 30_000 });
  } catch (e) {
    const state = await page
      .evaluate(async () => {
        const r = await navigator.serviceWorker.getRegistration();
        return {
          before: sessionStorage.getItem('__dbg'),
          now: (window as unknown as { __dbg?: string[] }).__dbg ?? null,
          controller: navigator.serviceWorker.controller?.scriptURL ?? null,
          active: r?.active?.state,
          waiting: r?.waiting?.state ?? null,
          installing: r?.installing?.state ?? null,
          build: document.documentElement.dataset.build,
          caches: await caches.keys(),
        };
      })
      .catch((err: unknown) => String(err));
    await snap.catch(() => {});
    console.log('PWADEBUG state', JSON.stringify(state, null, 1));
    console.log('PWADEBUG server\n' + server.log.join('\n'));
    console.log('PWADEBUG page\n' + dbg.slice(-150).join('\n'));
    console.log('PWADEBUG swdump\n' + dbg.filter((l) => l.startsWith('SWDUMP') || l.includes('sw targets') || l.startsWith('instr')).join('\n'));
    throw e;
  }
  await expect(prompt).toHaveCount(0);
  await page.locator('#board').waitFor({ state: 'visible' });
  expect(
    await page.evaluate(() => (window as unknown as { __stillHere?: boolean }).__stillHere),
  ).toBe(undefined);
  await expect.poll(() => objectCount(page), { timeout: 30_000 }).toBe(1);
});
