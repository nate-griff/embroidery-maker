// The Stage 9 exit flow: a picture through the wizard (cut, colours, one colour removed) onto the board and out
// as a PES file, on desktop and on a phone.
import { decodeLabels } from '../../../packages/engine/src/design/rle';
import { readEmbroidery } from '../../../packages/engine/src/formats/index';
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strings } from '../src/strings';
import { fixturePng } from './fixtures';
import { presetMachine } from './presetMachine';

/** The slice of window.__em (src/e2eHooks.ts) this spec uses. */
interface Em {
  toScreen(x: number, y: number): [number, number];
  state(): {
    sel: number | null;
    doc: {
      objects: { type: string; palette?: number[][]; labels?: number[]; w?: number; h?: number }[];
    };
  };
  plan(): { status: string; result: { stats: { stitches: number } } | null };
}

async function open(page: Page) {
  await presetMachine(page);
  await page.goto('/');
  await page.locator('#board').waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForFunction(
    () => {
      try {
        (window as unknown as { __em: Em }).__em.toScreen(0, 0);
        return true;
      } catch {
        return false;
      }
    },
    undefined,
    { timeout: 30_000 },
  );
}

const noSideScroll = (page: Page) =>
  page
    .evaluate(() => document.documentElement.scrollWidth)
    .then((w) => expect(w).toBeLessThanOrEqual(390));

async function flow(page: Page, phone: boolean) {
  test.setTimeout(150_000);
  await open(page);
  const tap = (loc: ReturnType<Page['locator']>) => (phone ? loc.tap() : loc.click());

  await tap(page.locator('[data-tool="picture"]'));
  await expect(page.locator('#wiz')).toBeVisible();
  await page
    .locator('#file')
    .setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: fixturePng() });

  await tap(page.locator('#whole'));
  await tap(page.locator('#toW3'));
  await page.locator('#busy3').waitFor({ state: 'hidden', timeout: 30_000 });
  const rows = page.locator('#wPalette li');
  await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(2);
  expect(await rows.count()).toBeLessThanOrEqual(3);
  if (phone) await noSideScroll(page);

  // the row whose swatch is nearest blue
  const blue = await page.evaluate(() => {
    const dots = [...document.querySelectorAll<HTMLElement>('#wPalette li .dot')];
    const dist = (s: string) => {
      const m = s.match(/\d+/g)?.map(Number) ?? [0, 0, 0];
      return (m[0] ?? 0) ** 2 + (m[1] ?? 0) ** 2 + ((m[2] ?? 0) - 255) ** 2;
    };
    let best = 0;
    dots.forEach((d, i) => {
      if (
        dist(getComputedStyle(d).backgroundColor) <
        dist(getComputedStyle(dots[best]!).backgroundColor)
      )
        best = i;
    });
    return best;
  });
  await tap(rows.nth(blue).locator('button.rm'));
  await tap(page.locator('#wDone'));

  await expect(page.locator('#wiz')).toBeHidden();
  const board = await page.evaluate(() => {
    const s = (window as unknown as { __em: Em }).__em.state();
    const o = s.doc.objects[0];
    return {
      types: s.doc.objects.map((x) => x.type),
      sel: s.sel,
      palette: o?.palette ?? [],
      labels: o?.labels ?? [],
      pixels: (o?.w ?? 0) * (o?.h ?? 0),
    };
  });
  expect(board.types).toEqual(['bitmap']);
  expect(board.sel).not.toBeNull();
  await expect(page.locator('#panel h3')).toHaveText(strings.picture.name);

  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const p = (window as unknown as { __em: Em }).__em.plan();
          return p.status === 'ready' ? (p.result?.stats.stitches ?? 0) : -1;
        }),
      { timeout: 60_000 },
    )
    .toBeGreaterThan(0);

  await tap(page.locator('#exportBtn'));
  await expect(page.locator('#exp')).toBeVisible();
  await expect(page.locator('#saveExp')).toBeEnabled({ timeout: 60_000 });
  await page.locator('#fmt').selectOption('pes');
  const downloading = page.waitForEvent('download');
  await page.locator('#saveExp').click();
  const download = await downloading;
  expect(download.suggestedFilename().toLowerCase()).toMatch(/\.pes$/);
  const bytes = new Uint8Array(await readFile(await download.path()));
  const plan = readEmbroidery('x.pes', bytes);
  expect(plan.records.filter((r) => r.cmd === 'stitch').length).toBeGreaterThan(0);
  // exactly one thread per colour the picture still uses (its usedColors, after the removal),
  // so a colour that was silently dropped is caught
  const used = [...new Set(decodeLabels(board.labels, board.pixels))].filter((l) => l >= 0);
  expect(used.length).toBeGreaterThanOrEqual(1);
  const key = (c: readonly number[]) => c.join(',');
  expect(plan.threads.map((t) => key(t.rgb)).sort()).toEqual(
    used.map((l) => key(board.palette[l]!)).sort(),
  );

  if (phone) await noSideScroll(page);
}

test('a picture through the wizard to a PES file', async ({ page }) => {
  await flow(page, false);
});

test('a picture through the wizard to a PES file @phone', async ({ page }) => {
  await flow(page, true);
});
