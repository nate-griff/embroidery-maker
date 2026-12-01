import { describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import type { Pt } from '../../src/geometry/point';
import {
  cumulativeLengths,
  cut,
  cutMultiple,
  interpolate,
  interpolateNormalized,
  intersectionPoints,
  intersects,
  nearestPoints,
  normalizedInterpolator,
  polylineLength,
  project,
  reversePolyline,
  scaleAboutBBoxCentre,
  snapToGrid,
  substring,
} from '../../src/geometry/polyline';

const p = (x: number, y: number): Pt => ({ x, y });
// L shape: (0,0) -> (10,0) -> (10,5); length 15
const L = [p(0, 0), p(10, 0), p(10, 5)];

describe('length and interpolation', () => {
  it('measures an L shape', () => {
    expect(polylineLength(L)).toBe(15);
    expect(cumulativeLengths(L)).toEqual([0, 10, 15]);
  });
  it('interpolates absolutely and clamps', () => {
    expect(interpolate(L, 5)).toEqual(p(5, 0));
    expect(interpolate(L, 10)).toEqual(p(10, 0));
    expect(interpolate(L, 12)).toEqual(p(10, 2));
    expect(interpolate(L, -3)).toEqual(p(0, 0));
    expect(interpolate(L, 99)).toEqual(p(10, 5));
  });
  it('interpolates normalized with t clamped', () => {
    expect(interpolateNormalized(L, 0.5)).toEqual(p(7.5, 0));
    expect(interpolateNormalized(L, -1)).toEqual(p(0, 0));
    expect(interpolateNormalized(L, 2)).toEqual(p(10, 5));
  });
  it('handles a zero-length polyline', () => {
    expect(interpolate([p(1, 1), p(1, 1)], 3)).toEqual(p(1, 1));
  });
  it('normalizedInterpolator matches interpolateNormalized and validates once', () => {
    const at = normalizedInterpolator(L);
    for (const t of [-1, 0, 0.25, 0.5, 0.7, 1, 2])
      expect(at(t)).toEqual(interpolateNormalized(L, t));
    expect(() => at(Number.NaN)).toThrow(InvalidPlanError);
    expect(() => normalizedInterpolator([p(0, Number.NaN)])).toThrow(InvalidPlanError);
    expect(() => normalizedInterpolator([])).toThrow(InvalidPlanError);
  });
});

describe('project', () => {
  it('gives the arc length of a point off the line', () => {
    expect(project(L, p(4, 3))).toBe(4);
    expect(project(L, p(14, 3))).toBe(13);
  });
  it('gives the arc length for a vertex', () => {
    expect(project(L, p(10, 0))).toBe(10);
    expect(project(L, p(10, 5))).toBe(15);
  });
  it('returns the first minimum when equidistant', () => {
    // U shape; query is equidistant from both arms
    const u = [p(0, 0), p(0, 4), p(4, 4), p(4, 0)];
    expect(project(u, p(2, 4))).toBe(6); // on the top bar exactly
    const v = [p(0, 0), p(4, 0), p(4, 2), p(0, 2)];
    // (2,1) is 1 from the bottom bar (arc 2) and 1 from the top bar (arc 8): first wins
    expect(project(v, p(2, 1))).toBe(2);
  });
});

describe('substring', () => {
  it('trims with negative values counting from the end', () => {
    expect(substring(L, 1, -1)).toEqual([p(1, 0), p(10, 0), p(10, 4)]);
  });
  it('slices between arc lengths', () => {
    expect(substring(L, 5, 12)).toEqual([p(5, 0), p(10, 0), p(10, 2)]);
  });
  it('gives a single point when start >= end', () => {
    expect(substring(L, 5, 5)).toEqual([p(5, 0)]);
    expect(substring(L, 8, 3)).toEqual([p(8, 0)]);
  });
  it('clamps out-of-range values', () => {
    expect(substring(L, -100, 100)).toEqual(L);
  });
});

describe('cut', () => {
  it('d <= 0 gives [null, p] and d >= length gives [p, null]', () => {
    expect(cut(L, 0)).toEqual([null, L]);
    expect(cut(L, -2)).toEqual([null, L]);
    expect(cut(L, 15)).toEqual([L, null]);
    expect(cut(L, 20)).toEqual([L, null]);
  });
  it('cuts mid-segment', () => {
    expect(cut(L, 4)).toEqual([
      [p(0, 0), p(4, 0)],
      [p(4, 0), p(10, 0), p(10, 5)],
    ]);
  });
  it('reuses the vertex on an exact vertex cut', () => {
    const [a, b] = cut(L, 10);
    expect(a).toEqual([p(0, 0), p(10, 0)]);
    expect(b).toEqual([p(10, 0), p(10, 5)]);
  });
});

describe('cutMultiple', () => {
  it('reproduces the null-in-the-middle quirk (hand trace of GEO:47-78)', () => {
    // line = (0,0)-(10,0)-(10,5), distances [0, 5]
    // d=0: pop L; cut(L,0)=[None,L]; segments=[None]; after!=None, before None -> dsf stays 0;
    //      segments=[None, L]
    // d=5: pop L; cut(L,5)=[A,B]; segments=[None,A]; dsf=5; segments=[None,A,B]
    expect(cutMultiple(L, [0, 5])).toEqual([
      null,
      [p(0, 0), p(5, 0)],
      [p(5, 0), p(10, 0), p(10, 5)],
    ]);
  });
  it('appends trailing nones at the end', () => {
    // d=3: [A,B] dsf=3; d=20: pop B (len 12), cut(B,17)=[B,None]; segments=[A,B], nones=[None]
    expect(cutMultiple(L, [3, 20])).toEqual([
      [p(0, 0), p(3, 0)],
      [p(3, 0), p(10, 0), p(10, 5)],
      null,
    ]);
  });
  it('sorts distances and returns N+1 members', () => {
    const r = cutMultiple(L, [12, 4]);
    expect(r).toHaveLength(3);
    expect(r[0]).toEqual([p(0, 0), p(4, 0)]);
    expect(r[1]).toEqual([p(4, 0), p(10, 0), p(10, 2)]);
    expect(r[2]).toEqual([p(10, 2), p(10, 5)]);
  });
  it('handles duplicate distances (null in the middle)', () => {
    // d=4: [A,B], dsf=4; d=4: pop B, cut(B,0)=[None,B]; segments=[A,None]; dsf unchanged; [A,None,B]
    const r = cutMultiple(L, [4, 4]);
    expect(r).toEqual([[p(0, 0), p(4, 0)], null, [p(4, 0), p(10, 0), p(10, 5)]]);
  });
});

describe('nearestPoints', () => {
  it('crossing segments give distance 0 at the crossing', () => {
    const [a, b] = nearestPoints([p(0, 0), p(10, 10)], [p(0, 10), p(10, 0)]);
    expect(a.x).toBeCloseTo(5);
    expect(a.y).toBeCloseTo(5);
    expect(b).toEqual(a);
  });
  it('parallel segments', () => {
    const [a, b] = nearestPoints([p(0, 0), p(10, 0)], [p(2, 3), p(8, 3)]);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeCloseTo(3);
    expect(a.y).toBe(0);
    expect(b.y).toBe(3);
  });
  it('endpoint to segment', () => {
    const [a, b] = nearestPoints([p(0, 0), p(10, 0)], [p(5, 4), p(5, 9)]);
    expect(a).toEqual(p(5, 0));
    expect(b).toEqual(p(5, 4));
  });
  it('works across multi-segment polylines', () => {
    const [a, b] = nearestPoints(L, [p(20, 5), p(12, 5)]);
    expect(a).toEqual(p(10, 5));
    expect(b).toEqual(p(12, 5));
  });
});

describe('intersectionPoints / intersects', () => {
  const rails = [p(0, 0), p(10, 0)];
  it('a rung endpoint lying exactly on a rail gives 1 point', () => {
    const rung = [p(5, 0), p(5, 4)];
    expect(intersectionPoints(rung, rails)).toEqual([p(5, 0)]);
    expect(intersects(rung, rails)).toBe(true);
  });
  it('a rung endpoint on a rail vertex dedupes across the two segments', () => {
    const rail = [p(0, 0), p(5, 0), p(10, 3)];
    expect(intersectionPoints([p(5, 0), p(5, -4)], rail)).toHaveLength(1);
  });
  it('a rung crossing two rails gives 2 points', () => {
    const r1 = [p(0, 0), p(10, 0)];
    const r2 = [p(0, 4), p(10, 4)];
    const rung = [p(5, -1), p(5, 5)];
    const pts = [...intersectionPoints(rung, r1), ...intersectionPoints(rung, r2)];
    expect(pts).toEqual([p(5, 0), p(5, 4)]);
    // one polyline that visits both rails
    const zig = [p(0, 0), p(10, 0), p(10, 4), p(0, 4)];
    expect(intersectionPoints(rung, zig)).toHaveLength(2);
  });
  it('collinear overlap gives the overlap endpoints', () => {
    const pts = intersectionPoints([p(0, 0), p(6, 0)], [p(4, 0), p(10, 0)]);
    expect(pts).toEqual([p(4, 0), p(6, 0)]);
  });
  it('disjoint and near-miss give nothing', () => {
    expect(intersectionPoints([p(5, 0.01), p(5, 4)], rails)).toEqual([]);
    expect(intersects([p(5, 0.01), p(5, 4)], rails)).toBe(false);
    expect(intersectionPoints([p(0, 1), p(10, 1)], rails)).toEqual([]);
  });
});

describe('scale, snap, reverse', () => {
  it('scales about the bbox centre', () => {
    expect(scaleAboutBBoxCentre([p(0, 0), p(10, 4)], 1.1)).toEqual([
      p(5 - 5.5, 2 - 2.2),
      p(5 + 5.5, 2 + 2.2),
    ]);
  });
  it('snaps to the grid and drops consecutive duplicates', () => {
    const r = snapToGrid([p(0, 0), p(0.000001, 0.000002), p(1, 1), p(1.000004, 1)]);
    expect(r).toHaveLength(2);
    expect(r[0]).toEqual(p(0, 0));
    expect(r[1]!.x).toBeCloseTo(1, 12);
  });
  it('reverses', () => {
    expect(reversePolyline(L)).toEqual([p(10, 5), p(10, 0), p(0, 0)]);
    expect(L[0]).toEqual(p(0, 0));
  });
});

describe('validation', () => {
  it('throws InvalidPlanError on non-finite input', () => {
    const bad = [p(0, 0), p(NaN, 1)];
    expect(() => polylineLength(bad)).toThrow(InvalidPlanError);
    expect(() => project(L, p(Infinity, 0))).toThrow(InvalidPlanError);
    expect(() => interpolate(L, NaN)).toThrow(InvalidPlanError);
    expect(() => cut(L, NaN)).toThrow(InvalidPlanError);
    expect(() => cutMultiple(L, [1, NaN])).toThrow(InvalidPlanError);
    expect(() => substring(L, 0, Infinity)).toThrow(InvalidPlanError);
    expect(() => nearestPoints(L, bad)).toThrow(InvalidPlanError);
    expect(() => intersectionPoints(bad, L)).toThrow(InvalidPlanError);
    expect(() => scaleAboutBBoxCentre(L, NaN)).toThrow(InvalidPlanError);
    expect(() => snapToGrid(bad)).toThrow(InvalidPlanError);
    expect(() => reversePolyline(bad)).toThrow(InvalidPlanError);
  });
});
