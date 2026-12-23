// The Stage 8c exit flow: open a PES stitch file, select it, dial in how it sews, save a picture, print the thread
// list and save the file again, on desktop and on a phone.
import { readEmbroidery } from '../../../packages/engine/src/formats/index';
import { expect, test, type Download, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strings } from '../src/strings';
import { fixtureBytes } from './fixtures';
import { presetMachine } from './presetMachine';

/** The slice of window.__em (src/e2eHooks.ts) this spec uses. */
interface Em {
  toScreen(x: number, y: number): [number, number];
  state(): { sel: number | null; doc: { name: string; objects: { id: number; type: string }[] } };
  plan(): { status: string; key: string | null };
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

async function readSaved(download: Download): Promise<Uint8Array> {
  const path = await download.path();
  return new Uint8Array(await readFile(path));
}

async function flow(page: Page, phone: boolean) {
  await open(page);
  const tapAt = async (x: number, y: number) => {
    if (phone) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
  };
  const tap = (loc: ReturnType<Page['locator']>) => (phone ? loc.tap() : loc.click());
  /** The board's bottom-left corner: no object is drawn there, and the estimate bar (top-left) and zoom buttons (bottom-right) are elsewhere. */
  const tapCorner = async () => {
    const box = await page.locator('#board').boundingBox();
    if (!box) throw new Error('no board');
    await tapAt(box.x + 12, box.y + box.height - 12);
  };
  const planStatus = () =>
    page.evaluate(() => (window as unknown as { __em: Em }).__em.plan().status);
  const planKey = () => page.evaluate(() => (window as unknown as { __em: Em }).__em.plan().key);

  // open the stitch file
  await page.locator('#openFile').setInputFiles({
    name: 'rose.pes',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(fixtureBytes('pes')),
  });
  await expect(page.locator('#toast')).toHaveText(strings.stitchFile.added('rose'), {
    timeout: 15_000,
  });
  const st = await page.evaluate(() => (window as unknown as { __em: Em }).__em.state());
  expect(st.doc.objects.filter((o) => o.type === 'stitches')).toHaveLength(1);
  expect(st.sel).toBe(st.doc.objects[0]!.id);
  await expect(page.locator('#panel h3')).toHaveText('rose');

  // empty corner deselects; its centre selects it again
  await tapCorner();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __em: Em }).__em.state().sel))
    .toBeNull();
  const [cx, cy] = await page.evaluate(() =>
    (window as unknown as { __em: Em }).__em.toScreen(0, 0),
  );
  await tapAt(cx, cy);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __em: Em }).__em.state().sel))
    .toBe(st.doc.objects[0]!.id);
  await tapCorner();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __em: Em }).__em.state().sel))
    .toBeNull();

  // the planner runs a moment after the last change
  await expect.poll(planStatus, { timeout: 60_000 }).toBe('ready');
  const keyBefore = await planKey();
  expect(keyBefore).not.toBeNull();

  // dial in: the gap fix
  await tap(page.locator('#tuneBtn'));
  await expect(page.locator('#tune')).toBeVisible();
  await tap(page.locator('[data-ttab="fix"]'));
  await tap(page.locator('[data-tprob="gap"]'));
  await expect(page.locator('.tresult li').first()).toHaveText('Edge overlap: 0.25 mm → 0.35 mm');
  if (phone) {
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  }
  await tap(page.locator('#tune .btn.primary[data-tclose]'));
  await expect(page.locator('#tune')).toBeHidden();
  await expect(page.locator('#dFabric option[value="woven"]')).toHaveText(/✓ tuned$/);

  // the tuned design plans again under a new key
  await expect.poll(planStatus, { timeout: 60_000 }).toBe('ready');
  await expect.poll(planKey, { timeout: 60_000 }).not.toBe(keyBefore);

  await tap(page.locator('#exportBtn'));
  await expect(page.locator('#exp')).toBeVisible();
  await expect(page.locator('#saveExp')).toBeEnabled({ timeout: 60_000 });

  // save a picture
  const pngDownload = page.waitForEvent('download');
  await tap(page.locator('#savePng'));
  const png = await pngDownload;
  expect(png.suggestedFilename().toLowerCase()).toMatch(/\.png$/);
  expect([...(await readSaved(png)).slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);

  // print the thread list: a popup with the title and a row for each colour the export screen
  // lists, by name and in order (colour rows have a colour dot; appliqué step rows have none and
  // aren't compared, so a fixture that gains steps still passes, #95)
  const name = await page.evaluate(() => (window as unknown as { __em: Em }).__em.state().doc.name);
  const listed = await page.evaluate(() =>
    [...document.querySelectorAll('#threads li:not(.step)')].map((li) =>
      [...li.childNodes]
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent)
        .join('')
        .trim(),
    ),
  );
  expect(listed.length).toBeGreaterThan(0);
  const popupEvent = page.waitForEvent('popup');
  await tap(page.locator('#printThreads'));
  const popup = await popupEvent;
  await popup.waitForLoadState();
  expect(await popup.content()).toContain(strings.print.threadsTitle(name));
  const printed = await popup.locator('table tr:has(td span) td:nth-child(3)').allTextContents();
  expect(printed.map((t) => t.trim())).toEqual(listed);
  await popup.close();

  // save the file again as a PES
  await page.locator('#fmt').selectOption('pes');
  const pesDownload = page.waitForEvent('download');
  await tap(page.locator('#saveExp'));
  const pesFile = await pesDownload;
  expect(pesFile.suggestedFilename().toLowerCase()).toMatch(/\.pes$/);
  const saved = readEmbroidery('x.pes', await readSaved(pesFile));
  const stitches = (p: { records: { cmd: string }[] }) =>
    p.records.filter((r) => r.cmd === 'stitch').length;
  const original = stitches(readEmbroidery('rose.pes', fixtureBytes('pes')));
  expect(stitches(saved)).toBeGreaterThanOrEqual(original);
  expect(stitches(saved)).toBeLessThanOrEqual(original * 1.05);
  expect(saved.threads).toHaveLength(2);

  if (phone) {
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  }
}

test('open a PES, dial in, save a picture, print threads and save', async ({ page }) => {
  await flow(page, false);
});

test('open a PES, dial in, save a picture, print threads and save @phone', async ({ page }) => {
  await flow(page, true);
});
