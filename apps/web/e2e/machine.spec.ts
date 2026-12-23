// The Stage 8b exit flow: pick a machine, pick a letter style, add a Names template, save a PES.
// No presetMachine here: the first-run machine dialog is part of the flow.
import { readEmbroidery } from '../../../packages/engine/src/formats/index';
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strings } from '../src/strings';

/** The slice of window.__em (src/e2eHooks.ts) this spec uses. */
interface Em {
  toScreen(x: number, y: number): [number, number];
  state(): { sel: number | null; doc: { objects: { id: number; type: string; font?: string }[] } };
  plan(): { status: string; result: { warnings: { code: string }[] } | null };
}

/** Runs `fn` on window.__em in the page, through a handle rather than a source string (#77). */
async function em<T>(page: Page, fn: (e: Em) => T): Promise<T> {
  const hooks = await page.evaluateHandle(() => (window as unknown as { __em: Em }).__em);
  try {
    return (await hooks.evaluate(fn)) as T;
  } finally {
    await hooks.dispose();
  }
}

/** The page is no wider than the project's viewport (390 px on the phone project, #77). */
const noOverflow = async (page: Page) => {
  const w = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(w).toBeLessThanOrEqual(page.viewportSize()!.width);
};

async function flow(page: Page, phone: boolean) {
  const tap = (loc: ReturnType<Page['locator']>) => (phone ? loc.tap() : loc.click());

  // no machine is saved, so the dialog opens by itself
  await page.goto('/');
  await page.locator('#board').waitFor({ state: 'visible', timeout: 30_000 });
  await expect(page.locator('#machineModal')).toBeVisible({ timeout: 30_000 });
  await tap(page.locator('[data-machine="brother"]'));
  await expect(page.locator('#machineModal')).toBeHidden({ timeout: 15_000 });
  const hoop = page.locator('.hoopbtn.on');
  await expect(hoop).toHaveAttribute('data-hoop', '130x180', { timeout: 15_000 });
  await expect(hoop).toContainText(strings.hoops['130x180']);

  // the editor is ready once the hooks answer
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

  // Add words, then pick Pacifico (a Sews best letter style) from the picker
  await tap(page.locator('[data-tool="text"]'));
  await expect(page.locator('.fontpick')).toBeVisible({ timeout: 30_000 });
  await tap(page.locator('.fontpick'));
  await expect(page.locator('#fontsModal')).toBeVisible({ timeout: 15_000 });
  await tap(page.locator('#fcats [data-fcat="best"]'));
  const item = page.locator('#flist .fitem[data-pickfont="pacificlo"]');
  await expect(item).toBeVisible({ timeout: 15_000 });
  if (phone) await noOverflow(page);
  await tap(item);
  await expect(page.locator('#fontsModal')).toBeHidden({ timeout: 30_000 });
  await expect
    .poll(
      () =>
        em(page, (e) => {
          const s = e.state();
          return s.doc.objects.find((o) => o.id === s.sel)?.font;
        }),
      { timeout: 15_000 },
    )
    .toBe('pacificlo');

  // a Names template
  await tap(page.locator('[data-tool="templates"]'));
  await tap(page.locator('.cats .opt', { hasText: strings.tpl.cats.names }));
  await tap(page.locator('.tplcard', { hasText: strings.tpl.names['name-ribbon'] }));
  await tap(page.getByRole('button', { name: strings.tpl.add, exact: true }));

  // the planner runs a moment after the last change; the letters must not have fallen back
  await expect.poll(() => em(page, (e) => e.plan().status), { timeout: 90_000 }).toBe('ready');
  const codes = await em(page, (e) => (e.plan().result?.warnings ?? []).map((w) => w.code));
  expect(codes).not.toContain('font-unavailable');

  await tap(page.locator('#exportBtn'));
  await expect(page.locator('#exp')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#fmt')).toHaveValue('pes', { timeout: 15_000 });
  await expect(page.locator('#exp .lead')).toContainText(strings.machines.brother.lead);
  await expect(page.locator('#saveExp')).toBeEnabled({ timeout: 60_000 });

  const downloading = page.waitForEvent('download', { timeout: 30_000 });
  await tap(page.locator('#saveExp'));
  const download = await downloading;
  expect(download.suggestedFilename().toLowerCase()).toMatch(/\.pes$/);
  const bytes = new Uint8Array(await readFile(await download.path()));
  expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('#PES');
  const read = readEmbroidery('x.pes', bytes);
  expect(read.records.filter((r) => r.cmd === 'stitch').length).toBeGreaterThan(100);
  expect(read.threads.length).toBeGreaterThanOrEqual(2);

  if (phone) await noOverflow(page);
}

test('machine, font picker and Names template to PES', async ({ page }) => {
  await flow(page, false);
});

test('machine, font picker and Names template to PES @phone', async ({ page }) => {
  await flow(page, true);
});
