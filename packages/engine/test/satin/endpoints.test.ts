import { describe, expect, it } from 'vitest';
import { firstStitchApprox, stitchSatin, type SatinContext } from '../../src/elements/satin';
import { InvalidPlanError } from '../../src/errors';
import * as engine from '../../src/index';
import { dist, type Pt } from '../../src/geometry/point';
import type { Subpath } from '../../src/geometry/svgPath';
import type { Thread } from '../../src/plan/types';
import { endPoint, type EndpointGeometry } from '../../src/satin/endpoints';
import { classifySatin } from '../../src/satin/rails';
import { flattenedSections } from '../../src/satin/sections';
import { DEFAULT_SATIN, PX, type SatinParams } from '../../src/satin/types';
import { satinStitches } from '../../src/satin/underlay';

const P = (x: number, y: number): Pt => ({ x, y });
const color: Thread = { rgb: [10, 20, 30], name: 'blue' };
const params = (over: Partial<SatinParams> = {}): SatinParams => ({ ...DEFAULT_SATIN, ...over });
const sp = (...pts: Pt[]): Subpath => ({
  start: pts[0]!,
  segments: pts.slice(1).map((to) => ({ kind: 'line' as const, to })),
  closed: false,
});
/** A straight column along y, from y = 0 to y = `len`, between x = 0 and x = `gap`. */
const column = (len = 40, gap = 4, rungAt = 10): Subpath[] => [
  sp(P(0, 0), P(0, len)),
  sp(P(-1, rungAt), P(gap + 1, rungAt)),
  sp(P(gap, 0), P(gap, len)),
];
const UNDERLAYS: Partial<SatinParams> = {
  centerWalk: true,
  contourUnderlay: true,
  zigzagUnderlay: true,
};
const stitchesOf = (subs: Subpath[], p: SatinParams, ctx?: SatinContext): Pt[] =>
  stitchSatin(subs, p, color, ctx).groups[0]!.stitches;
const finite = (pts: readonly Pt[]): boolean =>
  pts.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y));
/**
 * The column is covered end to end: the union of the stitch segments' y-extents is one interval
 * (no gap wider than `spacing`) from within `spacing` of 0 to within `spacing` of `len` (#21: not
 * only the min and max y).
 */
const expectCovers = (pts: readonly Pt[], len: number, spacing: number): void => {
  const spans: [number, number][] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!.y;
    const b = pts[i]!.y;
    spans.push([Math.min(a, b), Math.max(a, b)]);
  }
  spans.sort((u, v) => u[0] - v[0]);
  const [lo] = spans[0]!;
  let hi = spans[0]![1];
  for (const [a, b] of spans) {
    expect(a - hi, `gap in y from ${hi} to ${a}`).toBeLessThanOrEqual(spacing);
    hi = Math.max(hi, b);
  }
  expect(Math.abs(lo - 0)).toBeLessThanOrEqual(spacing);
  expect(Math.abs(hi - len)).toBeLessThanOrEqual(spacing);
};
/** Distance from q to the nearer of the two vertical lines x = a and x = b (y within 0..len). */
const toVerticals = (q: Pt, a: number, b: number): number =>
  Math.min(Math.abs(q.x - a), Math.abs(q.x - b));

describe('satin start/end at the nearest point (R§4.4)', () => {
  // This compares two of our own functions: it pins that no context adds nothing. That the plain
  // assembly is right is the satin corpus's job (satin-* cases against Ink/Stitch, corpus.test.ts),
  // so a fault in satinStitches shows there, not here (#21).
  it('without context, equals the Task 8 assembly exactly', () => {
    for (const over of [{}, UNDERLAYS, { ...UNDERLAYS, centerWalkRepeats: 3 }]) {
      const p = params(over);
      const { rails, rungs } = classifySatin(column(), p);
      const task8 = satinStitches(flattenedSections(rails!, rungs, p.pushCompMM), p);
      const none = stitchSatin(column(), p, color);
      expect(none.groups[0]!.stitches).toEqual(task8);
      expect(stitchSatin(column(), p, color, {})).toEqual(none);
    }
  });

  it('ignores the context when start/end at nearest point are off', () => {
    const p = params({ ...UNDERLAYS, startAtNearestPoint: false, endAtNearestPoint: false });
    const ctx: SatinContext = { previousStitch: P(-5, 20), nextStitchApprox: P(9, 20) };
    expect(stitchSatin(column(), p, color, ctx)).toEqual(stitchSatin(column(), p, color));
  });

  it('starts on the centre line beside a previous stitch near the middle, still covering the column', () => {
    for (const over of [{}, UNDERLAYS]) {
      const p = params(over);
      const none = stitchesOf(column(), p);
      const st = stitchesOf(column(), p, { previousStitch: P(-5, 20) });
      expect(finite(st)).toBe(true);
      // the nearest point of the centre line (x = 2) to (-5, 20) is (2, 20)
      expect(dist(st[0]!, P(2, 20))).toBeLessThan(0.5);
      expectCovers(st, 40, p.zigzagSpacingMM);
      // a start point only puts a runner in front: the rest is the context-less satin
      expect(st.slice(st.length - none.length)).toEqual(none);
    }
  });

  it('the start runner goes from the start point toward the satin, then the satin follows in order (#21)', () => {
    const p = params(UNDERLAYS);
    const none = stitchesOf(column(), p);
    const st = stitchesOf(column(), p, { previousStitch: P(-5, 20) });
    const runner = st.slice(0, st.length - none.length);
    expect(runner.length).toBeGreaterThan(1);
    // it starts at the start point and every stitch is no further from the satin's own first
    // stitch than the one before (junction points appear twice, as upstream), ending on it
    expect(dist(runner[0]!, P(2, 20))).toBeLessThan(0.5);
    for (let i = 1; i < runner.length; i++) {
      expect(dist(runner[i]!, none[0]!)).toBeLessThanOrEqual(dist(runner[i - 1]!, none[0]!));
    }
    expect(dist(runner.at(-1)!, none[0]!)).toBeLessThan(1e-9);
    // and the satin after it is the context-less one, layer order unchanged
    expect(st.slice(runner.length)).toEqual(none);
  });

  it('starts on the outline when the centre would jump but the outline is within min jump (SC:1954)', () => {
    // centre (2, 20) is 3.5 mm away (> 3 mm), the outline (0, 20) 1.5 mm (< 3 mm)
    const st = stitchesOf(column(), params(), { previousStitch: P(-1.5, 20) });
    expect(dist(st[0]!, P(0, 20))).toBeLessThan(1e-9);
    // a 1 mm min jump keeps the centre: the outline is not within 1 mm
    const c = stitchesOf(column(), params({ minJumpLengthMM: 1 }), { previousStitch: P(-1.5, 20) });
    expect(dist(c[0]!, P(2, 20))).toBeLessThan(0.5);
    // upstream quirk: a min jump of 0 is falsy and falls back to the 3 mm default
    const z = stitchesOf(column(), params({ minJumpLengthMM: 0 }), { previousStitch: P(-1.5, 20) });
    expect(dist(z[0]!, P(0, 20))).toBeLessThan(1e-9);
  });

  it('ignores a next stitch whose end point is within 5 px of the centre-line end (SC:1965)', () => {
    // a 2 mm column: the centre line ends at (1, 40); the end point (0, 40) is 1 mm < 5 px from it
    const narrow = column(40, 2);
    const p = params(UNDERLAYS);
    expect(stitchSatin(narrow, p, color, { nextStitchApprox: P(-0.5, 40.5) })).toEqual(
      stitchSatin(narrow, p, color),
    );
    // the setup: end point (0, 40) to centre-line end (1, 40) is under 5 px, (0, 38) is not
    expect(dist(P(0, 40), P(1, 40))).toBeLessThan(5 * PX);
    expect(dist(P(0, 38), P(1, 40))).toBeGreaterThan(5 * PX);
    // the same column with the next stitch 2 mm back from the end is not ignored
    const moved = stitchesOf(narrow, p, { nextStitchApprox: P(-0.5, 38) });
    expect(dist(moved[moved.length - 1]!, P(0, 38))).toBeLessThan(1e-9);
  });

  it('ends on the compensated outline beside a next stitch near the middle', () => {
    for (const over of [{}, UNDERLAYS]) {
      // 1 mm pull compensation each side: the compensated outline is x = -1 and x = 5
      const p = params({ ...over, pullCompMM: [1, 1] });
      const st = stitchesOf(column(), p, { nextStitchApprox: P(8, 20) });
      expect(finite(st)).toBe(true);
      const last = st[st.length - 1]!;
      expect(dist(last, P(5, 20))).toBeLessThan(0.5);
      expect(toVerticals(last, -1, 5)).toBeLessThan(0.5);
      expectCovers(st, 40, p.zigzagSpacingMM);
    }
  });

  it('starts and ends at the nearest points together, for every satin method and an odd centre walk', () => {
    const methods: SatinParams['satinMethod'][] = [
      'satin_column',
      'e_stitch',
      's_stitch',
      'zigzag',
    ];
    for (const satinMethod of methods) {
      for (const centerWalkRepeats of [2, 3]) {
        const p = params({ ...UNDERLAYS, satinMethod, centerWalkRepeats });
        const st = stitchesOf(column(), p, {
          previousStitch: P(-5, 30),
          nextStitchApprox: P(9, 15),
        });
        expect(finite(st)).toBe(true);
        expect(dist(st[0]!, P(2, 30))).toBeLessThan(0.5);
        expect(dist(st[st.length - 1]!, P(4, 15))).toBeLessThan(1e-9);
        expectCovers(st, 40, p.zigzagSpacingMM);
      }
    }
  });

  it('gives not-stitchable, without throwing, when the rails plot nothing, even with context', () => {
    const subs = [sp(P(0, 0), P(20, 0)), sp(P(-1, -0.2), P(21, 4.2)), sp(P(0, 4), P(20, 4))];
    const r = stitchSatin(subs, params({ reverseRails: 'none' }), color, {
      previousStitch: P(10, -3),
      nextStitchApprox: P(10, 7),
    });
    expect(r.groups).toEqual([]);
    expect(r.diagnostics.map((d) => d.code)).toContain('not-stitchable');
  });

  it('throws InvalidPlanError for non-finite context points', () => {
    for (const ctx of [
      { previousStitch: P(NaN, 1) },
      { nextStitchApprox: P(1, Infinity) },
    ] as SatinContext[]) {
      expect(() => stitchSatin(column(), params(), color, ctx)).toThrow(InvalidPlanError);
    }
  });
});

describe('endPoint: the 5 px threshold (SC:1965)', () => {
  const geo: EndpointGeometry = {
    ladder: [],
    centerLine: [P(0, 0), P(10, 0)],
    compensated: [
      [P(0, -1), P(10, -1)],
      [P(0, 1), P(10, 1)],
    ],
    centerWalkOdd: false,
    runLenMM: 2.5,
  };
  it('drops a candidate under 5 px from the centre line end and keeps one at 5 px or more', () => {
    const at = (d: number): Pt => P(10 + d * 0.6, d * 0.8);
    expect(endPoint(geo, at(5 * PX - 1e-9))).toBeNull();
    expect(endPoint(geo, at(0))).toBeNull();
    // `< 5` px is strict: exactly 5 px away is kept (to the float the distance comes out at)
    const five = at(5 * PX);
    expect(endPoint(geo, five)).toEqual(dist(P(10, 0), five) < 5 * PX ? null : five);
    expect(endPoint(geo, at(5 * PX + 1e-9))).toEqual(at(5 * PX + 1e-9));
  });

  it('measures from the end of the centre line, not its start', () => {
    expect(endPoint(geo, P(0, 0))).toEqual(P(0, 0));
  });

  it('returns a copy, not the candidate itself', () => {
    const c = P(3, 3);
    const out = endPoint(geo, c);
    expect(out).toEqual(c);
    expect(out).not.toBe(c);
  });
});

describe('firstStitchApprox (SC:1941, EL:784)', () => {
  it('is the start of the first rail, after reversing and swapping', () => {
    expect(firstStitchApprox(column(), params({ startAtNearestPoint: false }))).toEqual(P(0, 0));
    expect(firstStitchApprox(column(), params({ reverseRails: 'first' }))).toEqual(P(0, 40));
    expect(firstStitchApprox(column(), params({ swapRails: true }))).toEqual(P(4, 0));
  });

  it('is undefined when the satin has no rails, and is exported from the index', () => {
    expect(firstStitchApprox([sp(P(0, 0), P(5, 0))], params())).toBeUndefined();
    expect(engine.firstStitchApprox).toBe(firstStitchApprox);
  });

  it('throws InvalidPlanError for non-finite coordinates', () => {
    expect(() =>
      firstStitchApprox([sp(P(0, NaN), P(5, 0)), sp(P(0, 2), P(5, 2))], params()),
    ).toThrow(InvalidPlanError);
  });
});

describe('satin start/end with an empty top layer', () => {
  it('ignores the context when the top layer has no stitches (upstream raises there)', () => {
    // 0.05 mm long: one pair plots, and the zigzag method needs two points for a stitch
    const tiny = [sp(P(0, 0), P(0.05, 0)), sp(P(0, 4), P(0.05, 4))];
    for (const over of [{}, UNDERLAYS]) {
      const p = params({ ...over, satinMethod: 'zigzag' });
      const ctx: SatinContext = { previousStitch: P(-5, 2), nextStitchApprox: P(9, 2) };
      expect(stitchSatin(tiny, p, color, ctx)).toEqual(stitchSatin(tiny, p, color));
    }
  });
});

describe('satin start/end on a curved column', () => {
  it('gives finite stitches for context points all around a half ring', () => {
    // a half ring, radius 10 to 14, with rungs every 30 degrees
    const arc = (r: number): Pt[] =>
      Array.from({ length: 61 }, (_, i) =>
        P(r * Math.cos((i * Math.PI) / 60), r * Math.sin((i * Math.PI) / 60)),
      );
    const rungs = [30, 60, 90, 120, 150].map((deg) => {
      const a = (deg * Math.PI) / 180;
      return sp(P(9 * Math.cos(a), 9 * Math.sin(a)), P(15 * Math.cos(a), 15 * Math.sin(a)));
    });
    const ring = [sp(...arc(10)), ...rungs, sp(...arc(14))];
    const p = params(UNDERLAYS);
    for (let x = -20; x <= 20; x += 8) {
      for (let y = -6; y <= 20; y += 6.5) {
        const st = stitchesOf(ring, p, {
          previousStitch: P(x, y),
          nextStitchApprox: P(-x, 20 - y),
        });
        expect(st.length).toBeGreaterThan(0);
        expect(finite(st)).toBe(true);
      }
    }
  });
});
