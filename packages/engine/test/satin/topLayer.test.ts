import { describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import { dist, type Pt } from '../../src/geometry/point';
import type { Polyline } from '../../src/geometry/polyline';
import { addRunningStitches, connectAndAdd } from '../../src/satin/connect';
import { plotPointsOnRails } from '../../src/satin/plot';
import { insetShortStitches, splitPoints } from '../../src/satin/split';
import {
  centerWalkIsOdd,
  doEStitch,
  doSatin,
  doSStitch,
  doZigzag,
  topLayer,
  zigzagPairs,
} from '../../src/satin/topLayer';
import { DEFAULT_SATIN, type Pair, type SatinParams } from '../../src/satin/types';

const P = (x: number, y: number): Pt => ({ x, y });
const params = (over: Partial<SatinParams> = {}): SatinParams => ({ ...DEFAULT_SATIN, ...over });
/** Straight ladder along x, `w` long and `gap` wide, rail 0 at y=0. */
const ladder = (w = 10, gap = 4): [Polyline, Polyline][] => [
  [
    [P(0, 0), P(w, 0)],
    [P(0, gap), P(w, gap)],
  ],
];
const steps = (pts: readonly Pt[]): number[] => pts.slice(1).map((q, i) => dist(pts[i]!, q));
const xs = (pts: readonly Pt[]): number[] => pts.map((q) => q.x);
const close = (a: Pt, b: Pt, eps = 1e-9): boolean => dist(a, b) <= eps;
const expectNear = (got: readonly number[], want: readonly number[]): void => {
  expect(got).toHaveLength(want.length);
  want.forEach((w, i) => expect(got[i]).toBeCloseTo(w, 12));
};

describe('splitPoints', () => {
  const a = P(0, 0);
  const b = P(10, 0);

  it('default: even distance split returns the segment count', () => {
    // ceil(10 / 3) = 4 segments -> points at 2.5, 5, 7.5 (RS:43-47)
    const [pts, count] = splitPoints(a, b, a, b, params({ maxStitchLengthMM: 3 }), null, 1, false);
    expect(xs(pts)).toEqual([2.5, 5, 7.5]);
    expect(count).toBe(4);
  });

  it('default: a carried count overrides the distance', () => {
    const [pts, count] = splitPoints(a, b, a, b, params({ maxStitchLengthMM: 3 }), 2, 0, true);
    expect(xs(pts)).toEqual([5]);
    expect(count).toBe(2);
  });

  it('default: no split length gives ([], null); short rows give ([], 1)', () => {
    expect(splitPoints(a, b, a, b, params(), null, 1, false)).toEqual([[], null]);
    expect(splitPoints(a, b, a, b, params({ maxStitchLengthMM: 0 }), null, 1, false)).toEqual([
      [],
      null,
    ]);
    expect(splitPoints(a, b, a, b, params({ maxStitchLengthMM: 10 }), null, 1, false)).toEqual([
      [],
      1,
    ]);
  });

  it('staggered (4): rows 1-3 shift by L/4 per row, row 4 wraps to phase 0', () => {
    // RS:66-89: offset = ((row / 4) mod 1) * 3; positions offset + k*3 while < 10, kept if 0 < pos < 10
    const p = params({ maxStitchLengthMM: 3, splitMethod: 'staggered', splitStaggers: 4 });
    const row = (n: number) => splitPoints(a, b, a, b, p, null, n, false);
    expectNear(xs(row(1)[0]), [0.75, 3.75, 6.75, 9.75]);
    expectNear(xs(row(2)[0]), [1.5, 4.5, 7.5]);
    expectNear(xs(row(3)[0]), [2.25, 5.25, 8.25]);
    // phase 0: position 0 is not > min_val, so it is dropped
    expectNear(xs(row(4)[0]), [3, 6, 9]);
    expect(row(1)[1]).toBeNull();
  });

  it('staggered: short points clip the range (strictly inside the projections)', () => {
    const p = params({ maxStitchLengthMM: 3, splitMethod: 'staggered', splitStaggers: 4 });
    const [pts] = splitPoints(a, b, P(1, 0), P(9, 0), p, null, 1, false);
    expectNear(xs(pts), [3.75, 6.75]);
  });

  it('staggered: fromEnd measures from b and returns the points in a->b order', () => {
    const p = params({ maxStitchLengthMM: 3, splitMethod: 'staggered', splitStaggers: 4 });
    const [pts] = splitPoints(a, b, a, b, p, null, 1, true);
    expectNear(xs(pts), [0.25, 3.25, 6.25, 9.25]);
  });

  it('staggered: rows no longer than the split length are not split', () => {
    const p = params({ maxStitchLengthMM: 10, splitMethod: 'staggered' });
    expect(splitPoints(a, b, a, b, p, null, 1, false)).toEqual([[], null]);
  });

  it('simple: no stagger on any row', () => {
    const p = params({ maxStitchLengthMM: 3, splitMethod: 'simple', splitStaggers: 4 });
    for (const n of [1, 2, 3])
      expectNear(xs(splitPoints(a, b, a, b, p, null, n, false)[0]), [3, 6, 9]);
  });
});

describe('insetShortStitches', () => {
  /** Pairs whose rail-0 points are 0.1 mm apart and rail-1 points 1 mm apart, 4 mm wide. */
  const comb = (n: number): Pair[] =>
    Array.from({ length: n }, (_, i): Pair => [P(i * 0.1, 0), P(i, 4)]);

  it('sawtooth: points nearer than the distance to the last full point step through the insets', () => {
    // a0 full; a1 (0.1 from a0) inset 15%; a2 (0.2) inset 30%; a3 (0.3 >= 0.25) full again
    const pairs = comb(5);
    const out = insetShortStitches(pairs, params({ shortStitchInset: [15, 30] }));
    const inset = out.map(([s], i) => dist(s, pairs[i]![0]) / dist(pairs[i]![0], pairs[i]![1]));
    [0, 0.15, 0.3, 0, 0.15].forEach((f, i) => expect(inset[i]).toBeCloseTo(f, 12));
    // rail 1 is 1 mm apart: never inset
    out.forEach(([, s], i) => expect(s).toEqual(pairs[i]![1]));
  });

  it('caps the inset at maxStitchLength / 3 for the default split method', () => {
    const pairs = comb(2);
    const out = insetShortStitches(pairs, params({ maxStitchLengthMM: 0.3 }));
    // 0.15 * |a1 - b1| = 0.15 * hypot(0.9, 4) = 0.615 -> min(0.615, 0.1)
    expect(dist(out[1]![0], pairs[1]![0])).toBeCloseTo(0.1, 12);
    const stag = insetShortStitches(
      pairs,
      params({ maxStitchLengthMM: 0.3, splitMethod: 'staggered' }),
    );
    expect(dist(stag[1]![0], pairs[1]![0])).toBeCloseTo(0.15 * Math.hypot(0.9, 4), 12);
  });

  it('is a no-op when the distance is 0 or no insets are given', () => {
    const pairs = comb(3);
    expect(insetShortStitches(pairs, params({ shortStitchDistanceMM: 0 }))).toEqual(pairs);
    expect(insetShortStitches(pairs, params({ shortStitchInset: [] }))).toEqual(pairs);
  });

  describe('tight curve (inner radius 1, outer 5)', () => {
    const arc = (r: number): Pt[] =>
      Array.from({ length: 181 }, (_, i) => {
        const t = (i / 180) * Math.PI;
        return P(r * Math.cos(t), r * Math.sin(t));
      });
    const pairs = plotPointsOnRails([[arc(1), arc(5)]], 0.4);

    it('insets inner-rail points by 15% toward the outer rail and leaves the outer rail alone', () => {
      const out = insetShortStitches(pairs, params());
      let insetCount = 0;
      const last = pairs.length - 1;
      out.forEach(([sa, sb], i) => {
        const [a, b] = pairs[i]!;
        // the plot's end pair lands ~0.11 mm after the previous outer point (< 0.25), so it is the
        // one outer point that is legitimately inset
        if (i < last) expect(sb).toEqual(b);
        if (!close(sa, a)) {
          insetCount++;
          const want = P(a.x + 0.15 * (b.x - a.x), a.y + 0.15 * (b.y - a.y));
          expect(close(sa, want, 1e-9)).toBe(true);
        }
      });
      expect(insetCount).toBeGreaterThan(pairs.length / 2);
      const [la, lb] = pairs[last]!;
      expect(dist(out[last]![1], lb)).toBeCloseTo(0.15 * dist(la, lb), 12);
    });

    it('never crosses the column centre, even with an inset over 50%', () => {
      const out = insetShortStitches(pairs, params({ shortStitchInset: [80] }));
      let atMid = 0;
      out.forEach(([sa], i) => {
        const [a, b] = pairs[i]!;
        expect(dist(sa, a)).toBeLessThanOrEqual(dist(a, b) / 2 + 1e-9);
        if (Math.abs(dist(sa, a) - dist(a, b) / 2) < 1e-9) atMid++;
      });
      expect(atMid).toBeGreaterThan(0);
    });
  });
});

describe('doSatin', () => {
  it('4 mm straight ladder, no split: zigzag rail0/rail1, 2 stitches per pair', () => {
    const pairs = plotPointsOnRails(ladder(10, 4), 0.4);
    const st = doSatin(pairs, params());
    expect(st).toHaveLength(2 * pairs.length);
    st.forEach((q, i) => {
      expect(q).toEqual(pairs[i >> 1]![i % 2]);
    });
  });

  it('max stitch length 3 on an 8 mm ladder: every stitch <= 3.01 mm', () => {
    const pairs = plotPointsOnRails(ladder(10, 8), 0.4);
    const st = doSatin(pairs, params({ maxStitchLengthMM: 3 }));
    for (const s of steps(st)) expect(s).toBeLessThanOrEqual(3 + 0.01);
    // rows: ceil(8 / 3) = 3 segments -> 2 split points; each diagonal reuses count 3
    expect(st).toHaveLength(4 * pairs.length + 2 * (pairs.length - 1));
  });

  it('upstream quirk: a diagonal after an unsplit row can exceed the max (3.00 mm column, max 3)', () => {
    // Matches Ink/Stitch v3.3.0 (do_satin passes last_count to the diagonal split, SC:1648) and is
    // intentional: a row of exactly max length is unsplit (count 1), so the longer diagonal is too.
    const pairs = plotPointsOnRails(ladder(10, 3), 0.4);
    const st = doSatin(pairs, params({ maxStitchLengthMM: 3 }));
    const lens = steps(st);
    const over = lens.filter((s) => s > 3 + 0.01);
    // no row is split here, so the guarantee does not apply; the diagonals are over-length
    expect(over.length).toBeGreaterThan(0);
    const diag = Math.hypot(3, 0.4);
    expect(diag).toBeCloseTo(3.0265, 3);
    for (const s of over) expect(Math.abs(s - 3.0265)).toBeLessThan(1e-3);
    // the generated rows (even steps: rail0 -> rail1 of a pair) are never over the limit (#21:
    // this used to check the input ladder's pairs, not the stitches)
    expect(st).toHaveLength(2 * pairs.length);
    for (let i = 0; i < lens.length; i += 2) expect(lens[i]!).toBeLessThanOrEqual(3 + 0.01);
    // and the odd steps are the over-length diagonals
    for (let i = 1; i < lens.length; i += 2) expect(lens[i]!).toBeGreaterThan(3 + 0.01);
  });

  it('every stitch of a split row stays within the max (8 mm column), unlike the unsplit-row carry above', () => {
    const pairs = plotPointsOnRails(ladder(10, 8), 0.4);
    const st = doSatin(pairs, params({ maxStitchLengthMM: 3 }));
    for (const s of steps(st)) expect(s).toBeLessThanOrEqual(3 + 0.01);
  });

  it('the diagonal reuses the row count (Review Focus 3): 6 mm row, 6.013 mm diagonal', () => {
    // row 6 / 3 = 2 segments; the diagonal sqrt(36 + 0.16) would need 3 by distance but keeps 2
    const pairs = plotPointsOnRails(ladder(10, 6), 0.4);
    const st = doSatin(pairs, params({ maxStitchLengthMM: 3 }));
    expect(st).toHaveLength(3 * pairs.length + (pairs.length - 1));
    for (const s of steps(st)) expect(s).toBeLessThanOrEqual(3 + 0.01);
  });

  it("upstream quirk: a split row's diagonal can exceed the max too (6 mm row, 2 mm spacing, max 3)", () => {
    // ruling R6: the diagonal reuses the row's 2 segments, so sqrt(36 + 4) / 2 = 3.16 mm stitches
    const pairs = plotPointsOnRails(ladder(10, 6), 2);
    const st = doSatin(pairs, params({ maxStitchLengthMM: 3 }));
    const over = steps(st).filter((s) => s > 3 + 0.01);
    // each row splits in two within the max; each diagonal splits in two, both halves over it
    expect(st).toHaveLength(3 * pairs.length + (pairs.length - 1));
    expect(over).toHaveLength(2 * (pairs.length - 1));
    for (const s of over) expect(s).toBeCloseTo(Math.hypot(6, 2) / 2, 3);
  });

  it('centerWalkIsOdd reverses the output', () => {
    const pairs = plotPointsOnRails(ladder(), 0.4);
    const fwd = doSatin(pairs, params());
    expect(doSatin(pairs, params({ centerWalk: true, centerWalkRepeats: 3 }))).toEqual(
      [...fwd].reverse(),
    );
    expect(doSatin(pairs, params({ centerWalk: true, centerWalkRepeats: 2 }))).toEqual(fwd);
    expect(doSatin(pairs, params({ centerWalk: false, centerWalkRepeats: 3 }))).toEqual(fwd);
  });

  it('empty pairs give no stitches', () => {
    expect(doSatin([], params())).toEqual([]);
  });
});

describe('centerWalkIsOdd', () => {
  it('needs the centre walk on and an odd repeat count', () => {
    expect(centerWalkIsOdd(params({ centerWalk: true, centerWalkRepeats: 1 }))).toBe(true);
    expect(centerWalkIsOdd(params({ centerWalk: true, centerWalkRepeats: 4 }))).toBe(false);
    expect(centerWalkIsOdd(params({ centerWalk: false, centerWalkRepeats: 1 }))).toBe(false);
  });
});

describe('doZigzag', () => {
  it('alternates sides at half spacing and returns peak indices', () => {
    const half = plotPointsOnRails(ladder(10, 4), 0.2);
    const { stitches, peaks } = doZigzag(ladder(10, 4), params());
    const n = 2 * Math.floor(half.length / 2);
    expect(stitches).toHaveLength(n);
    stitches.forEach((q, i) => {
      expect(q).toEqual(half[i]![i % 2]);
      expect(q.y).toBe(i % 2 === 0 ? 0 : 4);
    });
    for (const s of steps(stitches)) expect(Math.abs(s - Math.hypot(0.2, 4))).toBeLessThan(1e-6);
    expect(peaks.a).toEqual(Array.from({ length: n / 2 }, (_, i) => 2 * i));
    expect(peaks.b).toEqual(Array.from({ length: n / 2 }, (_, i) => 2 * i + 1));
  });

  it('remaps peak indices when the odd centre walk reverses the stitches', () => {
    const fwd = doZigzag(ladder(), params());
    const rev = doZigzag(ladder(), params({ centerWalk: true, centerWalkRepeats: 1 }));
    expect(rev.stitches).toEqual([...fwd.stitches].reverse());
    for (const i of rev.peaks.a) expect(rev.stitches[i]!.y).toBe(0);
    for (const i of rev.peaks.b) expect(rev.stitches[i]!.y).toBe(4);
    expect(rev.peaks.a).toHaveLength(fwd.peaks.a.length);
  });

  it('splits zigzag rows and diagonals with the max stitch length', () => {
    const { stitches, peaks } = doZigzag(ladder(10, 8), params({ maxStitchLengthMM: 3 }));
    for (const s of steps(stitches)) expect(s).toBeLessThanOrEqual(3 + 0.01);
    for (const i of peaks.a) expect(stitches[i]!.y).toBe(0);
    for (const i of peaks.b) expect(stitches[i]!.y).toBe(8);
  });

  it('empty sections give an empty result (upstream crashes)', () => {
    expect(doZigzag([], params())).toEqual({ stitches: [], peaks: { a: [], b: [] } });
  });

  it('zigzagPairs: [] -> [], one pair -> [] (unpaired point dropped)', () => {
    expect(zigzagPairs([])).toEqual([]);
    expect(zigzagPairs([[P(0, 0), P(0, 4)]])).toEqual([]);
    expect(
      zigzagPairs([
        [P(0, 0), P(0, 4)],
        [P(1, 0), P(1, 4)],
        [P(2, 0), P(2, 4)],
      ]),
    ).toEqual([[P(0, 0), P(1, 4)]]);
  });
});

describe('doEStitch', () => {
  it('gives [a, b, a] per row without splitting', () => {
    const pairs = plotPointsOnRails(ladder(), 0.4);
    const st = doEStitch(pairs, params());
    expect(st).toEqual(pairs.flatMap(([a, b]) => [a, b, a]));
  });

  it('gives [a, splits.., b, ..splits reversed, a] per row', () => {
    const pairs = plotPointsOnRails(ladder(10, 4), 0.4);
    const st = doEStitch(pairs, params({ maxStitchLengthMM: 3 }));
    expect(st).toHaveLength(5 * pairs.length);
    for (let i = 0; i < pairs.length; i++) {
      const [a, b] = pairs[i]!;
      const row = st.slice(5 * i, 5 * i + 5);
      expect(row[0]).toEqual(a);
      expect(row[2]).toEqual(b);
      expect(row[4]).toEqual(a);
      expect(row[1]!.y).toBeCloseTo(2, 12);
      expect(row[3]).toEqual(row[1]);
    }
  });

  it('subdivides the spine when the spacing is wider than the max stitch length', () => {
    const pairs = plotPointsOnRails(ladder(8, 2), 4);
    const st = doEStitch(pairs, params({ zigzagSpacingMM: 4, maxStitchLengthMM: 3 }));
    const want: Pt[] = [];
    pairs.forEach(([a, b], i) => {
      if (i > 0) {
        const prev = pairs[i - 1]![0];
        if (dist(prev, a) > 3) want.push(P((prev.x + a.x) / 2, (prev.y + a.y) / 2));
      }
      want.push(a, b, a);
    });
    expect(want.length).toBeGreaterThan(3 * pairs.length);
    expect(st).toHaveLength(want.length);
    st.forEach((q, i) => expect(close(q, want[i]!)).toBe(true));
  });
});

describe('doSStitch', () => {
  it('alternates direction per row (row 0 reversed)', () => {
    const pairs = plotPointsOnRails(ladder(), 0.4);
    const st = doSStitch(pairs, params());
    expect(st).toEqual(pairs.flatMap(([a, b], i) => (i % 2 === 0 ? [b, a] : [a, b])));
  });

  it('upstream quirk: the spine subdivision is computed but never added', () => {
    const pairs = plotPointsOnRails(ladder(8, 2), 4);
    const st = doSStitch(pairs, params({ zigzagSpacingMM: 4, maxStitchLengthMM: 3 }));
    expect(st).toHaveLength(2 * pairs.length);
  });

  it('staggered rows use row number i (not 2i+1)', () => {
    const pairs: Pair[] = [
      [P(0, 0), P(0, 10)],
      [P(1, 0), P(1, 10)],
    ];
    const st = doSStitch(
      pairs,
      params({ maxStitchLengthMM: 3, splitMethod: 'staggered', splitStaggers: 4 }),
    );
    // row 0: phase 0 -> 3, 6, 9, reversed (b first); row 1: phase 1/4 -> 0.75, 3.75, 6.75, 9.75
    expectNear(
      st.map((q) => q.y),
      [10, 9, 6, 3, 0, 0, 0.75, 3.75, 6.75, 9.75, 10],
    );
  });
});

describe('topLayer', () => {
  it('satin_column plots at the zigzag spacing with pull compensation and runs doSatin', () => {
    const p = params({ pullCompMM: [0.5, 0.5], pullCompPercent: [10, 10] });
    const { stitches, peaks } = topLayer(ladder(10, 4), p);
    const pairs = plotPointsOnRails(ladder(10, 4), 0.4, [0.5, 0.5], [0.1, 0.1]);
    expect(stitches).toEqual(doSatin(pairs, p));
    expect(peaks).toBeUndefined();
    // 4 mm + 2 * (0.5 + 0.4)
    expect(stitches[0]!.y).toBeCloseTo(-0.9, 12);
    expect(stitches[1]!.y).toBeCloseTo(4.9, 12);
  });

  it('dispatches e_stitch, s_stitch and zigzag', () => {
    const pairs = plotPointsOnRails(ladder(), 0.4);
    expect(topLayer(ladder(), params({ satinMethod: 'e_stitch' })).stitches).toEqual(
      doEStitch(pairs, params()),
    );
    expect(topLayer(ladder(), params({ satinMethod: 's_stitch' })).stitches).toEqual(
      doSStitch(pairs, params()),
    );
    expect(topLayer(ladder(), params({ satinMethod: 'zigzag' }))).toEqual(
      doZigzag(ladder(), params()),
    );
  });

  it('empty sections give no stitches', () => {
    expect(topLayer([], params()).stitches).toEqual([]);
  });
});

describe('connectAndAdd / addRunningStitches', () => {
  it('inserts even running stitches across a gap longer than the running length', () => {
    const out = connectAndAdd([P(-1, 0), P(0, 0)], [P(10, 0), P(11, 0)], 2.5);
    // ceil(10 / 2.5) = 4 -> 2.5, 5, 7.5, then the target, then next (junction duplicate kept)
    expect(xs(out)).toEqual([-1, 0, 2.5, 5, 7.5, 10, 10, 11]);
  });

  it('joins directly when the gap is no longer than the running length', () => {
    expect(connectAndAdd([P(0, 0)], [P(2.5, 0), P(3, 0)], 2.5)).toEqual([
      P(0, 0),
      P(2.5, 0),
      P(3, 0),
    ]);
  });

  it('empty next gives a copy of the group; empty group gives next', () => {
    const g = [P(0, 0)];
    const out = connectAndAdd(g, [], 2.5);
    expect(out).toEqual(g);
    expect(out).not.toBe(g);
    expect(connectAndAdd([], [P(5, 0)], 2.5)).toEqual([P(5, 0)]);
  });

  it('changes neither input (#20)', () => {
    const g = Object.freeze([P(0, 0)]);
    const next = Object.freeze([P(10, 0), P(11, 0)]);
    expect(xs(connectAndAdd(g, next, 2.5))).toEqual([0, 2.5, 5, 7.5, 10, 10, 11]);
    expect(g).toEqual([P(0, 0)]);
  });

  it('addRunningStitches appends to out only over long gaps', () => {
    const out: Pt[] = [];
    addRunningStitches(P(0, 0), P(0, 2), out, 2.5);
    expect(out).toEqual([]);
    addRunningStitches(P(0, 0), P(0, 6), out, 2.5);
    expect(out.map((q) => q.y)).toEqual([2, 4, 6]);
  });

  it('rejects a non-positive or non-finite running length', () => {
    expect(() => addRunningStitches(P(0, 0), P(0, 6), [], 0)).toThrow(InvalidPlanError);
    expect(() => addRunningStitches(P(0, 0), P(0, 6), [], Number.NaN)).toThrow(InvalidPlanError);
  });
});

describe('rows of 200,000 split points (#18)', () => {
  // A 2000 mm row at a 0.01 mm max stitch splits into ~200k points. A spread `push(...row)`
  // passes each as an argument and throws a plain RangeError (call stack) from about 150k in
  // Node, fewer on WebKit worker stacks; every top layer method appends in a loop instead.
  const pairs: Pair[] = [
    [P(0, 0), P(2000, 0)],
    [P(0, 0.4), P(2000, 0.4)],
  ];
  const p = params({ maxStitchLengthMM: 0.01 });
  it.each([
    ['satin', doSatin],
    ['E stitch', doEStitch],
    ['S stitch', doSStitch],
  ] as const)('%s', (_, method) => {
    const out = method(pairs, p);
    expect(out.length).toBeGreaterThan(390_000);
    expect(out.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y))).toBe(true);
  });
});
