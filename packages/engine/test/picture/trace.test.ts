import { beforeEach, describe, expect, it } from 'vitest';
import { simplifyPath } from '../../src/picture/raster';
import { encodeLabels } from '../../src/design/rle';
import {
  MAX_REGIONS,
  smoothRing,
  traceBitmap,
  traceCacheClear,
  traceCacheStats,
  traceRings,
} from '../../src/picture/trace';

const area = (r: [number, number][]): number => {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!;
    const q = r[(i + 1) % r.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
};

function maskOf(w: number, h: number, f: (x: number, y: number) => boolean): Uint8Array {
  const m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[y * w + x] = f(x, y) ? 1 : 0;
  return m;
}

const bmp = (
  w: number,
  h: number,
  mmW: number,
  lab: ArrayLike<number>,
  palette = [
    [255, 255, 255],
    [0, 0, 0],
  ] as [number, number, number][],
) => ({
  w,
  h,
  mmW,
  palette,
  labels: encodeLabels(lab),
});

describe('traceRings', () => {
  it('a 4x4 square is one 4-corner ring of area 16', () => {
    const rings = traceRings(
      maskOf(6, 6, (x, y) => x >= 1 && x < 5 && y >= 1 && y < 5),
      6,
      6,
    );
    expect(rings).toHaveLength(1);
    expect(area(rings[0]!)).toBeCloseTo(16);
    const closed = [...rings[0]!, rings[0]![0]!];
    expect(simplifyPath(closed, 1)).toHaveLength(5);
  });
  it('a square with a 2x2 hole gives an outer ring and an opposite-winding hole', () => {
    const m = maskOf(
      8,
      8,
      (x, y) => x >= 1 && x < 7 && y >= 1 && y < 7 && !(x >= 3 && x < 5 && y >= 3 && y < 5),
    );
    const rings = traceRings(m, 8, 8);
    expect(rings).toHaveLength(2);
    const [a, b] = rings.map(area).sort((p, q) => Math.abs(q) - Math.abs(p)) as [number, number];
    expect(a).toBeCloseTo(36);
    expect(a).toBeGreaterThan(0);
    expect(Math.abs(b)).toBeCloseTo(4);
    expect(Math.sign(a)).toBe(-Math.sign(b));
  });
});

describe('smoothRing', () => {
  it('keeps the corners of a square', () => {
    const sq: [number, number][] = [
      [0, 0],
      [4, 0],
      [4, 4],
      [0, 4],
    ];
    expect(area(smoothRing(sq))).toBeCloseTo(16);
  });
});

describe('traceBitmap', () => {
  beforeEach(() => traceCacheClear());
  const half = (w: number, h: number) => {
    const l = new Int16Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) l[y * w + x] = x < w / 2 ? 0 : 1;
    return l;
  };
  it('two halves: white first, ~400 mm2 each, black within x in [0,20]', () => {
    const r = traceBitmap(bmp(40, 20, 40, half(40, 20)));
    expect(r).toHaveLength(2);
    expect(r[0]!.color).toEqual([255, 255, 255]);
    for (const g of r) expect(Math.abs(g.areaMM2 - 400) / 400).toBeLessThan(0.05);
    for (const ring of r[1]!.rings)
      for (const p of ring) {
        expect(p.x).toBeGreaterThanOrEqual(-0.6);
        expect(p.x).toBeLessThanOrEqual(20.6);
      }
    expect(r[1]!.rings.length).toBe(1);
    expect(Math.abs(area(r[1]!.rings[0]!.map((p) => [p.x, p.y])))).toBeGreaterThan(380);
  });
  it('a one-pixel speck merges at small size and survives at large size', () => {
    const l = half(100, 50);
    l[10 * 100 + 10] = 1;
    expect(traceBitmap(bmp(100, 50, 40, l))).toHaveLength(2);
    expect(traceBitmap(bmp(100, 50, 400, l))).toHaveLength(3);
  });
  it('random noise traces to at most MAX_REGIONS regions', () => {
    let s = 12345;
    const l = new Int16Array(200 * 200);
    for (let i = 0; i < l.length; i++) {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      l[i] = (s >> 8) % 8;
    }
    const pal: [number, number, number][] = Array.from({ length: 8 }, (_, i) => [
      i * 30,
      i * 30,
      i * 30,
    ]);
    expect(traceBitmap(bmp(200, 200, 100, l, pal)).length).toBeLessThanOrEqual(MAX_REGIONS);
  });
  it('groups colours of equal lightness together instead of interleaving them (#91)', () => {
    // Four vertical stripes on white, labels 1, 2, 1, 2: two palette colours with the same Lab L.
    const w = 90;
    const h = 30;
    const l = new Int16Array(w * h);
    for (let y = 5; y < 25; y++)
      for (let x = 0; x < w; x++) {
        const s = Math.floor(x / 20);
        if (s < 4 && x % 20 >= 5) l[y * w + x] = s % 2 === 0 ? 1 : 2;
      }
    const pal: [number, number, number][] = [
      [255, 255, 255],
      [90, 90, 90],
      [90, 90, 90],
    ];
    const order = traceBitmap(bmp(w, h, 90, l, pal)).map((g) => g.label);
    expect(order).toEqual([0, 1, 1, 2, 2]);
  });
  it('caches by content', () => {
    const o = bmp(40, 20, 40, half(40, 20));
    const a = traceBitmap(o);
    const b = traceBitmap(o);
    expect(b).toBe(a);
    expect(traceCacheStats()).toEqual({ hits: 1, misses: 1 });
    const l = half(40, 20);
    l[0] = 1;
    traceBitmap(bmp(40, 20, 40, l));
    expect(traceCacheStats().misses).toBe(2);
  });
  it('a white region around a black island has two rings of opposite sign', () => {
    const l = new Int16Array(30 * 30);
    for (let y = 10; y < 20; y++) for (let x = 10; x < 20; x++) l[y * 30 + x] = 1;
    const r = traceBitmap(bmp(30, 30, 30, l));
    expect(r).toHaveLength(2);
    const a = r[0]!.rings.map((g) => area(g.map((p): [number, number] => [p.x, p.y])));
    expect(a).toHaveLength(2);
    expect(Math.sign(a[0]!)).toBe(-Math.sign(a[1]!));
  });
  it('is centred in y: the top half has y < 0', () => {
    const l = new Int16Array(20 * 20);
    for (let i = 200; i < 400; i++) l[i] = 1;
    const r = traceBitmap(bmp(20, 20, 20, l));
    const top = r.find((g) => g.label === 0)!;
    for (const ring of top.rings) for (const p of ring) expect(p.y).toBeLessThanOrEqual(1e-9);
    expect(top.rings.flat().some((p) => p.y < -9)).toBe(true);
  });
  it('override labels and different overrides are separate cache entries', () => {
    const o = bmp(40, 20, 40, half(40, 20));
    traceBitmap(o);
    const o1 = new Int32Array(800).fill(1);
    const o2 = new Int32Array(800).fill(0);
    traceBitmap(o, o1);
    traceBitmap(o, o2);
    expect(traceCacheStats()).toEqual({ hits: 0, misses: 3 });
  });
  it('an all -1 picture gives no regions', () => {
    expect(traceBitmap(bmp(10, 10, 10, new Int16Array(100).fill(-1)))).toEqual([]);
  });
  it('labels override the decoded labels', () => {
    const o = bmp(40, 20, 40, half(40, 20));
    const ov = new Int32Array(40 * 20).fill(1);
    const r = traceBitmap(o, ov);
    expect(r).toHaveLength(1);
    expect(r[0]!.color).toEqual([0, 0, 0]);
  });
});
