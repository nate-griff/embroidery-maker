// Ported from Ink/Stitch v3.3.0 lib/stitches/fill.py (GPL-3), intersect_region_with_grating (FL:112-192)
//
// Cuts a shape into rows of runs along a grating of parallel lines (F§2). px throughout. The row
// phase is measured from the frame origin, so abutting fills at the same angle and spacing line up.

import { InvalidPlanError } from '../errors';
import type { Geom, GeomHandle } from '../geometry/geos';
import { add, scale, sub, type Pt } from '../geometry/point';
import { dot, pyMod, rotate, shapelyRotateBounds, vlen } from './pymath';
import { FILL_STITCH_BUDGET } from './types';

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

  start -= pyMod(start + dot(normal, center), rowSpacing);

  let currentRowY = start;
  // Brent's cycle check (final review C1, below): a saved position and the window it is held for
  let seen = currentRowY;
  let cycleWindow = 1;
  let sinceSeen = 0;
  const rows: Pt[][][] = [];
  while (currentRowY < end) {
    const mid = add(center, scale(normal, currentRowY));
    const p0 = add(mid, scale(direction, halfLength));
    const p1 = sub(mid, scale(direction, halfLength));
    const gratingLine = geom.lineString([p0, p1]);
    let runs: Pt[][];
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
    } else {
      currentRowY += rowSpacing;
    }
  }
  return rows;
}
