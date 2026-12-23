import { describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import type { Pt } from '../../src/geometry/point';
import {
  AngleInterval,
  beanStitch,
  cutSegmentWithAngle,
  cutSegmentWithCircle,
  evenRunningStitch,
  MAX_CURVE_STITCHES,
  pathToCurves,
  repeatPasses,
  stitchCurveEvenly,
  takeStitch,
} from '../../src/stitches/runningStitch';

const P = (x: number, y: number): Pt => ({ x, y });
const d = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);

const distToPolyline = (p: Pt, poly: Pt[]): number => {
  let best = Infinity;
  for (let i = 0; i + 1 < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[i + 1]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
  }
  return best;
};

describe('evenRunningStitch', () => {
  // Hand derivation (upstream stitch_curve_evenly, line (0,0)-(10,0), length 2.5):
  // d = 10; stitch_len = 10 / ceil(10/2.5) + 1e-6 = 2.500001 -> first stitch x = 2.500001.
  // The +1e-6 rounding correction shifts each stitch by < 1e-6 per step, so the points are
  // 0, 2.5, 5, 7.5, 10 within the 1e-6 order (the last one is the forced end point).
  it('splits a straight 10 mm line into 5 points spaced 2.5 apart', () => {
    const out = evenRunningStitch([P(0, 0), P(10, 0)], [2.5], 0.2);
    expect(out).toHaveLength(5);
    [0, 2.5, 5, 7.5, 10].forEach((x, i) => {
      expect(Math.abs(out[i]!.x - x)).toBeLessThan(1e-5);
      expect(out[i]!.y).toBeCloseTo(0, 9);
    });
    // exact upstream first stitch: 10/4 + 1e-6
    expect(out[1]!.x).toBeCloseTo(2.500001, 9);
  });

  // 10.5 mm: ceil(10.5/2.5) = 5 -> stitch_len = 2.1 + 1e-6.
  it('adapts a 10.5 mm line to 5 even stitches of 2.1 mm', () => {
    const out = evenRunningStitch([P(0, 0), P(10.5, 0)], [2.5], 0.2);
    expect(out).toHaveLength(6);
    for (let i = 1; i < out.length; i++)
      expect(Math.abs(d(out[i - 1]!, out[i]!) - 2.1)).toBeLessThan(1e-5);
    expect(out[5]).toEqual(P(10.5, 0));
  });

  it('returns [] for empty input and the point for a single point', () => {
    expect(evenRunningStitch([], [2.5], 0.2)).toEqual([]);
    expect(evenRunningStitch([P(1, 1)], [2.5], 0.2)).toEqual([P(1, 1)]);
  });

  it('puts a stitch exactly on a 90 degree corner', () => {
    const pts = [P(0, 0), P(5, 0), P(5, 5)];
    const out = evenRunningStitch(pts, [2.5], 0.2);
    expect(out.some((p) => Math.abs(p.x - 5) < 1e-5 && Math.abs(p.y) < 1e-5)).toBe(true);
    expect(out.at(-1)).toEqual(P(5, 5));
  });

  it('collapses a 0.05 mm zigzag over 20 mm to at most 10 stitches', () => {
    const pts: Pt[] = [];
    for (let i = 0; i < 200; i++) pts.push(P((i * 20) / 199, i % 2 === 0 ? 0 : 0.05));
    const out = evenRunningStitch(pts, [2.5], 0.2);
    expect(out.length).toBeLessThanOrEqual(10);
    expect(out.length).toBeGreaterThanOrEqual(2);
  });

  it('keeps stitches on an S-curve within tolerance and no longer than the stitch length', () => {
    const pts: Pt[] = [];
    for (let i = 0; i <= 400; i++) {
      const t = i / 400;
      pts.push(P(t * 40, 6 * Math.sin(t * Math.PI * 2)));
    }
    const out = evenRunningStitch(pts, [2.5], 0.2);
    for (const p of out) expect(distToPolyline(p, pts)).toBeLessThanOrEqual(0.2 + 1e-9);
    for (let i = 1; i < out.length; i++)
      expect(d(out[i - 1]!, out[i]!)).toBeLessThanOrEqual(2.5 + 0.001);
    expect(out.length).toBeGreaterThan(10);
  });

  it('alternates the stitch lengths of the pattern [2, 3]', () => {
    // Hand derivation, 20 mm line, pattern [2, 3]. Each step re-adapts: len = d / ceil(d / pattern) + 1e-6.
    //   d=20     pattern 2: ceil(10)    = 10 -> 2.0
    //   d=18     pattern 3: ceil(6)     = 6  -> 3.0
    //   d=15     pattern 2: ceil(7.5)   = 8  -> 1.875
    //   d=13.125 pattern 3: ceil(4.375) = 5  -> 2.625
    const out = evenRunningStitch([P(0, 0), P(20, 0)], [2, 3], 0.2);
    const gaps = out.slice(1).map((p, i) => d(out[i]!, p));
    [2, 3, 1.875, 2.625].forEach((g, i) => expect(Math.abs(gaps[i]! - g)).toBeLessThan(1e-5));
  });

  it('stitches a 5000-segment random walk in under 200 ms', () => {
    let seed = 12345;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const pts: Pt[] = [P(0, 0)];
    for (let i = 0; i < 5000; i++) {
      const a = pts.at(-1)!;
      const th = rnd() * Math.PI * 2;
      pts.push(P(a.x + Math.cos(th) * 0.5, a.y + Math.sin(th) * 0.5));
    }
    const t0 = performance.now();
    const out = evenRunningStitch(pts, [2.5], 0.2);
    expect(performance.now() - t0).toBeLessThan(200);
    expect(out.length).toBeGreaterThan(2);
  });
});

describe('pathToCurves', () => {
  it('splits an L at the corner into two curves sharing it', () => {
    const pts = [P(0, 0), P(5, 0), P(5, 5)];
    const c = pathToCurves(pts, 0.4);
    expect(c).toEqual([
      [P(0, 0), P(5, 0)],
      [P(5, 0), P(5, 5)],
    ]);
  });
  it('does not split a gentle bend', () => {
    expect(pathToCurves([P(0, 0), P(5, 0), P(10, 1)], 0.4)).toHaveLength(1);
  });
  it('returns the input as one curve for fewer than 3 points', () => {
    expect(pathToCurves([P(0, 0), P(1, 0)], 0.4)).toEqual([[P(0, 0), P(1, 0)]]);
  });
  it('does not re-split within minLen', () => {
    // two sharp turns 0.1 apart with minLen 0.4: only the first corner splits
    const pts = [P(0, 0), P(5, 0), P(5, 0.1), P(10, 0.1)];
    expect(pathToCurves(pts, 0.4)).toHaveLength(2);
  });
});

describe('stitchCurveEvenly / takeStitch', () => {
  it('returns the advanced pattern position', () => {
    const [s, pos] = stitchCurveEvenly([P(0, 0), P(10, 0)], [2, 3], 0.2, 0);
    expect(s.length).toBeGreaterThan(0);
    expect(pos).toBeLessThan(2);
  });
  it('takeStitch cuts a long segment at the stitch length', () => {
    const [p, idx] = takeStitch(P(0, 0), [P(0, 0), P(10, 0)], 1, 3, 0.2);
    expect(p!.x).toBeCloseTo(3, 9);
    expect(idx).toBe(1);
  });
  it('takeStitch returns the end point when everything is shorter', () => {
    const [p, idx] = takeStitch(P(0, 0), [P(1, 0), P(2, 0)], 0, 3, 0.2);
    expect(p).toEqual(P(2, 0));
    expect(idx).toBeNull();
  });
  it('takeStitch returns [null, null] past the end', () => {
    expect(takeStitch(P(0, 0), [P(1, 0)], 1, 3, 0.2)).toEqual([null, null]);
  });
});

describe('cut helpers and AngleInterval', () => {
  it('cutSegmentWithCircle', () => {
    const p = cutSegmentWithCircle(P(0, 0), 5, P(0, 0), P(10, 0));
    expect(p.x).toBeCloseTo(5, 9);
  });
  it('cutSegmentWithAngle', () => {
    const p = cutSegmentWithAngle(P(0, 0), Math.PI / 4, P(0, 2), P(4, 2));
    expect(p.x).toBeCloseTo(2, 9);
    expect(p.y).toBeCloseTo(2, 9);
  });
  it('cutSegmentWithAngle throws when the crossing is outside the segment', () => {
    expect(() => cutSegmentWithAngle(P(0, 0), Math.PI / 4, P(0, 2), P(1, 2))).toThrow();
  });
  it('fromBall: tiny distance yields all angles; else a symmetric wedge', () => {
    expect(AngleInterval.fromBall(P(0.1, 0), 0.2).isAll).toBe(true);
    const w = AngleInterval.fromBall(P(10, 0), 1);
    expect(w.containsAngle(0)).toBe(true);
    expect(w.containsAngle(Math.asin(0.1) * 0.99)).toBe(true);
    expect(w.containsAngle(Math.asin(0.1) * 1.01)).toBe(false);
  });
  it('fromSegment: collinear-through-origin is null; otherwise the swept arc', () => {
    expect(AngleInterval.fromSegment(P(1, 0), P(2, 0))).toBeNull();
    expect(AngleInterval.fromSegment(P(1, 0), P(-1, 0))).toBeNull();
    const s = AngleInterval.fromSegment(P(1, 0), P(0, 1))!;
    expect(s.containsAngle(Math.PI / 4)).toBe(true);
    const r = AngleInterval.fromSegment(P(0, 1), P(1, 0))!;
    expect(r.containsAngle(Math.PI / 4)).toBe(true);
    expect(r.containsAngle(-Math.PI / 4)).toBe(false);
  });
  it('intersect', () => {
    const a = AngleInterval.allAngles();
    const b = AngleInterval.fromBall(P(10, 0), 1);
    expect(a.intersect(b)).toBe(b);
    expect(b.intersect(a)).toBe(b);
    expect(b.intersect(null)).toBeNull();
    const c = AngleInterval.fromBall(P(0, 10), 1);
    expect(b.intersect(c)).toBeNull();
    const e = AngleInterval.fromBall(P(10, 0.5), 1);
    const i = b.intersect(e)!;
    expect(i.containsAngle(0.03)).toBe(true);
  });
  it('containsPoint and cutSegment', () => {
    const w = AngleInterval.fromBall(P(10, 0), 1);
    expect(w.containsPoint(P(5, 0))).toBe(true);
    expect(w.containsPoint(P(0, 5))).toBe(false);
    expect(AngleInterval.allAngles().cutSegment(P(0, 0), P(1, 0), P(2, 0))).toBeNull();
    // segment from inside the wedge to outside is cut on its boundary
    const cut = w.cutSegment(P(0, 0), P(10, 0), P(10, 5))!;
    expect(Math.atan2(cut.y, cut.x)).toBeCloseTo(Math.asin(0.1), 6);
  });
});

describe('beanStitch', () => {
  const a = P(0, 0);
  const b = P(1, 0);
  const c = P(2, 0);
  it('repeats each stitch back and forth', () => {
    expect(beanStitch([a, b, c], [1])).toEqual([a, b, a, b, c, b, c]);
  });
  it('honors a repeat pattern', () => {
    // [0,1]: stitch 1 (a->b) not repeated, stitch 2 (b->c) repeated once
    expect(beanStitch([a, b, c], [0, 1])).toEqual([a, b, c, b, c]);
  });
  it('returns the input unchanged with [0]', () => {
    expect(beanStitch([a, b, c], [0])).toEqual([a, b, c]);
  });
  it('handles fewer than 2 stitches', () => {
    expect(beanStitch([a], [1])).toEqual([a]);
    expect(beanStitch([], [1])).toEqual([]);
  });
  it('repeats 2 triples then pulls an odd thread count', () => {
    expect(beanStitch([a, b], [2])).toEqual([a, b, a, b, a, b]);
  });
});

describe('repeatPasses', () => {
  const s = [P(0, 0), P(1, 0), P(2, 0)];
  it('1 pass is the input', () => expect(repeatPasses(s, 1)).toEqual(s));
  it('2 passes: forward then reversed', () => {
    expect(repeatPasses(s, 2)).toEqual([...s, ...[...s].reverse()]);
  });
  it('3 passes: forward, reversed, forward', () => {
    expect(repeatPasses(s, 3)).toEqual([...s, ...[...s].reverse(), ...s]);
  });
  it('treats repeats < 1 as 1', () => expect(repeatPasses(s, 0)).toEqual(s));
  it.each([Infinity, -Infinity, NaN])('rejects non-finite repeats %s', (r) => {
    expect(() => repeatPasses(s, r)).toThrow(InvalidPlanError);
  });
});

describe('input validation', () => {
  const line = [P(0, 0), P(100, 0)];
  it.each([[[0]], [[-1]], [[NaN]], [[Infinity]], [[2, 0]], [[]]])(
    'rejects stitch length %j',
    (l) => {
      expect(() => evenRunningStitch(line, l, 0.2)).toThrow(InvalidPlanError);
      expect(() => stitchCurveEvenly(line, l, 0.2)).toThrow(InvalidPlanError);
    },
  );
  it('rejects non-finite tolerance and coordinates', () => {
    expect(() => evenRunningStitch(line, [2.5], NaN)).toThrow(InvalidPlanError);
    expect(() => evenRunningStitch([P(0, 0), P(NaN, 1)], [2.5], 0.2)).toThrow(InvalidPlanError);
    expect(() => evenRunningStitch([P(0, 0), P(Infinity, 1)], [2.5], 0.2)).toThrow(
      InvalidPlanError,
    );
  });
  it('clamps tiny stitch lengths to 0.01 mm instead of exploding', () => {
    const out = evenRunningStitch([P(0, 0), P(1, 0)], [1e-9], 0.2);
    expect(out.length).toBeLessThanOrEqual(102);
  });
  it('beanStitch: empty repeats means no repeats; bad entries throw', () => {
    const s = [P(0, 0), P(1, 0), P(2, 0)];
    expect(beanStitch(s, [])).toEqual(s);
    for (const bad of [[NaN], [1.5], [-1], [Infinity]]) {
      expect(() => beanStitch(s, bad)).toThrow(InvalidPlanError);
    }
  });
  it('repeatPasses duplicates the turnaround point (as upstream)', () => {
    const s = [P(0, 0), P(1, 0)];
    expect(repeatPasses(s, 2)).toEqual([P(0, 0), P(1, 0), P(1, 0), P(0, 0)]);
  });
  it('stitchCurveEvenly and pathToCurves reject non-finite points when called directly (#14)', () => {
    for (const bad of [P(NaN, 0), P(0, Infinity), P(-Infinity, 1)]) {
      expect(() => stitchCurveEvenly([P(0, 0), bad, P(10, 0)], [2.5], 0.2)).toThrow(
        InvalidPlanError,
      );
      expect(() => pathToCurves([P(0, 0), bad, P(10, 0)], 0.4)).toThrow(InvalidPlanError);
      expect(() => pathToCurves([bad], 0.4)).toThrow(InvalidPlanError);
    }
    expect(() => pathToCurves(line, NaN)).toThrow(InvalidPlanError);
  });
  it('beanStitch and repeatPasses copy every point, as upstream copies its lists (#14)', () => {
    const s = [P(0, 0), P(1, 0), P(2, 0)];
    for (const out of [
      beanStitch(s, [2]),
      beanStitch(s, [0]),
      repeatPasses(s, 3),
      beanStitch(s.slice(0, 1), [1]),
    ]) {
      for (const q of out) expect(s.includes(q)).toBe(false);
    }
    // the backtrack copies are distinct objects too
    const bean = beanStitch(s, [1]);
    expect(new Set(bean).size).toBe(bean.length);
  });
});

describe('work bounds for direct calls (#18)', () => {
  const km = [P(0, 0), P(1_000_000, 0)]; // a kilometre at 0.01 mm would be 1e8 stitches
  it('stitchCurveEvenly and evenRunningStitch refuse a call over MAX_CURVE_STITCHES at once', () => {
    const t0 = performance.now();
    expect(() => stitchCurveEvenly(km, [0.01], 0.01)).toThrow(/too much work/);
    expect(() => evenRunningStitch(km, [0.01], 0.01)).toThrow(InvalidPlanError);
    expect(performance.now() - t0).toBeLessThan(50);
    // the same kilometre at 1 m stitches is fine
    expect(evenRunningStitch(km, [1000], 0.2)).toHaveLength(1001);
  });
  it('repeatPasses and beanStitch refuse results over MAX_CURVE_STITCHES before allocating', () => {
    const s = [P(0, 0), P(1, 0), P(2, 0)];
    const t0 = performance.now();
    expect(() => repeatPasses(s, 1e9)).toThrow(/too much work/);
    expect(() => beanStitch(s, [1e9])).toThrow(/too much work/);
    expect(performance.now() - t0).toBeLessThan(50);
    expect(repeatPasses(s.slice(0, 2), MAX_CURVE_STITCHES / 2)).toHaveLength(MAX_CURVE_STITCHES);
    expect(() => repeatPasses(s.slice(0, 2), MAX_CURVE_STITCHES / 2 + 1)).toThrow(/too much work/);
  });
});

describe('AngleInterval modulo', () => {
  it("wraps a tiny negative angle to TAU, as Python's % does (#14)", () => {
    // mod(0 - 1e-20, TAU) is TAU - 1e-20 = TAU in Python, so 0 is outside [1e-20, 1]; the old
    // ((x % m) + m) % m gave 0 and counted it in
    expect(new AngleInterval(1e-20, 1).containsAngle(0)).toBe(false);
    expect(new AngleInterval(1e-20, 1).containsAngle(0.5)).toBe(true);
    expect(new AngleInterval(0, 1).containsAngle(-0)).toBe(true);
  });
});
