// Ported from Ink/Stitch v3.3.0 lib/elements/satin_column.py (GPL-3): the param properties
// (SC:118-601), first_stitch (SC:1941), the start and end points with their `starting_point` and
// `ending_point` commands (SC:1946-1967; the caller passes command points in mm, see
// SatinContext) and to_stitch_groups (SC:1996-2041). Trim and stop are not this file's: they are
// element flags that stitchElements (./sequence) puts on the last group. The param getters,
// lock params and lock_stitches of lib/elements/element.py (EL:97-190, 331-456, 612-630) are in
// ./attributes.
//
// `satinParamsFromAttributes` takes a plain record of SVG attributes (no DOM), so Stage 6's SVG
// import can reuse it. `stitchSatin` validates its params, then classifies rails and rungs, cuts
// sections and stitches them into one stitch group.
//
// Deviations: a number that parses as nan or inf counts as invalid (upstream would carry it);
// max_stitch_length_mm and zigzag_underlay_max_stitch_length_mm below 0.01 mm (negative
// included) and split_staggers below MIN_SPLIT_STAGGERS fall back to their defaults; custom lock paths are not ported
// (a custom lock reads as half_stitch); `firstStitchApprox` gives the first rail's start even when
// start_at_nearest_point is on (upstream's first_stitch is None there, and the previous element
// approximates from this satin's whole shape); a satin estimated at over MAX_SATIN_STITCHES
// stitches throws InvalidPlanError (src/satin/budget.ts) where upstream would stitch it, however
// slowly.

import type { Pt } from '../geometry/point';
import type { Polyline } from '../geometry/polyline';
import type { Subpath } from '../geometry/svgPath';
import type { Thread } from '../plan/types';
import { estimateSatinStitches, MAX_SATIN_STITCHES } from '../satin/budget';
import {
  endPoint,
  endpointGeometry,
  nearestOutlinePoint,
  nextStitch,
  startPoint,
} from '../satin/endpoints';
import { classifySatin } from '../satin/rails';
import { flattenedSections } from '../satin/sections';
import { DEFAULT_SATIN, PX, type SatinDiagnostic, type SatinParams } from '../satin/types';
import { centerLine, satinStitches, type SatinEnds } from '../satin/underlay';
import type { StitchGroup } from '../stitchPlan/types';
import { AttributeReader } from './attributes';
import { paramValidators } from './validate';

/** Where the needle is before and after this satin, for start/end at the nearest point. */
export interface SatinContext {
  /** The previous element's last stitch (upstream `last_stitch_group.stitches[-1]`). */
  previousStitch?: Pt;
  /**
   * The next element's approximate first stitch (upstream `next_element.first_stitch`, as
   * `firstStitchApprox` gives for a satin); the satin takes its nearest point (next_stitch, EL:784).
   */
  nextStitchApprox?: Pt;
  /**
   * The `starting_point` command's position in mm (SC:1946). It replaces the nearest-point start
   * whatever `startAtNearestPoint` says. The caller converts from glyph px.
   */
  startCommandPoint?: Pt;
  /**
   * The `ending_point` command's position in mm (SC:1959). It replaces the nearest-point end
   * whatever `endAtNearestPoint` says, and is dropped within 5 px of the centre line's end.
   */
  endCommandPoint?: Pt;
}

export interface SatinResult {
  groups: StitchGroup[];
  diagnostics: SatinDiagnostic[];
}

/** Floor of 0.01 px that upstream puts on most spacings and lengths at param read. */
const FLOOR_PX = 0.01 * PX;
/** contour_underlay_stitch_tolerance floors at `0.01 * PIXELS_PER_MM` px, i.e. 0.01 mm (SC:462). */
const CONTOUR_TOL_FLOOR_MM = 0.01;
/** Smallest accepted max stitch length (ruling R5): smaller values split absurdly finely. */
const MIN_MAX_STITCH_MM = 0.01;

const SATIN_METHODS: readonly SatinParams['satinMethod'][] = [
  'satin_column',
  'e_stitch',
  's_stitch',
  'zigzag',
];
const SPLIT_METHODS: readonly SatinParams['splitMethod'][] = ['default', 'simple', 'staggered'];
const REVERSE_RAILS: readonly SatinParams['reverseRails'][] = [
  'automatic',
  'none',
  'first',
  'second',
  'both',
];

// ---------------------------------------------------------------------------------------------
// Attribute parsing

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * SatinParams from an element's SVG attributes, keyed by attribute name with the `inkstitch:`
 * prefix (`{'inkstitch:zigzag_spacing_mm': '0.4'}`). Every attribute in research R§2 that this
 * stage ports is read; anything missing or invalid gives the default, and the floors and clamps
 * upstream applies at param read are applied here.
 */
/**
 * Smallest `splitStaggers` accepted (#18). Below about 1e-306 the stagger phase
 * `(row / staggers) % 1` is NaN (the division overflows), which reaches the split loop's bound;
 * any value under 1e-6 already shifts the phase pseudo-randomly, so nothing usable is lost.
 * Upstream's own UI offers whole numbers from 1.
 */
export const MIN_SPLIT_STAGGERS = 1e-6;

export function satinParamsFromAttributes(attrs: Record<string, string>): SatinParams {
  const r = new AttributeReader(attrs);
  const d = DEFAULT_SATIN;

  const staggers = r.float('split_staggers', d.splitStaggers);
  const p: SatinParams = {
    satinMethod: r.choice('satin_method', SATIN_METHODS, d.satinMethod),
    // SC:272: max(zigzag_spacing, 0.01) in px
    zigzagSpacingMM: Math.max(r.float('zigzag_spacing_mm', d.zigzagSpacingMM), FLOOR_PX),
    pullCompMM: r.split('pull_compensation_mm', d.pullCompMM),
    pullCompPercent: r.split('pull_compensation_percent', d.pullCompPercent),
    pushCompMM: r.split('push_compensation_mm', d.pushCompMM),
    shortStitchInset: r.floats('short_stitch_inset', 15),
    shortStitchDistanceMM: r.float('short_stitch_distance_mm', d.shortStitchDistanceMM),
    splitMethod: r.choice('split_method', SPLIT_METHODS, d.splitMethod),
    maxStitchLengthMM: r.maxLength('max_stitch_length_mm', MIN_MAX_STITCH_MM),
    // upstream divides by zero at 0 (and accepts negatives); below MIN_SPLIT_STAGGERS (0 and
    // negatives included) falls back to the default
    splitStaggers: staggers >= MIN_SPLIT_STAGGERS ? staggers : d.splitStaggers,
    // upstream quirk: an unknown reverse_rails matches no branch of _get_rails_to_reverse
    // (SC:338-376), so it reverses nothing, like 'none', not like the default 'automatic'
    reverseRails:
      r.raw('reverse_rails') === undefined
        ? d.reverseRails
        : r.choice('reverse_rails', REVERSE_RAILS, 'none'),
    swapRails: r.bool('swap_satin_rails', d.swapRails),
    // SC:395, 407: max(.., 0.01) px
    runningStitchLengthMM: Math.max(
      r.float('running_stitch_length_mm', d.runningStitchLengthMM),
      FLOOR_PX,
    ),
    runningStitchToleranceMM: Math.max(
      r.float('running_stitch_tolerance_mm', d.runningStitchToleranceMM),
      FLOOR_PX,
    ),
    // SC:416: clamped to 0..100
    runningStitchPosition: clamp(
      r.float('running_stitch_position', d.runningStitchPosition),
      0,
      100,
    ),
    startAtNearestPoint: r.bool('start_at_nearest_point', d.startAtNearestPoint),
    endAtNearestPoint: r.bool('end_at_nearest_point', d.endAtNearestPoint),
    contourUnderlay: r.bool('contour_underlay', false),
    // SC:446: max(.., 0.01) px
    contourStitchLengthMM: Math.max(
      r.float('contour_underlay_stitch_length_mm', d.contourStitchLengthMM),
      FLOOR_PX,
    ),
    // SC:462: max(tolerance, 0.01 * PIXELS_PER_MM) px = 0.01 mm
    contourStitchToleranceMM: Math.max(
      r.float('contour_underlay_stitch_tolerance_mm', d.contourStitchToleranceMM),
      CONTOUR_TOL_FLOOR_MM,
    ),
    contourInsetMM: r.split('contour_underlay_inset_mm', d.contourInsetMM),
    contourInsetPercent: r.split('contour_underlay_inset_percent', d.contourInsetPercent),
    centerWalk: r.bool('center_walk_underlay', false),
    // SC:503: max(.., 0.01) px
    centerWalkStitchLengthMM: Math.max(
      r.float('center_walk_underlay_stitch_length_mm', d.centerWalkStitchLengthMM),
      FLOOR_PX,
    ),
    // SC:533: max(get_int_param(.., 2), 1)
    centerWalkRepeats: Math.max(r.int('center_walk_underlay_repeats', d.centerWalkRepeats), 1),
    // SC:543: clamped to 0..100
    centerWalkPosition: clamp(
      r.float('center_walk_underlay_position', d.centerWalkPosition),
      0,
      100,
    ),
    zigzagUnderlay: r.bool('zigzag_underlay', false),
    // SC:559: max(.., 0.01) px
    zigzagUnderlaySpacingMM: Math.max(
      r.float('zigzag_underlay_spacing_mm', d.zigzagUnderlaySpacingMM),
      FLOOR_PX,
    ),
    // null keeps upstream's default of half the contour inset, derived at use (SC:568-591)
    zigzagUnderlayInsetMM: r.split('zigzag_underlay_inset_mm', null),
    zigzagUnderlayInsetPercent: r.split('zigzag_underlay_inset_percent', null),
    zigzagUnderlayMaxStitchLengthMM: r.maxLength(
      'zigzag_underlay_max_stitch_length_mm',
      MIN_MAX_STITCH_MM,
    ),
    ...r.locks(),
  };
  const minStitch = r.minStitchLengthMM();
  if (minStitch !== undefined) p.minStitchLengthMM = minStitch;
  const minJump = r.minJumpLengthMM();
  if (minJump !== undefined) p.minJumpLengthMM = minJump;
  return p;
}

// ---------------------------------------------------------------------------------------------
// Validation

const { fail, finiteNum, lock, pair } = paramValidators('satin');

/** A spacing or length: positive and finite, raised to upstream's floor (ruling R4). */
function positive(v: number, name: string, floor: number): number {
  finiteNum(v, name);
  if (v <= 0) fail(`${name} must be positive, got ${v}`);
  return Math.max(v, floor);
}

/** null or 0 disables (upstream `or None`); otherwise at least 0.01 mm (ruling R5). */
function maxLength(v: number | null, name: string): number | null {
  if (v === null || v === 0) return null;
  finiteNum(v, name);
  if (v < MIN_MAX_STITCH_MM) fail(`${name} must be null, 0 or at least ${MIN_MAX_STITCH_MM} mm`);
  return v;
}

function oneOf<T extends string>(v: T, options: readonly T[], name: string): T {
  if (!options.includes(v)) fail(`unknown ${name} "${String(v)}"`);
  return v;
}

/**
 * A validated copy of `p` with upstream's floors and clamps applied, sharing no arrays with it.
 * Throws InvalidPlanError for anything that could produce non-finite stitches or hang.
 */
function normalizeParams(p: SatinParams): SatinParams {
  const repeats = finiteNum(p.centerWalkRepeats, 'centerWalkRepeats');
  if (!Number.isInteger(repeats) || repeats < 1) {
    fail(`centerWalkRepeats must be a whole number >= 1, got ${repeats}`);
  }
  const staggers = finiteNum(p.splitStaggers, 'splitStaggers');
  if (!(staggers >= MIN_SPLIT_STAGGERS)) {
    fail(`splitStaggers must be at least ${MIN_SPLIT_STAGGERS}, got ${staggers}`);
  }
  if (!Array.isArray(p.shortStitchInset)) fail('shortStitchInset must be a list of numbers');

  const out: SatinParams = {
    satinMethod: oneOf(p.satinMethod, SATIN_METHODS, 'satinMethod'),
    zigzagSpacingMM: positive(p.zigzagSpacingMM, 'zigzagSpacingMM', FLOOR_PX),
    pullCompMM: pair(p.pullCompMM, 'pullCompMM'),
    pullCompPercent: pair(p.pullCompPercent, 'pullCompPercent'),
    pushCompMM: pair(p.pushCompMM, 'pushCompMM'),
    shortStitchInset: p.shortStitchInset.map((v) => finiteNum(v, 'shortStitchInset')),
    shortStitchDistanceMM: finiteNum(p.shortStitchDistanceMM, 'shortStitchDistanceMM'),
    splitMethod: oneOf(p.splitMethod, SPLIT_METHODS, 'splitMethod'),
    maxStitchLengthMM: maxLength(p.maxStitchLengthMM, 'maxStitchLengthMM'),
    splitStaggers: staggers,
    reverseRails: oneOf(p.reverseRails, REVERSE_RAILS, 'reverseRails'),
    swapRails: Boolean(p.swapRails),
    runningStitchLengthMM: positive(p.runningStitchLengthMM, 'runningStitchLengthMM', FLOOR_PX),
    runningStitchToleranceMM: positive(
      p.runningStitchToleranceMM,
      'runningStitchToleranceMM',
      FLOOR_PX,
    ),
    runningStitchPosition: clamp(
      finiteNum(p.runningStitchPosition, 'runningStitchPosition'),
      0,
      100,
    ),
    startAtNearestPoint: Boolean(p.startAtNearestPoint),
    endAtNearestPoint: Boolean(p.endAtNearestPoint),
    contourUnderlay: Boolean(p.contourUnderlay),
    contourStitchLengthMM: positive(p.contourStitchLengthMM, 'contourStitchLengthMM', FLOOR_PX),
    contourStitchToleranceMM: positive(
      p.contourStitchToleranceMM,
      'contourStitchToleranceMM',
      CONTOUR_TOL_FLOOR_MM,
    ),
    contourInsetMM: pair(p.contourInsetMM, 'contourInsetMM'),
    contourInsetPercent: pair(p.contourInsetPercent, 'contourInsetPercent'),
    centerWalk: Boolean(p.centerWalk),
    centerWalkStitchLengthMM: positive(
      p.centerWalkStitchLengthMM,
      'centerWalkStitchLengthMM',
      FLOOR_PX,
    ),
    centerWalkRepeats: repeats,
    centerWalkPosition: clamp(finiteNum(p.centerWalkPosition, 'centerWalkPosition'), 0, 100),
    zigzagUnderlay: Boolean(p.zigzagUnderlay),
    zigzagUnderlaySpacingMM: positive(
      p.zigzagUnderlaySpacingMM,
      'zigzagUnderlaySpacingMM',
      FLOOR_PX,
    ),
    zigzagUnderlayInsetMM:
      p.zigzagUnderlayInsetMM === null
        ? null
        : pair(p.zigzagUnderlayInsetMM, 'zigzagUnderlayInsetMM'),
    zigzagUnderlayInsetPercent:
      p.zigzagUnderlayInsetPercent === null
        ? null
        : pair(p.zigzagUnderlayInsetPercent, 'zigzagUnderlayInsetPercent'),
    zigzagUnderlayMaxStitchLengthMM: maxLength(
      p.zigzagUnderlayMaxStitchLengthMM,
      'zigzagUnderlayMaxStitchLengthMM',
    ),
    lockStart: lock(p.lockStart, 'lockStart'),
    lockEnd: lock(p.lockEnd, 'lockEnd'),
    forceLock: Boolean(p.forceLock),
  };
  if (p.minStitchLengthMM !== undefined) {
    out.minStitchLengthMM = finiteNum(p.minStitchLengthMM, 'minStitchLengthMM');
  }
  if (p.minJumpLengthMM !== undefined) {
    out.minJumpLengthMM = finiteNum(p.minJumpLengthMM, 'minJumpLengthMM');
  }
  return out;
}

/** Throws `message` unless `q` is a finite point (the one finite check both helpers share). */
function checkPoint(q: Pt, message: string): void {
  if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) fail(message);
}

function checkContext(ctx: SatinContext | undefined): void {
  for (const [name, q] of [
    ['previousStitch', ctx?.previousStitch],
    ['nextStitchApprox', ctx?.nextStitchApprox],
    ['startCommandPoint', ctx?.startCommandPoint],
    ['endCommandPoint', ctx?.endCommandPoint],
  ] as const) {
    if (q !== undefined) checkPoint(q, `context ${name} must be finite`);
  }
}

function checkSubpaths(subpaths: readonly Subpath[]): void {
  const check = (q: Pt): void => checkPoint(q, 'non-finite coordinate in satin path');
  for (const sp of subpaths) {
    check(sp.start);
    for (const seg of sp.segments) {
      if (seg.kind === 'cubic') {
        check(seg.c1);
        check(seg.c2);
      }
      check(seg.to);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Element

/**
 * Stitch a satin column (subpaths in mm: two rails plus optional rungs) into one stitch group,
 * as upstream's `to_stitch_groups` (SC:1996) does. Locks are applied later, at plan assembly. A
 * satin upstream cannot stitch (no rails, or no stitches) gives no groups and a `not-stitchable`
 * diagnostic; it never throws for that. Bad params or non-finite coordinates (context points
 * included) throw InvalidPlanError, even when there is nothing to stitch. So does a satin whose
 * estimated stitch count (top layer plus underlays) exceeds MAX_SATIN_STITCHES, before any
 * stitch is made (final review I1: no input may hang).
 *
 * With `startAtNearestPoint` and `ctx.previousStitch`, the satin starts at the nearest point
 * (start_point, SC:1946); with `endAtNearestPoint` and `ctx.nextStitchApprox`, it ends at the
 * nearest point of its outline (end_point, SC:1959). A command point overrides either:
 * `ctx.startCommandPoint` (the `starting_point` command) is the start as is, whatever
 * `startAtNearestPoint` says, and `ctx.endCommandPoint` (`ending_point`) is the end, dropped
 * within 5 px of the centre line's end (SC:1946-1967). Without any of them the output is the plain
 * start-to-end column. Trim and stop are not handled here (see stitchElements).
 */
export function stitchSatin(
  subpaths: readonly Subpath[],
  params: SatinParams,
  color: Thread,
  ctx?: SatinContext,
): SatinResult {
  const p = normalizeParams(params);
  checkSubpaths(subpaths);
  checkContext(ctx);

  const { rails, rungs, diagnostics } = classifySatin(subpaths, p);
  if (!rails) return { groups: [], diagnostics };

  const sections = flattenedSections(rails, rungs, p.pushCompMM);
  checkWorkBudget(sections, p, ctx);
  const stitches = satinStitches(sections, p, satinEnds(rails, sections, p, ctx));
  // SC:2036: `if not stitch_group.stitches: return []`
  if (stitches.length === 0) {
    return {
      groups: [],
      diagnostics: [...diagnostics, { code: 'not-stitchable', point: { ...rails[0][0]! } }],
    };
  }

  const group: StitchGroup = {
    color,
    stitches: stitches.map((q) => ({ x: q.x, y: q.y })),
    lockStart: p.lockStart,
    lockEnd: p.lockEnd,
    forceLock: p.forceLock,
  };
  if (p.minJumpLengthMM !== undefined) group.minJumpLengthMM = p.minJumpLengthMM;
  if (p.minStitchLengthMM !== undefined) group.minStitchLengthMM = p.minStitchLengthMM;
  return { groups: [group], diagnostics };
}

/**
 * Throw InvalidPlanError when the satin would make more than MAX_SATIN_STITCHES stitches
 * (`estimateSatinStitches`, an upper estimate that never loops per stitch). Runs after push
 * compensation, which can lengthen the rails, and before anything is plotted.
 */
function checkWorkBudget(
  sections: readonly (readonly [Polyline, Polyline])[],
  p: SatinParams,
  ctx: SatinContext | undefined,
): void {
  const usesEnds =
    ctx?.startCommandPoint !== undefined ||
    ctx?.endCommandPoint !== undefined ||
    (p.startAtNearestPoint && ctx?.previousStitch !== undefined) ||
    (p.endAtNearestPoint && ctx?.nextStitchApprox !== undefined);
  // Distance from each command point to the satin, taken to the first rail's first point: the
  // satin holds that point, so this is never less than the true distance and the estimate stays
  // an upper one (#46). hypot never overflows to Infinity for finite input short of 1e308; an
  // Infinity or NaN result fails the comparison below.
  const anchor = sections[0]?.[0][0];
  let commandReach = 0;
  for (const c of [ctx?.startCommandPoint, ctx?.endCommandPoint]) {
    if (c !== undefined && anchor !== undefined) {
      commandReach += Math.hypot(c.x - anchor.x, c.y - anchor.y);
    }
  }
  const estimate = estimateSatinStitches(sections, p, usesEnds, commandReach);
  // `!(<=)` also rejects NaN, which absurd geometry can produce
  if (!(estimate <= MAX_SATIN_STITCHES)) {
    fail(
      `too much work: about ${Number.isFinite(estimate) ? Math.round(estimate) : 'unbounded'} ` +
        `stitches estimated (limit ${MAX_SATIN_STITCHES}); check the size, spacings, max stitch ` +
        'length, compensation and repeats',
    );
  }
}

/**
 * The start and end points (to_stitch_groups, SC:2002-2003), or undefined when neither applies:
 * each needs a command point, or its param on and its context point given, and the rails must plot something.
 */
function satinEnds(
  rails: readonly [Polyline, Polyline],
  sections: readonly (readonly [Polyline, Polyline])[],
  p: SatinParams,
  ctx: SatinContext | undefined,
): SatinEnds | undefined {
  const startCmd = ctx?.startCommandPoint;
  const endCmd = ctx?.endCommandPoint;
  const previous =
    startCmd === undefined && p.startAtNearestPoint ? ctx?.previousStitch : undefined;
  const nextApprox =
    endCmd === undefined && p.endAtNearestPoint ? ctx?.nextStitchApprox : undefined;
  // with no sections nothing plots, and upstream has no stitches to start or end
  if (
    (startCmd === undefined &&
      endCmd === undefined &&
      previous === undefined &&
      nextApprox === undefined) ||
    sections.length === 0
  ) {
    return undefined;
  }

  const geo = endpointGeometry(
    sections,
    p,
    // offset_center_line (SC:1194)
    centerLine(sections, p.runningStitchPosition, p.runningStitchLengthMM, p),
  );
  // a command point is used as is (SC:1948, 1961); only the end is dropped near the line's end
  const start =
    startCmd !== undefined
      ? { ...startCmd }
      : previous !== undefined
        ? startPoint(geo, previous, p)
        : null;
  const endCandidate =
    endCmd ??
    (nextApprox !== undefined
      ? nearestOutlinePoint(geo, nextStitch(rails, nextApprox))
      : undefined);
  const end = endCandidate !== undefined ? endPoint(geo, endCandidate) : null;
  return start !== null || end !== null ? { start, end, geo } : undefined;
}

/**
 * Where this satin's first stitch will roughly be, for the element before it to end near
 * (upstream first_stitch, SC:1941, as next_stitch uses it, EL:784): the start of the first rail,
 * after reversing and swapping. Undefined when the satin has no rails (upstream gives None and
 * the element before gets no end point).
 *
 * deviation: with start_at_nearest_point on, upstream's first_stitch is None and the previous
 * element's next_stitch is the nearest point between the two elements' shapes; this still gives
 * the first rail's start.
 */
export function firstStitchApprox(
  subpaths: readonly Subpath[],
  params: SatinParams,
): Pt | undefined {
  const p = normalizeParams(params);
  checkSubpaths(subpaths);
  const { rails } = classifySatin(subpaths, p);
  return rails ? { ...rails[0][0]! } : undefined;
}
