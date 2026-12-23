import { describe, expect, it } from 'vitest';
import {
  applyRemovals,
  backgroundMask,
  boundaryMask,
  cropLabels,
  detectBackdrop,
  detectBackground,
  finalizePalette,
  labelBounds,
  polygonMask,
  tightenMask,
} from '../../src/picture/cutout';
import { rgbToLab } from '../../src/picture/raster';

const sum = (m: Uint8Array): number => m.reduce((a, b) => a + b, 0);

function image(
  w: number,
  h: number,
  f: (x: number, y: number) => [number, number, number],
): Uint8ClampedArray {
  const o = new Uint8ClampedArray(3 * w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o.set(f(x, y), 3 * (y * w + x));
  return o;
}
const WHITE: [number, number, number] = [255, 255, 255];
const RED: [number, number, number] = [200, 20, 20];
const disc = (cx: number, cy: number, r: number) => (x: number, y: number) =>
  (x - cx) ** 2 + (y - cy) ** 2 <= r * r;

describe('polygonMask', () => {
  it('fills a 10x10 square loop on a 20x20 image with ~100 pixels', () => {
    const m = polygonMask(
      [
        [5, 5],
        [15, 5],
        [15, 15],
        [5, 15],
      ],
      20,
      20,
    );
    expect(sum(m)).toBeGreaterThanOrEqual(90);
    expect(sum(m)).toBeLessThanOrEqual(110);
  });
  it('is empty for fewer than 3 points', () => {
    expect(
      sum(
        polygonMask(
          [
            [1, 1],
            [5, 5],
          ],
          10,
          10,
        ),
      ),
    ).toBe(0);
  });
});

describe('detectBackground', () => {
  it('finds white around a red disc', () => {
    const d = disc(30, 30, 15);
    const rgb = image(60, 60, (x, y) => (d(x, y) ? RED : WHITE));
    const bg = detectBackground(rgb, 60, 60);
    expect(bg).not.toBeNull();
    for (const c of bg as number[]) expect(c).toBeGreaterThanOrEqual(245);
  });
  it('returns null for a 4-colour checkerboard', () => {
    const cols: [number, number, number][] = [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [0, 0, 0],
    ];
    const rgb = image(
      40,
      40,
      (x, y) => cols[((x >> 2) + 2 * (y >> 2)) % 4] as [number, number, number],
    );
    expect(detectBackground(rgb, 40, 40)).toBeNull();
  });
  it("keeps the backdrop's mean Lab, not the Lab of its mean RGB (legacy, #91)", () => {
    // an edge of two greys, a dark and a light one, close enough to share the backdrop's bin
    const rgb = image(40, 40, (x, y) => ((x + y) % 2 ? [120, 120, 120] : [140, 140, 140]));
    const b = detectBackdrop(rgb, 40, 40)!;
    expect(b.rgb).toEqual([130, 130, 130]);
    const mean = (rgbToLab(120, 120, 120)[0] + rgbToLab(140, 140, 140)[0]) / 2;
    expect(b.lab[0]).toBeCloseTo(mean, 9);
    expect(Math.abs(b.lab[0] - rgbToLab(130, 130, 130)[0])).toBeGreaterThan(0.01);
    expect(detectBackground(rgb, 40, 40)).toEqual(b.rgb);
  });
});

describe('backgroundMask', () => {
  const w = 60;
  const outer = disc(30, 30, 25);
  const inner = disc(30, 30, 15);
  const core = disc(30, 30, 6);
  // white outside, red ring, white inside the ring, red disc in the middle
  const rgb = image(w, w, (x, y) => {
    if (core(x, y)) return RED;
    if (inner(x, y)) return WHITE;
    if (outer(x, y)) return RED;
    return WHITE;
  });
  it("'outside' keeps the inner white, 'everywhere' drops it", () => {
    const out = backgroundMask(rgb, w, w, [255, 255, 255], 'outside');
    const all = backgroundMask(rgb, w, w, [255, 255, 255], 'everywhere');
    const ringInside = 30 * w + 30 + 10; // x=40: inside white annulus
    expect(out[0]).toBe(1);
    expect(out[ringInside]).toBe(0);
    expect(all[ringInside]).toBe(1);
    expect(out[30 * w + 30]).toBe(0);
    expect(all[30 * w + 30]).toBe(0);
  });
  it('measures from the Lab it is given (#91)', () => {
    const lab = rgbToLab(...RED);
    const red = backgroundMask(rgb, w, w, [255, 255, 255], 'everywhere', lab);
    expect(red[30 * w + 30]).toBe(1);
    expect(red[0]).toBe(0);
  });
});

describe('tightenMask', () => {
  it('trims a loose loop to about the disc', () => {
    const w = 100;
    const d = disc(50, 50, 20);
    const rgb = image(w, w, (x, y) => (d(x, y) ? RED : WHITE));
    const loop: [number, number][] = [
      [20, 20],
      [80, 20],
      [80, 80],
      [20, 80],
    ];
    const mask = polygonMask(loop, w, w);
    const res = tightenMask(rgb, mask, loop, w, w);
    let inter = 0;
    let uni = 0;
    for (let i = 0; i < w * w; i++) {
      const t = d(i % w, (i / w) | 0) ? 1 : 0;
      if (t && res[i]) inter++;
      if (t || res[i]) uni++;
    }
    expect(inter / uni).toBeGreaterThanOrEqual(0.8);
    expect(sum(res)).toBeLessThan(sum(mask));
  });
  it("keeps the loop's own mask for a busy pattern", () => {
    const w = 100;
    let seed = 12345;
    const rnd = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 24;
    const rgb = image(w, w, () => [rnd(), rnd(), rnd()]);
    const loop: [number, number][] = [
      [20, 20],
      [80, 20],
      [80, 80],
      [20, 80],
    ];
    const mask = polygonMask(loop, w, w);
    const res = tightenMask(rgb, mask, loop, w, w);
    // Nothing looks like background, so only the legacy edge smoothing (rounded corners) differs.
    let diff = 0;
    for (let i = 0; i < mask.length; i++) if (res[i] !== mask[i]) diff++;
    expect(diff).toBeLessThanOrEqual(mask.reduce((a, b) => a + b, 0) * 0.02);
  });
});

describe('palette and label helpers', () => {
  it('finalizePalette renumbers dark -> light and drops unused labels', () => {
    const labels = Int32Array.from([0, 0, 2, 2]);
    const sm = Uint8ClampedArray.from([255, 255, 255, 255, 255, 255, 0, 0, 0, 0, 0, 0]);
    const r = finalizePalette(labels, sm, 3);
    expect(r.palette).toEqual([
      [0, 0, 0],
      [255, 255, 255],
    ]);
    expect(Array.from(r.labels)).toEqual([1, 1, 0, 0]);
  });
  it('labelBounds is null for all -1 and a box otherwise', () => {
    expect(labelBounds(new Int32Array(9).fill(-1), 3, 3)).toBeNull();
    const l = new Int32Array(12).fill(-1);
    l[1 * 4 + 2] = 0;
    l[2 * 4 + 1] = 0;
    expect(labelBounds(l, 4, 3)).toEqual({ x: 1, y: 1, w: 2, h: 2 });
  });
  it('boundaryMask marks the dividing column only', () => {
    const l = Int32Array.from([0, 0, 1, 1, 0, 0, 1, 1]);
    // labelled side of each pair is the left one for equal-sign pairs: col 1 (v>=0 -> i)
    const m = boundaryMask(l, 4, 2);
    expect(Array.from(m)).toEqual([0, 1, 0, 0, 0, 1, 0, 0]);
  });
  it('applyRemovals flood-fills the shape under each tapped point without mutating', () => {
    // 4 x 2: label 1 is two separate shapes; tapping one leaves the other
    const l = Int32Array.from([0, 1, 1, 0, 1, 1, 0, 0]);
    // rows: [0 1 1 0] / [1 1 0 0]
    const out = applyRemovals(l, 4, 2, [[1, 0]]);
    expect(Array.from(out)).toEqual([0, -1, -1, 0, -1, -1, 0, 0]);
    expect(Array.from(l)).toEqual([0, 1, 1, 0, 1, 1, 0, 0]);
    const two = Int32Array.from([1, 0, 1, 1, 0, 1]);
    expect(Array.from(applyRemovals(two, 3, 2, [[0, 0]]))).toEqual([-1, 0, 1, -1, 0, 1]);
    // an empty pixel is skipped
    expect(Array.from(applyRemovals(out, 4, 2, [[1, 0]]))).toEqual(Array.from(out));
  });
  it('cropLabels copies the box window', () => {
    const l = Int32Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(Array.from(cropLabels(l, 3, 3, { x: 1, y: 1, w: 2, h: 2 }))).toEqual([4, 5, 7, 8]);
  });
});
