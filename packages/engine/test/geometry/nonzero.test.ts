import { describe, expect, it } from 'vitest';
import { nonzeroUnion } from '../../src/geometry/nonzero';
import type { Pt } from '../../src/geometry/point';
import { useCountingGeom } from '../helpers/countingGeom';

const p = (x: number, y: number): Pt => ({ x, y });
const ccw = (x: number, y: number, s: number): Pt[] => [
  p(x, y),
  p(x + s, y),
  p(x + s, y + s),
  p(x, y + s),
];
const cw = (x: number, y: number, s: number): Pt[] => ccw(x, y, s).reverse();

const ctx = useCountingGeom();

function checkValidArea(polys: ReturnType<typeof nonzeroUnion>): number {
  const g = ctx.geom();
  const mp = g.multiPolygon(polys);
  try {
    expect(g.isValid(mp)).toBe(true);
    return g.area(mp);
  } finally {
    g.dispose(mp);
  }
}

describe('nonzeroUnion', () => {
  it('merges two overlapping same-direction squares into one polygon', () => {
    const out = nonzeroUnion([ccw(0, 0, 10), ccw(5, 5, 10)], ctx.geom());
    expect(out).toHaveLength(1);
    expect(out[0]!.holes).toHaveLength(0);
    expect(checkValidArea(out)).toBeCloseTo(100 + 100 - 25, 9);
  });

  it('keeps a hole for an opposite-direction inner ring', () => {
    const out = nonzeroUnion([ccw(0, 0, 10), cw(3, 3, 4)], ctx.geom());
    expect(out).toHaveLength(1);
    expect(out[0]!.holes).toHaveLength(1);
    expect(checkValidArea(out)).toBeCloseTo(100 - 16, 9);
  });

  it('fills an inner ring in the same direction (no hole)', () => {
    const out = nonzeroUnion([ccw(0, 0, 10), ccw(3, 3, 4)], ctx.geom());
    expect(out).toHaveLength(1);
    expect(out[0]!.holes).toHaveLength(0);
    expect(checkValidArea(out)).toBeCloseTo(100, 9);
  });

  it('accepts either orientation of a lone ring and explicitly closed rings', () => {
    const closed = [...cw(0, 0, 2), p(0, 0)];
    const out = nonzeroUnion([closed], ctx.geom());
    expect(out).toHaveLength(1);
    expect(checkValidArea(out)).toBeCloseTo(4, 9);
  });

  it('returns disjoint squares as 2 polygons, ordered by minX then minY', () => {
    const out = nonzeroUnion([ccw(20, 0, 5), ccw(0, 7, 5), ccw(0, 0, 5)], ctx.geom());
    expect(out).toHaveLength(3);
    expect(out.map((o) => [o.shell[0]!.x, o.shell[0]!.y].length)).toEqual([2, 2, 2]);
    const mins = out.map((o) => [
      Math.min(...o.shell.map((q) => q.x)),
      Math.min(...o.shell.map((q) => q.y)),
    ]);
    expect(mins).toEqual([
      [0, 0],
      [0, 7],
      [20, 0],
    ]);
    expect(nonzeroUnion([ccw(0, 0, 5), ccw(10, 0, 5)], ctx.geom())).toHaveLength(2);
  });

  it('handles a figure-8 self-crossing ring without throwing', () => {
    const fig8 = [p(0, 0), p(10, 10), p(10, 0), p(0, 10)];
    const out = nonzeroUnion([fig8], ctx.geom());
    expect(out.length).toBeGreaterThanOrEqual(1);
    expect(checkValidArea(out)).toBeCloseTo(50, 9);
  });

  it('ignores zero-area and short rings', () => {
    const out = nonzeroUnion(
      [[p(0, 0), p(5, 5)], [p(0, 0), p(5, 5), p(10, 10)], [p(1, 1)], ccw(0, 0, 3)],
      ctx.geom(),
    );
    expect(out).toHaveLength(1);
    expect(checkValidArea(out)).toBeCloseTo(9, 9);
  });

  it('returns [] for empty or all-degenerate input', () => {
    expect(nonzeroUnion([], ctx.geom())).toEqual([]);
    expect(nonzeroUnion([[p(0, 0), p(1, 1), p(2, 2)]], ctx.geom())).toEqual([]);
  });
});
