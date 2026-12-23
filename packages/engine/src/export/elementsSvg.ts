// Engine elements as Ink/Stitch paths (Stage 6b, spec §6.6): each element becomes one <path>
// carrying the inkstitch:* attributes that read back, through the engine's own attribute parsers
// (satinParamsFromAttributes, fillParamsFromAttributes, strokeParamsFromAttributes), as the params
// the engine stitched it with. Attribute names are Ink/Stitch v3.3.0's, as those parsers read them.
// Original code.
//
// - satin: one path holding its subpaths as given (rails, then rungs), `satin_column="True"`.
// - fill: one path of its rings (each a closed subpath); Ink/Stitch takes the largest ring as the
//   shell and the rest as holes, as stitchFill does, so the fill rule is only for display.
// - stroke: one path of its polylines (open subpaths), a running stitch, or a manual stitch for
//   `method: 'manual'`.
// - `stopAfter` and `trimAfter` become `stop_after` and `trim_after`.
//
// Coordinates are written as given, rounded to 1e-4 (`fmt`); the caller places the elements in the
// document's frame. Params are written at full precision, so they read back exactly.
//
// Left out, with no Ink/Stitch attribute to carry them:
// - a fill's `gridOriginMM` (Ink/Stitch lays every fill's rows on the document's grid);
// - a satin's `startCommandPoint` / `endCommandPoint` (Ink/Stitch keeps commands as symbols joined
//   by connectors, not attributes). The engine sets them at the rails' two ends (outline/emit.ts),
//   so the path says `start_at_nearest_point` / `end_at_nearest_point` False instead, which starts
//   and ends the satin at the rails' ends as the commands do;
// - an empty `shortStitchInset` (the parser reads a missing value as [15]): written as 0.
import type { RGB } from '../plan/types';
import type { SatinParams } from '../satin/types';
import type { FillParams } from '../fill/types';
import type { EngineElement } from '../elements/sequence';
import type { StrokeParams } from '../elements/stroke';
import type { LockSpec } from '../stitchPlan/types';
import type { Pt } from '../geometry/point';
import type { Subpath } from '../geometry/svgPath';
import { pathData } from './pathBuilder';
import { hex, inkBool, xmlEscape } from './inkstitchSvg';

/** Where elementsToPaths writes: ids for the paths and the paths, in stitch order. */
export interface SvgSink {
  /** A document-unique id for the next path. */
  id(): string;
  /** One `<path/>` element, stitched in `color`. */
  add(color: RGB, xml: string): void;
}

type Attrs = Record<string, string>;

/** Full precision, so the attribute parsers read the same number back. */
const num = (n: number): string => String(Object.is(n, -0) ? 0 : n);
const bool = inkBool;
/** Both values, at full precision (the 6a export rounds and writes an equal pair once). */
const pair = (p: readonly [number, number]): string => `${num(p[0])} ${num(p[1])}`;
const list = (v: readonly number[]): string => v.map(num).join(' ');

/** lock_start/lock_end, their scales, ties and force_lock_stitches (the AttributeReader's locks). */
function lockAttrs(p: {
  lockStart: LockSpec | null;
  lockEnd: LockSpec | null;
  forceLock: boolean;
}): Attrs {
  const a: Attrs = {};
  // ties: 0 both, 1 before, 2 after, 3 neither
  a.ties = String(p.lockStart ? (p.lockEnd ? 0 : 1) : p.lockEnd ? 2 : 3);
  for (const [pos, l] of [
    ['start', p.lockStart],
    ['end', p.lockEnd],
  ] as const) {
    if (!l) continue;
    a[`lock_${pos}`] = l.type;
    a[`lock_${pos}_scale_percent`] = num(l.scalePercent);
    a[`lock_${pos}_scale_mm`] = num(l.scaleMM);
  }
  if (p.forceLock) a.force_lock_stitches = bool(true);
  return a;
}

function perElementLengths(p: { minJumpLengthMM?: number; minStitchLengthMM?: number }): Attrs {
  const a: Attrs = {};
  if (p.minJumpLengthMM !== undefined) a.min_jump_stitch_length_mm = num(p.minJumpLengthMM);
  if (p.minStitchLengthMM !== undefined) a.min_stitch_length_mm = num(p.minStitchLengthMM);
  return a;
}

/** SatinParams as the attributes `satinParamsFromAttributes` reads. */
export function satinAttributes(p: SatinParams): Attrs {
  const a: Attrs = {
    satin_column: bool(true),
    satin_method: p.satinMethod,
    zigzag_spacing_mm: num(p.zigzagSpacingMM),
    pull_compensation_mm: pair(p.pullCompMM),
    pull_compensation_percent: pair(p.pullCompPercent),
    push_compensation_mm: pair(p.pushCompMM),
    short_stitch_inset: p.shortStitchInset.length ? list(p.shortStitchInset) : '0',
    short_stitch_distance_mm: num(p.shortStitchDistanceMM),
    split_method: p.splitMethod,
    split_staggers: num(p.splitStaggers),
    reverse_rails: p.reverseRails,
    swap_satin_rails: bool(p.swapRails),
    running_stitch_length_mm: num(p.runningStitchLengthMM),
    running_stitch_tolerance_mm: num(p.runningStitchToleranceMM),
    running_stitch_position: num(p.runningStitchPosition),
    start_at_nearest_point: bool(p.startAtNearestPoint),
    end_at_nearest_point: bool(p.endAtNearestPoint),
    contour_underlay: bool(p.contourUnderlay),
    contour_underlay_stitch_length_mm: num(p.contourStitchLengthMM),
    contour_underlay_stitch_tolerance_mm: num(p.contourStitchToleranceMM),
    contour_underlay_inset_mm: pair(p.contourInsetMM),
    contour_underlay_inset_percent: pair(p.contourInsetPercent),
    center_walk_underlay: bool(p.centerWalk),
    center_walk_underlay_stitch_length_mm: num(p.centerWalkStitchLengthMM),
    center_walk_underlay_repeats: num(p.centerWalkRepeats),
    center_walk_underlay_position: num(p.centerWalkPosition),
    zigzag_underlay: bool(p.zigzagUnderlay),
    zigzag_underlay_spacing_mm: num(p.zigzagUnderlaySpacingMM),
    ...lockAttrs(p),
    ...perElementLengths(p),
  };
  if (p.maxStitchLengthMM !== null) a.max_stitch_length_mm = num(p.maxStitchLengthMM);
  if (p.zigzagUnderlayInsetMM !== null) a.zigzag_underlay_inset_mm = pair(p.zigzagUnderlayInsetMM);
  if (p.zigzagUnderlayInsetPercent !== null)
    a.zigzag_underlay_inset_percent = pair(p.zigzagUnderlayInsetPercent);
  if (p.zigzagUnderlayMaxStitchLengthMM !== null)
    a.zigzag_underlay_max_stitch_length_mm = num(p.zigzagUnderlayMaxStitchLengthMM);
  return a;
}

/** FillParams as the attributes `fillParamsFromAttributes` reads. */
export function fillAttributes(p: FillParams): Attrs {
  const a: Attrs = {
    fill_method: p.fillMethod,
    angle: num(p.angleDeg),
    row_spacing_mm: num(p.rowSpacingMM),
    max_stitch_length_mm: num(p.maxStitchLengthMM),
    staggers: num(p.staggers),
    skip_last: bool(p.skipLast),
    underpath: bool(p.underpath),
    running_stitch_length_mm: num(p.runningStitchLengthMM),
    running_stitch_tolerance_mm: num(p.runningStitchToleranceMM),
    gap_fill_rows: num(p.gapFillRows),
    pull_compensation_mm: pair(p.pullCompMM),
    pull_compensation_percent: pair(p.pullCompPercent),
    expand_mm: num(p.expandMM),
    fill_underlay: bool(p.fillUnderlay),
    fill_underlay_inset_mm: num(p.underlayInsetMM),
    fill_underlay_skip_last: bool(p.underlaySkipLast),
    underlay_underpath: bool(p.underlayUnderpath),
    ...lockAttrs(p),
    ...perElementLengths(p),
  };
  if (!p.fill) a.fill = bool(false);
  if (p.endRowSpacingMM !== null) a.end_row_spacing_mm = num(p.endRowSpacingMM);
  if (p.underlayAnglesDeg !== null) a.fill_underlay_angle = list(p.underlayAnglesDeg);
  if (p.underlayRowSpacingMM !== null) a.fill_underlay_row_spacing_mm = num(p.underlayRowSpacingMM);
  if (p.underlayMaxStitchLengthMM !== null)
    a.fill_underlay_max_stitch_length_mm = num(p.underlayMaxStitchLengthMM);
  return a;
}

/** StrokeParams as the attributes `strokeParamsFromAttributes` reads. */
export function strokeAttributes(p: StrokeParams): Attrs {
  return {
    stroke_method: p.method === 'manual' ? 'manual_stitch' : 'running_stitch',
    running_stitch_length_mm: list(p.stitchLengthMM),
    running_stitch_tolerance_mm: num(p.toleranceMM),
    repeats: num(p.repeats),
    bean_stitch_repeats: list(p.beanRepeats),
    ...lockAttrs(p),
    ...perElementLengths(p),
  };
}

const attrXml = (a: Attrs): string =>
  Object.entries(a)
    .map(([k, v]) => ` inkstitch:${k}="${xmlEscape(v)}"`)
    .join('');

const polySubpath = (pts: readonly Pt[], closed: boolean): Subpath => ({
  start: pts[0]!,
  segments: pts.slice(1).map((to) => ({ kind: 'line' as const, to })),
  closed,
});

/** Each element as one Ink/Stitch path, in order, into `sink`. */
export function elementsToPaths(es: readonly EngineElement[], sink: SvgSink): void {
  for (const e of es) {
    const c = hex(e.color.rgb);
    let d: string;
    let style: string;
    let a: Attrs;
    if (e.kind === 'satin') {
      d = pathData(e.subpaths);
      style = `fill:none;stroke:${c};stroke-width:0.3`;
      a = satinAttributes(e.params);
      // the command points are at the rails' ends: start and end there (see the header)
      if (e.startCommandPoint) a.start_at_nearest_point = bool(false);
      if (e.endCommandPoint) a.end_at_nearest_point = bool(false);
    } else if (e.kind === 'fill') {
      d = pathData(e.rings.filter((r) => r.length > 0).map((r) => polySubpath(r, true)));
      style = `fill:${c};fill-rule:evenodd;stroke:none`;
      a = fillAttributes(e.params);
    } else {
      d = pathData(e.polylines.filter((l) => l.length > 0).map((l) => polySubpath(l, false)));
      style = `fill:none;stroke:${c};stroke-width:0.3`;
      a = strokeAttributes(e.params);
    }
    if (e.trimAfter) a.trim_after = bool(true);
    if (e.stopAfter) a.stop_after = bool(true);
    sink.add(
      e.color.rgb,
      `<path id="${xmlEscape(sink.id())}" d="${d}" style="${style}"${attrXml(a)} />`,
    );
  }
}
