import { describe, expect, it } from 'vitest';
import {
  satinParamsFromAttributes,
  stitchSatin,
  type SatinContext,
} from '../../src/elements/satin';
import { InvalidPlanError } from '../../src/errors';
import { writeEmbroidery } from '../../src/formats/index';
import type { Pt } from '../../src/geometry/point';
import { parsePath, transformSubpaths, type Subpath } from '../../src/geometry/svgPath';
import { validatePlan } from '../../src/plan/validate';
import type { Thread } from '../../src/plan/types';
import { classifySatin } from '../../src/satin/rails';
import { flattenedSections } from '../../src/satin/sections';
import { DEFAULT_SATIN, PX, type SatinParams } from '../../src/satin/types';
import { satinStitches } from '../../src/satin/underlay';
import { assemblePlan } from '../../src/stitchPlan/assemble';
import { DEFAULT_LOCK } from '../../src/stitchPlan/types';
import { perfBudget } from '../helpers/perf';

const P = (x: number, y: number): Pt => ({ x, y });
const color: Thread = { rgb: [200, 30, 40], name: 'red' };
const params = (over: Partial<SatinParams> = {}): SatinParams => ({ ...DEFAULT_SATIN, ...over });
/** A polyline as a subpath of line segments. */
const sp = (...pts: Pt[]): Subpath => ({
  start: pts[0]!,
  segments: pts.slice(1).map((to) => ({ kind: 'line' as const, to })),
  closed: false,
});
/** A straight ladder along x, `len` long and `gap` wide, with rungs at the given x positions. */
const ladder = (len = 20, gap = 4, rungsAt: number[] = [len / 2]): Subpath[] => [
  sp(P(0, 0), P(len, 0)),
  ...rungsAt.map((x) => sp(P(x, -1), P(x, gap + 1))),
  sp(P(0, gap), P(len, gap)),
];
const attrs = (o: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [`inkstitch:${k}`, v]));
const parse = (o: Record<string, string>): SatinParams => satinParamsFromAttributes(attrs(o));
const finite = (pts: readonly Pt[]): boolean =>
  pts.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y));

// Kept first in the file so nothing before it warms the JIT up: the timing is cold.
describe('stitchSatin performance (Review Focus 5)', () => {
  it('plans a 200 mm S-curve column 5 mm wide with all underlays, cold, in under 300 ms', () => {
    // S of two half circles, radius 200 / (2 pi), sampled every 0.25 mm along the centre line,
    // with a rung across the column every 10 mm
    const R = 200 / (2 * Math.PI);
    const n = 800;
    const rail0: Pt[] = [];
    const rail1: Pt[] = [];
    const rungs: Subpath[] = [];
    for (let i = 0; i <= n; i++) {
      const s = (i / n) * 2 * Math.PI;
      const first = s <= Math.PI;
      const a = first ? Math.PI - s : s;
      const c = P((first ? 0 : 2 * R) + R * Math.cos(a), R * Math.sin(a));
      const radial = P(Math.cos(a), Math.sin(a));
      const off = first ? 2.5 : -2.5;
      rail0.push(P(c.x + radial.x * off, c.y + radial.y * off));
      rail1.push(P(c.x - radial.x * off, c.y - radial.y * off));
      if (i % 40 === 20) {
        const r = off * 1.4;
        rungs.push(
          sp(P(c.x + radial.x * r, c.y + radial.y * r), P(c.x - radial.x * r, c.y - radial.y * r)),
        );
      }
    }
    const p = params({ centerWalk: true, contourUnderlay: true, zigzagUnderlay: true });
    const t0 = performance.now();
    const { groups, diagnostics } = stitchSatin([sp(...rail0), ...rungs, sp(...rail1)], p, color);
    const plan = assemblePlan(groups);
    const ms = performance.now() - t0;
    expect(diagnostics).toEqual([]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.stitches.length).toBeGreaterThan(1200);
    expect(plan.records.length).toBeGreaterThan(1200);
    expect(ms).toBeLessThan(perfBudget(300)); // PERF_MULTIPLIER scales it (#21)
  });
});

describe('satinParamsFromAttributes (R§2)', () => {
  it('maps the medium_font A crossbar (path7548-7) attributes', () => {
    const got = parse({
      zigzag_underlay: 'False',
      contour_underlay: 'True',
      center_walk_underlay: 'False',
      pull_compensation_mm: '0.2',
      satin_column: 'True',
      zigzag_spacing_mm: '0.4',
      center_walk_underlay_stitch_length_mm: '1.2',
      fill_underlay: 'False',
      reverse_rails: 'none',
      min_jump_stitch_length_mm: '3',
      start_at_nearest_point: 'False',
      end_at_nearest_point: 'False',
    });
    expect(got).toEqual({
      ...DEFAULT_SATIN,
      zigzagUnderlay: false,
      contourUnderlay: true,
      centerWalk: false,
      pullCompMM: [0.2, 0.2],
      zigzagSpacingMM: 0.4,
      centerWalkStitchLengthMM: 1.2,
      reverseRails: 'none',
      minJumpLengthMM: 3,
      startAtNearestPoint: false,
      endAtNearestPoint: false,
    });
  });

  it('gives the defaults for no attributes, and ignores attributes without the prefix', () => {
    expect(satinParamsFromAttributes({})).toEqual(DEFAULT_SATIN);
    expect(satinParamsFromAttributes({ zigzag_spacing_mm: '2' })).toEqual(DEFAULT_SATIN);
    const got = satinParamsFromAttributes({});
    expect(got).not.toHaveProperty('minStitchLengthMM');
    expect(got).not.toHaveProperty('minJumpLengthMM');
  });

  it('parses booleans as yes|y|true|t|1, case-insensitive (EL:102-108)', () => {
    for (const v of ['True', 'TRUE', 'true', 't', 'T', 'yes', 'Y', '1', ' y ']) {
      expect(parse({ contour_underlay: v }).contourUnderlay).toBe(true);
    }
    for (const v of ['False', 'false', 'no', '0', 'on', '2']) {
      expect(parse({ contour_underlay: v }).contourUnderlay).toBe(false);
      expect(parse({ start_at_nearest_point: v }).startAtNearestPoint).toBe(false);
    }
    // an empty value is the default (get_param: `value or default`)
    expect(parse({ start_at_nearest_point: '' }).startAtNearestPoint).toBe(true);
    expect(parse({ swap_satin_rails: 'True' }).swapRails).toBe(true);
    expect(parse({ center_walk_underlay: 'True' }).centerWalk).toBe(true);
    expect(parse({ zigzag_underlay: 'True' }).zigzagUnderlay).toBe(true);
    expect(parse({ force_lock_stitches: 'True' }).forceLock).toBe(true);
  });

  it('parses split params from one or two numbers; invalid gives the default (EL:141-163)', () => {
    expect(parse({ pull_compensation_mm: '0.2' }).pullCompMM).toEqual([0.2, 0.2]);
    expect(parse({ pull_compensation_mm: '0.2 0.3' }).pullCompMM).toEqual([0.2, 0.3]);
    expect(parse({ pull_compensation_mm: ' 0.2   0.3 9 ' }).pullCompMM).toEqual([0.2, 0.3]);
    expect(parse({ pull_compensation_mm: 'abc' }).pullCompMM).toEqual([0, 0]);
    expect(parse({ pull_compensation_mm: '0.2 x' }).pullCompMM).toEqual([0, 0]);
    expect(parse({ pull_compensation_mm: '' }).pullCompMM).toEqual([0, 0]);
    expect(parse({ pull_compensation_percent: '10 20' }).pullCompPercent).toEqual([10, 20]);
    expect(parse({ push_compensation_mm: '-0.5' }).pushCompMM).toEqual([-0.5, -0.5]);
    expect(parse({ contour_underlay_inset_mm: '0.1' }).contourInsetMM).toEqual([0.1, 0.1]);
    expect(parse({ contour_underlay_inset_mm: 'bad' }).contourInsetMM).toEqual([0.4, 0.4]);
    expect(parse({ contour_underlay_inset_percent: '5 6' }).contourInsetPercent).toEqual([5, 6]);
  });

  it('keeps the zigzag underlay insets null (derive from the contour inset) unless given', () => {
    expect(parse({}).zigzagUnderlayInsetMM).toBeNull();
    expect(parse({ zigzag_underlay_inset_mm: 'x' }).zigzagUnderlayInsetMM).toBeNull();
    expect(parse({ zigzag_underlay_inset_mm: '0.1' }).zigzagUnderlayInsetMM).toEqual([0.1, 0.1]);
    expect(parse({}).zigzagUnderlayInsetPercent).toBeNull();
    expect(parse({ zigzag_underlay_inset_percent: '3 4' }).zigzagUnderlayInsetPercent).toEqual([
      3, 4,
    ]);
  });

  it('gives the default for an unknown enum value', () => {
    expect(parse({ satin_method: 'zigzag' }).satinMethod).toBe('zigzag');
    expect(parse({ satin_method: 'e_stitch' }).satinMethod).toBe('e_stitch');
    expect(parse({ satin_method: 'wavy' }).satinMethod).toBe('satin_column');
    expect(parse({ split_method: 'staggered' }).splitMethod).toBe('staggered');
    expect(parse({ split_method: 'Staggered' }).splitMethod).toBe('default');
    expect(parse({ reverse_rails: 'both' }).reverseRails).toBe('both');
  });

  it('treats an unknown reverse_rails as "none", as upstream does (SC:338-352 falls through)', () => {
    expect(parse({ reverse_rails: 'sideways' }).reverseRails).toBe('none');
  });

  it('maps ties and force_lock_stitches to locks as element.py lock_stitches (EL:612-630)', () => {
    const locks = (o: Record<string, string>) => {
      const p = parse(o);
      return [p.lockStart !== null, p.lockEnd !== null];
    };
    expect(locks({})).toEqual([true, true]);
    expect(locks({ ties: '0' })).toEqual([true, true]);
    expect(locks({ ties: '1' })).toEqual([true, false]);
    expect(locks({ ties: '2' })).toEqual([false, true]);
    expect(locks({ ties: '3' })).toEqual([false, false]);
    expect(locks({ ties: '3', force_lock_stitches: 'True' })).toEqual([false, true]);
    // get_int_param: a non-integer string is the default 0
    expect(locks({ ties: '1.5' })).toEqual([true, true]);
    expect(parse({}).lockStart).toEqual(DEFAULT_LOCK);
  });

  it('reads lock types and scales; an unknown or custom lock type is half_stitch', () => {
    const p = parse({
      lock_start: 'star',
      lock_start_scale_percent: '50',
      lock_end: 'back_forth',
      lock_end_scale_mm: '1.2',
    });
    expect(p.lockStart).toEqual({ type: 'star', scalePercent: 50, scaleMM: 0.7 });
    expect(p.lockEnd).toEqual({ type: 'back_forth', scalePercent: 100, scaleMM: 1.2 });
    expect(parse({ lock_start: 'custom' }).lockStart!.type).toBe('half_stitch');
    expect(parse({ lock_end: 'loop' }).lockEnd!.type).toBe('half_stitch');
    expect(parse({ lock_end_scale_mm: 'x' }).lockEnd!.scaleMM).toBe(0.7);
  });

  it('floors spacings and lengths as upstream does at param read', () => {
    // 0.01 px floors (SC:272, 395, 407, 446, 503, 559); the contour tolerance floors at 0.01 mm (SC:462)
    const fl = 0.01 * PX;
    expect(parse({ zigzag_spacing_mm: '0' }).zigzagSpacingMM).toBe(fl);
    expect(parse({ zigzag_spacing_mm: '-1' }).zigzagSpacingMM).toBe(fl);
    expect(parse({ zigzag_spacing_mm: 'x' }).zigzagSpacingMM).toBe(0.4);
    expect(parse({ running_stitch_length_mm: '0' }).runningStitchLengthMM).toBe(fl);
    expect(parse({ running_stitch_tolerance_mm: '0' }).runningStitchToleranceMM).toBe(fl);
    expect(parse({ running_stitch_tolerance_mm: '0.1' }).runningStitchToleranceMM).toBe(0.1);
    expect(parse({ contour_underlay_stitch_length_mm: '0' }).contourStitchLengthMM).toBe(fl);
    expect(parse({ contour_underlay_stitch_tolerance_mm: '0' }).contourStitchToleranceMM).toBe(
      0.01,
    );
    expect(parse({ center_walk_underlay_stitch_length_mm: '0' }).centerWalkStitchLengthMM).toBe(fl);
    expect(parse({ zigzag_underlay_spacing_mm: '0' }).zigzagUnderlaySpacingMM).toBe(fl);
  });

  it('clamps the positions to 0..100', () => {
    expect(parse({ running_stitch_position: '150' }).runningStitchPosition).toBe(100);
    expect(parse({ running_stitch_position: '-5' }).runningStitchPosition).toBe(0);
    expect(parse({ center_walk_underlay_position: '30' }).centerWalkPosition).toBe(30);
    expect(parse({ center_walk_underlay_position: '101' }).centerWalkPosition).toBe(100);
  });

  it('reads center_walk_underlay_repeats with get_int_param and floors it at 1 (SC:531-533)', () => {
    expect(parse({ center_walk_underlay_repeats: '3' }).centerWalkRepeats).toBe(3);
    expect(parse({ center_walk_underlay_repeats: '2.5' }).centerWalkRepeats).toBe(2);
    expect(parse({ center_walk_underlay_repeats: '7.0' }).centerWalkRepeats).toBe(2);
    expect(parse({ center_walk_underlay_repeats: '0' }).centerWalkRepeats).toBe(1);
    expect(parse({ center_walk_underlay_repeats: '-4' }).centerWalkRepeats).toBe(1);
  });

  it('reads max stitch lengths with `or None`; values below 0.01 mm mean no splitting', () => {
    expect(parse({ max_stitch_length_mm: '4' }).maxStitchLengthMM).toBe(4);
    expect(parse({ max_stitch_length_mm: '0' }).maxStitchLengthMM).toBeNull();
    expect(parse({ max_stitch_length_mm: '-2' }).maxStitchLengthMM).toBeNull();
    expect(parse({ max_stitch_length_mm: '0.005' }).maxStitchLengthMM).toBeNull();
    expect(parse({ max_stitch_length_mm: 'x' }).maxStitchLengthMM).toBeNull();
    const zz = (v: string) =>
      parse({ zigzag_underlay_max_stitch_length_mm: v }).zigzagUnderlayMaxStitchLengthMM;
    expect(zz('7')).toBe(7);
    expect(zz('0')).toBeNull();
    expect(zz('-1')).toBeNull();
  });

  it('reads split_staggers as a float; <= 0 gives the default 4', () => {
    expect(parse({ split_staggers: '2.5' }).splitStaggers).toBe(2.5);
    expect(parse({ split_staggers: '0' }).splitStaggers).toBe(4);
    expect(parse({ split_staggers: '-1' }).splitStaggers).toBe(4);
    // below MIN_SPLIT_STAGGERS (#18): the phase would be NaN under ~1e-306
    expect(parse({ split_staggers: '1e-307' }).splitStaggers).toBe(4);
    expect(parse({ split_staggers: '1e-7' }).splitStaggers).toBe(4);
    expect(parse({ split_staggers: '1e-6' }).splitStaggers).toBe(1e-6);
  });

  it('reads short_stitch_inset as a space-separated list; invalid gives [15] (EL:179-190)', () => {
    expect(parse({ short_stitch_inset: '14' }).shortStitchInset).toEqual([14]);
    expect(parse({ short_stitch_inset: '10  20 30' }).shortStitchInset).toEqual([10, 20, 30]);
    expect(parse({ short_stitch_inset: '10 x' }).shortStitchInset).toEqual([15]);
    expect(parse({ short_stitch_distance_mm: '0' }).shortStitchDistanceMM).toBe(0);
  });

  it('treats non-finite numbers (nan, inf) as invalid, so they give the default', () => {
    expect(parse({ zigzag_spacing_mm: 'nan' }).zigzagSpacingMM).toBe(0.4);
    expect(parse({ zigzag_spacing_mm: 'inf' }).zigzagSpacingMM).toBe(0.4);
    expect(parse({ pull_compensation_mm: '1 Infinity' }).pullCompMM).toEqual([0, 0]);
    expect(parse({ short_stitch_inset: 'NaN' }).shortStitchInset).toEqual([15]);
    // Python float() syntax only: no hex, no empty string
    expect(parse({ zigzag_spacing_mm: '0x10' }).zigzagSpacingMM).toBe(0.4);
    expect(parse({ zigzag_spacing_mm: '.5' }).zigzagSpacingMM).toBe(0.5);
    expect(parse({ zigzag_spacing_mm: '5e-1' }).zigzagSpacingMM).toBe(0.5);
  });

  it('reads the per-element minimum lengths when given', () => {
    const p = parse({ min_stitch_length_mm: '0.3', min_jump_stitch_length_mm: '5' });
    expect(p.minStitchLengthMM).toBe(0.3);
    expect(p.minJumpLengthMM).toBe(5);
    expect(parse({ min_jump_stitch_length_mm: 'x' })).not.toHaveProperty('minJumpLengthMM');
  });

  it('returns fresh arrays, and DEFAULT_SATIN cannot be changed', () => {
    const p = parse({});
    p.pullCompMM[0] = 9;
    p.shortStitchInset.push(30);
    p.lockStart!.scaleMM = 9;
    expect(DEFAULT_SATIN.pullCompMM).toEqual([0, 0]);
    expect(DEFAULT_SATIN.shortStitchInset).toEqual([15]);
    expect(DEFAULT_SATIN.lockStart).toEqual(DEFAULT_LOCK);
    expect(Object.isFrozen(DEFAULT_SATIN)).toBe(true);
    expect(Object.isFrozen(DEFAULT_SATIN.pullCompMM)).toBe(true);
    expect(Object.isFrozen(DEFAULT_SATIN.lockStart)).toBe(true);
  });
});

describe('stitchSatin', () => {
  it('stitches a ladder into one finite group that assembles and writes as PES', () => {
    const { groups, diagnostics } = stitchSatin(ladder(), params(), color);
    expect(diagnostics).toEqual([]);
    expect(groups).toHaveLength(1);
    const g = groups[0]!;
    expect(g.color).toBe(color);
    expect(g.stitches.length).toBeGreaterThan(40);
    expect(finite(g.stitches)).toBe(true);
    expect(g.lockStart).toEqual(DEFAULT_LOCK);
    expect(g.lockEnd).toEqual(DEFAULT_LOCK);
    expect(g.forceLock).toBe(false);
    expect(g).not.toHaveProperty('minJumpLengthMM');
    expect(g).not.toHaveProperty('minStitchLengthMM');
    const m = stitchSatin(ladder(), params({ minStitchLengthMM: 0.5 }), color).groups[0]!;
    expect(m.minStitchLengthMM).toBe(0.5);

    const plan = assemblePlan(groups);
    expect(validatePlan(plan)).toHaveLength(1);
    const bytes = writeEmbroidery('pes', plan);
    expect(bytes.length).toBeGreaterThan(0);
  });

  it('is classifySatin -> flattenedSections -> satinStitches', () => {
    const p = params({ contourUnderlay: true, pushCompMM: [0.3, 0.1], reverseRails: 'none' });
    const subs = ladder(30, 5, [8, 20]);
    const cls = classifySatin(subs, p);
    const want = satinStitches(flattenedSections(cls.rails!, cls.rungs, p.pushCompMM), p);
    expect(stitchSatin(subs, p, color).groups[0]!.stitches).toEqual(want);
  });

  it('takes locks, forceLock and minJumpLengthMM from the params', () => {
    const star = { type: 'star' as const, scalePercent: 50, scaleMM: 0.7 };
    const { groups } = stitchSatin(
      ladder(),
      params({ lockStart: null, lockEnd: star, forceLock: true, minJumpLengthMM: 5 }),
      color,
    );
    const g = groups[0]!;
    expect(g.lockStart).toBeNull();
    expect(g.lockEnd).toEqual(star);
    expect(g.forceLock).toBe(true);
    expect(g.minJumpLengthMM).toBe(5);
  });

  it('maps the medium_font A crossbar end to end', () => {
    // path7548-7, in px: two horizontal rails and a vertical rung
    const d =
      'm 57.8607,61.616 h -26.247 m 23.79,-8.1977 h -21.411 m 11.036821,-2.641722 v 14.32171';
    const subs = transformSubpaths(parsePath(d), [PX, 0, 0, PX, 0, 0]);
    const p = parse({
      contour_underlay: 'True',
      pull_compensation_mm: '0.2',
      zigzag_spacing_mm: '0.4',
      reverse_rails: 'none',
      min_jump_stitch_length_mm: '3',
    });
    const { groups, diagnostics } = stitchSatin(subs, p, color);
    expect(diagnostics).toEqual([]);
    expect(groups).toHaveLength(1);
    expect(finite(groups[0]!.stitches)).toBe(true);
    expect(groups[0]!.minJumpLengthMM).toBe(3);
  });

  it('passes classification diagnostics through', () => {
    // an old-style 2-subpath satin: stitched, with a no-rung warning
    const { groups, diagnostics } = stitchSatin(
      [sp(P(0, 0), P(10, 0)), sp(P(0, 4), P(10, 4))],
      params(),
      color,
    );
    expect(groups).toHaveLength(1);
    expect(diagnostics.map((x) => x.code)).toEqual(['no-rung']);
  });

  it('gives no groups and not-stitchable for a single subpath', () => {
    const { groups, diagnostics } = stitchSatin([sp(P(0, 0), P(10, 0))], params(), color);
    expect(groups).toEqual([]);
    expect(diagnostics.map((x) => x.code)).toEqual(['not-stitchable']);
    expect(stitchSatin([], params(), color)).toEqual({
      groups: [],
      diagnostics: [{ code: 'not-stitchable' }],
    });
  });

  it('gives no groups and not-stitchable when the rails plot no stitches (SC:2036)', () => {
    // one diagonal rung cuts rail 0 at its start and rail 1 at its end, so cutMultiple pairs every
    // section with a null and no section is left
    const subs = [sp(P(0, 0), P(20, 0)), sp(P(-1, -0.2), P(21, 4.2)), sp(P(0, 4), P(20, 4))];
    expect(stitchSatin(subs, params({ reverseRails: 'none' }), color)).toEqual({
      groups: [],
      diagnostics: [{ code: 'not-stitchable', point: P(0, 0) }],
    });
  });

  it('ignores the context when start and end at the nearest point are off (Task 10)', () => {
    const ctx: SatinContext = { previousStitch: P(10, 2), nextStitchApprox: P(15, 2) };
    const off = params({ startAtNearestPoint: false, endAtNearestPoint: false });
    expect(stitchSatin(ladder(), off, color, ctx)).toEqual(stitchSatin(ladder(), off, color));
  });

  describe('starting_point and ending_point commands (SC:1946-1967)', () => {
    // a 20 x 4 mm satin, rails at y = -2 and 2, nearest-point flags off
    const subs = (): Subpath[] => [
      sp(P(0, -2), P(20, -2)),
      sp(P(10, -3), P(10, 3)),
      sp(P(0, 2), P(20, 2)),
    ];
    const flat = params({ startAtNearestPoint: false, endAtNearestPoint: false });
    const run = (ctx?: SatinContext, p: SatinParams = flat) =>
      stitchSatin(subs(), p, color, ctx).groups[0]!.stitches;

    it('starts at the start command point', () => {
      const st = run({ startCommandPoint: P(10, 0) });
      expect(st[0]!.x).toBeCloseTo(10, 9);
      expect(st[0]!.y).toBeCloseTo(0, 9);
    });

    it('ends at the end command point', () => {
      const st = run({ endCommandPoint: P(5, 2) });
      const last = st[st.length - 1]!;
      expect(last.x).toBeCloseTo(5, 9);
      expect(last.y).toBeCloseTo(2, 9);
    });

    it('drops an end command point within 5 px of the centre line end', () => {
      expect(run({ endCommandPoint: P(19.5, 0) })).toEqual(run());
    });

    it('never drops a start command point', () => {
      const st = run({ startCommandPoint: P(19.9, 0) });
      expect(st[0]!.x).toBeCloseTo(19.9, 9);
    });

    it('a command point wins over nearest-point flags and context points', () => {
      const on = params({ startAtNearestPoint: true, endAtNearestPoint: true });
      const st = run({ previousStitch: P(2, 0), startCommandPoint: P(10, 0) }, on);
      expect(st[0]!.x).toBeCloseTo(10, 9);
    });

    it('rejects a huge finite command point quickly (work budget)', () => {
      for (const v of [1e6, 1e300]) {
        for (const ctx of [
          { startCommandPoint: P(v, 0) },
          { endCommandPoint: P(v, 0) },
          { endCommandPoint: P(-v, -v) },
        ]) {
          const t = Date.now();
          expect(() => run(ctx)).toThrow(InvalidPlanError);
          expect(Date.now() - t).toBeLessThan(2000);
        }
      }
    });

    it('throws InvalidPlanError for a non-finite command point', () => {
      expect(() => run({ startCommandPoint: P(NaN, 0) })).toThrow(InvalidPlanError);
      expect(() => run({ endCommandPoint: P(0, Infinity) })).toThrow(InvalidPlanError);
    });
  });

  it('does not change the params it is given', () => {
    const p = params({ pullCompMM: [0.2, 0.2], maxStitchLengthMM: 0 });
    const copy = structuredClone(p);
    stitchSatin(ladder(), p, color);
    expect(p).toEqual(copy);
  });

  it('throws InvalidPlanError for NaN, zero or negative zigzag spacing', () => {
    for (const v of [NaN, Infinity, 0, -0.4]) {
      expect(() => stitchSatin(ladder(), params({ zigzagSpacingMM: v }), color)).toThrow(
        InvalidPlanError,
      );
    }
    // even when there is nothing to stitch
    expect(() => stitchSatin([], params({ zigzagSpacingMM: NaN }), color)).toThrow(
      InvalidPlanError,
    );
  });

  it('raises a tiny positive spacing or length to the upstream floor', () => {
    const fl = 0.01 * PX;
    const short = ladder(1, 1, [0.5]);
    expect(stitchSatin(short, params({ zigzagSpacingMM: fl / 2 }), color)).toEqual(
      stitchSatin(short, params({ zigzagSpacingMM: fl }), color),
    );
    const cu = params({ contourUnderlay: true });
    expect(stitchSatin(ladder(), { ...cu, contourStitchToleranceMM: 0.001 }, color)).toEqual(
      stitchSatin(ladder(), { ...cu, contourStitchToleranceMM: 0.01 }, color),
    );
  });

  it('throws for non-positive or non-finite lengths, spacings and tolerances', () => {
    const keys = [
      'runningStitchLengthMM',
      'runningStitchToleranceMM',
      'contourStitchLengthMM',
      'contourStitchToleranceMM',
      'centerWalkStitchLengthMM',
      'zigzagUnderlaySpacingMM',
    ] as const;
    for (const k of keys) {
      for (const v of [NaN, 0, -1]) {
        expect(() => stitchSatin(ladder(), params({ [k]: v }), color), `${k}=${v}`).toThrow(
          InvalidPlanError,
        );
      }
    }
  });

  it('validates the max stitch lengths: null or 0 disable, < 0.01 mm or non-finite throw', () => {
    const base = stitchSatin(ladder(20, 12), params(), color);
    expect(stitchSatin(ladder(20, 12), params({ maxStitchLengthMM: 0 }), color)).toEqual(base);
    for (const v of [NaN, -1, 0.005]) {
      expect(() => stitchSatin(ladder(), params({ maxStitchLengthMM: v }), color)).toThrow(
        InvalidPlanError,
      );
      expect(() =>
        stitchSatin(ladder(), params({ zigzagUnderlayMaxStitchLengthMM: v }), color),
      ).toThrow(InvalidPlanError);
    }
    const split = stitchSatin(ladder(20, 12), params({ maxStitchLengthMM: 0.01 }), color);
    expect(split.groups[0]!.stitches.length).toBeGreaterThan(base.groups[0]!.stitches.length);
  });

  it('throws for split staggers below 1e-6 and for a centre walk count that is not a whole number >= 1', () => {
    for (const v of [0, -2, NaN, 1e-307, 5e-7]) {
      expect(() =>
        stitchSatin(ladder(), params({ splitMethod: 'staggered', splitStaggers: v }), color),
      ).toThrow(InvalidPlanError);
    }
    for (const v of [0, -1, 2.5, NaN]) {
      expect(() =>
        stitchSatin(ladder(), params({ centerWalk: true, centerWalkRepeats: v }), color),
      ).toThrow(InvalidPlanError);
    }
  });

  it('accepts split staggers of 1e-6 and stitches finite points (#18)', () => {
    const r = stitchSatin(
      ladder(20, 12),
      params({ splitMethod: 'staggered', splitStaggers: 1e-6, maxStitchLengthMM: 1 }),
      color,
    );
    expect(r.groups.length).toBeGreaterThan(0);
    expect(r.groups.every((g) => finite(g.stitches))).toBe(true);
  });

  it('throws InvalidPlanError, not TypeError, for a lock that untyped JS left undefined (#18)', () => {
    for (const key of ['lockStart', 'lockEnd'] as const) {
      for (const v of [undefined, 'star', 5]) {
        const bad = { ...params(), [key]: v } as unknown as SatinParams;
        expect(() => stitchSatin(ladder(), bad, color)).toThrow(InvalidPlanError);
      }
    }
  });

  it('throws for non-finite pairs, short stitch insets, percents and minimum lengths', () => {
    const bad: Partial<SatinParams>[] = [
      { pullCompMM: [NaN, 0] },
      { pullCompPercent: [0, Infinity] },
      { pushCompMM: [0, NaN] },
      { contourInsetMM: [NaN, 0.4] },
      { contourInsetPercent: [0, NaN] },
      { zigzagUnderlayInsetMM: [NaN, 0] },
      { zigzagUnderlayInsetPercent: [0, NaN] },
      { shortStitchInset: [15, NaN] },
      { shortStitchDistanceMM: NaN },
      { runningStitchPosition: NaN },
      { centerWalkPosition: Infinity },
      { minStitchLengthMM: NaN },
      { minJumpLengthMM: Infinity },
      { lockStart: { type: 'half_stitch', scalePercent: NaN, scaleMM: 0.7 } },
      { lockEnd: { type: 'half_stitch', scalePercent: 100, scaleMM: NaN } },
    ];
    for (const over of bad) {
      expect(() => stitchSatin(ladder(), params(over), color), JSON.stringify(over)).toThrow(
        InvalidPlanError,
      );
    }
    // an empty short stitch inset list is valid: it disables shortening
    expect(stitchSatin(ladder(), params({ shortStitchInset: [] }), color).groups).toHaveLength(1);
  });

  it('throws for an unknown enum value', () => {
    const bad = [
      { satinMethod: 'wavy' },
      { splitMethod: 'random' },
      { reverseRails: 'sideways' },
    ] as unknown as Partial<SatinParams>[];
    for (const over of bad) {
      expect(() => stitchSatin(ladder(), params(over), color)).toThrow(InvalidPlanError);
    }
  });

  it('throws for a non-finite coordinate in the subpaths', () => {
    const subs = ladder();
    subs[0] = sp(P(0, 0), P(NaN, 0));
    expect(() => stitchSatin(subs, params(), color)).toThrow(InvalidPlanError);
    const curve: Subpath = {
      start: P(0, 4),
      segments: [{ kind: 'cubic', c1: P(Infinity, 4), c2: P(15, 4), to: P(20, 4) }],
      closed: false,
    };
    expect(() => stitchSatin([...ladder().slice(0, 2), curve], params(), color)).toThrow(
      InvalidPlanError,
    );
  });

  it('clamps the positions to 0..100', () => {
    const p = params({ centerWalk: true });
    expect(stitchSatin(ladder(), { ...p, centerWalkPosition: 140 }, color)).toEqual(
      stitchSatin(ladder(), { ...p, centerWalkPosition: 100 }, color),
    );
  });
});

describe('package index', () => {
  it('exports the satin API, its defaults and the polyline toolkit', async () => {
    const idx = await import('../../src/index');
    expect(idx.stitchSatin).toBe(stitchSatin);
    expect(idx.satinParamsFromAttributes).toBe(satinParamsFromAttributes);
    expect(idx.DEFAULT_SATIN).toBe(DEFAULT_SATIN);
    expect(idx.PX).toBe(PX);
    for (const fn of ['polylineLength', 'interpolate', 'project', 'substring', 'cutMultiple']) {
      expect(typeof (idx as Record<string, unknown>)[fn]).toBe('function');
    }
  });
});
