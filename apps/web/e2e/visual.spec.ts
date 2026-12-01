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
async function settle(page: Page, withText = false) {
  // The new app loads its font on demand, so wait for the face itself (legacy has it inline).
  if (withText) {
    await page.waitForFunction(
      () =>
        [...document.fonts].some((f) => f.family.includes('EM fredoka') && f.status === 'loaded'),
      undefined,
      {
        timeout: 15_000,
      },
    );
  }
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

/**
 * Mismatch region by region (top bar, toolbar, board, panel): each region is cut from each
 * screenshot at that app's own box, compared over the overlapping size (min width x min height,
 * top-left aligned), and the result is the area-weighted mean of the regions.
 */
function perRegionMismatch(
  a: PNG,
  b: PNG,
  boxesA: Record<string, Box | null>,
  boxesB: Record<string, Box | null>,
) {
  const cut = (src: PNG, bx: Box, w: number, h: number) => {
    const out = new PNG({ width: w, height: h });
    PNG.bitblt(src, out, Math.max(0, Math.round(bx.x)), Math.max(0, Math.round(bx.y)), w, h, 0, 0);
    return out;
  };
  let bad = 0;
  let area = 0;
  const parts: string[] = [];
  for (const [name] of REGIONS) {
    const ba = boxesA[name];
    const bb = boxesB[name];
    if (!ba || !bb) {
      parts.push(`${name}=missing`);
      continue;
    }
    const w = Math.max(1, Math.min(Math.round(ba.w), Math.round(bb.w), a.width, b.width));
    const h = Math.max(1, Math.min(Math.round(ba.h), Math.round(bb.h)));
    const ca = cut(a, ba, w, Math.min(h, a.height - Math.round(ba.y)));
    const cb = cut(b, bb, w, Math.min(h, b.height - Math.round(bb.y)));
    const hh = Math.min(ca.height, cb.height);
    const n = pixelmatch(ca.data, cb.data, undefined, w, hh, { threshold: 0.1 });
    bad += n;
    area += w * hh;
    parts.push(`${name}=${pct(n / (w * hh))}(${w}x${hh})`);
  }
  return { mismatch: area ? bad / area : 1, parts: parts.join(' ') };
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

type Entry = { screen: string; viewport: string; mismatch: number; whole?: number };
/** Add or replace this screen's line. Tests are independent (no serial mode), so never reset the file. */
function appendSummary(entry: Entry) {
  const file = resolve(OUT, 'summary.json');
  const all: Entry[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  const rest = all.filter((e) => !(e.screen === entry.screen && e.viewport === entry.viewport));
  writeFileSync(file, JSON.stringify([...rest, entry], null, 2));
}

type Box = { x: number; y: number; w: number; h: number };
const REGIONS = [
  ['topbar', '.topbar'],
  ['toolbar', '#tools'],
  ['board', '#board'],
  ['panel', '#panel'],
] as const;

/** Bounding boxes (page px) of the layout regions, and the right panel's visible text. */
async function probe(page: Page) {
  return page.evaluate((regions) => {
    const boxes: Record<string, { x: number; y: number; w: number; h: number } | null> = {};
    for (const [name, sel] of regions) {
      const el = document.querySelector(sel);
      const r = el?.getBoundingClientRect();
      boxes[name] =
        r && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
    }
    const panel = (document.querySelector('#panel') as HTMLElement | null)?.innerText ?? '';
    return { boxes, panel: panel.replace(/\s+/g, ' ').trim().slice(0, 300) };
  }, REGIONS);
}

const pct = (n: number) => (n * 100).toFixed(1) + '%';

/** Mismatch per layout region (union of both apps' boxes), per 4x4 grid cell and for the rest. */
function regionStats(
  a: PNG,
  b: PNG,
  boxesA: Record<string, Box | null>,
  boxesB: Record<string, Box | null>,
) {
  const { width: W, height: H } = a;
  const names = REGIONS.map((r) => r[0]);
  const owner = new Int8Array(W * H).fill(-1);
  names.forEach((n, i) => {
    for (const bx of [boxesA[n], boxesB[n]]) {
      if (!bx) continue;
      const x1 = Math.min(W, Math.ceil(bx.x + bx.w));
      const y1 = Math.min(H, Math.ceil(bx.y + bx.h));
      for (let y = Math.max(0, Math.floor(bx.y)); y < y1; y++)
        for (let x = Math.max(0, Math.floor(bx.x)); x < x1; x++) owner[y * W + x] = i;
    }
  });
  const reg = new Array(names.length + 1).fill(0);
  const regN = new Array(names.length + 1).fill(0);
  const grid = new Array(16).fill(0);
  const gridN = new Array(16).fill(0);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const d =
        Math.abs(a.data[i]! - b.data[i]!) +
          Math.abs(a.data[i + 1]! - b.data[i + 1]!) +
          Math.abs(a.data[i + 2]! - b.data[i + 2]!) >
        40
          ? 1
          : 0;
      const o = owner[y * W + x]! < 0 ? names.length : owner[y * W + x]!;
      reg[o] += d;
      regN[o]++;
      const g = Math.min(3, Math.floor((y * 4) / H)) * 4 + Math.min(3, Math.floor((x * 4) / W));
      grid[g] += d;
      gridN[g]++;
    }
  }
  const out = [...names, 'other'].map(
    (n, i) => `${n}=${pct(reg[i] / Math.max(1, regN[i]))}(${regN[i]}px)`,
  );
  const rows = [0, 1, 2, 3].map((r) =>
    [0, 1, 2, 3].map((c) => pct(grid[r * 4 + c] / Math.max(1, gridN[r * 4 + c]))).join(' '),
  );
  return { regions: out.join(' '), rows };
}

const fmtBox = (b: Box | null) => (b ? `${[b.x, b.y, b.w, b.h].map(Math.round).join(',')}` : '-');

test.describe('visual diff against legacy', () => {
  test.beforeAll(() => {
    mkdirSync(OUT, { recursive: true });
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
            await settle(page, screen.tool === 'text');
            return { png: await page.screenshot(), info: await probe(page) };
          } finally {
            await ctx.close();
          }
        };
        const legacy = await shoot(openLegacy);
        const fresh = await shoot(openNew);

        const dir = resolve(OUT, `${screen.name}-${label}`);
        mkdirSync(dir, { recursive: true });
        writeFileSync(resolve(dir, 'legacy.png'), legacy.png);
        writeFileSync(resolve(dir, 'new.png'), fresh.png);

        const [a, b] = crop(PNG.sync.read(legacy.png), PNG.sync.read(fresh.png));
        const diff = new PNG({ width: a.width, height: a.height });
        const bad = pixelmatch(a.data, b.data, diff.data, a.width, a.height, { threshold: 0.1 });
        writeFileSync(resolve(dir, 'diff.png'), PNG.sync.write(diff));

        const whole = bad / (a.width * a.height);
        // On a phone the documented <= 680 px top-bar wrap (docs/ui-changes-from-legacy.md) makes the top
        // bar two rows, which shifts everything below it down 48 px. Compared whole, every row of
        // pixels would then be off by that shift, so the phone is judged region by region (each cut
        // at its own box). The whole-screen number is still logged. Desktop is compared whole.
        const perRegion = vp.width <= 680;
        const regional = perRegion
          ? perRegionMismatch(a, b, legacy.info.boxes, fresh.info.boxes)
          : null;
        const mismatch = regional ? regional.mismatch : whole;
        appendSummary({ screen: screen.name, viewport: label, mismatch, whole });

        // Compact diagnostics for the CI log (no images in the log).
        const stats = regionStats(a, b, legacy.info.boxes, fresh.info.boxes);
        const boxes = REGIONS.map(
          ([n]) =>
            `${n} L[${fmtBox(legacy.info.boxes[n] ?? null)}] N[${fmtBox(fresh.info.boxes[n] ?? null)}]`,
        );
        console.log(
          [
            `VISUAL ${screen.name}-${label} mismatch=${pct(mismatch)} (${regional ? 'area-weighted regions' : 'whole screen'}) whole=${pct(whole)} sizes L=${PNG.sync.read(legacy.png).width}x${PNG.sync.read(legacy.png).height} N=${PNG.sync.read(fresh.png).width}x${PNG.sync.read(fresh.png).height}`,
            `VISUAL ${screen.name}-${label} boxes(x,y,w,h) ${boxes.join(' ')}`,
            ...(regional ? [`VISUAL ${screen.name}-${label} region-diff ${regional.parts}`] : []),
            `VISUAL ${screen.name}-${label} regions ${stats.regions}`,
            ...stats.rows.map((r, i) => `VISUAL ${screen.name}-${label} grid${i} ${r}`),
            `VISUAL ${screen.name}-${label} panel legacy: ${legacy.info.panel}`,
            `VISUAL ${screen.name}-${label} panel new:    ${fresh.info.panel}`,
          ].join('\n'),
        );

        expect(mismatch, `${screen.name} at ${label} differs from legacy`).toBeLessThanOrEqual(
          MAX_MISMATCH,
        );
      });
    }
  }
});
