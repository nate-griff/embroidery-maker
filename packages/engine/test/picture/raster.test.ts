import { describe, expect, it } from 'vitest';
import {
  components,
  dilate,
  erode,
  kmeans,
  mergeSmall,
  modeFilter,
  rgbToLab,
  simplifyColors,
  simplifyPath,
} from '../../src/picture/raster';

describe('components', () => {
  it('labels two blobs of a 5x5 mask with their sizes and -1 elsewhere', () => {
    // prettier-ignore
    const m = Uint8Array.from([
      1, 1, 0, 0, 0,
      1, 0, 0, 0, 0,
      0, 0, 0, 0, 0,
      0, 0, 0, 1, 1,
      0, 0, 0, 1, 1,
    ]);
    const { lab, sizes } = components(m, 5, 5);
    expect(sizes).toEqual([3, 4]);
    expect(lab[0]).toBe(0);
    expect(lab[1]).toBe(0);
    expect(lab[5]).toBe(0);
    expect(lab[18]).toBe(1);
    expect(lab[24]).toBe(1);
    expect(lab[2]).toBe(-1);
    expect(lab[12]).toBe(-1);
    expect([...lab].filter((v) => v === -1)).toHaveLength(18);
  });
});

describe('dilate / erode', () => {
  it('dilate then erode closes a single-pixel hole', () => {
    const w = 7;
    const m = new Uint8Array(w * w).fill(1);
    m[3 * w + 3] = 0;
    const closed = erode(dilate(m, w, w, 1), w, w, 1);
    expect(closed[3 * w + 3]).toBe(1);
  });
});

describe('rgbToLab', () => {
  it('maps white to L 100 and black to L 0', () => {
    expect(rgbToLab(255, 255, 255)[0]).toBeCloseTo(100, 0);
    expect(Math.abs(rgbToLab(255, 255, 255)[0] - 100)).toBeLessThan(0.5);
    expect(Math.abs(rgbToLab(0, 0, 0)[0])).toBeLessThan(0.5);
  });
});

describe('kmeans', () => {
  it('splits two separated clouds, deterministically', () => {
    const pts: number[] = [];
    for (let i = 0; i < 20; i++) pts.push(i * 0.1, i * 0.05, 0);
    for (let i = 0; i < 20; i++) pts.push(100 + i * 0.1, 100 + i * 0.05, 100);
    const a = kmeans(Float32Array.from(pts), 3, 2, 1);
    const b = kmeans(Float32Array.from(pts), 3, 2, 1);
    expect([...a.assign]).toEqual([...b.assign]);
    expect([...a.centers]).toEqual([...b.centers]);
    const first = a.assign[0] as number;
    const second = a.assign[20] as number;
    expect(first).not.toBe(second);
    expect(a.assign.slice(0, 20).every((v) => v === first)).toBe(true);
    expect(a.assign.slice(20).every((v) => v === second)).toBe(true);
  });
});

describe('modeFilter', () => {
  it('replaces a lone pixel with its neighbours label', () => {
    const lab = new Int32Array(25).fill(1);
    lab[12] = 0;
    expect(modeFilter(lab, 5, 5)[12]).toBe(1);
  });
});

describe('mergeSmall', () => {
  const build = (speck: number): Int32Array => {
    const lab = new Int32Array(100).fill(1);
    for (const p of [44, 45, 46]) lab[p] = speck;
    return lab;
  };
  it('merges a 3-pixel speck into its surroundings', () => {
    const out = mergeSmall(build(0), 10, 10, 10, () => 50, false);
    expect([...out].every((v) => v === 1)).toBe(true);
  });
  it('keeps a speck at least 18 L darker than its surroundings', () => {
    const lab = build(0);
    const out = mergeSmall(lab, 10, 10, 10, (l) => (l === 0 ? 20 : 60), false);
    expect(out[45]).toBe(0);
    expect(lab[45]).toBe(0);
  });
});

describe('simplifyColors', () => {
  const make = () => {
    const w = 60;
    const rgb = new Uint8ClampedArray(w * w * 3);
    for (let y = 0; y < w; y++) {
      for (let x = 0; x < w; x++) {
        const o = 3 * (y * w + x);
        if (x < 30) rgb[o] = 220;
        else rgb[o + 2] = 220;
      }
    }
    for (let i = 0; i < 25; i++) {
      const x = (i * 7 + 3) % w;
      const y = (i * 13 + 5) % w;
      const o = 3 * (y * w + x);
      rgb[o] = 0;
      rgb[o + 1] = 200;
      rgb[o + 2] = 0;
    }
    return { w, rgb, mask: new Uint8Array(w * w).fill(1) };
  };
  it('flattens to two colours split at x=30 with no tiny regions', () => {
    const { w, rgb, mask } = make();
    const { labels, k } = simplifyColors(rgb, mask, w, w, 2, 4);
    expect(k).toBeLessThanOrEqual(3);
    const left = labels[30 * w + 10] as number;
    const right = labels[30 * w + 50] as number;
    expect(left).not.toBe(right);
    for (let y = 0; y < w; y++) {
      expect(labels[y * w + 27]).toBe(left);
      expect(labels[y * w + 33]).toBe(right);
    }
    const counts = new Map<number, number>();
    for (const v of labels) counts.set(v, (counts.get(v) ?? 0) + 1);
    for (const n of counts.values()) expect(n).toBeGreaterThanOrEqual(6);
    let split = 0;
    for (let x = 0; x < w; x++) if (labels[30 * w + x] === left) split = x;
    expect(Math.abs(split - 29)).toBeLessThanOrEqual(1);
  });
  it('is deterministic', () => {
    const { w, rgb, mask } = make();
    const a = simplifyColors(rgb, mask, w, w, 2, 4);
    const b = simplifyColors(rgb, mask, w, w, 2, 4);
    expect([...a.labels]).toEqual([...b.labels]);
  });
});

describe('simplifyPath', () => {
  it('keeps two points of a straight line', () => {
    const pts: [number, number][] = Array.from({ length: 10 }, (_, i) => [i, 2 * i]);
    expect(simplifyPath(pts, 0.5)).toHaveLength(2);
  });
  it('keeps three points of an L', () => {
    const pts: [number, number][] = [];
    for (let i = 0; i <= 5; i++) pts.push([i, 0]);
    for (let i = 1; i <= 5; i++) pts.push([5, i]);
    expect(simplifyPath(pts, 0.5)).toEqual([
      [0, 0],
      [5, 0],
      [5, 5],
    ]);
  });
});
