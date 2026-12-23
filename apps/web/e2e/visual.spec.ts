// Visual diff against the legacy app. Chromium only (playwright.config.ts ignores it in webkit). For each viewport it
// drives legacy and the rebuilt app to the same nine screens, writes legacy.png, new.png and a
// pixelmatch diff.png under test-results/visual/<screen>-<w>x<h>/ (inside apps/web, so CI can
// upload `apps/web/test-results/visual/**`), and appends a line to summary.json.
// Only a gross layout break (more than 25% of pixels differ) fails; the rest is for Nathan's eye.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { presetMachine } from './presetMachine';
import { fixtureBytes, fixturePng } from './fixtures';
import pixelmatch from 'pixelmatch';
import { regionMismatch, type Box } from './regionMismatch';
import { PNG } from 'pngjs';
import { waitForEditor } from './editorReady';

const here = dirname(fileURLToPath(import.meta.url));
// apps/web/test-results/visual (NOT the Playwright outputDir, which is wiped at the start of a run).
const OUT = resolve(here, '../test-results/visual');
const LEGACY = pathToFileURL(resolve(here, '../../../legacy/Embroidery-Maker.html')).href;

const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
];
type Screen =
  | 'empty'
  | 'words'
  | 'shapes'
  | 'templates'
  | 'fonts'
  | 'export'
  | 'tune'
  | 'stitchfile'
  | 'wizard';
type App = 'legacy' | 'new';
type Region = readonly [string, string];
const PAGE_REGIONS: readonly Region[] = [
  ['topbar', '.topbar'],
  ['toolbar', '#tools'],
  ['board', '#board'],
  ['panel', '#panel'],
];
// The font picker's list and category row differ by design (R5: Sews best group, picture previews, more
// groups so the row wraps to two lines), so only its card header is compared.
const FONT_REGIONS: readonly Region[] = [['font-header', '#fontsModal .mhead']];
// Legacy's export screen overflows a 390 px phone (the page scrolls sideways), so on a phone only the
// modal's header is compared like with like.
const EXPORT_PHONE_REGIONS: readonly Region[] = [['export-header', '#exp .mhead']];
// The wizard is a modal over the page, so the page regions sit behind it; compare its card instead.
const WIZARD_REGIONS: readonly Region[] = [['wizard', '#wiz .mcard']];
interface ScreenDef {
  name: Screen;
  tool: string | null;
  /** Runs before the page loads (an init script, say). */
  before?: (page: Page, app: App) => Promise<void>;
  /** Runs after the tool click and the first settle; the screen settles again afterwards. */
  after?: (page: Page, app: App) => Promise<void>;
  /** Layout regions to compare and probe (default: the page regions). */
  regions?: readonly Region[];
  /** Regions used instead on a phone-width viewport. */
  phoneRegions?: readonly Region[];
}
const SCREENS: ScreenDef[] = [
  { name: 'empty', tool: null },
  { name: 'words', tool: 'text' },
  { name: 'shapes', tool: 'shape' },
  { name: 'templates', tool: 'templates', after: waitForThumbs },
  { name: 'fonts', tool: 'text', after: openFontPicker, regions: FONT_REGIONS },
  { name: 'export', tool: 'text', after: openExport, phoneRegions: EXPORT_PHONE_REGIONS },
  { name: 'tune', tool: null, before: presetTuneNoteSeen, after: openTune },
  { name: 'stitchfile', tool: null, after: openStitchFile },
  { name: 'wizard', tool: 'picture', after: openWizardStep3, regions: WIZARD_REGIONS },
];
const MAX_MISMATCH = 0.25;

/** Wait until every font on the page has finished loading and the page has had a frame to paint. */
async function settle(page: Page, withText = false) {
  // The new app loads its font on demand, so wait for the face itself (legacy has it inline).
  if (withText) {
    await page.waitForFunction(
      () => {
        const em = (
          window as unknown as {
            __em?: {
              state(): { doc: { objects: { type: string; font?: string }[] } };
              fontReady(id: string): boolean;
            };
          }
        ).__em;
        if (!em) return true; // legacy has no hooks; its fonts are inline and awaited below
        const t = em.state().doc.objects.find((o) => o.type === 'text');
        return t?.font !== undefined && em.fontReady(t.font);
      },
      undefined,
      { timeout: 15_000 },
    );
  }
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => document.fonts.status === 'loaded');
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );
  await page.waitForTimeout(500);
}

/** Templates: wait until every card's thumbnail is drawn (the new app draws them after its fonts load). */
async function waitForThumbs(page: Page) {
  await page.locator('.tplgrid canvas[data-thumb]').first().waitFor({ timeout: 15_000 });
  await page.waitForFunction(
    () => {
      const cards = [
        ...document.querySelectorAll<HTMLCanvasElement>('.tplgrid canvas[data-thumb]'),
      ];
      // An undrawn canvas is transparent and a drawn one starts with the opaque cream page, so a
      // card counts as drawn only once some pixel differs from its corner: the design's ink (#77).
      const inked = (cv: HTMLCanvasElement) => {
        const d = cv.getContext('2d')?.getImageData(0, 0, cv.width, cv.height).data;
        if (!d || d.length < 4 || d[3] === 0) return false;
        for (let i = 4; i < d.length; i += 4) {
          if (d[i] !== d[0] || d[i + 1] !== d[1] || d[i + 2] !== d[2] || d[i + 3] !== d[3]) {
            return true;
          }
        }
        return false;
      };
      return cards.length > 0 && cards.every(inked);
    },
    undefined,
    { timeout: 30_000 },
  );
}

/** Font picker: press the text panel's letter style button and wait for the card, its categories and its list. */
async function openFontPicker(page: Page) {
  await page.locator('#panel .fontpick').waitFor({ state: 'visible', timeout: 15_000 });
  await page.locator('#panel .fontpick').click();
  await page.locator('#fontsModal').waitFor({ state: 'visible', timeout: 15_000 });
  await page.locator('#fontsModal #fcats button').first().waitFor({ timeout: 15_000 });
  await page.locator('#fontsModal #flist .fhead').first().waitFor({ timeout: 15_000 });
}

/** Export screen: press Make embroidery file and wait for the plan (the save button is enabled once it exists). */
async function openExport(page: Page) {
  await page.locator('#exportBtn').click();
  await page.locator('#exp').waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForFunction(
    () => {
      const b = document.querySelector<HTMLButtonElement>('#saveExp');
      return b !== null && !b.disabled;
    },
    undefined,
    { timeout: 45_000 },
  );
}

/** The new app's first-open note about the old app's settings is dismissed, so the two dialogs compare like for like. */
async function presetTuneNoteSeen(page: Page, app: App) {
  if (app === 'legacy') return;
  await page.addInitScript(() => {
    try {
      localStorage.setItem('embroideryMaker.tuneNoteSeen', '1');
    } catch {
      /* storage unavailable */
    }
  });
}

/** Dial in how it sews: press the Design panel's button and wait for the dialog. */
async function openTune(page: Page, app: App) {
  await page.locator(app === 'legacy' ? '[data-act="tune"]' : '#tuneBtn').click();
  await page.locator('#tune').waitFor({ state: 'visible', timeout: 15_000 });
}

/** Opening a stitch file: both apps add it as one selected object; wait for the toast to clear.
 * The panel shows in the same step as the toast, so waiting for it first (rather than for the toast
 * to show) can't miss a toast that came and went (#80). */
async function openStitchFile(page: Page) {
  await page.locator('#openFile').setInputFiles({
    name: 'rose.dst',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(fixtureBytes('dst')),
  });
  await page.locator('#panel h3').waitFor({ state: 'visible', timeout: 15_000 });
  await page.locator('#toast').waitFor({ state: 'hidden', timeout: 15_000 });
}

/** Picture wizard: choose a photo, keep the whole picture, go to step 3 and wait for the colours. */
async function openWizardStep3(page: Page) {
  await page
    .locator('#file')
    .setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: fixturePng() });
  await page.locator('#whole').click();
  await page.locator('#toW3').click();
  await page.locator('#busy3').waitFor({ state: 'hidden', timeout: 30_000 });
  await page.locator('#wPalette li').first().waitFor({ timeout: 15_000 });
}

async function openLegacy(page: Page) {
  await page.goto(LEGACY);
  await page.locator('#board').waitFor({ state: 'visible' });
  // Legacy loads its built-in fonts from inline data asynchronously.
  await page.waitForFunction(() => document.fonts.size > 0 && document.fonts.status === 'loaded');
}

async function openNew(page: Page) {
  await presetMachine(page);
  await page.goto('/');
  await waitForEditor(page);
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
/** Every screen and viewport this spec compares, as `screen@WxH`. */
const KNOWN = new Set(
  VIEWPORTS.flatMap((vp) => SCREENS.map((sc) => `${sc.name}@${vp.width}x${vp.height}`)),
);
/**
 * Add or replace this screen's line. Tests are independent (no serial mode), so the file is never
 * reset; instead a line for a screen or viewport the spec no longer has is dropped, so a local run
 * never keeps a stale one from an older run (#29).
 */
function appendSummary(entry: Entry) {
  const file = resolve(OUT, 'summary.json');
  const all: Entry[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  const rest = all.filter(
    (e) =>
      KNOWN.has(`${e.screen}@${e.viewport}`) &&
      !(e.screen === entry.screen && e.viewport === entry.viewport),
  );
  writeFileSync(file, JSON.stringify([...rest, entry], null, 2));
}

/** Bounding boxes (page px) of the layout regions, and the right panel's visible text. */
async function probe(page: Page, regions: readonly Region[]) {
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
  }, regions);
}

const pct = (n: number) => (n * 100).toFixed(1) + '%';

/** Mismatch per layout region (union of both apps' boxes), per 4x4 grid cell and for the rest. */
function regionStats(
  a: PNG,
  b: PNG,
  boxesA: Record<string, Box | null>,
  boxesB: Record<string, Box | null>,
  regionList: readonly Region[],
) {
  const { width: W, height: H } = a;
  const names = regionList.map((r) => r[0]);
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
        const phone = vp.width <= 680;
        const regionList =
          (phone ? screen.phoneRegions : undefined) ?? screen.regions ?? PAGE_REGIONS;
        const shoot = async (app: App) => {
          const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 });
          try {
            const page = await ctx.newPage();
            await screen.before?.(page, app);
            await (app === 'legacy' ? openLegacy(page) : openNew(page));
            if (screen.tool) await page.locator(`[data-tool="${screen.tool}"]`).click();
            await settle(page, screen.tool === 'text');
            if (screen.after) {
              await screen.after(page, app);
              await settle(page, false);
            }
            return { png: await page.screenshot(), info: await probe(page, regionList) };
          } finally {
            await ctx.close();
          }
        };
        const legacy = await shoot('legacy');
        const fresh = await shoot('new');

        const dir = resolve(OUT, `${screen.name}-${label}`);
        mkdirSync(dir, { recursive: true });
        writeFileSync(resolve(dir, 'legacy.png'), legacy.png);
        writeFileSync(resolve(dir, 'new.png'), fresh.png);

        // Each screenshot is decoded once (#29).
        const legacyImg = PNG.sync.read(legacy.png);
        const freshImg = PNG.sync.read(fresh.png);
        const [a, b] = crop(legacyImg, freshImg);
        const diff = new PNG({ width: a.width, height: a.height });
        const bad = pixelmatch(a.data, b.data, diff.data, a.width, a.height, { threshold: 0.1 });
        writeFileSync(resolve(dir, 'diff.png'), PNG.sync.write(diff));

        const whole = bad / (a.width * a.height);
        // On a phone the documented <= 680 px top-bar wrap (docs/ui-changes-from-legacy.md) makes the top
        // bar two rows, which shifts everything below it down 48 px. Compared whole, every row of
        // pixels would then be off by that shift, so the phone is judged region by region (each cut
        // at its own box). The whole-screen number is still logged. Desktop is compared whole.
        const perRegion = phone || screen.regions !== undefined;
        const regional = perRegion
          ? regionMismatch(
              legacyImg,
              freshImg,
              legacy.info.boxes,
              fresh.info.boxes,
              regionList.map((r) => r[0]),
            )
          : null;
        const mismatch = regional ? regional.mismatch : whole;
        appendSummary({ screen: screen.name, viewport: label, mismatch, whole });

        // Compact diagnostics for the CI log (no images in the log).
        const stats = regionStats(a, b, legacy.info.boxes, fresh.info.boxes, regionList);
        const boxes = regionList.map(
          ([n]) =>
            `${n} L[${fmtBox(legacy.info.boxes[n] ?? null)}] N[${fmtBox(fresh.info.boxes[n] ?? null)}]`,
        );
        console.log(
          [
            `VISUAL ${screen.name}-${label} mismatch=${pct(mismatch)} (${regional ? 'area-weighted regions' : 'whole screen'}) whole=${pct(whole)} sizes L=${legacyImg.width}x${legacyImg.height} N=${freshImg.width}x${freshImg.height}`,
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
