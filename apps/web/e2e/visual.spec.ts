// Visual diff against the legacy app. Chromium only (playwright.config.ts ignores it in webkit). For each viewport it
// drives legacy and the rebuilt app to the same three screens, writes legacy.png, new.png and a
// pixelmatch diff.png under test-results/visual/<screen>-<w>x<h>/ (inside apps/web, so CI can
// upload `apps/web/test-results/visual/**`), and appends a line to summary.json.
// Only a gross layout break (more than 25% of pixels differ) fails; the rest is for Nathan's eye.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

const here = dirname(fileURLToPath(import.meta.url));
// apps/web/test-results/visual (NOT the Playwright outputDir, which is wiped at the start of a run).
const OUT = resolve(here, '../test-results/visual');
const LEGACY = pathToFileURL(resolve(here, '../../../legacy/Embroidery-Maker.html')).href;

const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
];
type Screen = 'empty' | 'words' | 'shapes';
const SCREENS: { name: Screen; tool: string | null }[] = [
  { name: 'empty', tool: null },
  { name: 'words', tool: 'text' },
  { name: 'shapes', tool: 'shape' },
];
const MAX_MISMATCH = 0.25;

/** Wait until every font on the page has finished loading and the page has had a frame to paint. */
async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => document.fonts.status === 'loaded');
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );
  await page.waitForTimeout(500);
}

async function openLegacy(page: Page) {
  await page.goto(LEGACY);
  await page.locator('#board').waitFor({ state: 'visible' });
  // Legacy loads its built-in fonts from inline data asynchronously.
  await page.waitForFunction(() => document.fonts.size > 0 && document.fonts.status === 'loaded');
}

async function openNew(page: Page) {
  await page.goto('/');
  await page.locator('#board').waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForFunction(
    () => {
      try {
        (window as unknown as { __em: { toScreen(x: number, y: number): unknown } }).__em.toScreen(
          0,
          0,
        );
        return true;
      } catch {
        return false;
      }
    },
    undefined,
    { timeout: 30_000 },
  );
}

/** Crop both images to their common top-left area (pixelmatch needs equal sizes). */
function crop(a: PNG, b: PNG): [PNG, PNG] {
  const w = Math.min(a.width, b.width);
  const h = Math.min(a.height, b.height);
  const cut = (src: PNG) => {
    const out = new PNG({ width: w, height: h });
    PNG.bitblt(src, out, 0, 0, w, h, 0, 0);
    return out;
  };
  return [cut(a), cut(b)];
}

function appendSummary(entry: { screen: string; viewport: string; mismatch: number }) {
  const file = resolve(OUT, 'summary.json');
  const all: unknown[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  all.push(entry);
  writeFileSync(file, JSON.stringify(all, null, 2));
}

test.describe('visual diff against legacy', () => {
  // Both screenshots of a pair must come from the same page size, so run one test at a time
  // and share summary.json without races.
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(() => {
    mkdirSync(OUT, { recursive: true });
    writeFileSync(resolve(OUT, 'summary.json'), '[]');
  });

  for (const vp of VIEWPORTS) {
    for (const screen of SCREENS) {
      const label = `${vp.width}x${vp.height}`;
      test(`${screen.name} at ${label}`, async ({ browser }) => {
        // A fresh context per app: no stored design, so no "welcome back" toast.
        const shoot = async (open: (p: Page) => Promise<void>) => {
          const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 });
          try {
            const page = await ctx.newPage();
            await open(page);
            if (screen.tool) await page.locator(`[data-tool="${screen.tool}"]`).click();
            await settle(page);
            return await page.screenshot();
          } finally {
            await ctx.close();
          }
        };
        const legacyPng = await shoot(openLegacy);
        const newPng = await shoot(openNew);

        const dir = resolve(OUT, `${screen.name}-${label}`);
        mkdirSync(dir, { recursive: true });
        writeFileSync(resolve(dir, 'legacy.png'), legacyPng);
        writeFileSync(resolve(dir, 'new.png'), newPng);

        const [a, b] = crop(PNG.sync.read(legacyPng), PNG.sync.read(newPng));
        const diff = new PNG({ width: a.width, height: a.height });
        const bad = pixelmatch(a.data, b.data, diff.data, a.width, a.height, { threshold: 0.1 });
        writeFileSync(resolve(dir, 'diff.png'), PNG.sync.write(diff));

        const mismatch = bad / (a.width * a.height);
        appendSummary({ screen: screen.name, viewport: label, mismatch });
        expect(mismatch, `${screen.name} at ${label} differs from legacy`).toBeLessThanOrEqual(
          MAX_MISMATCH,
        );
      });
    }
  }
});
