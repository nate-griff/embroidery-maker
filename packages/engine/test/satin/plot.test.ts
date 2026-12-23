import { describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import { dist, type Pt } from '../../src/geometry/point';
import { polylineLength, type Polyline } from '../../src/geometry/polyline';
import { stitchDistance } from '../../src/satin/offset';
import { plotPointsOnRails } from '../../src/satin/plot';
import { flattenedSections } from '../../src/satin/sections';
import type { Pair } from '../../src/satin/types';

const line = (...pts: [number, number][]): Pt[] => pts.map(([x, y]) => ({ x, y }));
const section = (r0: Polyline, r1: Polyline): [Polyline, Polyline][] => [[r0, r1]];
/** Straight ladder along x, `w` long and `gap` wide, rail 0 at y=0. */
const ladder = (w = 10, gap = 4) => section(line([0, 0], [w, 0]), line([0, gap], [w, gap]));
/** Perpendicular gaps between consecutive pairs (measured on the un-offset pairs). */
const gaps = (pairs: readonly Pair[]): number[] =>
  pairs.slice(1).map((p, i) => stitchDistance(p[0], p[1], pairs[i]![0], pairs[i]![1]));
const allFinite = (pairs: readonly Pair[]): boolean =>
  pairs.every((p) => p.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y)));

describe('plotPointsOnRails', () => {
  it('straight 10 mm x 4 mm ladder at 0.4 gives 26 perpendicular pairs 0.4 apart', () => {
    // Hand trace (R§3.4): numPoints = 10 / 0.4 = 25, secSpacing = 0.04, the first pair is at
    // cursor 0 and the carry-over distance is 0, so toTravel = 0.04. Each stitch lands exactly
    // 0.4 mm on, so no revision. In float, 24 accepted steps leave cursor = 0.9600000000000003
    // and 0.96... + 0.04 > 1, so the loop stops after 24. The end pair is then 0.4 mm > 0.1 mm
    // from the last one and is added: 1 + 24 + 1 = 26.
    const pairs = plotPointsOnRails(ladder(), 0.4);
    expect(pairs).toHaveLength(26);
    for (const [a, b] of pairs) {
      expect(a.y).toBe(0);
      expect(b.y).toBe(4);
      expect(Math.abs(a.x - b.x)).toBeLessThan(1e-12);
    }
    expect(pairs[0]![0]).toEqual({ x: 0, y: 0 });
    expect(pairs[25]![0]).toEqual({ x: 10, y: 0 });
    for (const g of gaps(pairs)) expect(Math.abs(g - 0.4)).toBeLessThan(1e-6);
  });

  it('V column diverging 2 -> 8 mm keeps perpendicular spacing within 5% of 0.4', () => {
    // rails go from y=-1/+1 at x=0 to y=-4/+4 at x=20, so the rails are longer than the
    // centre line and the plain secSpacing step would undershoot; the revision loop fixes it
    const pairs = plotPointsOnRails(section(line([0, -1], [20, -4]), line([0, 1], [20, 4])), 0.4);
    const g = gaps(pairs);
    // all but the final end pair (which only has to be > 0.1 mm from the previous one)
    for (const x of g.slice(0, -1)) expect(Math.abs(x - 0.4) / 0.4).toBeLessThanOrEqual(0.05);
    expect(g[g.length - 1]!).toBeGreaterThan(0.1);
    expect(g[g.length - 1]!).toBeLessThanOrEqual(0.4 * 1.05);
  });

  it('a 3-section ladder has no spacing jump at the section boundaries', () => {
    const secs = flattenedSections(
      [line([0, 0], [10, 0]), line([0, 4], [10, 4])],
      [line([3.3, -0.5], [3.3, 4.5]), line([6.7, -0.5], [6.7, 4.5])],
      [0, 0],
    );
    expect(secs).toHaveLength(3);
    const pairs = plotPointsOnRails(secs, 0.4);
    const g = gaps(pairs);
    for (const x of g.slice(0, -1)) expect(Math.abs(x - 0.4)).toBeLessThan(1e-6);
    expect(g[g.length - 1]!).toBeGreaterThan(0.1);
    // same count as the single-section ladder: the carry-over keeps the rhythm
    expect(pairs).toHaveLength(26);
  });

  it('caps the first revision at the section end, so a long jump still lands on it (#21)', () => {
    // Both rails first run almost along the rung (0.3 mm sideways over 9 mm), then 1 mm across.
    // The first try, 0.4 mm along the rails, moves the rung only 0.013 mm sideways, so the first
    // revision asks for about 30 times as far, past the section end. Capped at the end
    // (iterations == 1, SC:1324-1328), the next try lands there and is revised back; uncapped,
    // the loop would stop and the section would get only its first and last pairs (2 in all).
    const pairs = plotPointsOnRails(
      section(line([0, 0], [0.3, -9], [1.3, -9]), line([0, 4], [0.3, 13], [1.3, 13])),
      0.4,
    );
    expect(pairs).toHaveLength(9);
    // the cross part is stitched at the spacing, ending on the rails' ends
    const across = pairs.slice(-3);
    for (const [a, b] of across) {
      expect(a.y).toBe(-9);
      expect(b.y).toBe(13);
    }
    expect(across[1]![0].x - across[0]![0].x).toBeCloseTo(0.4, 9);
    expect(pairs[pairs.length - 1]).toEqual([
      { x: 1.3, y: -9 },
      { x: 1.3, y: 13 },
    ]);
  });

  it('an offset of [1, 1] widens every pair by 2 mm', () => {
    const plain = plotPointsOnRails(ladder(), 0.4);
    const wide = plotPointsOnRails(ladder(), 0.4, [1, 1]);
    expect(wide).toHaveLength(plain.length);
    wide.forEach(([a, b], i) => {
      expect(dist(a, b)).toBeCloseTo(6, 9);
      expect(a.x).toBeCloseTo(plain[i]![0].x, 9);
      expect(a.y).toBeCloseTo(-1, 9);
    });
  });

  it('a proportional offset is applied to every pair', () => {
    const pairs = plotPointsOnRails(ladder(), 0.4, [0, 0], [-0.25, -0.25]);
    for (const [a, b] of pairs) expect(dist(a, b)).toBeCloseTo(2, 9);
  });

  it('a section with an empty rail throws InvalidPlanError, not a TypeError (#21)', () => {
    expect(() => plotPointsOnRails([[[], line([0, 4], [10, 4])]], 0.4)).toThrow(InvalidPlanError);
    expect(() => plotPointsOnRails([...ladder(), [line([10, 0], [12, 0]), []]], 0.4)).toThrow(
      InvalidPlanError,
    );
  });

  it('empty sections give []', () => {
    expect(plotPointsOnRails([], 0.4)).toEqual([]);
  });

  it('spacing <= 0 or non-finite input throws InvalidPlanError', () => {
    expect(() => plotPointsOnRails(ladder(), 0)).toThrow(InvalidPlanError);
    expect(() => plotPointsOnRails(ladder(), -1)).toThrow(InvalidPlanError);
    expect(() => plotPointsOnRails(ladder(), Number.NaN)).toThrow(InvalidPlanError);
    expect(() => plotPointsOnRails(ladder(), Infinity)).toThrow(InvalidPlanError);
    expect(() => plotPointsOnRails(ladder(), 0.4, [Number.NaN, 0])).toThrow(InvalidPlanError);
    expect(() => plotPointsOnRails(ladder(), 0.4, [0, 0], [0, Infinity])).toThrow(InvalidPlanError);
    expect(() => plotPointsOnRails([], 0)).toThrow(InvalidPlanError);
  });

  it('a twisted ladder (rails cross halfway) terminates with a bounded pair count', () => {
    const r0 = line([0, 0], [10, 2]);
    const r1 = line([0, 2], [10, 0]);
    const pairs = plotPointsOnRails(section(r0, r1), 0.4);
    expect(pairs.length).toBeGreaterThan(0);
    expect(pairs.length).toBeLessThan((10 * polylineLength(r0)) / 0.4);
    expect(allFinite(pairs)).toBe(true);
  });

  it('a column narrower than the spacing (0.2 mm wide, spacing 0.4) gives finite pairs', () => {
    const pairs = plotPointsOnRails(ladder(10, 0.2), 0.4);
    expect(pairs).toHaveLength(26);
    expect(allFinite(pairs)).toBe(true);
  });
});
