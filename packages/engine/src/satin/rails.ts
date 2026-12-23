// Ported from Ink/Stitch v3.3.0 lib/elements/satin_column.py (GPL-3): `rails` (SC:660),
// `line_string_rails` (SC:710), `_get_rails_to_reverse` (SC:338), `rungs` (SC:735),
// `_synthesize_rungs` (SC:750), `rail_indices` (SC:791) and `validation_warnings` (SC:898).
//
// Pure TS: shapely operations are replaced by the polyline toolkit. Stroke-satin (a single
// subpath, upstream `convert_path_to_satin`) is not ported and reports `not-stitchable`.

import { dist, type Pt } from '../geometry/point';
import { flattenSubpath } from '../geometry/flatten';
import {
  interpolate,
  interpolateNormalized,
  intersectionPoints,
  intersects,
  polylineLength,
  reversePolyline,
  scaleAboutBBoxCentre,
  snapToGrid,
  type Polyline,
} from '../geometry/polyline';
import type { Subpath } from '../geometry/svgPath';
import { PX, SATIN_FLATTEN_TOL_MM, type SatinDiagnostic, type SatinParams } from './types';

export interface SatinClassification {
  rails: [Polyline, Polyline] | null;
  rungs: Polyline[];
  diagnostics: SatinDiagnostic[];
}

function notStitchable(point?: Pt): SatinClassification {
  return {
    rails: null,
    rungs: [],
    diagnostics: [point ? { code: 'not-stitchable', point } : { code: 'not-stitchable' }],
  };
}

/** SC:791 `rail_indices`: which of the (>1 point) paths are the rails. */
function railIndices(paths: readonly Polyline[]): number[] {
  const n = paths.length;
  if (n <= 2) return paths.map((_, i) => i);

  const lengths = paths.map((p) => polylineLength(p));
  const counts = paths.map((a, i) => {
    let c = 0;
    for (let j = 0; j < n; j++) if (i !== j && intersects(a, paths[j]!)) c++;
    return c;
  });

  // SC:828 `length > 0.1` (px)
  const minRail = 0.1 * PX;
  const possible: number[] = [];
  for (let i = 0; i < n; i++) {
    const hit = n === 3 ? counts[i] === 1 : counts[i]! > 2;
    if (hit && lengths[i]! > minRail) possible.push(i);
  }
  if (possible.length === 2) return possible;

  // hash-symbol (#) fallback: the two longest. Array.sort is stable, as Python's sorted is.
  return paths
    .map((_, i) => i)
    .sort((a, b) => lengths[b]! - lengths[a]!)
    .slice(0, 2);
}

/** SC:338 `_get_rails_to_reverse`; `rails` are the (swapped, unsnapped) rails. */
function railsToReverse(
  mode: SatinParams['reverseRails'],
  rails: readonly Polyline[],
): [boolean, boolean] {
  if (mode === 'first') return [true, false];
  if (mode === 'second') return [false, true];
  if (mode === 'both') return [true, true];
  if (mode === 'automatic' && rails.length === 2) {
    const [a, b] = rails as [Polyline, Polyline];
    let same = 0;
    let rev = 0;
    for (let i = 0; i < 10; i++) {
      const d = i / 10;
      const p0 = interpolateNormalized(a, d);
      same += dist(p0, interpolateNormalized(b, d));
      rev += dist(p0, interpolateNormalized(b, 1 - d));
    }
    // reverse the second rail
    if (same > rev) return [false, true];
  }
  return [false, false];
}

/** The node (segment end) points of a subpath: upstream `Path.end_points` after `break_apart`. */
function nodePoints(sp: Subpath): Pt[] {
  const out: Pt[] = [{ x: sp.start.x, y: sp.start.y }];
  for (const seg of sp.segments) out.push({ x: seg.to.x, y: seg.to.y });
  const last = out[out.length - 1]!;
  if (sp.closed && (last.x !== sp.start.x || last.y !== sp.start.y)) {
    out.push({ x: sp.start.x, y: sp.start.y });
  }
  return out;
}

/** SC:750 `_synthesize_rungs`: rungs from the rail nodes of a 2-subpath (old-style) satin. */
function synthesizeRungs(
  nodeLists: readonly Pt[][],
  reverse: readonly [boolean, boolean],
): Polyline[] {
  const rails = nodeLists.filter((nodes) => nodes.length > 1);
  if (rails.length !== 2) return [];
  const equalLength = rails[0]!.length === rails[1]!.length;

  const ends: Pt[][] = [];
  rails.forEach((nodes, i) => {
    let points = reverse[i] ? reversePolyline(nodes) : nodes;
    if (points.length > 2 || !equalLength) {
      // Don't bother putting rungs at the start and end.
      points = points.slice(1, -1);
    } else {
      // But do include one near the start if we wouldn't add one otherwise.
      // SC:773: absolute 0.2 px
      points = [interpolate(points, 0.2 * PX)];
    }
    ends.push(points);
  });

  const rungs: Polyline[] = [];
  const count = Math.min(ends[0]!.length, ends[1]!.length);
  for (let k = 0; k < count; k++) {
    // SC:780: scale 1.1 about the bbox centre so the rung surely intersects
    rungs.push(scaleAboutBBoxCentre([ends[0]![k]!, ends[1]![k]!], 1.1));
  }
  return rungs;
}

export function classifySatin(
  subpaths: readonly Subpath[],
  params: Pick<SatinParams, 'reverseRails' | 'swapRails'>,
): SatinClassification {
  // SC:647-657 filtered_subpaths: flatten, drop subpaths of <= 1 point
  const kept: { sp: Subpath; flat: Pt[] }[] = [];
  for (const sp of subpaths) {
    const flat = flattenSubpath(sp, SATIN_FLATTEN_TOL_MM);
    if (flat.length > 1) kept.push({ sp, flat });
  }
  // Upstream converts a single subpath with stroke-to-satin; that is not ported.
  if (kept.length <= 1) return notStitchable(kept[0]?.flat[0] ?? subpaths[0]?.start);

  const flats = kept.map((k) => k.flat);
  const indices = railIndices(flats);
  const isRail = (i: number): boolean => indices.includes(i);

  // `rails` (SC:660): rails in original order; swap only when exactly two
  let rails = kept.filter((_, i) => isRail(i));
  if (rails.length === 2 && params.swapRails) rails = [rails[1]!, rails[0]!];
  const railFlats = rails.map((r) => r.flat);

  // line_string_rails (SC:710): snap, then reverse.
  // deviation: snapToGrid's 1e-5 grid is in mm here; upstream's set_precision(1e-5) is in px
  const reverse = railsToReverse(params.reverseRails, railFlats);
  const snapped = railFlats.map((r) => snapToGrid(r));
  // a rail that collapses to a point is an empty rail upstream: no rails at all
  if (snapped.length !== 2 || snapped.some((r) => r.length < 2)) return notStitchable();
  const finalRails: [Polyline, Polyline] = [
    reverse[0] ? reversePolyline(snapped[0]!) : snapped[0]!,
    reverse[1] ? reversePolyline(snapped[1]!) : snapped[1]!,
  ];

  // rungs (SC:735)
  let rungs: Polyline[];
  if (kept.length === 2) {
    // upstream quirk: _synthesize_rungs reads the nodes in the original (unswapped) subpath
    // order but applies the reverse flags computed for the swapped rails
    rungs = synthesizeRungs(
      kept.map((k) => nodePoints(k.sp)),
      reverse,
    );
  } else {
    rungs = kept.filter((_, i) => !isRail(i)).map((k) => k.flat);
  }

  const diagnostics: SatinDiagnostic[] = [];
  if (subpaths.some((sp) => sp.closed)) {
    diagnostics.push({ code: 'closed-path', point: { ...finalRails[0][0]! } });
  }
  const mid = (p: Polyline): Pt => interpolateNormalized(p, 0.5);
  // upstream quirk: four subpaths (two rails, two rungs) always warn two-rungs, and the elif
  // skips the dangling and too-many-intersections checks for them (SC:907-908)
  if (kept.length === 4) {
    diagnostics.push({ code: 'two-rungs', point: mid(finalRails[0]) });
  } else if (kept.length === 2) {
    // deviation: the warning point is rail 2's midpoint; upstream uses shapely's
    // representative_point of that rail, which is some point on it, not necessarily the middle
    diagnostics.push({ code: 'no-rung', point: mid(finalRails[1]) });
    if (railFlats[0]!.length !== railFlats[1]!.length) {
      diagnostics.push({ code: 'unequal-points', point: mid(finalRails[0]) });
    }
  } else {
    // upstream quirk: the check runs once per rung and rail, so a rung that misses both rails
    // warns dangling-rung twice (SC:914-918)
    for (const rung of rungs) {
      for (const rail of finalRails) {
        const hits = intersectionPoints(rung, rail);
        if (hits.length === 0) diagnostics.push({ code: 'dangling-rung', point: mid(rung) });
        else if (hits.length > 1) {
          diagnostics.push({ code: 'too-many-intersections', point: mid(rung) });
        }
      }
    }
  }

  return { rails: finalRails, rungs, diagnostics };
}
