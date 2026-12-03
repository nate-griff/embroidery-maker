import { expect, test, type Page } from '@playwright/test';
import { strings } from '../src/strings';
import { presetMachine } from './presetMachine';

type Pt = [number, number];

/** The slice of window.__em (src/e2eHooks.ts) these specs use. */
interface Em {
  state(): {
    sel: number | null;
    doc: { objects: { id: number; type: string; x: number; y: number; rot: number }[] };
  };
  toScreen(x: number, y: number): Pt;
  handles(id: number): { scale: Pt; rotate: Pt };
  zoom(): number;
  flush(): Promise<void>;
}
type Obj = ReturnType<Em['state']>['doc']['objects'][number];
const em = (page: Page) => ({
  objects: () =>
    page.evaluate(() =>
      (window as unknown as { __em: Em }).__em.state().doc.objects.map((o) => ({ ...o })),
    ),
  toScreen: (x: number, y: number) =>
    page.evaluate(([a, b]) => (window as unknown as { __em: Em }).__em.toScreen(a!, b!), [x, y]),
  handles: (id: number) =>
    page.evaluate((i) => (window as unknown as { __em: Em }).__em.handles(i), id),
  zoom: () => page.evaluate(() => (window as unknown as { __em: Em }).__em.zoom()),
});

/** Wait for the app to render the board and for the test hooks to be wired to it. */
async function open(page: Page, reload = false) {
  if (reload) await page.reload();
  else {
    await presetMachine(page);
    await page.goto('/');
  }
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

const addWords = (page: Page) =>
  page.getByRole('button', { name: strings.tools.text, exact: true });

async function addHeart(page: Page): Promise<Obj> {
  await page.locator('[data-tool="shape"]').click();
  await page.locator('.shapebtn[data-kind="heart"]').click();
  await expect
    .poll(async () => (await em(page).objects()).filter((o) => o.type === 'shape').length)
    .toBe(1);
  const heart = (await em(page).objects()).find((o) => o.type === 'shape');
  if (!heart) throw new Error('no heart');
  return heart;
}

async function drag(page: Page, from: Pt, to: Pt) {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  await page.mouse.move(to[0], to[1], { steps: 12 });
  await page.mouse.up();
}

/**
 * Drag the heart's body 20 mm to the right; returns its new x. With `snaps`, other objects share
 * the board, so the drag may legitimately snap to their edges (snapMove, 7 px) and land a little
 * off 20 mm: wait for it to settle instead of requiring 20 mm.
 */
async function moveHeart(page: Page, heart: Obj, snaps = false): Promise<number> {
  const from = await em(page).toScreen(heart.x, heart.y);
  const to = await em(page).toScreen(heart.x + 20, heart.y);
  await drag(page, from, to);
  const xNow = async () => (await em(page).objects()).find((o) => o.id === heart.id)?.x ?? 0;
  if (snaps) {
    await expect.poll(xNow).toBeGreaterThan(heart.x + 10);
    let last = await xNow();
    await expect
      .poll(async () => {
        const cur = await xNow();
        const settled = cur === last;
        last = cur;
        return settled;
      })
      .toBe(true);
    return xNow();
  }
  // The browser may deliver the last pointer events after mouse.up() resolves (WebKit does), so
  // wait for the drag to land instead of reading the first value past the halfway mark.
  await expect
    .poll(async () => (await em(page).objects()).find((o) => o.id === heart.id)?.x ?? 0, {
      message: 'heart should end 20 mm to the right',
    })
    .toBeGreaterThanOrEqual(heart.x + 19);
  await expect
    .poll(async () => (await em(page).objects()).find((o) => o.id === heart.id)?.x ?? 0)
    .toBeLessThanOrEqual(heart.x + 21);
  return (await em(page).objects()).find((o) => o.id === heart.id)!.x;
}

test('add words', async ({ page }) => {
  await open(page);
  await addWords(page).click();
  await expect.poll(async () => (await em(page).objects()).map((o) => o.type)).toEqual(['text']);
});

test('add shape', async ({ page }) => {
  await open(page);
  const heart = await addHeart(page);
  expect(heart.type).toBe('shape');
});

test('move', async ({ page }) => {
  await open(page);
  const heart = await addHeart(page);
  const x = await moveHeart(page, heart);
  expect(Math.abs(x - heart.x - 20)).toBeLessThanOrEqual(1);
});

test('rotate', async ({ page }) => {
  await open(page);
  const heart = await addHeart(page);
  const { rotate } = await em(page).handles(heart.id);
  const c = await em(page).toScreen(heart.x, heart.y);
  const r = Math.hypot(rotate[0] - c[0], rotate[1] - c[1]);
  // The handle sits straight above the centre; a quarter turn puts it to the right of it.
  await drag(page, rotate, [c[0] + r, c[1]]);
  await expect
    .poll(async () => Math.abs((await em(page).objects()).find((o) => o.id === heart.id)!.rot))
    .toBe(90);
});

test('undo', async ({ page }) => {
  await open(page);
  const heart = await addHeart(page);
  await moveHeart(page, heart);
  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => (await em(page).objects()).find((o) => o.id === heart.id)?.x)
    .toBe(heart.x);
});

test('reload keeps the design', async ({ page }) => {
  await open(page);
  await addWords(page).click();
  const heart = await addHeart(page);
  const x = await moveHeart(page, heart, true);
  // No flush and no wait: the reload itself must save (the pagehide path).
  await open(page, true);
  await expect.poll(async () => (await em(page).objects()).length).toBe(2);
  const back = (await em(page).objects()).find((o) => o.type === 'shape');
  expect(back?.x).toBe(x);
});

test('the app keeps the viewport height; the panel scrolls inside it', async ({ page }) => {
  await open(page);
  await addWords(page).click();
  await expect.poll(async () => (await em(page).objects()).map((o) => o.type)).toEqual(['text']);
  const m = await page.evaluate(() => ({
    vh: window.innerHeight,
    page: document.documentElement.scrollHeight,
    panel: document.getElementById('panel')!.getBoundingClientRect().height,
    board: document.getElementById('board')!.getBoundingClientRect().height,
  }));
  expect(m.page).toBeLessThanOrEqual(m.vh);
  expect(m.panel).toBeLessThanOrEqual(m.vh);
  expect(m.board).toBeLessThanOrEqual(m.vh);
});

test('phone layout @phone', async ({ page }) => {
  await open(page);
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth).toBeLessThanOrEqual(390);
  const dir = await page.locator('#tools').evaluate((el) => getComputedStyle(el).flexDirection);
  expect(dir).toBe('row');
  const heights = await page.evaluate(() => [
    window.innerHeight,
    document.getElementById('panel')!.getBoundingClientRect().height,
    document.getElementById('board')!.getBoundingClientRect().height,
  ]);
  expect(heights[1]).toBeLessThanOrEqual(heights[0]!);
  expect(heights[2]).toBeLessThanOrEqual(heights[0]!);

  await addWords(page).tap();
  await expect.poll(async () => (await em(page).objects()).map((o) => o.type)).toEqual(['text']);

  // Two-finger pinch on the canvas, away from the words in the middle.
  const before = await em(page).zoom();
  await page.evaluate(() => {
    const board = document.getElementById('board')!;
    const r = board.getBoundingClientRect();
    const y = r.top + r.height * 0.22;
    const cx = r.left + r.width / 2;
    const fire = (type: string, id: number, x: number) =>
      board.dispatchEvent(
        new PointerEvent(type, {
          pointerId: id,
          pointerType: 'touch',
          isPrimary: id === 11,
          clientX: x,
          clientY: y,
          bubbles: true,
          cancelable: true,
        }),
      );
    fire('pointerdown', 11, cx - 30);
    fire('pointerdown', 12, cx + 30);
    for (let i = 1; i <= 10; i++) {
      fire('pointermove', 11, cx - 30 - i * 8);
      fire('pointermove', 12, cx + 30 + i * 8);
    }
    fire('pointerup', 11, cx - 110);
    fire('pointerup', 12, cx + 110);
  });
  await expect.poll(() => em(page).zoom()).toBeGreaterThan(before);
});
