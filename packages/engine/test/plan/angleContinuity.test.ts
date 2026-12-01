import { describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import type { Pt } from '../../src/geometry/point';
import { maxZigzagAngleChange } from '../../src/plan/angleContinuity';

const R = 20;
const HALF_WIDTH = 1;
const SPACING = 0.4;
const RUNGS = 150; // 60 mm of arc, about half the ring

/** Zigzag top layer: rung inner->outer, then return outer->next inner. `dirOf` picks each rung's direction. */
function zigzag(dirOf: (theta: number) => number): Pt[] {
  const pts: Pt[] = [];
  for (let k = 0; k < RUNGS; k++) {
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
