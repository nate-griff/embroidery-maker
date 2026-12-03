// Ported from Ink/Stitch v3.3.0 lib/stitches/fill.py (GPL-3), intersect_region_with_grating (FL:112-192)
//
// Cuts a shape into rows of runs along a grating of parallel lines (F§2). px throughout. The row
// phase is measured from the frame origin, so abutting fills at the same angle and spacing line up.

import { InvalidPlanError } from '../errors';
import type { Geom, GeomHandle } from '../geometry/geos';
import { add, scale, sub, type Pt } from '../geometry/point';
import { dot, pyMod, rotate, shapelyRotateBounds, vlen } from './pymath';
import { checkSame, countFastPath, fastPathMode } from './fastPath';
import { rowIntersector, type RowIntersector } from './rowIntersect';
import { FILL_STITCH_BUDGET } from './types';

/**
 * Not upstream (no input may hang; issue #37): the most steps a variable-spacing grating may take.
 * In a loop that ends, every other step at least lies in the shape's y-range (see the loop), so
 * one that takes more than this has more than `FILL_STITCH_BUDGET / 2` rows in that range, which
 * have runs and trip the row cap first.
 */
export const MAX_GRATING_STEPS = FILL_STITCH_BUDGET + 4;

/**
 * Not upstream: the slack, relative to the coordinates' magnitude, by which a row must miss the
 * shape's rotated y-range before its intersection is skipped (rounding in the line and the
 * bounds is some 1e-16 of it, so a skipped row could never touch the shape).
 */
const SKIP_SLACK = 1e-9;

/**
 * The runs of one grating line's intersection with the shape (FL:168-174): the LineString parts of
 * a MultiLineString or GeometryCollection (a Point among them is dropped), the coordinates of a
 * LineString, nothing for a Point, a MultiPoint or an empty result.
 */
export function runsOfIntersection(geom: Geom, res: GeomHandle): Pt[][] {
  const type = geom.typeOf(res);
  if (type === 'MultiLineString' || type === 'GeometryCollection') {
    const runs: Pt[][] = [];
    const n = geom.numParts(res);
    for (let i = 0; i < n; i++) {
      const part = geom.part(res, i);
      try {
        if (geom.typeOf(part) === 'LineString') runs.push(geom.coords(part));
      } finally {
        geom.dispose(part);
      }
    }
    return runs;
  }
  if (type === 'Point' || type === 'MultiPoint' || geom.isEmpty(res)) return [];
  return [geom.coords(res)];
}

/**
 * `intersect_region_with_grating(shape, angle, row_spacing, end_row_spacing, flip)` (FL:112-192):
 * rows (bottom of the rotated frame first) of runs, each run a list of coordinates whose first and
 * last points are the row's ends. Rows with no run are left out.
 */
export function intersectRegionWithGrating(
  geom: Geom,
  shape: GeomHandle,
  angle: number,
  rowSpacing: number,
  endRowSpacing: number | null = null,
  flip = false,
): Pt[][][] {
  // Not upstream: a spacing that cannot advance the loop would hang it.
  if (!Number.isFinite(angle)) throw new InvalidPlanError(`grating angle must be finite: ${angle}`);
  if (!(rowSpacing > 0) || !Number.isFinite(rowSpacing))
    throw new InvalidPlanError(`grating row spacing must be positive: ${rowSpacing}`);
  if (endRowSpacing !== null && (!(endRowSpacing >= 0) || !Number.isFinite(endRowSpacing)))
    throw new InvalidPlanError(`grating end row spacing must be finite and >= 0: ${endRowSpacing}`);
  if (geom.isEmpty(shape)) return []; // shapely: NaN bounds, so the loop never runs

  const [minx, miny, maxx, maxy] = geom.bounds(shape);
  const upperLeft: Pt = { x: minx, y: miny };
  const lowerRight: Pt = { x: maxx, y: maxy };
  const halfLength = vlen(sub(upperLeft, lowerRight)) / 2.0;

  const direction = rotate({ x: -1, y: 0 }, -angle);
  const normal = rotate(direction, -Math.PI / 2);
  const center: Pt = { x: (minx + maxx) / 2.0, y: (miny + maxy) / 2.0 };

  const rotated = shapelyRotateBounds(geom.rings(shape), angle);
  let start = rotated[1] - center.y;
  const end = rotated[3] - center.y;

  const height = Math.abs(end - start);
  if (height === 0) return [];

  // Not upstream (issue #37): a row whose line lies outside the shape's rotated y-range, by more
  // than rounding could move it, meets nothing (its intersection would be empty), so it skips
  // GEOS. The line at row y holds the points whose offset along `normal` from `center` is y, which
  // is the rotated y the bounds measure. A row on the range's edge still intersects: a horizontal
  // edge there gives a run (the edge-on-row trace).
  const low = start;
  const high = end;
  const magnitude = halfLength + Math.abs(center.x) + Math.abs(center.y) + Math.abs(low) + 1;

  start -= pyMod(start + dot(normal, center), rowSpacing);

  let currentRowY = start;
  // Brent's cycle check (final review C1, below): a saved position and the window it is held for
  let seen = currentRowY;
  let cycleWindow = 1;
  let sinceSeen = 0;
  let steps = 0;
  const rows: Pt[][][] = [];
  // Not upstream (issue #56): the fast path for the rows it can answer exactly (rowIntersect.ts).
  let fast: RowIntersector | undefined;
  while (currentRowY < end) {
    let runs: Pt[][] = [];
    const slack = SKIP_SLACK * (magnitude + Math.abs(currentRowY));
    if (currentRowY >= low - slack && currentRowY <= high + slack) {
      const mid = add(center, scale(normal, currentRowY));
      const p0 = add(mid, scale(direction, halfLength));
      const p1 = sub(mid, scale(direction, halfLength));
      const mode = fastPathMode();
      let answered: Pt[][] | null = null;
      if (mode !== 'geos') {
        fast ??= rowIntersector(geom.rings(shape), normal);
        answered = fast.runs(p0, p1);
        countFastPath(answered !== null);
      }
      if (answered !== null && mode === 'fast') {
        runs = answered;
      } else {
        const gratingLine = geom.lineString([p0, p1]);
        try {
          const res = geom.intersection(gratingLine, shape);
          try {
            runs = runsOfIntersection(geom, res);
          } finally {
            geom.dispose(res);
          }
        } finally {
          geom.dispose(gratingLine);
        }
        if (answered !== null) checkSame('grating row', answered, runs, { p0, p1 });
      }
    }

    if (runs.length > 0) {
      // stable sort, as Python's list.sort
      runs.sort((a, b) => vlen(sub(a[0]!, upperLeft)) - vlen(sub(b[0]!, upperLeft)));
      if (flip) {
        runs.reverse();
        runs = runs.map((run) => [...run].reverse());
      }
      rows.push(runs);
    }

    if (endRowSpacing) {
      currentRowY += rowSpacing + (endRowSpacing - rowSpacing) * ((currentRowY - start) / height);
      // upstream quirk: with an end row spacing e below the row spacing r the step converges to
      // the row `height * r / (r - e)` past start, and where that lies before `end` (roughly
      // e < r² / height, depending on the phase shift) upstream loops forever. Not upstream (no
      // input may hang; final review C1): the row position is the loop's only state, so a
      // position seen before means the loop never ends; Brent's cycle check finds the repeat
      // (floating point ends the approach in a fixed point or a short cycle) and throws. A loop
      // that ends never repeats a position, so no output changes.
      if (currentRowY === seen) {
        throw new InvalidPlanError(
          `fill too large: the grating rows never reach the end of the shape (row spacing ${rowSpacing} px, end row spacing ${endRowSpacing} px)`,
        );
      }
      if (++sinceSeen === cycleWindow) {
        seen = currentRowY;
        cycleWindow *= 2;
        sinceSeen = 0;
      }
      // Not upstream (no input may hang): a slowly damped approach can take very many rows
      // before it repeats. More than FILL_STITCH_BUDGET / 2 rows (two stitches each) is a fill
      // tatamiFill's stitch check after the grating rejects anyway, so stop here.
      if (rows.length > FILL_STITCH_BUDGET / 2) {
        throw new InvalidPlanError(
          `fill too large: over ${FILL_STITCH_BUDGET / 2} grating rows (the limit is ${FILL_STITCH_BUDGET} stitches)`,
        );
      }
      // Not upstream (no input may hang; issue #37): the row cap counts rows with runs only, but
      // a slow swing across the fixed point (r − e just under 2 × height) can step below the
      // shape some 36 / (1 − |1 − (r − e) / height|) times before Brent's check sees a repeat,
      // pushing nothing. So every step counts. In u = row − start the step is the linear map
      // u ↦ r + a·u, a = 1 − (r − e) / height, from u₀ = 0 to u₁ = r, which is above the shape's
      // bottom (the phase shift is below r). For a ≥ 0 the rows climb from u₁ and stay in the
      // y-range until they pass its top, which ends the loop. For a < 0 they alternate about the
      // fixed point: with |a| ≥ 1 the high side climbs from u₁ through the y-range to the end;
      // with |a| < 1 it falls back from u₁, so the loop ends at u₁ or never. Either way a loop
      // that ends has at least every other step in the y-range, so more than MAX_GRATING_STEPS
      // steps means more than FILL_STITCH_BUDGET / 2 rows there, all with runs on a connected
      // shape: the row cap above would throw first. Output is unchanged.
      if (++steps > MAX_GRATING_STEPS) {
        throw new InvalidPlanError(
          `fill too large: over ${MAX_GRATING_STEPS} grating row steps (row spacing ${rowSpacing} px, end row spacing ${endRowSpacing} px)`,
        );
      }
    } else {
      currentRowY += rowSpacing;
    }
  }
  return rows;
}
