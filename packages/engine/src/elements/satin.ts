// Ported from Ink/Stitch v3.3.0 lib/elements/satin_column.py (GPL-3): the param properties
// (SC:118-601) and to_stitch_groups (SC:1996-2041) without start or end points; plus the param
// getters (get_param, get_boolean_param, get_float_param, get_int_param, get_split_float_param,
// get_multiple_float_param, EL:97-190), the lock params and lock_stitches (EL:331-456, 612-630)
// of lib/elements/element.py.
//
// `satinParamsFromAttributes` takes a plain record of SVG attributes (no DOM), so Stage 6's SVG
// import can reuse it. `stitchSatin` validates its params, then classifies rails and rungs, cuts
// sections and stitches them into one stitch group.
//
// Deviations: a number that parses as nan or inf counts as invalid (upstream would carry it);
// max_stitch_length_mm and zigzag_underlay_max_stitch_length_mm below 0.01 mm (negative
// included) and split_staggers <= 0 fall back to their defaults; custom lock paths are not ported
// (a custom lock reads as half_stitch).

import { InvalidPlanError } from '../errors';
import type { Pt } from '../geometry/point';
import type { Subpath } from '../geometry/svgPath';
import type { Thread } from '../plan/types';
import { classifySatin } from '../satin/rails';
import { flattenedSections } from '../satin/sections';
import { DEFAULT_SATIN, PX, type SatinDiagnostic, type SatinParams } from '../satin/types';
import { satinStitches } from '../satin/underlay';
import { DEFAULT_LOCK, type LockSpec, type LockType, type StitchGroup } from '../stitchPlan/types';

/** Where the needle is before and after this satin. Used by start/end at nearest point (Task 10). */
export interface SatinContext {
  previousStitch?: Pt;
  nextStitchApprox?: Pt;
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
const LOCK_TYPES: readonly LockType[] = [
  'half_stitch',
  'arrow',
  'back_forth',
  'bowtie',
  'cross',
  'star',
  'simple',
  'triangle',
  'zigzag',
];

// ---------------------------------------------------------------------------------------------
// Attribute parsing

/** Python float() literal syntax (digit-group underscores aside); nan and inf are rejected. */
const FLOAT_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
/** Python int() literal syntax (digit-group underscores aside). */
const INT_RE = /^[+-]?\d+$/;

function pyFloat(s: string): number | null {
  const t = s.trim();
  if (!FLOAT_RE.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Reads `inkstitch:*` attributes the way element.py's getters do (lengths stay in mm). */
class AttributeReader {
  constructor(private readonly attrs: Record<string, string>) {}

  /** get_param (EL:97): the stripped value, or undefined when missing or blank. */
  raw(name: string): string | undefined {
    const v = this.attrs[`inkstitch:${name}`];
    if (v === undefined) return undefined;
    const t = String(v).trim();
    return t === '' ? undefined : t;
  }

  /** get_boolean_param (EL:102). */
  bool(name: string, dflt: boolean): boolean {
    const v = this.raw(name);
    if (v === undefined) return dflt;
    return ['yes', 'y', 'true', 't', '1'].includes(v.toLowerCase());
  }

  /** get_float_param (EL:111): an invalid value is the default. */
  float(name: string, dflt: number): number;
  float(name: string, dflt: null): number | null;
  float(name: string, dflt: number | null): number | null {
    const v = this.raw(name);
    if (v === undefined) return dflt;
    return pyFloat(v) ?? dflt;
  }

  /** get_int_param (EL:126): int() of the string, so "2.5" is invalid and gives the default. */
  int(name: string, dflt: number): number {
    const v = this.raw(name);
    if (v === undefined || !INT_RE.test(v)) return dflt;
    return Number(v);
  }

  /** get_split_float_param (EL:141): one number applies to both sides, else the first two. */
  split(name: string, dflt: readonly [number, number]): [number, number];
  split(name: string, dflt: null): [number, number] | null;
  split(name: string, dflt: readonly [number, number] | null): [number, number] | null {
    const fallback = (): [number, number] | null => (dflt ? [dflt[0], dflt[1]] : null);
    const v = this.raw(name);
    if (v === undefined) return fallback();
    const parts = v.split(/\s+/);
    const a = pyFloat(parts[0]!);
    if (a === null) return fallback();
    if (parts.length === 1) return [a, a];
    const b = pyFloat(parts[1]!);
    return b === null ? fallback() : [a, b];
  }

  /** get_multiple_float_param (EL:179): space-separated; any invalid entry gives [default]. */
  floats(name: string, dflt: number): number[] {
    const v = this.raw(name);
    if (v === undefined) return [dflt];
    const out: number[] = [];
    for (const part of v.split(' ')) {
      if (part === '') continue;
      const f = pyFloat(part);
      if (f === null) return [dflt];
      out.push(f);
    }
    return out;
  }

  /** A combo param: an unknown value gives `dflt`. */
  choice<T extends string>(name: string, options: readonly T[], dflt: T): T {
    const v = this.raw(name);
    return v !== undefined && (options as readonly string[]).includes(v) ? (v as T) : dflt;
  }

  /** `max_stitch_length_mm`-style: `get_float_param(...) or None`, below 0.01 mm also None. */
  maxLength(name: string): number | null {
    const v = this.float(name, null);
    return v !== null && v >= MIN_MAX_STITCH_MM ? v : null;
  }

  /** lock_start/lock_end with their scales (EL:357-456); LockStitch falls back to half_stitch. */
  lock(pos: 'start' | 'end'): LockSpec {
    return {
      // custom lock paths are not ported: a custom lock reads as the default
      type: this.choice(`lock_${pos}`, LOCK_TYPES, DEFAULT_LOCK.type),
      scalePercent: this.float(`lock_${pos}_scale_percent`, DEFAULT_LOCK.scalePercent),
      scaleMM: this.float(`lock_${pos}_scale_mm`, DEFAULT_LOCK.scaleMM),
    };
  }
}

/**
 * SatinParams from an element's SVG attributes, keyed by attribute name with the `inkstitch:`
 * prefix (`{'inkstitch:zigzag_spacing_mm': '0.4'}`). Every attribute in research R§2 that this
 * stage ports is read; anything missing or invalid gives the default, and the floors and clamps
 * upstream applies at param read are applied here.
 */
export function satinParamsFromAttributes(attrs: Record<string, string>): SatinParams {
  const r = new AttributeReader(attrs);
  const d = DEFAULT_SATIN;

  // element.py lock_stitches (EL:612-630): 0 both, 1 before, 2 after, 3 neither
  const ties = r.int('ties', 0);
  const forceLock = r.bool('force_lock_stitches', false);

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
    maxStitchLengthMM: r.maxLength('max_stitch_length_mm'),
    // upstream divides by zero at 0 (and accepts negatives); <= 0 falls back to the default
    splitStaggers: staggers > 0 ? staggers : d.splitStaggers,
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
    zigzagUnderlayMaxStitchLengthMM: r.maxLength('zigzag_underlay_max_stitch_length_mm'),
    lockStart: ties === 0 || ties === 1 ? r.lock('start') : null,
    lockEnd: ties === 0 || ties === 2 || forceLock ? r.lock('end') : null,
    forceLock,
  };
  const minStitch = r.float('min_stitch_length_mm', null);
  if (minStitch !== null) p.minStitchLengthMM = minStitch;
  const minJump = r.float('min_jump_stitch_length_mm', null);
  if (minJump !== null) p.minJumpLengthMM = minJump;
  return p;
}

// ---------------------------------------------------------------------------------------------
// Validation

function fail(msg: string): never {
  throw new InvalidPlanError(`satin: ${msg}`);
}

function finiteNum(v: number, name: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${name} must be finite, got ${v}`);
  return v;
}

/** A spacing or length: positive and finite, raised to upstream's floor (ruling R4). */
function positive(v: number, name: string, floor: number): number {
  finiteNum(v, name);
  if (v <= 0) fail(`${name} must be positive, got ${v}`);
  return Math.max(v, floor);
}

function pair(v: readonly [number, number], name: string): [number, number] {
  if (!Array.isArray(v) || v.length !== 2) fail(`${name} must be a pair of numbers`);
  return [finiteNum(v[0], name), finiteNum(v[1], name)];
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

function lock(spec: LockSpec | null, name: string): LockSpec | null {
  if (spec === null) return null;
  return {
    type: oneOf(spec.type, LOCK_TYPES, `${name} type`),
    scalePercent: finiteNum(spec.scalePercent, `${name} scalePercent`),
    scaleMM: finiteNum(spec.scaleMM, `${name} scaleMM`),
  };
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
  if (staggers <= 0) fail(`splitStaggers must be positive, got ${staggers}`);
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

function checkSubpaths(subpaths: readonly Subpath[]): void {
  const check = (q: Pt): void => {
    if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) {
      fail('non-finite coordinate in satin path');
    }
  };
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
 * as upstream's `to_stitch_groups` (SC:1996) does without start or end points. Locks are applied
 * later, at plan assembly. A satin upstream cannot stitch (no rails, or no stitches) gives no
 * groups and a `not-stitchable` diagnostic; it never throws for that. Bad params or non-finite
 * coordinates throw InvalidPlanError, even when there is nothing to stitch.
 *
 * `ctx` is not used yet: start and end at the nearest point arrive with Task 10.
 */
export function stitchSatin(
  subpaths: Subpath[],
  params: SatinParams,
  color: Thread,
  ctx?: SatinContext,
): SatinResult {
  void ctx;
  const p = normalizeParams(params);
  checkSubpaths(subpaths);

  const { rails, rungs, diagnostics } = classifySatin(subpaths, p);
  if (!rails) return { groups: [], diagnostics };

  const sections = flattenedSections(rails, rungs, p.pushCompMM);
  const stitches = satinStitches(sections, p);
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
  return { groups: [group], diagnostics };
}
