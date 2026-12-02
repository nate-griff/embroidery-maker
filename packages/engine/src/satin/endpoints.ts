// Ported from Ink/Stitch v3.3.0 lib/elements/satin_column.py (GPL-3): compensated_shape (SC:630),
// find_cut_points (SC:1029), offset_center_line (SC:1194, computed by the caller),
// _connect_stitch_group_with_point (SC:1349), do_end_path (SC:1379),
// _split_linestring_at_end_point (SC:1592), _split_top_layer (SC:1606), start_point (SC:1946),
// end_point (SC:1959) and _sort_stitch_groups (SC:1987); with next_stitch from
// lib/elements/element.py (EL:784).
//
// The start/end point plumbing of R§4.4. The underlays take a splitter built from
// `splitLinestringAtEndPoint`, and `satinStitches` (underlay.ts) assembles the layers as
// to_stitch_groups does (SC:1996). Stitch tags are not kept.

import { dist, type Pt } from '../geometry/point';
import {
  interpolate,
  nearestPoints,
  polylineLength,
  project,
  reversePolyline,
  snapToGrid,
  substring,
  type Polyline,
} from '../geometry/polyline';
import { connectAndAdd } from './connect';
import { plotPointsOnRails } from './plot';
import { centerWalkIsOdd } from './topLayer';
import { PX, type SatinParams } from './types';

type Sections = readonly (readonly [Polyline, Polyline])[];

/** Cuts a line in two at the end point: [start .. split, split .. end]. */
export type Splitter = (line: Polyline) => [Pt[], Pt[]];

/**
 * Upstream's min_jump_stitch_len falls back to the document's `collapse_len_mm` metadata
 * (SC:852-856), which defaults to 3 mm (utils/settings.py). The satin cannot read the document.
 */
export const DEFAULT_MIN_JUMP_MM = 3;

/** The geometry start and end points are measured against, built once per satin. */
export interface EndpointGeometry {
  /** plot_points_on_rails(zigzag_spacing) flattened, rail 0 then rail 1 per pair (SC:1046). */
  readonly ladder: readonly Pt[];
  /** offset_center_line (SC:1194): the centre line at running_stitch_position. */
  readonly centerLine: Polyline;
  /** compensated_shape (SC:630): both pull-compensated rails. */
  readonly compensated: readonly [Polyline, Polyline];
  readonly centerWalkOdd: boolean;
  readonly runLenMM: number;
}

/** compensated_shape (SC:630): the rails as the top layer plots them, with pull compensation. */
export function compensatedShape(sections: Sections, p: SatinParams): [Pt[], Pt[]] {
  const pairs = plotPointsOnRails(sections, p.zigzagSpacingMM, p.pullCompMM, [
    p.pullCompPercent[0] / 100,
    p.pullCompPercent[1] / 100,
  ]);
  // a single pair is doubled so each rail is a line
  if (pairs.length === 1) pairs.push(pairs[0]!);
  return [pairs.map((q) => q[0]), pairs.map((q) => q[1])];
}

/**
 * The geometry for start/end points. `sections` must plot at least one pair; `centerLine` is
 * `centerLine(sections, runningStitchPosition, runningStitchLengthMM, p)` (offset_center_line).
 */
export function endpointGeometry(
  sections: Sections,
  p: SatinParams,
  centerLine: Polyline,
): EndpointGeometry {
  return {
    ladder: plotPointsOnRails(sections, p.zigzagSpacingMM).flatMap((q) => [q[0], q[1]]),
    centerLine,
    compensated: compensatedShape(sections, p),
    centerWalkOdd: centerWalkIsOdd(p),
    runLenMM: p.runningStitchLengthMM,
  };
}

/** The point of `shape` (several lines) nearest to `q`; the first line wins on ties. */
function nearestOnShape(shape: readonly Polyline[], q: Pt): Pt {
  let best: Pt | null = null;
  let bestD = Infinity;
  for (const line of shape) {
    const pt = interpolate(line, project(line, q));
    const d = dist(pt, q);
    if (d < bestD) {
      bestD = d;
      best = pt;
    }
  }
  return best ?? { ...q };
}

/**
 * The pair of ladder points nearest to `q`, as find_cut_points (SC:1029) does for a point: the
 * nearest ladder point (first on ties) and its partner on the other rail, rail 0 first.
 */
export function findCutPoints(ladder: readonly Pt[], q: Pt): [Pt, Pt] {
  let index = 0;
  let bestD = Infinity;
  ladder.forEach((pt, i) => {
    const d = dist(q, pt);
    if (d < bestD) {
      bestD = d;
      index = i;
    }
  });
  return index % 2 === 0
    ? [ladder[index]!, ladder[index + 1]!]
    : [ladder[index - 1]!, ladder[index]!];
}

/**
 * next_stitch (EL:784) for a next element that has a first stitch: the point of this satin's
 * rails (its `shape`, SC:622) nearest to the next element's approximate first stitch.
 */
export function nextStitch(rails: readonly [Polyline, Polyline], approx: Pt): Pt {
  return nearestOnShape(rails, approx);
}

/**
 * start_point (SC:1946): the point of the centre line nearest to the previous element's last
 * stitch. When that would be a jump (over the min jump length) but the outline is within it, the
 * nearest point of the compensated outline instead.
 */
export function startPoint(geo: EndpointGeometry, last: Pt, p: SatinParams): Pt {
  // upstream quirk: `if self.min_jump_stitch_length:` (SC:853), so 0 also falls back to the default
  const minJump = p.minJumpLengthMM || DEFAULT_MIN_JUMP_MM;
  const onCenter = interpolate(geo.centerLine, project(geo.centerLine, last));
  const onOutline = nearestOnShape(geo.compensated, last);
  if (dist(last, onCenter) > minJump && dist(onOutline, last) < minJump) return onOutline;
  return onCenter;
}

/** The point of the compensated outline nearest to `next` (end_point's nearest-point end, SC:1959). */
export function nearestOutlinePoint(geo: EndpointGeometry, next: Pt): Pt {
  return nearestOnShape(geo.compensated, next);
}

/**
 * end_point (SC:1959-1967): `candidate` (the ending_point command point, or the nearest outline
 * point) unless it is within 5 px of the centre line's end, where no end point is needed (null).
 */
export function endPoint(geo: EndpointGeometry, candidate: Pt): Pt | null {
  // SC:1967: `< 5` px
  const lineEnd = geo.centerLine[geo.centerLine.length - 1]!;
  return dist(lineEnd, candidate) < 5 * PX ? null : { ...candidate };
}

/**
 * shapely.ops.substring between two arc lengths in 0..length, which reverses the slice when
 * `start > end` (polyline `substring` returns a single point there).
 */
function shapelySubstring(line: Polyline, start: number, end: number): Pt[] {
  return start > end ? reversePolyline(substring(line, end, start)) : substring(line, start, end);
}

/**
 * _split_linestring_at_end_point (SC:1592): cut `line` where it comes nearest to the ladder rung at
 * the end point. A part that shrinks to nothing is a single point, as shapely's substring gives.
 */
export function splitLinestringAtEndPoint(
  geo: EndpointGeometry,
  line: Polyline,
  end: Pt,
): [Pt[], Pt[]] {
  // SC:1593: set_precision(.., 0.00001) px; a rung whose ends snap together is empty
  const splitLine = snapToGrid(findCutPoints(geo.ladder, end), 1e-5 * PX);
  if (splitLine.length < 2) {
    const start = line[0]!;
    // SC:1596: `< 0.1` px
    if (dist(start, end) < 0.1 * PX) return [[{ ...start }], line.map((q) => ({ ...q }))];
    return [line.map((q) => ({ ...q })), [{ ...line[line.length - 1]! }]];
  }
  const splitPoint = nearestPoints(line, splitLine)[0];
  const at = project(line, splitPoint);
  return [substring(line, 0, at), substring(line, at, polylineLength(line))];
}

/**
 * _split_top_layer (SC:1606): the top layer up to the end point, then from the far end back to
 * it.
 */
export function splitTopLayer(geo: EndpointGeometry, top: Polyline, end: Pt): [Pt[], Pt[]] {
  const [start, rest] = splitLinestringAtEndPoint(geo, top, end);
  return [start, rest.reverse()];
}

/**
 * _connect_stitch_group_with_point (SC:1349): `start`, then a runner along the centre line from
 * the rung at `end` (or at `start` when there is no end point) to the rung at `first`'s first
 * stitch; with an end point and an even centre walk, to the centre line's end instead.
 */
export function connectStitchGroupWithPoint(
  geo: EndpointGeometry,
  first: readonly Pt[],
  start: Pt,
  end: Pt | null,
): Pt[] {
  const connector = geo.centerLine;
  const alongConnector = (q: Pt): number =>
    project(connector, nearestPoints(findCutPoints(geo.ladder, q), connector)[1]);

  const from = alongConnector(end ?? start);
  let to: number;
  if (end && !geo.centerWalkOdd) {
    to = polylineLength(connector);
  } else {
    // deviation: upstream raises IndexError for a group with no stitches; the runner then stops
    // where it starts
    const firstStitch = first[0];
    to = firstStitch ? alongConnector(firstStitch) : from;
  }
  const path = shapelySubstring(connector, from, to);
  return connectAndAdd([{ ...start }], path, geo.runLenMM);
}

/**
 * _sort_stitch_groups (SC:1987): the even groups (each layer up to the end point), a centre-line
 * runner to the far end, then the odd groups (each layer from the far end back).
 */
export function sortStitchGroups(geo: EndpointGeometry, groups: Pt[][], end: Pt): Pt[][] {
  const even = groups.filter((_, i) => i % 2 === 0);
  const odd = groups.filter((_, i) => i % 2 === 1);
  const lastEven = even[even.length - 1] ?? [];
  // deviation: upstream raises IndexError when the last even group is empty; start at the end point
  const from = lastEven[lastEven.length - 1] ?? end;
  return [...even, connectStitchGroupWithPoint(geo, groups[1] ?? [], from, end), ...odd];
}

/** do_end_path (SC:1379): the end point itself. */
export function doEndPath(end: Pt): Pt[] {
  return [{ ...end }];
}
