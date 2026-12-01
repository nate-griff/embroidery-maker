import { describe, expect, it } from 'vitest';
import type { Pt } from '../../src/geometry/point';
import { polylineLength, type Polyline } from '../../src/geometry/polyline';
import { applyPushComp, extendLine, flattenedSections } from '../../src/satin/sections';
import { PX } from '../../src/satin/types';

const line = (...pts: [number, number][]): Pt[] => pts.map(([x, y]) => ({ x, y }));
const rails = (w = 10, gap = 2): [Polyline, Polyline] => [
  line([0, 0], [w, 0]),
  line([0, gap], [w, gap]),
];
const rung = (x: number, gap = 2): Polyline => line([x, -0.5], [x, gap + 0.5]);
const allFinite = (secs: readonly [Polyline, Polyline][]): boolean =>
  secs.every((s) => s.every((p) => p.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y))));

describe('flattenedSections', () => {
  it('cuts a ladder with 3 rungs into 4 sections', () => {
    const secs = flattenedSections(rails(), [rung(2), rung(5), rung(8)], [0, 0]);
    expect(secs).toHaveLength(4);
    expect(polylineLength(secs[0]![0])).toBeCloseTo(2, 9);
    expect(polylineLength(secs[1]![0])).toBeCloseTo(3, 9);
    expect(polylineLength(secs[3]![1])).toBeCloseTo(2, 9);
  });

  it('a rung at distance 0 puts a null first and the pair is filtered (hand trace of cut_multiple)', () => {
    // cut points [0, 5]: cut(p, 0) -> [null, p]; cut(p, 5) -> [A, B]; members [null, A, B]
    const secs = flattenedSections(rails(), [rung(0), rung(5)], [0, 0]);
    expect(secs).toHaveLength(2);
    expect(polylineLength(secs[0]![0])).toBeCloseTo(5, 9);
    expect(polylineLength(secs[1]![0])).toBeCloseTo(5, 9);
  });

  it('duplicate cut distances leave a null in the middle that is filtered', () => {
    // cut points [5, 5]: [A, B] then cut(B, 0) -> [null, B]; members [A, null, B]
    const secs = flattenedSections(rails(), [rung(5), rung(5)], [0, 0]);
    expect(secs).toHaveLength(2);
  });

  it('a rung that crosses the rails 3 times is ignored', () => {
    // crosses y=0 at x=3 and x=4, then y=2 at x=5: three crossings
    const bad = line([3, 1], [3, -1], [4, -1], [4, 1], [5, 1], [5, 3]);
    const secs = flattenedSections(rails(), [bad, rung(5)], [0, 0]);
    expect(secs).toHaveLength(2); // only rung(5) cuts
  });

  it('a rung that stops 0.2 mm short of a rail still cuts', () => {
    const near = line([4, 0.2], [4, 1.8]);
    const secs = flattenedSections(rails(), [near], [0, 0]);
    expect(secs).toHaveLength(2);
    expect(polylineLength(secs[0]![0])).toBeCloseTo(4, 9);
    expect(polylineLength(secs[0]![1])).toBeCloseTo(4, 9);
  });

  it('pushCompMM [1, 1] shortens both rails by 1 mm at each end', () => {
    const secs = flattenedSections(rails(), [rung(5)], [1, 1]);
    expect(secs).toHaveLength(2);
    expect(secs[0]![0][0]!.x).toBeCloseTo(1, 9);
    expect(secs[1]![1][secs[1]![1].length - 1]!.x).toBeCloseTo(9, 9);
    expect(secs[0]![1][0]!.x).toBeCloseTo(1, 9);
  });

  it('pushCompMM [-1, 0] extends the start along the first segment', () => {
    const secs = flattenedSections(rails(), [rung(5)], [-1, 0]);
    expect(secs[0]![0][0]!.x).toBeCloseTo(-1, 9);
    expect(secs[0]![0][0]!.y).toBeCloseTo(0, 9);
    expect(secs[1]![0][secs[1]![0].length - 1]!.x).toBeCloseTo(10, 6);
  });

  it('a V tip with a 0.05 mm rail gives finite sections', () => {
    const tip: [Polyline, Polyline] = [line([0, 0], [0.05, 0]), line([0, 0], [10, 3])];
    const rungs = [line([0.02, -1], [0.02, 1]), line([5, -1], [5, 4])];
    const secs = flattenedSections(tip, rungs, [0.4, 0.4]);
    expect(allFinite(secs)).toBe(true);
    const secs2 = flattenedSections(tip, rungs, [-0.4, -0.4]);
    expect(allFinite(secs2)).toBe(true);
  });

  it('a zero-length rail does not produce NaN', () => {
    const tip: [Polyline, Polyline] = [line([0, 0], [0, 0]), line([0, 0], [10, 3])];
    const secs = flattenedSections(tip, [line([5, -1], [5, 4])], [-1, -1]);
    expect(allFinite(secs)).toBe(true);
  });
});

describe('applyPushComp', () => {
  it('is a no-op when start + end >= length - 0.5 px', () => {
    const r = line([0, 0], [1, 0]);
    expect(applyPushComp(r, 0.5, 0.5)).toBe(r);
    const r2 = line([0, 0], [2, 0]);
    expect(applyPushComp(r2, 1, 2 - 1 - 0.5 * PX + 1e-9)).toBe(r2);
  });
  it('shortens at both ends', () => {
    const out = applyPushComp(line([0, 0], [10, 0]), 1, 2);
    expect(out[0]!.x).toBeCloseTo(1, 9);
    expect(out[out.length - 1]!.x).toBeCloseTo(8, 6);
  });
  it('extends the end with a negative value', () => {
    const out = applyPushComp(line([0, 0], [10, 0]), 0, -1.5);
    expect(out[out.length - 1]!.x).toBeCloseTo(11.5, 9);
  });
  it('rejects non-finite values', () => {
    expect(() => applyPushComp(line([0, 0], [1, 0]), NaN, 0)).toThrow();
  });
});

describe('extendLine', () => {
  it('prepends a point along the first segment (negative value extends)', () => {
    const out = extendLine(line([0, 0], [0, 4], [4, 4]), -2);
    expect(out).toHaveLength(4);
    expect(out[0]).toEqual({ x: 0, y: -2 });
  });
  it('leaves a degenerate first segment alone', () => {
    const p = line([1, 1], [1, 1], [4, 4]);
    expect(extendLine(p, -2)).toEqual(p);
  });
});
