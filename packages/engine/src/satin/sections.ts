// Ported from Ink/Stitch v3.3.0 lib/elements/satin_column.py (GPL-3)
//
// Push compensation (SC:677-708) and the rail/rung sectioning (`flattened_sections`, SC:859-896).

import { InvalidPlanError } from '../errors';
import { dist, type Pt } from '../geometry/point';
import {
  cutMultiple,
  intersectionPoints,
  nearestPoints,
  polylineLength,
  project,
  substring,
  type Polyline,
} from '../geometry/polyline';
import { PX } from './types';

/**
 * Extend the first segment (or, with `atEnd`, the last) of `line` by `-value` (upstream
 * `_extend_line`, SC:692-708: a negative value lengthens).
 *
 * deviation: a zero-length end segment cannot be scaled (upstream divides by zero at SC:701), so
 * the line is returned unchanged.
 */
export function extendLine(line: Polyline, value: number, atEnd = false): Polyline {
  if (!Number.isFinite(value)) throw new InvalidPlanError('extension must be finite');
  if (line.length < 2) return line;
  const pts = atEnd ? [...line].reverse() : [...line];
  const a = pts[0]!;
  const b = pts[1]!;
  const len = dist(a, b);
  if (len === 0) return line;
  const factor = (len - value) / len;
  // scale the segment about its second point; the first point moves out along the segment
  const first: Pt = { x: b.x + (a.x - b.x) * factor, y: b.y + (a.y - b.y) * factor };
  const out = [first, ...pts];
  return atEnd ? out.reverse() : out;
}

/**
 * Push compensation on one rail (SC:677-690): positive values shorten the start/end, negative
 * values extend them along the end segments.
 */
export function applyPushComp(rail: Polyline, startMM: number, endMM: number): Polyline {
  if (!Number.isFinite(startMM) || !Number.isFinite(endMM)) {
    throw new InvalidPlanError('push compensation must be finite');
  }
  let line = rail;
  let start = startMM;
  let end = endMM;
  if (start < 0) {
    line = extendLine(line, start);
    start = 0;
  }
  if (end < 0) {
    line = extendLine(line, end, true);
    end = 0;
  }
  if (!start && !end) return line;
  // upstream quirk: a zero end is nudged to 1e-8 px so substring(line, start, -end) counts from
  // the end (#20: in mm, as the plan's n * PX rule says)
  if (end === 0) end = 1e-8 * PX;
  // SC:688: the guard is 0.5 px
  if (start + end >= polylineLength(line) - 0.5 * PX) return line;
  return substring(line, start, -end);
}

/**
 * Cut the (push-compensated) rails at the rungs and return the sections as pairs (R§1).
 * Rungs that cross the rails more than twice are skipped.
 */
export function flattenedSections(
  rails: readonly [Polyline, Polyline],
  rungs: readonly Polyline[],
  pushCompMM: readonly [number, number],
): [Polyline, Polyline][] {
  const comped = rails.map((r) => applyPushComp(r, pushCompMM[0], pushCompMM[1]));
  const cutPoints: [number[], number[]] = [[], []];
  for (const rung of rungs) {
    // shapely intersection with the multi-line of both rails: unique crossing points
    const hits: Pt[] = [];
    for (const rail of comped) {
      for (const q of intersectionPoints(rung, rail)) {
        if (!hits.some((h) => dist(h, q) <= 1e-9)) hits.push(q);
      }
    }
    // deviation: a collinear rung/rail overlap adds its end points to `hits`, so a rung that
    // overlaps one rail and crosses the other (3 points) is skipped here; upstream's intersection
    // is then a GeometryCollection, not a MultiPoint, so SC:868 keeps that rung
    if (hits.length > 2) continue;
    comped.forEach((rail, i) => {
      const onRail = nearestPoints(rung, rail)[1];
      cutPoints[i]!.push(project(rail, onRail));
    });
  }
  const pieces = comped.map((rail, i) => cutMultiple(rail, cutPoints[i]!));
  // upstream quirk: cutMultiple can leave a null in the middle, so pairing is by index and any
  // pair with a null side is dropped (zip truncates to the shorter list, but both are equal here)
  const n = Math.min(pieces[0]!.length, pieces[1]!.length);
  const out: [Polyline, Polyline][] = [];
  for (let i = 0; i < n; i++) {
    const a = pieces[0]![i];
    const b = pieces[1]![i];
    if (a && b) out.push([a, b]);
  }
  return out;
}
