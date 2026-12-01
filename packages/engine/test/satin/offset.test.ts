import { describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import { offsetPoints, stitchDistance } from '../../src/satin/offset';
import { DEFAULT_SATIN, PX } from '../../src/satin/types';

const P = (x: number, y: number) => ({ x, y });

describe('offsetPoints', () => {
  it('expands outward by mm', () => {
    const [a, b] = offsetPoints(P(0, 0), P(10, 0), [1, 2], [0, 0]);
    expect(a.x).toBeCloseTo(-1);
    expect(b.x).toBeCloseTo(12);
    expect(a.y).toBeCloseTo(0);
  });
  it('proportional 0.1 on a 10 mm pair moves each point 1 mm', () => {
    const [a, b] = offsetPoints(P(0, 0), P(10, 0), [0, 0], [0.1, 0.1]);
    expect(a.x).toBeCloseTo(-1);
    expect(b.x).toBeCloseTo(11);
  });
  it('clamps contraction so the points meet and never cross', () => {
    const [a, b] = offsetPoints(P(0, 0), P(10, 0), [-20, -20], [0, 0]);
    expect(a.x).toBeCloseTo(5);
    expect(b.x).toBeCloseTo(5);
    const [c, d] = offsetPoints(P(0, 0), P(10, 0), [-30, -10], [0, 0]);
    expect(c.x).toBeCloseTo(7.5);
    expect(d.x).toBeCloseTo(7.5);
  });
  it('collapses onto the 30% point for a centre line', () => {
    const [a, b] = offsetPoints(P(0, 0), P(10, 0), [0, 0], [-0.3, -0.7]);
    expect(a.x).toBeCloseTo(3);
    expect(b.x).toBeCloseTo(3);
  });
  it('returns the inputs unchanged below 0.0001 px', () => {
    const p1 = P(1, 1);
    const p2 = P(1 + 0.00005 * PX, 1);
    const [a, b] = offsetPoints(p1, p2, [5, 5], [0, 0]);
    expect(a).toBe(p1);
    expect(b).toBe(p2);
  });
  it("takes the coincidence threshold in the caller's units (the fill passes 0.0001 px)", () => {
    const p1 = P(1, 1);
    const near = P(1.00005, 1);
    const [a, b] = offsetPoints(p1, near, [5, 5], [0, 0], 0.0001);
    expect(a).toBe(p1);
    expect(b).toBe(near);
    // 0.00005 apart is far above the satin default (0.0001 px in mm), so that threshold still offsets
    const [c, d] = offsetPoints(p1, near, [5, 5], [0, 0]);
    expect(c.x).toBeCloseTo(1 - 5);
    expect(d.x).toBeCloseTo(1.00005 + 5);
    // and a pair just above the fill threshold is offset
    const [e] = offsetPoints(p1, P(1.00015, 1), [5, 5], [0, 0], 0.0001);
    expect(e.x).toBeCloseTo(-4);
  });
  it('rejects non-finite input', () => {
    expect(() => offsetPoints(P(NaN, 0), P(1, 0), [0, 0], [0, 0])).toThrow(InvalidPlanError);
    expect(() => offsetPoints(P(0, 0), P(1, 0), [Infinity, 0], [0, 0])).toThrow(InvalidPlanError);
    expect(() => offsetPoints(P(0, 0), P(1, 0), [0, 0], [0, NaN])).toThrow(InvalidPlanError);
  });
});

describe('stitchDistance', () => {
  it('is the perpendicular spacing on a straight ladder', () => {
    expect(stitchDistance(P(0.4, 0), P(0.4, 4), P(0, 0), P(0, 4))).toBeCloseTo(0.4);
    expect(stitchDistance(P(-0.4, 0), P(-0.4, 4), P(0, 0), P(0, 4))).toBeCloseTo(0.4);
  });
  it('returns the outer (max) spacing on a curve', () => {
    // fan: inner end 0.2 away, outer end 1.0 away
    expect(stitchDistance(P(0.2, 0), P(1, 4), P(0, 0), P(0, 4))).toBeCloseTo(1);
  });
  it('falls back to point-segment distance for a near-zero previous pair', () => {
    const prev = P(0, 0);
    const prev1 = P(0.005 * PX, 0);
    expect(stitchDistance(P(3, 1), P(3, 5), prev, prev1)).toBeCloseTo(Math.hypot(3, 1));
    expect(stitchDistance(P(3, 1), P(3, 5), P(0, 8), P(0, 8))).toBeCloseTo(Math.hypot(3, 3));
  });
  it('rejects non-finite input', () => {
    expect(() => stitchDistance(P(NaN, 0), P(0, 1), P(0, 0), P(0, 1))).toThrow(InvalidPlanError);
  });
});

describe('DEFAULT_SATIN', () => {
  it('matches R§2 defaults', () => {
    expect(DEFAULT_SATIN.zigzagSpacingMM).toBe(0.4);
    expect(DEFAULT_SATIN.runningStitchToleranceMM).toBe(0.2);
    expect(DEFAULT_SATIN.zigzagUnderlayInsetMM).toBeNull();
    expect(DEFAULT_SATIN.contourInsetMM).toEqual([0.4, 0.4]);
  });
});
