import { describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import type { Pt } from '../../src/geometry/point';
import { maxZigzagAngleChange } from '../../src/plan/angleContinuity';

const R = 20;
const HALF_WIDTH = 1;
const SPACING = 0.4;
const RUNGS = 150; // 60 mm of arc, about half the ring

/** Zigzag top layer: rung inner->outer, then return outer->next inner. `dirOf` picks each rung's direction. */
function zigzag(dirOf: (theta: number) => number, rungs = RUNGS): Pt[] {
  const pts: Pt[] = [];
  for (let k = 0; k < rungs; k++) {
    const theta = (k * SPACING) / R;
    const c = { x: R * Math.cos(theta), y: R * Math.sin(theta) };
    const d = dirOf(theta);
    const ux = Math.cos(d);
    const uy = Math.sin(d);
    pts.push({ x: c.x - ux * HALF_WIDTH, y: c.y - uy * HALF_WIDTH });
    pts.push({ x: c.x + ux * HALF_WIDTH, y: c.y + uy * HALF_WIDTH });
  }
  return pts;
}

describe('maxZigzagAngleChange', () => {
  it('is about spacing/radius on a smooth ring', () => {
    const deg = maxZigzagAngleChange(zigzag((t) => t));
    const expected = ((SPACING / R) * 180) / Math.PI; // ~1.146
    expect(Math.abs(deg - expected)).toBeLessThan(0.05);
  });

  it('flags legacy 45 degree quantized rungs', () => {
    const q = Math.PI / 4;
    const deg = maxZigzagAngleChange(zigzag((t) => Math.round(t / q) * q));
    expect(deg).toBeGreaterThanOrEqual(44);
  });

  it('a whole ring: smooth stays at spacing/radius, quantized steps every 45 degrees (#21)', () => {
    // the tests above cover about 3 rad; this one goes all the way round, through every 45 degree
    // step (and across +-180), so it would catch a quantizer that only reaches 180 degrees
    const full = Math.ceil((2 * Math.PI * R) / SPACING) + 1;
    const smooth = maxZigzagAngleChange(zigzag((t) => t, full));
    expect(Math.abs(smooth - ((SPACING / R) * 180) / Math.PI)).toBeLessThan(0.05);
    const q = Math.PI / 4;
    const steps = new Set<number>();
    const quantized = zigzag((t) => {
      const d = Math.round(t / q) * q;
      steps.add(Math.round(d / q));
      return d;
    }, full);
    expect(steps.size).toBe(9); // 0, 45, ..., 360 degrees
    expect(maxZigzagAngleChange(quantized)).toBeCloseTo(45, 6);
  });

  it('returns 0 with fewer than 2 rung stitches', () => {
    expect(maxZigzagAngleChange([])).toBe(0);
    expect(maxZigzagAngleChange([{ x: 0, y: 0 }])).toBe(0);
    expect(
      maxZigzagAngleChange([
        { x: 0, y: 0 },
        { x: 2, y: 0 },
        { x: 0, y: 0.4 },
      ]),
    ).toBe(0);
  });

  it('skips rungs shorter than minLenMM and wraps across +-180', () => {
    const pts: Pt[] = [
      { x: 0, y: 0 },
      { x: 0.1, y: 0 }, // short rung, skipped
      { x: 0, y: 1 },
      { x: -2, y: 1 }, // rung pointing at 180 deg
      { x: 0, y: 2 },
      { x: -2, y: 1.99 }, // rung at about -179.7 deg: raw diff to +180 is ~359.7, wraps to ~0.3
    ];
    // kept rungs: i=2 (180 deg) and i=4 (~-179.7 deg)
    const deg = maxZigzagAngleChange(pts);
    expect(deg).toBeLessThan(1);
    expect(maxZigzagAngleChange(pts, { minLenMM: 0 })).toBeGreaterThan(90);
  });

  it('returns 0 when skipping short rungs leaves exactly one', () => {
    const pts: Pt[] = [
      { x: 0, y: 0 },
      { x: 0.1, y: 0 }, // short, skipped
      { x: 0, y: 1 },
      { x: 2, y: 1 }, // only kept rung
      { x: 0, y: 2 },
      { x: 0.1, y: 2 }, // short, skipped
    ];
    expect(maxZigzagAngleChange(pts)).toBe(0);
  });

  it('throws InvalidPlanError on non-finite input or bad minLenMM', () => {
    const ok: Pt[] = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
    ];
    expect(() => maxZigzagAngleChange([{ x: NaN, y: 0 }, ...ok])).toThrow(InvalidPlanError);
    expect(() => maxZigzagAngleChange([...ok, { x: 0, y: Infinity }])).toThrow(InvalidPlanError);
    expect(() => maxZigzagAngleChange(ok, { minLenMM: NaN })).toThrow(InvalidPlanError);
    expect(() => maxZigzagAngleChange(ok, { minLenMM: -1 })).toThrow(InvalidPlanError);
  });
});
