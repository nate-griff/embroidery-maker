import { describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import { dist, type Pt } from '../../src/geometry/point';
import type { Polyline } from '../../src/geometry/polyline';
import { connectAndAdd } from '../../src/satin/connect';
import { topLayer, type TopLayerResult } from '../../src/satin/topLayer';
import { DEFAULT_SATIN, type SatinParams } from '../../src/satin/types';
import {
  centerLine,
  centerWalk,
  contourUnderlay,
  satinStitches,
  zigzagUnderlay,
} from '../../src/satin/underlay';
import { perfBudget } from '../helpers/perf';

const P = (x: number, y: number): Pt => ({ x, y });
const params = (over: Partial<SatinParams> = {}): SatinParams => ({ ...DEFAULT_SATIN, ...over });
/** Straight ladder along x, `w` long and `gap` wide, rail 0 at y=0. */
const ladder = (w = 10, gap = 4): [Polyline, Polyline][] => [
  [
    [P(0, 0), P(w, 0)],
    [P(0, gap), P(w, gap)],
  ],
];
const xs = (pts: readonly Pt[]): number[] => pts.map((q) => q.x);
const ys = (pts: readonly Pt[]): number[] => pts.map((q) => q.y);
const steps = (pts: readonly Pt[]): number[] => pts.slice(1).map((q, i) => dist(pts[i]!, q));
const expectNear = (got: readonly number[], want: readonly number[], digits = 9): void => {
  expect(got).toHaveLength(want.length);
  want.forEach((w, i) => expect(got[i]).toBeCloseTo(w, digits));
};
const allNear = (vals: readonly number[], v: number): boolean =>
  vals.every((q) => Math.abs(q - v) < 1e-9);
const isMonotone = (vals: readonly number[], dir: 1 | -1): boolean =>
  vals.slice(1).every((q, i) => (q - vals[i]!) * dir > -1e-12);

describe('centerLine (SC:1199-1213)', () => {
  it('samples the 50% line at the running stitch tolerance and stitches it evenly', () => {
    // 10 mm at 3 mm stitches: ceil(10 / 3) = 4 even stitches of 2.5 mm
    const st = centerLine(ladder(), 50, 3, params());
    // evenRunningStitch places inner stitches within ~1e-6 mm (its own search precision)
    expectNear(xs(st), [0, 2.5, 5, 7.5, 10], 5);
    expect(allNear(ys(st), 2)).toBe(true);
  });

  it('position 25 shifts the line toward rail 0', () => {
    const st = centerLine(ladder(), 25, 3, params());
    expect(st).toHaveLength(5);
    expect(allNear(ys(st), 1)).toBe(true);
    expect(allNear(ys(centerLine(ladder(), 0, 3, params())), 0)).toBe(true);
    expect(allNear(ys(centerLine(ladder(), 100, 3, params())), 4)).toBe(true);
  });

  it('duplicates a lone stitch so the line has two points', () => {
    // a column 0.05 mm long: plot gives one pair (the last pair is within 0.1 mm), so one stitch
    const st = centerLine(ladder(0.05), 50, 3, params());
    expect(st).toHaveLength(2);
    expect(st[0]).toEqual(st[1]);
  });

  it('is empty for no sections', () => {
    expect(centerLine([], 50, 3, params())).toEqual([]);
  });
});

describe('centerWalk (SC:1491-1521)', () => {
  it('repeats 2 runs down the 50% line and back', () => {
    const st = centerWalk(ladder(), params({ centerWalk: true }));
    expectNear(xs(st), [0, 2.5, 5, 7.5, 10, 10, 7.5, 5, 2.5, 0], 5);
    expect(allNear(ys(st), 2)).toBe(true);
  });

  it('repeats 3 goes down, back and down again; repeats 1 is a single pass', () => {
    const three = centerWalk(ladder(), params({ centerWalk: true, centerWalkRepeats: 3 }));
    expectNear(xs(three), [0, 2.5, 5, 7.5, 10, 10, 7.5, 5, 2.5, 0, 0, 2.5, 5, 7.5, 10], 5);
    const one = centerWalk(ladder(), params({ centerWalk: true, centerWalkRepeats: 1 }));
    expectNear(xs(one), [0, 2.5, 5, 7.5, 10], 5);
  });

  it('uses the centre walk position and stitch length', () => {
    const st = centerWalk(
      ladder(),
      params({ centerWalk: true, centerWalkPosition: 25, centerWalkStitchLengthMM: 5 }),
    );
    expectNear(xs(st), [0, 5, 10, 10, 5, 0], 5);
    expect(allNear(ys(st), 1)).toBe(true);
  });

  it('rejects a repeat count that is not an integer', () => {
    for (const r of [Number.NaN, Number.POSITIVE_INFINITY, 2.5]) {
      expect(() =>
        centerWalk(ladder(), params({ centerWalk: true, centerWalkRepeats: r })),
      ).toThrow(InvalidPlanError);
    }
  });
});

describe('contourUnderlay (SC:1408-1471)', () => {
  const noTop: TopLayerResult = { stitches: [] };
  const sides = (st: Pt[], insetY: number): [Pt[], Pt[]] => [
    st.filter((q) => Math.abs(q.y - insetY) < 1e-9),
    st.filter((q) => Math.abs(q.y - (4 - insetY)) < 1e-9),
  ];

  it('runs up one side 0.4 mm inside rail 0 and back down 0.4 mm inside rail 1', () => {
    const st = contourUnderlay(ladder(), noTop, params({ contourUnderlay: true }));
    const [first, second] = sides(st, 0.4);
    // every stitch is on an inset side or on the connector between them at the far end
    const connector = st.filter((q) => !first.includes(q) && !second.includes(q));
    expect(connector.every((q) => Math.abs(q.x - 9.6) < 1e-9)).toBe(true);
    // first side forwards, then the second side backwards
    expect(st.indexOf(first[first.length - 1]!)).toBeLessThan(st.indexOf(second[0]!));
    expect(isMonotone(xs(first), 1)).toBe(true);
    expect(isMonotone(xs(second), -1)).toBe(true);
  });

  it('shortens both ends by the inset (upstream quirk: inset reused as push compensation)', () => {
    const st = contourUnderlay(ladder(), noTop, params({ contourUnderlay: true }));
    const [first, second] = sides(st, 0.4);
    expect(first[0]!.x).toBeCloseTo(0.4, 9);
    expect(first[first.length - 1]!.x).toBeCloseTo(9.6, 9);
    expect(second[0]!.x).toBeCloseTo(9.6, 9);
    expect(second[second.length - 1]!.x).toBeCloseTo(0.4, 9);
    // the 3.2 mm hop between the sides is longer than the 2.5 mm running stitch: one midpoint,
    // then the second side's start (which repeats as the side's first stitch)
    expect(st[first.length]!.x).toBeCloseTo(9.6, 9);
    expect(st[first.length]!.y).toBeCloseTo(2, 9);
    expect(st[first.length + 1]).toEqual(st[first.length + 2]);
  });

  it('uses each side of the inset for its own rail and for the start and end shortening', () => {
    const st = contourUnderlay(
      ladder(),
      noTop,
      params({ contourUnderlay: true, contourInsetMM: [0.4, 1] }),
    );
    const first = st.filter((q) => Math.abs(q.y - 0.4) < 1e-9);
    const second = st.filter((q) => Math.abs(q.y - 3) < 1e-9);
    expect(first.length).toBeGreaterThan(1);
    expect(second.length).toBeGreaterThan(1);
    // push compensation [inset0, inset1] = start 0.4, end 1.0 on both sides
    expect(first[0]!.x).toBeCloseTo(0.4, 9);
    expect(first[first.length - 1]!.x).toBeCloseTo(9, 9);
    expect(second[0]!.x).toBeCloseTo(9, 9);
    expect(second[second.length - 1]!.x).toBeCloseTo(0.4, 9);
  });

  it('reverses the first side instead of the second for an odd centre walk', () => {
    const st = contourUnderlay(
      ladder(),
      noTop,
      params({ contourUnderlay: true, centerWalk: true, centerWalkRepeats: 3 }),
    );
    const [first, second] = sides(st, 0.4);
    expect(st[0]).toEqual(first[0]);
    expect(first[0]!.x).toBeCloseTo(9.6, 9);
    expect(isMonotone(xs(first), -1)).toBe(true);
    expect(isMonotone(xs(second), 1)).toBe(true);
    expect(st[st.length - 1]!.x).toBeCloseTo(9.6, 9);
  });

  it('is empty when the rails plot no pairs', () => {
    expect(contourUnderlay([], noTop, params({ contourUnderlay: true }))).toEqual([]);
  });

  describe('zigzag method: trimmed to the top layer peaks (SC:1436-1448, 1473-1489)', () => {
    // hand-made top: peak_a stitches on rail 0 at x 2, 8; peak_b on rail 1 at x 1, 9
    const top: TopLayerResult = {
      stitches: [P(1, 4), P(2, 0), P(5, 4), P(8, 0), P(9, 4)],
      peaks: { a: [1, 3], b: [0, 2, 4] },
    };

    it('cuts the first side at the last peak_a and the second side between the peak_bs', () => {
      const st = contourUnderlay(
        ladder(),
        top,
        params({ contourUnderlay: true, satinMethod: 'zigzag' }),
      );
      const [first, second] = sides(st, 0.4);
      // first side: 0..8 (last peak_a), then the 0.4 mm inset push compensation on both ends
      expect(first[0]!.x).toBeCloseTo(0.4, 9);
      expect(first[first.length - 1]!.x).toBeCloseTo(7.6, 9);
      // second side: 1 (first peak_b)..9 (last peak_b), push compensated, then reversed. The cut
      // at the start passes end 0, which applyPushComp nudges to 1e-8 (upstream quirk)
      expect(second[0]!.x).toBeCloseTo(8.6, 7);
      expect(second[second.length - 1]!.x).toBeCloseTo(1.4, 9);
    });

    it('is not trimmed for other satin methods or when the top has no peaks', () => {
      for (const p of [
        params({ contourUnderlay: true }),
        params({ contourUnderlay: true, satinMethod: 'zigzag' }),
      ]) {
        const t = p.satinMethod === 'zigzag' ? { stitches: top.stitches } : top;
        const [first] = sides(contourUnderlay(ladder(), t, p), 0.4);
        expect(first[first.length - 1]!.x).toBeCloseTo(9.6, 9);
      }
    });

    it('stays inside the real zigzag top layer peaks', () => {
      const p = params({ contourUnderlay: true, satinMethod: 'zigzag', zigzagSpacingMM: 3 });
      const real = topLayer(ladder(), p);
      const lastA = real.stitches[real.peaks!.a[real.peaks!.a.length - 1]!]!;
      const [first] = sides(contourUnderlay(ladder(), real, p), 0.4);
      expect(first[first.length - 1]!.x).toBeCloseTo(lastA.x - 0.4, 9);
    });
  });
});

describe('zigzagUnderlay (SC:1523-1578)', () => {
  it('defaults to half the contour inset (0.2 mm) even when the contour underlay is off', () => {
    const groups = zigzagUnderlay(ladder(), params({ zigzagUnderlay: true }));
    expect(groups).toHaveLength(2);
    const all = groups.flat();
    expect(all.every((q) => Math.abs(q.y - 0.2) < 1e-9 || Math.abs(q.y - 3.8) < 1e-9)).toBe(true);

    const wide = zigzagUnderlay(
      ladder(),
      params({ zigzagUnderlay: true, contourInsetMM: [1, 0.6] }),
    ).flat();
    expect(wide.every((q) => Math.abs(q.y - 0.5) < 1e-9 || Math.abs(q.y - 3.7) < 1e-9)).toBe(true);

    const pct = zigzagUnderlay(
      ladder(),
      params({ zigzagUnderlay: true, contourInsetMM: [0, 0], contourInsetPercent: [10, 10] }),
    ).flat();
    // half of 10 % of the 4 mm width = 0.2 mm
    expect(pct.every((q) => Math.abs(q.y - 0.2) < 1e-9 || Math.abs(q.y - 3.8) < 1e-9)).toBe(true);
  });

  it('uses an explicit inset over the derived one', () => {
    const all = zigzagUnderlay(
      ladder(),
      params({ zigzagUnderlay: true, zigzagUnderlayInsetMM: [1, 1] }),
    ).flat();
    expect(all.every((q) => Math.abs(q.y - 1) < 1e-9 || Math.abs(q.y - 3) < 1e-9)).toBe(true);
  });

  it('forward and back legs form a lattice over every pair', () => {
    // spacing 3 mm is plotted at 1.5 mm: pairs at x 0, 1.5, ..., 9 and the last pair at 10
    const [fwd, back] = zigzagUnderlay(ladder(), params({ zigzagUnderlay: true }));
    const pairXs = [0, 1.5, 3, 4.5, 6, 7.5, 9, 10];
    expectNear(xs(fwd!), pairXs);
    expectNear(xs(back!), [...pairXs].reverse());
    // forward takes rail 0, 1, 0, ...; back takes the other point of each pair, in reverse
    expectNear(ys(fwd!), [0.2, 3.8, 0.2, 3.8, 0.2, 3.8, 0.2, 3.8]);
    expectNear(ys(back!), [0.2, 3.8, 0.2, 3.8, 0.2, 3.8, 0.2, 3.8]);
    for (let i = 0; i < pairXs.length; i++) {
      const j = pairXs.length - 1 - i;
      expect(fwd![i]!.y + back![j]!.y).toBeCloseTo(4, 9);
    }
  });

  it('reverses the pairs for an odd centre walk', () => {
    const [fwd] = zigzagUnderlay(
      ladder(),
      params({ zigzagUnderlay: true, centerWalk: true, centerWalkRepeats: 1 }),
    );
    expectNear(xs(fwd!), [10, 9, 7.5, 6, 4.5, 3, 1.5, 0]);
    expect(fwd![0]!.y).toBeCloseTo(0.2, 9);
  });

  it('splits legs longer than the max stitch length evenly', () => {
    const p = params({ zigzagUnderlay: true, zigzagUnderlayMaxStitchLengthMM: 1 });
    for (const g of zigzagUnderlay(ladder(), p)) {
      expect(Math.max(...steps(g))).toBeLessThanOrEqual(1 + 1e-9);
    }
    const [fwd] = zigzagUnderlay(ladder(), p);
    // first leg (0, 0.2) -> (1.5, 3.8) is 3.9 mm: ceil(3.9 / 1) = 4 segments, 3 inner points
    expect(fwd![4]!.x).toBeCloseTo(1.5, 9);
    expect(fwd![4]!.y).toBeCloseTo(3.8, 9);
    expect(fwd![2]!.x).toBeCloseTo(0.75, 9);
    expect(fwd![2]!.y).toBeCloseTo(2, 9);
  });

  it('rejects a non-finite max stitch length', () => {
    expect(() =>
      zigzagUnderlay(
        ladder(),
        params({ zigzagUnderlay: true, zigzagUnderlayMaxStitchLengthMM: Number.NaN }),
      ),
    ).toThrow(InvalidPlanError);
  });
});

describe('satinStitches (to_stitch_groups without start/end points, SC:1996-2041)', () => {
  it('is the top layer alone with no underlay', () => {
    const p = params();
    expect(satinStitches(ladder(), p)).toEqual(topLayer(ladder(), p).stitches);
  });

  it('orders centre walk, contour, zigzag underlay, then top (y signatures)', () => {
    // 6 mm wide: centre y 3; contour 0.4 / 5.6; zigzag underlay 0.2 / 5.8; top 0 / 6
    const gap = 6;
    const p = params({ centerWalk: true, contourUnderlay: true, zigzagUnderlay: true });
    const st = satinStitches(ladder(10, gap), p);
    const near = (q: Pt, ...vals: number[]): boolean => vals.some((v) => Math.abs(q.y - v) < 1e-9);
    const layers: [string, (q: Pt) => boolean][] = [
      ['centre', (q) => near(q, 3)],
      ['contour', (q) => near(q, 0.4, gap - 0.4)],
      ['zigzag', (q) => near(q, 0.2, gap - 0.2)],
      ['top', (q) => near(q, 0, gap)],
    ];
    const spans = layers.map(([name, test]) => {
      const idx = st.flatMap((q, i) => (test(q) ? [i] : []));
      return { name, first: Math.min(...idx), last: Math.max(...idx), n: idx.length };
    });
    for (const s of spans) expect(s.n, s.name).toBeGreaterThan(0);
    for (let k = 1; k < spans.length; k++) {
      expect(spans[k - 1]!.last, `${spans[k - 1]!.name} before ${spans[k]!.name}`).toBeLessThan(
        spans[k]!.first,
      );
    }
    // no jump: the longest move is a top-layer diagonal across the 6 mm column
    expect(Math.max(...steps(st))).toBeLessThanOrEqual(Math.hypot(0.4, gap) + 1e-9);
    expect(st[st.length - 1]).toEqual(topLayer(ladder(10, gap), p).stitches.at(-1));
  });

  it('joins the layers with connectAndAdd', () => {
    const sections = ladder();
    const p = params({ centerWalk: true, contourUnderlay: true, zigzagUnderlay: true });
    const top = topLayer(sections, p);
    let want: Pt[] = [];
    for (const g of [
      centerWalk(sections, p),
      contourUnderlay(sections, top, p),
      ...zigzagUnderlay(sections, p),
      top.stitches,
    ]) {
      want = connectAndAdd(want, g, p.runningStitchLengthMM);
    }
    expect(satinStitches(sections, p)).toEqual(want);
  });

  it('reverses the top layer for an odd centre walk', () => {
    const even = satinStitches(ladder(), params({ centerWalk: true }));
    const odd = satinStitches(ladder(), params({ centerWalk: true, centerWalkRepeats: 3 }));
    // even: walk ends back at x 0 and the top runs 0 -> 10; odd: walk ends at 10, top runs 10 -> 0
    expect(even[even.length - 1]!.x).toBeCloseTo(10, 9);
    expect(odd[odd.length - 1]!.x).toBeCloseTo(0, 9);
  });

  it('is empty for no sections', () => {
    expect(
      satinStitches([], params({ centerWalk: true, contourUnderlay: true, zigzagUnderlay: true })),
    ).toEqual([]);
  });

  it('plans a 200 mm S-curve column 5 mm wide with all underlays in under 300 ms', () => {
    // S of two half circles, radius 200 / (2 pi), sampled every 0.25 mm along the centre line,
    // with a rung every 10 mm (sections of 40 samples) as a real column would have
    const R = 200 / (2 * Math.PI);
    const n = 800;
    const rail0: Pt[] = [];
    const rail1: Pt[] = [];
    for (let i = 0; i <= n; i++) {
      const s = (i / n) * 2 * Math.PI; // arc angle travelled
      const first = s <= Math.PI;
      // first half: centre (0,0), angle pi -> 0; second half: centre (2R,0), angle pi -> 2pi
      const a = first ? Math.PI - s : s;
      const cx = first ? 0 : 2 * R;
      const c = P(cx + R * Math.cos(a), R * Math.sin(a));
      const radial = P(Math.cos(a), Math.sin(a));
      const off = first ? 2.5 : -2.5;
      rail0.push(P(c.x + radial.x * off, c.y + radial.y * off));
      rail1.push(P(c.x - radial.x * off, c.y - radial.y * off));
    }
    const sections: [Polyline, Polyline][] = [];
    for (let k = 0; k < n; k += 40) {
      sections.push([rail0.slice(k, k + 41), rail1.slice(k, k + 41)]);
    }
    const p = params({ centerWalk: true, contourUnderlay: true, zigzagUnderlay: true });
    // warm-up (JIT), so slow CI start-up is not measured; the cold path is timed end to end by
    // stitchSatin's cold test in test/elements/satin.test.ts, which runs every underlay (#21)
    satinStitches(sections, p);
    const t0 = performance.now();
    const st = satinStitches(sections, p);
    const ms = performance.now() - t0;
    // ~540 top-layer rows (0.4 mm on the outside of the 215 mm outer edge) plus the underlays
    expect(st.length).toBeGreaterThan(1200);
    expect(st.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y))).toBe(true);
    expect(ms).toBeLessThan(perfBudget(300));
  });
});
