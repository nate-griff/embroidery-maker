// Words that clear what is under them, on the board (#90). A traced shape that survives the words is
// drawn with their box or letters cut out by a destination-out pass, which happy-dom can't draw, so
// it is checked here in a real browser: a blue traced square with "Hi" on top, opened as a design
// file, once for each clear-under setting, counting the blue pixels left in the middle of the word.
import { expect, test, type Page } from '@playwright/test';
// Only types.ts: design/file.ts reaches the font catalog JSON, which Playwright's loader can't import.
import {
  DESIGN_APP,
  DESIGN_VERSION,
  type ClearUnder,
  type DesignDoc,
} from '../../../packages/engine/src/design/types';
import { waitForEditor } from './editorReady';
import { presetMachine } from './presetMachine';

/** The slice of window.__em (src/e2eHooks.ts) this spec uses. */
interface Em {
  toScreen(x: number, y: number): [number, number];
  state(): { doc: { objects: { type: string; clearUnder?: string }[] } };
}

const BLUE: [number, number, number] = [20, 60, 230];

/** A 60 mm traced blue square in the middle hoop, with 20 mm words "Hi" over its centre. */
function design(clearUnder: ClearUnder): string {
  // the design file is the doc as JSON (engine writeDesignFile)
  const doc: DesignDoc = {
    app: DESIGN_APP,
    v: DESIGN_VERSION,
    name: 'Knockout',
    hoop: 'medium',
    fabric: 'woven',
    objects: [
      {
        id: 1,
        type: 'shape',
        kind: 'custom',
        traced: true,
        x: 0,
        y: 0,
        rot: 0,
        w: 60,
        h: 60,
        pts: [
          [-0.5, -0.5],
          [0.5, -0.5],
          [0.5, 0.5],
          [-0.5, 0.5],
        ],
        color: BLUE,
        filled: true,
        outline: false,
        outlineColor: [20, 20, 20],
        outlineW: 1,
      },
      {
        id: 2,
        type: 'text',
        text: 'Hi',
        font: 'fredoka',
        size: 20,
        color: [20, 20, 20],
        arch: 0,
        filled: true,
        outline: false,
        outlineColor: [20, 20, 20],
        outlineW: 1.5,
        shadow: false,
        shadowColor: [20, 20, 20],
        x: 0,
        y: 0,
        rot: 0,
        clearUnder,
      },
    ],
  };
  return JSON.stringify(doc);
}

async function openDesign(page: Page, clearUnder: ClearUnder) {
  await page.locator('#openFile').setInputFiles({
    name: `knock-${clearUnder}.json`,
    mimeType: 'application/json',
    buffer: Buffer.from(design(clearUnder)),
  });
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { __em: Em }).__em
          .state()
          .doc.objects.map((o) => `${o.type}:${o.clearUnder ?? ''}`)
          .join(),
      ),
    )
    .toBe(`shape:,text:${clearUnder}`);
  // the words' face has loaded, so the board lays them out in it (a redraw follows the load)
  await page.waitForFunction(
    () =>
      [...document.fonts].some(
        (f) => f.family.replace(/"/g, '') === 'EM fredoka' && f.status === 'loaded',
      ),
    undefined,
    { timeout: 15_000 },
  );
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );
}

/** Blue pixels on the board inside the hoop-mm box x0..x1 by y0..y1. */
function blueIn(page: Page, box: [number, number, number, number]): Promise<number> {
  return page.evaluate(([x0, y0, x1, y1]) => {
    const em = (window as unknown as { __em: Em }).__em;
    const cv = document.getElementById('board') as HTMLCanvasElement;
    const r = cv.getBoundingClientRect();
    const toPx = (x: number, y: number) => {
      const [sx, sy] = em.toScreen(x, y);
      return [
        Math.round(((sx - r.left) * cv.width) / r.width),
        Math.round(((sy - r.top) * cv.height) / r.height),
      ] as const;
    };
    const [ax, ay] = toPx(x0, y0);
    const [bx, by] = toPx(x1, y1);
    const d = cv.getContext('2d')!.getImageData(ax, ay, bx - ax, by - ay).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i]! < 80 && d[i + 1]! < 110 && d[i + 2]! > 180) n++;
    return n;
  }, box);
}

// The middle of the word (inside its box) and a strip of the square well below it.
const MIDDLE: [number, number, number, number] = [-5, -5, 5, 5];
const BELOW: [number, number, number, number] = [-4, 22, 4, 28];

test('words clear their box or their letters from a traced shape on the board', async ({
  page,
}) => {
  await presetMachine(page);
  await page.goto('/');
  await waitForEditor(page);

  await openDesign(page, 'keep');
  await expect.poll(() => blueIn(page, MIDDLE)).toBeGreaterThan(0);
  const kept = await blueIn(page, MIDDLE);
  expect(await blueIn(page, BELOW)).toBeGreaterThan(0);

  // box: the square survives (it is much bigger than the box), with the box cut out of it
  await openDesign(page, 'box');
  await expect.poll(() => blueIn(page, MIDDLE)).toBe(0);
  expect(await blueIn(page, BELOW)).toBeGreaterThan(0);

  // letters: only the letters, grown a little, are cut, so less of the square shows than with keep
  await openDesign(page, 'letters');
  await expect.poll(() => blueIn(page, MIDDLE)).toBeLessThan(kept);
  expect(await blueIn(page, BELOW)).toBeGreaterThan(0);
});
