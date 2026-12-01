import { describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import { smoothPath } from '../../src/fill/smooth';
import type { Pt } from '../../src/geometry/point';
import { loadTrace, toPt } from './traceFixtures';

const p = (x: number, y: number): Pt => ({ x, y });

describe('smoothPath against the Ink/Stitch trace', () => {
  const smooth = loadTrace('heart').helpers!.smooth!;
  it('has the traced cases', () => expect(smooth.length).toBe(5));
  for (const [i, t] of smooth.entries()) {
    it(`reproduces smooth_path #${i} (smoothness ${t.smoothness}, ${t.iterations} iterations)`, () => {
      const out = smoothPath(t.path.map(toPt), t.smoothness, t.iterations);
      expect(out.length).toBe(t.out.length);
      for (let k = 0; k < out.length; k++) {
        expect(Math.abs(out[k]!.x - t.out[k]![0])).toBeLessThanOrEqual(1e-9);
        expect(Math.abs(out[k]!.y - t.out[k]![1])).toBeLessThanOrEqual(1e-9);
      }
      // the original first and last points are kept
      expect(out[0]).toEqual(toPt(t.path[0]!));
      expect(out[out.length - 1]).toEqual(toPt(t.path[t.path.length - 1]!));
    });
  }
});

describe('smoothPath', () => {
  it('returns the input points when smoothness is 0', () => {
    const path = [p(0, 0), p(5, 3), p(9, -2)];
    expect(smoothPath(path, 0)).toEqual(path);
  });

  it('keeps the first and last points of a short path', () => {
    const out = smoothPath([p(0, 0), p(30, 0)], 1);
    expect(out[0]).toEqual(p(0, 0));
    expect(out[out.length - 1]).toEqual(p(30, 0));
    expect(out.length).toBeGreaterThan(2);
  });

  it('gives just the two ends when stitching leaves nothing to smooth (one repeated point)', () => {
    expect(smoothPath([p(1, 1), p(1, 1)], 1)).toEqual([p(1, 1), p(1, 1)]);
  });

  it('rejects non-finite input', () => {
    expect(() => smoothPath([p(0, 0), p(NaN, 1)], 1)).toThrow(InvalidPlanError);
    expect(() => smoothPath([p(0, 0), p(1, 1)], NaN)).toThrow(InvalidPlanError);
    expect(() => smoothPath([p(0, 0), p(1, 1)], 1, Infinity)).toThrow(InvalidPlanError);
  });

  it('rejects iterations above 16, fractional or negative (not upstream)', () => {
    const path = [p(0, 0), p(30, 0)];
    expect(() => smoothPath(path, 1, 17)).toThrow(InvalidPlanError);
    expect(() => smoothPath(path, 1, 2.5)).toThrow(InvalidPlanError);
    expect(() => smoothPath(path, 1, -1)).toThrow(InvalidPlanError);
    expect(smoothPath(path, 1, 0).length).toBeGreaterThanOrEqual(2);
  });
});
