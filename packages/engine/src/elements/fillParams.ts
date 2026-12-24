// Ported from Ink/Stitch v3.3.0 lib/elements/fill_stitch.py (GPL-3)
//
// The fill element's params (F§1), split from ./fill (#34): the param properties (FS:150-800) read
// from a plain record of SVG attributes (`fillParamsFromAttributes`, no DOM), their validation
// (`normalizeParams`), their px and radians form (`toPx`) and the tatami_fill arguments of the
// underlay and the top layer (FS:1171-1218). Cited as FS below.
//
// Deviations (AGENTS.md): a number that parses as nan or inf counts as invalid; a negative
// underlay row spacing or max stitch length reads as unset (upstream loops forever).

import type { TatamiArgs } from '../fill/tatami';
import { DEFAULT_FILL, PIXELS_PER_MM, type FillParams } from '../fill/types';
import type { Pt } from '../geometry/point';
import { AttributeReader, pyFloat } from './attributes';
import { paramValidators } from './validate';

/** FS:361, FS:379: row spacing and max stitch length floor at 0.1 mm (applied in px upstream). */
const MIN_SPACING_MM = 0.1;
/** FS:514, FS:533: running stitch length and tolerance floor at 0.01 px. */
const RUNNING_FLOOR_PX = 0.01;

/** Python's math.radians: `x * (pi / 180)`. */
const radians = (deg: number): number => deg * (Math.PI / 180);

// ---------------------------------------------------------------------------------------------
// Attribute parsing

/**
 * fill_underlay_angle (FS:694-711): space-separated degrees, a trailing comma stripped from each;
 * any parse error gives upstream's default `[angle + 90]`, spelled null here.
 */
function underlayAngles(raw: string | undefined): number[] | null {
  if (raw === undefined) return null;
  const out: number[] = [];
  for (const token of raw.split(' ')) {
    const v = pyFloat(token.endsWith(',') ? token.slice(0, -1) : token);
    // Python's float('') raises too, so a doubled space is a parse error
    if (v === null) return null;
    out.push(v);
  }
  return out;
}

/**
 * `get_float_param(...) or default` (FS:722, FS:732): no floor; 0 or unset means the default
 * (null here). Deviation: a negative value also reads as unset, where upstream loops forever.
 */
function orDefault(v: number | null): number | null {
  return v !== null && v > 0 ? v : null;
}

/**
 * FillParams from an element's SVG attributes, keyed by attribute name with the `inkstitch:`
 * prefix. Every row of the F§1 table is read; anything missing or invalid gives the default, and
 * the floors and clamps upstream applies at param read are applied here (in mm; `stitchFill`
 * re-applies the px floors so the px values are upstream's exactly).
 */
export function fillParamsFromAttributes(attrs: Record<string, string>): FillParams {
  const r = new AttributeReader(attrs);
  const d = DEFAULT_FILL;
  const endRowSpacing = r.float('end_row_spacing_mm', null);
  const clamp0 = ([a, b]: [number, number]): [number, number] => [Math.max(a, 0), Math.max(b, 0)];

  const p: FillParams = {
    fill: r.bool('fill', d.fill),
    // FS:184: get_param, so any string; only tatami is ported
    fillMethod: r.raw('fill_method') ?? d.fillMethod,
    angleDeg: r.float('angle', d.angleDeg),
    rowSpacingMM: Math.max(r.float('row_spacing_mm', d.rowSpacingMM), MIN_SPACING_MM),
    // FS:393: `max(v, 0) if v else None`
    endRowSpacingMM: endRowSpacing ? Math.max(endRowSpacing, 0) : null,
    maxStitchLengthMM: Math.max(
      r.float('max_stitch_length_mm', d.maxStitchLengthMM),
      MIN_SPACING_MM,
    ),
    staggers: r.float('staggers', d.staggers),
    skipLast: r.bool('skip_last', d.skipLast),
    underpath: r.bool('underpath', d.underpath),
    runningStitchLengthMM: Math.max(
      r.float('running_stitch_length_mm', d.runningStitchLengthMM),
      RUNNING_FLOOR_PX / PIXELS_PER_MM,
    ),
    // upstream quirk: the code falls back to 0.2 though the UI says 0.1 (FS:533)
    runningStitchToleranceMM: Math.max(
      r.float('running_stitch_tolerance_mm', d.runningStitchToleranceMM),
      RUNNING_FLOOR_PX / PIXELS_PER_MM,
    ),
    // FS:297: get_int_param; fill_gaps treats a count <= 0 as none (TF:741), as 0 does
    gapFillRows: Math.max(r.int('gap_fill_rows', d.gapFillRows), 0),
    // FS:664, FS:679: np.maximum(..., 0)
    pullCompMM: clamp0(r.split('pull_compensation_mm', d.pullCompMM)),
    pullCompPercent: clamp0(r.split('pull_compensation_percent', d.pullCompPercent)),
    expandMM: r.float('expand_mm', d.expandMM),
    fillUnderlay: r.bool('fill_underlay', d.fillUnderlay),
    underlayAnglesDeg: underlayAngles(r.raw('fill_underlay_angle')),
    underlayRowSpacingMM: orDefault(r.float('fill_underlay_row_spacing_mm', null)),
    underlayMaxStitchLengthMM: orDefault(r.float('fill_underlay_max_stitch_length_mm', null)),
    underlayInsetMM: r.float('fill_underlay_inset_mm', d.underlayInsetMM),
    underlaySkipLast: r.bool('fill_underlay_skip_last', d.underlaySkipLast),
    underlayUnderpath: r.bool('underlay_underpath', d.underlayUnderpath),
    ...r.locks(),
  };
  const minJump = r.minJumpLengthMM();
  if (minJump !== undefined) p.minJumpLengthMM = minJump;
  const minStitch = r.minStitchLengthMM();
  if (minStitch !== undefined) p.minStitchLengthMM = minStitch;
  return p;
}

// ---------------------------------------------------------------------------------------------
// Validation

const { fail, finiteNum, lock, pair: finitePair } = paramValidators('fill');

/** A spacing or length: positive and finite. */
function positive(v: number, name: string): number {
  if (finiteNum(v, name) <= 0) fail(`${name} must be positive, got ${v}`);
  return v;
}

/** null, or a finite value >= 0. */
function optionalNonNegative(v: number | null, name: string): number | null {
  if (v === null) return null;
  if (finiteNum(v, name) < 0) fail(`${name} must be null or >= 0, got ${v}`);
  return v;
}

/** A pair of finite numbers, each clamped at 0. */
function pair(v: readonly [number, number], name: string): [number, number] {
  const [a, b] = finitePair(v, name);
  return [Math.max(a, 0), Math.max(b, 0)];
}

/**
 * A validated copy of `p` sharing no arrays with it, with the mm floors applied and the
 * compensation clamped at 0. Throws InvalidPlanError for anything that could produce non-finite
 * stitches or hang.
 */
export function normalizeParams(p: FillParams): FillParams {
  const gapRows = finiteNum(p.gapFillRows, 'gapFillRows');
  if (!Number.isInteger(gapRows) || gapRows < 0) {
    fail(`gapFillRows must be a whole number >= 0, got ${gapRows}`);
  }
  if (p.underlayAnglesDeg !== null && !Array.isArray(p.underlayAnglesDeg)) {
    fail('underlayAnglesDeg must be null or a list of numbers');
  }
  const out: FillParams = {
    fill: Boolean(p.fill),
    fillMethod: String(p.fillMethod),
    angleDeg: finiteNum(p.angleDeg, 'angleDeg'),
    rowSpacingMM: Math.max(positive(p.rowSpacingMM, 'rowSpacingMM'), MIN_SPACING_MM),
    endRowSpacingMM: optionalNonNegative(p.endRowSpacingMM, 'endRowSpacingMM'),
    maxStitchLengthMM: Math.max(positive(p.maxStitchLengthMM, 'maxStitchLengthMM'), MIN_SPACING_MM),
    staggers: finiteNum(p.staggers, 'staggers'),
    skipLast: Boolean(p.skipLast),
    underpath: Boolean(p.underpath),
    runningStitchLengthMM: positive(p.runningStitchLengthMM, 'runningStitchLengthMM'),
    runningStitchToleranceMM: positive(p.runningStitchToleranceMM, 'runningStitchToleranceMM'),
    gapFillRows: gapRows,
    pullCompMM: pair(p.pullCompMM, 'pullCompMM'),
    pullCompPercent: pair(p.pullCompPercent, 'pullCompPercent'),
    expandMM: finiteNum(p.expandMM, 'expandMM'),
    fillUnderlay: Boolean(p.fillUnderlay),
    underlayAnglesDeg:
      p.underlayAnglesDeg === null
        ? null
        : p.underlayAnglesDeg.map((v) => finiteNum(v, 'underlayAnglesDeg')),
    underlayRowSpacingMM: optionalNonNegative(p.underlayRowSpacingMM, 'underlayRowSpacingMM'),
    underlayMaxStitchLengthMM: optionalNonNegative(
      p.underlayMaxStitchLengthMM,
      'underlayMaxStitchLengthMM',
    ),
    underlayInsetMM: finiteNum(p.underlayInsetMM, 'underlayInsetMM'),
    underlaySkipLast: Boolean(p.underlaySkipLast),
    underlayUnderpath: Boolean(p.underlayUnderpath),
    lockStart: lock(p.lockStart, 'lockStart'),
    lockEnd: lock(p.lockEnd, 'lockEnd'),
    forceLock: Boolean(p.forceLock),
  };
  if (p.minJumpLengthMM !== undefined) {
    out.minJumpLengthMM = finiteNum(p.minJumpLengthMM, 'minJumpLengthMM');
  }
  if (p.minStitchLengthMM !== undefined) {
    out.minStitchLengthMM = finiteNum(p.minStitchLengthMM, 'minStitchLengthMM');
  }
  return out;
}

export function checkPoint(q: Pt, what: string): void {
  // an untyped caller's missing point is InvalidPlanError too, not a TypeError (#34)
  if (typeof q !== 'object' || q === null) fail(`missing ${what}`);
  if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) fail(`non-finite ${what}`);
}

export function checkRings(rings: readonly Pt[][], what: string): void {
  if (!Array.isArray(rings)) fail(`${what} must be a list of rings`);
  for (const ring of rings) {
    if (!Array.isArray(ring)) fail(`${what} must be a list of rings`);
    for (const q of ring) checkPoint(q, `coordinate in ${what}`);
  }
}

/** The fill's params in upstream's px and radians. */
export interface PxParams {
  angle: number;
  rowSpacing: number;
  endRowSpacing: number | null;
  maxStitchLength: number;
  runningStitchLength: number;
  runningStitchTolerance: number;
  pullCompPx: [number, number];
  pullCompPercent: [number, number];
  expand: number;
  underlayAngles: number[];
  underlayRowSpacing: number;
  underlayMaxStitchLength: number;
  underlayInset: number;
}

/** get_float_param's mm → px (`value * PIXELS_PER_MM`, Ruling R9) with the floors in px. */
export function toPx(p: FillParams): PxParams {
  const px = (mm: number): number => mm * PIXELS_PER_MM;
  const angle = radians(p.angleDeg);
  const rowSpacing = Math.max(px(p.rowSpacingMM), MIN_SPACING_MM * PIXELS_PER_MM);
  const maxStitchLength = Math.max(px(p.maxStitchLengthMM), MIN_SPACING_MM * PIXELS_PER_MM);
  return {
    angle,
    rowSpacing,
    endRowSpacing: p.endRowSpacingMM ? px(p.endRowSpacingMM) : null,
    maxStitchLength,
    runningStitchLength: Math.max(px(p.runningStitchLengthMM), RUNNING_FLOOR_PX),
    runningStitchTolerance: Math.max(px(p.runningStitchToleranceMM), RUNNING_FLOOR_PX),
    pullCompPx: [px(p.pullCompMM[0]), px(p.pullCompMM[1])],
    // FS:1215: tatami gets the percentage / 100
    pullCompPercent: [p.pullCompPercent[0] / 100, p.pullCompPercent[1] / 100],
    expand: px(p.expandMM),
    // FS:696: the default is [angle + pi / 2]
    underlayAngles:
      p.underlayAnglesDeg === null ? [angle + Math.PI / 2.0] : p.underlayAnglesDeg.map(radians),
    // FS:722, FS:732: `or`, so 0 or None means the default, with no floor
    underlayRowSpacing: p.underlayRowSpacingMM ? px(p.underlayRowSpacingMM) : rowSpacing * 3,
    underlayMaxStitchLength: p.underlayMaxStitchLengthMM
      ? px(p.underlayMaxStitchLengthMM)
      : maxStitchLength,
    underlayInset: px(p.underlayInsetMM),
  };
}

/** FS:1171-1185: the underlay's tatami_fill arguments (no ending point, gap fill or compensation). */
export function underlayArgs(
  p: FillParams,
  px: PxParams,
  angle: number,
  start: Pt | undefined,
): TatamiArgs {
  const args: TatamiArgs = {
    angle,
    rowSpacing: px.underlayRowSpacing,
    // FS:1177: the underlay row spacing is passed as end_row_spacing too
    endRowSpacing: px.underlayRowSpacing,
    maxStitchLength: px.underlayMaxStitchLength,
    runningStitchLength: px.runningStitchLength,
    runningStitchTolerance: px.runningStitchTolerance,
    staggers: p.staggers,
    skipLast: p.underlaySkipLast,
    underpath: p.underlayUnderpath,
    gapFillRows: 0,
    pullCompPx: [0, 0],
    pullCompPercent: [0, 0],
  };
  if (start) args.start = start;
  return args;
}

/** FS:1197-1218: the top layer's tatami_fill arguments. */
export function topArgs(
  p: FillParams,
  px: PxParams,
  start: Pt | undefined,
  end: Pt | undefined,
): TatamiArgs {
  const args: TatamiArgs = {
    angle: px.angle,
    rowSpacing: px.rowSpacing,
    endRowSpacing: px.endRowSpacing,
    maxStitchLength: px.maxStitchLength,
    runningStitchLength: px.runningStitchLength,
    runningStitchTolerance: px.runningStitchTolerance,
    staggers: p.staggers,
    skipLast: p.skipLast,
    underpath: p.underpath,
    gapFillRows: p.gapFillRows,
    pullCompPx: px.pullCompPx,
    pullCompPercent: px.pullCompPercent,
  };
  if (start) args.start = start;
  if (end) args.end = end;
  return args;
}
