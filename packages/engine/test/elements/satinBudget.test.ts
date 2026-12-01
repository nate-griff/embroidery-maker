// No input may hang (final review I1): satin inputs whose work used to grow without bound must
// now finish fast, either stitching or throwing InvalidPlanError from the work budget.
import { describe, expect, it } from 'vitest';
import { stitchSatin } from '../../src/elements/satin';
import { InvalidPlanError } from '../../src/errors';
import type { Pt } from '../../src/geometry/point';
import type { Subpath } from '../../src/geometry/svgPath';
import type { Thread } from '../../src/plan/types';
import { estimateSatinStitches } from '../../src/satin/budget';
import { classifySatin } from '../../src/satin/rails';
import { flattenedSections } from '../../src/satin/sections';
import { splitSegmentStaggerPhase } from '../../src/satin/split';
import { satinStitches } from '../../src/satin/underlay';
import { DEFAULT_SATIN, type SatinParams } from '../../src/satin/types';

const P = (x: number, y: number): Pt => ({ x, y });
const color: Thread = { rgb: [200, 30, 40], name: 'red' };
const params = (over: Partial<SatinParams> = {}): SatinParams => ({ ...DEFAULT_SATIN, ...over });
const sp = (...pts: Pt[]): Subpath => ({
  start: pts[0]!,
  segments: pts.slice(1).map((to) => ({ kind: 'line' as const, to })),
  closed: false,
});

/** Run `f`, returning how long it took and whether it threw InvalidPlanError (other errors rethrow). */
function timed(f: () => unknown): { ms: number; threw: boolean } {
  const t0 = performance.now();
  try {
    f();
    return { ms: performance.now() - t0, threw: false };
  } catch (e) {
    if (!(e instanceof InvalidPlanError)) throw e;
    return { ms: performance.now() - t0, threw: true };
  }
}

describe('satin work is bounded (final review I1)', () => {
  it('splits a huge staggered row with an empty keep-window without walking it', () => {
    // the reviewer's V: rails (0,0)->(-W/2,10) and (0,0)->(W/2,10), every row after the first
    // inset 50 % from both ends, so nothing is kept but each row used to walk W / 0.01 steps
    const W = 1e7;
    const subpaths = [sp(P(0, 0), P(-W / 2, 10)), sp(P(0, 0), P(W / 2, 10))];
    const p = params({
      zigzagSpacingMM: W / 5,
      splitMethod: 'staggered',
      maxStitchLengthMM: 0.01,
      shortStitchInset: [50],
      shortStitchDistanceMM: 1e12,
    });
    const { ms } = timed(() => stitchSatin(subpaths, p, color));
    expect(ms).toBeLessThan(1000);
  }, 30_000);

  it('stitches the same V fast below the budget check too (the split loop alone is bounded)', () => {
    // straight to satinStitches, past stitchSatin's budget: only the clipped loop keeps this fast
    const W = 1e7;
    const subpaths = [sp(P(0, 0), P(-W / 2, 10)), sp(P(0, 0), P(W / 2, 10))];
    const p = params({
      zigzagSpacingMM: W / 5,
      splitMethod: 'staggered',
      maxStitchLengthMM: 0.01,
      shortStitchInset: [50],
      shortStitchDistanceMM: 1e12,
    });
    const { rails, rungs } = classifySatin(subpaths, p);
    const t0 = performance.now();
    const stitches = satinStitches(flattenedSections(rails!, rungs, p.pushCompMM), p);
    expect(performance.now() - t0).toBeLessThan(1000);
    // the reviewer measured 4 stitches: the first row has zero width, the rest keep nothing
    expect(stitches).toHaveLength(4);
  }, 30_000);

  it('rejects a huge negative push compensation instead of stitching millions of stitches', () => {
    // a 20 mm column; -1e6 mm push compensation lengthens each rail by 1e6 mm (5 M stitches)
    const subpaths = [sp(P(0, 0), P(20, 0)), sp(P(10, -1), P(10, 5)), sp(P(0, 4), P(20, 4))];
    const { ms, threw } = timed(() =>
      stitchSatin(subpaths, params({ pushCompMM: [-1e6, 0] }), color),
    );
    expect(threw).toBe(true);
    expect(ms).toBeLessThan(1000);
  }, 30_000);

  it('rejects a centre walk repeated so often it would exceed the budget', () => {
    const subpaths = [sp(P(0, 0), P(20, 0)), sp(P(10, -1), P(10, 5)), sp(P(0, 4), P(20, 4))];
    const p = params({ centerWalk: true, centerWalkRepeats: 400_000 });
    const { ms, threw } = timed(() => stitchSatin(subpaths, p, color));
    expect(threw).toBe(true);
    expect(ms).toBeLessThan(1000);
  }, 30_000);

  it('throws with a message naming the budget', () => {
    const subpaths = [sp(P(0, 0), P(20, 0)), sp(P(10, -1), P(10, 5)), sp(P(0, 4), P(20, 4))];
    expect(() => stitchSatin(subpaths, params({ pushCompMM: [-1e6, 0] }), color)).toThrow(
      /satin: too much work/,
    );
  }, 30_000);
});

describe('splitSegmentStaggerPhase keep-window (final review I1)', () => {
  it('walks only the keep-window of a long segment', () => {
    // 1e7 mm at 0.01 mm used to take 1e9 steps; the window keeps 5 points (phase 0.0025 mm)
    const a = P(0, 0);
    const b = P(1e7, 0);
    const t0 = performance.now();
    const pts = splitSegmentStaggerPhase(a, b, 0.01, 4, 1, 5e6, 5e6 + 0.045);
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(pts).toHaveLength(5);
    for (const q of pts) {
      expect(q.x).toBeGreaterThan(5e6);
      expect(q.x).toBeLessThan(5e6 + 0.045);
    }
  }, 30_000);

  it('walks nothing when the keep-window is empty', () => {
    const t0 = performance.now();
    const pts = splitSegmentStaggerPhase(P(0, 0), P(1e7, 0), 0.01, 4, 1, 5e6, 5e6);
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(pts).toEqual([]);
  }, 30_000);

  it('throws instead of spinning when the step no longer advances the position', () => {
    // past 2^47 mm, pos + 0.01 === pos: upstream's loop never ends there
    const far = 2 ** 47;
    expect(() =>
      splitSegmentStaggerPhase(P(0, 0), P(2 * far, 0), 0.01, 4, 1, far, far + 1),
    ).toThrow(InvalidPlanError);
  });
});

describe('estimateSatinStitches (final review I1)', () => {
  it('is never below the stitches a satin actually makes', () => {
    // seeded LCG so the cases are the same on every run
    let seed = 20261201;
    const rnd = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
    for (let k = 0; k < 300; k++) {
      // a wavy column with 0 to 3 rungs, 5-60 mm long and 1-15 mm wide, sometimes tapering to a V
      const len = 5 + rnd() * 55;
      const w0 = rnd() < 0.2 ? 0 : 1 + rnd() * 14;
      const w1 = 1 + rnd() * 14;
      const n = 2 + Math.floor(rnd() * 8);
      const amp = rnd() * 10;
      const rail = (side: number): Pt[] =>
        Array.from({ length: n + 1 }, (_, i) => {
          const x = (i / n) * len;
          const w = w0 + (w1 - w0) * (i / n);
          return P(x, Math.sin(i) * amp + side * w);
        });
      const r0 = rail(0);
      const r1 = rail(1);
      const rungCount = Math.floor(rnd() * 4);
      const rungs = Array.from({ length: rungCount }, (_, j) => {
        const i = 1 + Math.floor(((j + 1) / (rungCount + 1)) * (n - 1));
        return sp(P(r0[i]!.x, r0[i]!.y - 1), P(r1[i]!.x, r1[i]!.y + 1));
      });
      const p = params({
        satinMethod: pick(['satin_column', 'e_stitch', 's_stitch', 'zigzag'] as const),
        zigzagSpacingMM: pick([0.1, 0.25, 0.4, 2, 6]),
        splitMethod: pick(['default', 'simple', 'staggered'] as const),
        maxStitchLengthMM: pick([null, 0.05, 0.5, 3]),
        pullCompMM: [pick([0, 0.3, -0.5, 2]), pick([0, 0.3, -2])],
        pullCompPercent: [pick([0, 10, -30, 80]), pick([0, 20, -60])],
        pushCompMM: [pick([0, 0.5, -1, -5]), pick([0, -3, 1])],
        shortStitchInset: pick([[15], [50], [], [10, 40]]),
        centerWalk: rnd() < 0.5,
        centerWalkRepeats: pick([1, 2, 3, 5]),
        contourUnderlay: rnd() < 0.5,
        contourInsetMM: [pick([0.4, -1, 3]), pick([0.4, -2, 0])],
        contourInsetPercent: [pick([0, 20, -40]), pick([0, 30])],
        zigzagUnderlay: rnd() < 0.5,
        zigzagUnderlaySpacingMM: pick([0.5, 3]),
        zigzagUnderlayMaxStitchLengthMM: pick([null, 0.1, 2]),
      });
      const subpaths = [sp(...r0), ...rungs, sp(...r1)];
      const { rails, rungs: classified } = classifySatin(subpaths, p);
      if (!rails) continue;
      const sections = flattenedSections(rails, classified, p.pushCompMM);
      const actual = satinStitches(sections, p).length;
      expect(estimateSatinStitches(sections, p, false)).toBeGreaterThanOrEqual(actual);
    }
  }, 30_000);
});
