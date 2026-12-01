// Ported from Ink/Stitch v3.3.0 lib/utils/smoothing.py (GPL-3)
//
// Smooths a path with even stitching followed by Chaikin-style corner cutting. px in, px out.

import { InvalidPathError, InvalidPlanError } from '../errors';
import type { Pt } from '../geometry/point';
import { stitchCurveEvenly } from '../stitches/runningStitch';

/** Not upstream: each round doubles the point count, so an unbounded count would exhaust memory. */
const MAX_ITERATIONS = 16;

/**
 * `smooth_path(path, smoothness=1.0, iterations=5)` (SM:24-64): the path as a list of new points.
 * Smoothness 0 returns the points as they are. Otherwise the path is re-stitched to even segments
 * (`smoothness * 5` long, tolerance `smoothness * 2`), cut at the 0.75 / 0.25 corners `iterations`
 * times, and the original first and last points are put back at the ends.
 */
export function smoothPath(path: readonly Pt[], smoothness = 1, iterations = 5): Pt[] {
  if (!Number.isFinite(smoothness))
    throw new InvalidPlanError(`smoothness must be finite: ${smoothness}`);
  if (!Number.isInteger(iterations) || iterations < 0 || iterations > MAX_ITERATIONS) {
    throw new InvalidPlanError(`smoothing iterations must be an integer 0..${MAX_ITERATIONS}`);
  }
  for (const q of path) {
    if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) {
      throw new InvalidPlanError('smoothPath: path points must be finite');
    }
  }
  if (smoothness === 0) return path.map((q) => ({ x: q.x, y: q.y }));
  // upstream would raise IndexError on path[0]
  if (path.length === 0) throw new InvalidPathError('smoothPath: empty path');

  // Smoothing seems to look nicer if the line segments in the path are mostly similar in length.
  let [points] = stitchCurveEvenly(path, [smoothness * 5], smoothness * 2);
  for (let it = 0; it < iterations; it++) {
    const n = points.length;
    if (n === 0) continue; // upstream: `if len(r) == 0: continue`
    // `ll = points.repeat(2)`, `r` the neighbour-shifted copy, `points = ll * 0.75 + r * 0.25`:
    // ll[2j] = ll[2j+1] = P[j]; r[0] = P[0], r[2j] = P[j-1], r[2j-1] = P[j], r[2n-1] = P[n-1].
    const next: Pt[] = new Array<Pt>(2 * n);
    for (let k = 0; k < 2 * n; k++) {
      const j = k >> 1;
      const l = points[j]!;
      let r: Pt;
      if (k === 0) r = points[0]!;
      else if (k === 2 * n - 1) r = points[n - 1]!;
      else if (k % 2 === 0) r = points[j - 1]!;
      else r = points[j + 1]!;
      next[k] = { x: l.x * 0.75 + r.x * 0.25, y: l.y * 0.75 + r.y * 0.25 };
    }
    points = next;
  }

  // we want to keep the old start and end points
  const first = path[0]!;
  const last = path[path.length - 1]!;
  return [{ x: first.x, y: first.y }, ...points, { x: last.x, y: last.y }];
}
