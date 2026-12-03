import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { regionMismatch, type Box } from '../../e2e/regionMismatch';

function img(w: number, h: number, fn: (x: number, y: number) => number): PNG {
  const p = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = fn(x, y);
      const i = (y * w + x) * 4;
      p.data[i] = p.data[i + 1] = p.data[i + 2] = v;
      p.data[i + 3] = 255;
    }
  return p;
}
const flat = (w: number, h: number, v = 200) => img(w, h, () => v);
const box = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h });

describe('regionMismatch', () => {
  it('is 0 for identical regions', () => {
    const a = img(20, 20, (x, y) => (x * 7 + y * 3) % 256);
    const r = regionMismatch(a, a, { p: box(2, 2, 10, 10) }, { p: box(2, 2, 10, 10) }, ['p']);
    expect(r.mismatch).toBe(0);
  });

  it('counts a region missing in one app as fully mismatched, over the other app box', () => {
    const a = flat(20, 20);
    const r = regionMismatch(
      a,
      a,
      { p: box(0, 0, 10, 10), q: box(10, 10, 10, 10) },
      { p: box(0, 0, 10, 10), q: box(0, 0, 0, 0) }, // zero area counts as missing
      ['p', 'q'],
    );
    expect(r.mismatch).toBeCloseTo(0.5); // 100 of 200 px
    expect(r.parts).toContain('q=missing-in-new');
    const r2 = regionMismatch(a, a, { p: null }, { p: box(0, 0, 10, 10) }, ['p']);
    expect(r2.mismatch).toBe(1);
    expect(r2.parts).toContain('missing-in-legacy');
  });

  it('throws when a region is missing in both apps', () => {
    const a = flat(20, 20);
    expect(() => regionMismatch(a, a, { p: null }, {}, ['p'])).toThrow(/"p" is missing in both/);
  });

  it('charges the area that does not overlap when the boxes differ in size', () => {
    const a = flat(20, 20);
    // legacy 10 x 10, new 10 x 5: same pixels over the overlap, 50 of 100 px not covered.
    const r = regionMismatch(a, a, { p: box(0, 0, 10, 10) }, { p: box(0, 0, 10, 5) }, ['p']);
    expect(r.mismatch).toBeCloseTo(0.5);
  });

  it('clips a box that runs past the image edge: pixels that do not exist are not scored', () => {
    const a = flat(10, 10);
    // 10 x 10 box starting at y = 5 in a 10-high image: only 5 rows exist, and they match.
    const r = regionMismatch(a, a, { p: box(0, 5, 10, 10) }, { p: box(0, 5, 10, 10) }, ['p']);
    expect(r.mismatch).toBe(0);
    // the same, with the visible rows differing: all of the visible area counts, nothing more.
    const d = regionMismatch(
      flat(10, 10, 0),
      flat(10, 10, 255),
      { p: box(0, -20, 10, 1354) },
      { p: box(0, -20, 10, 1354) },
      ['p'],
    );
    expect(d.mismatch).toBe(1);
    // a box wholly outside both images weighs nothing, and does not crash.
    const out = regionMismatch(
      a,
      a,
      { p: box(50, 50, 10, 10), q: box(0, 0, 10, 10) },
      { p: box(50, 50, 10, 10), q: box(0, 0, 10, 10) },
      ['p', 'q'],
    );
    expect(out.mismatch).toBe(0);
    // off-screen in one app only: the other's visible area is fully mismatched.
    const one = regionMismatch(a, a, { p: box(50, 50, 10, 10) }, { p: box(0, 0, 10, 10) }, ['p']);
    expect(one.mismatch).toBe(1);
  });

  it('sees differing pixels', () => {
    const r = regionMismatch(
      flat(10, 10, 0),
      flat(10, 10, 255),
      { p: box(0, 0, 10, 10) },
      { p: box(0, 0, 10, 10) },
      ['p'],
    );
    expect(r.mismatch).toBe(1);
  });
});
