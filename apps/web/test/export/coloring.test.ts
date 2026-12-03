import { describe, expect, it, vi } from 'vitest';
import { coloringLines, designColors, printColoring } from '../../src/export/coloring';
import { docOf, square } from '../plan/fixtures';

const gate = vi.hoisted(() => ({ release: () => {}, p: Promise.resolve() }));
vi.mock('../../src/canvas/fonts', () => ({ ensureFonts: () => gate.p }));

const RED: [number, number, number] = [200, 30, 40];
const BLUE: [number, number, number] = [50, 100, 200];

function image(w: number, h: number, at: (x: number) => [number, number, number]) {
  const a = new Uint8ClampedArray(4 * w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x);
      a.set([...at(x), 255], i);
    }
  return a;
}

describe('coloringLines', () => {
  it('draws dark lines only within 2 columns of the red/blue edge and leaves the rest white', () => {
    const out = coloringLines(
      image(20, 20, (x) => (x < 10 ? RED : BLUE)),
      20,
      20,
      [RED, BLUE],
    );
    let dark = 0;
    for (let y = 0; y < 20; y++)
      for (let x = 0; x < 20; x++) {
        const v = out[4 * (y * 20 + x)] as number;
        expect(out[4 * (y * 20 + x) + 3]).toBe(255);
        if (v < 128) {
          dark++;
          expect(Math.abs(x - 9.5)).toBeLessThanOrEqual(2.5); // the edge sits between columns 9 and 10
        }
        if (Math.abs(x - 10) > 6) expect(v).toBe(255);
      }
    expect(dark).toBeGreaterThan(0);
  });

  it('gives an all-white page for one colour everywhere', () => {
    const out = coloringLines(
      image(20, 20, () => RED),
      20,
      20,
      [RED, BLUE],
    );
    for (let i = 0; i < 400; i++) expect(out[4 * i]).toBe(255);
  });
});

describe('designColors', () => {
  it('skips the colour of an unfilled shape but keeps its outline colour', () => {
    const o = {
      ...square(),
      filled: false,
      outline: true,
      color: RED,
      outlineColor: BLUE,
    };
    expect(designColors(docOf([o]))).toEqual([BLUE]);
    expect(designColors(docOf([{ ...o, filled: true }]))).toEqual([RED, BLUE]);
  });
});

describe('printColoring', () => {
  it('waits for the fonts before it starts to render', async () => {
    gate.p = new Promise<void>((r) => (gate.release = r));
    const ctx = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const done = printColoring(docOf([square()]));
    await Promise.resolve();
    expect(ctx).not.toHaveBeenCalled();
    gate.release();
    expect(await done).toBe(false);
    expect(ctx).toHaveBeenCalled();
    ctx.mockRestore();
  });
});
