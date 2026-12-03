// The Stage 8a exit flow: a monogram template to an EXP and a PES file, on desktop and on a phone.
import { readEmbroidery } from '../../../packages/engine/src/formats/index';
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strings } from '../src/strings';
import { presetMachine } from './presetMachine';

/** The slice of window.__em (src/e2eHooks.ts) this spec uses. */
interface Em {
  toScreen(x: number, y: number): [number, number];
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

/** Save the file in the given format and return its bytes. */
async function saveAs(page: Page, fmt: string, fileName: string): Promise<Uint8Array> {
  await page.locator('#fmt').selectOption(fmt);
  const downloading = page.waitForEvent('download');
  await page.locator('#saveExp').click();
  const download = await downloading;
  expect(download.suggestedFilename().toLowerCase()).toMatch(new RegExp(`\\.${fileName}$`));
  const path = await download.path();
  return new Uint8Array(await readFile(path));
}

async function flow(page: Page, phone: boolean) {
  await open(page);
  const tap = (loc: ReturnType<Page['locator']>) => (phone ? loc.tap() : loc.click());

  await tap(page.locator('[data-tool="templates"]'));
  await tap(page.locator('.tplcard', { hasText: strings.tpl.names['mono-classic'] }));
  const initials = page.getByLabel(strings.tpl.fields.initials3, { exact: true });
  await initials.fill('NJA');
  await tap(page.getByRole('button', { name: strings.tpl.add, exact: true }));

  // the planner runs a moment after the last change (PLAN_DELAY_MS)
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __em: Em }).__em.plan().status), {
      timeout: 60_000,
    })
    .toBe('ready');
  await expect(page.locator('#est')).toContainText('stitches', { timeout: 15_000 });

  await tap(page.locator('#exportBtn'));
  await expect(page.locator('#exp')).toBeVisible();
  await expect(page.locator('#saveExp')).toBeEnabled({ timeout: 60_000 });

  const exp = await saveAs(page, 'exp', 'exp');
  const expPlan = readEmbroidery('x.exp', exp);
  expect(expPlan.records.filter((r) => r.cmd === 'stitch').length).toBeGreaterThan(100);

  const pes = await saveAs(page, 'pes', 'pes');
  expect(new TextDecoder().decode(pes.slice(0, 4))).toBe('#PES');
  expect(readEmbroidery('x.pes', pes).threads.length).toBeGreaterThanOrEqual(1);

  if (phone) {
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(390);
    const play = page.locator('#simPlay');
    await expect(play).toBeEnabled();
    await play.tap();
    await expect(play).toHaveText(strings.sew.pause);
    await play.tap();
    await expect(play).toHaveText(strings.sew.play);
  }
}

test('monogram template to EXP and PES', async ({ page }) => {
  await flow(page, false);
});

test('monogram template to EXP and PES @phone', async ({ page }) => {
  await flow(page, true);
});
