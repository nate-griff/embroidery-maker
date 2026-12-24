// Ported from Ink/Stitch v3.3.0 lib/stitches/tatami_fill.py (GPL-3),
// adjust_shape_for_pull_compensation and apply_pull_compensation (TF:136-167)
//
// Reshapes a fill so the stitched result, which pulls in along the rows, ends at the drawn
// outline: every grating segment is pushed out, buffered, and the union smoothed. px throughout.

import type { Geom, GeomHandle, PolygonRings } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import { ensurePolygon } from '../geometry/shapes';
import { offsetPoints } from '../satin/offset';
import { intersectRegionWithGrating } from './grating';
import { memoFillPrep } from './prepMemo';
import { smoothPath } from './smooth';

/**
 * `adjust_shape_for_pull_compensation(shape, angle, row_spacing, pull_compensation_px,
 * pull_compensation_percent)`: a new polygon handle (the caller disposes it), a copy of `shape`
 * when the grating finds no rows. Not upstream (#33): `checkRuns`, when given, is called with the
 * grating's run count before any run is buffered, so a caller can hold the buffering and the union,
 * whose cost grows with the runs, to its budgets (it throws to stop).
 */
export function adjustShapeForPullCompensation(
  geom: Geom,
  shape: GeomHandle,
  angle: number,
  rowSpacing: number,
  pullPx: [number, number],
  pullPercent: [number, number],
  checkRuns?: (runs: number) => void,
): GeomHandle {
  // #112: the same rows for every pass over the same shape (see prepMemo.ts)
  const rows = memoFillPrep(geom, shape, `rows ${angle} ${rowSpacing} null`, () =>
    intersectRegionWithGrating(geom, shape, angle, rowSpacing),
  );
  if (rows.length === 0) return geom.clone(shape);
  checkRuns?.(rows.reduce((n, row) => n + row.length, 0));

  // apply_pull_compensation (TF:170-180): the segment's first two points (upstream quirk: a run
  // with intermediate vertices uses its second point, not its last), pushed out by
  // `offset_points` with GEO:225's 0.0001 px coincidence threshold.
  const bufferAmount = rowSpacing / 2 + 0.01;
  const buffered: PolygonRings[] = [];
  for (const row of rows) {
    for (const run of row) {
      const [a, b] = offsetPoints(run[0]!, run[1]!, pullPx, pullPercent, 0.0001);
      const line = geom.lineString([a, b]);
      try {
        const poly = geom.buffer(line, bufferAmount);
        try {
          buffered.push(...geom.polygonRings(poly));
        } finally {
          geom.dispose(poly);
        }
      } finally {
        geom.dispose(line);
      }
    }
  }

  const multi = geom.multiPolygon(buffered);
  let polygon: GeomHandle;
  try {
    const union = geom.unaryUnion(multi);
    try {
      polygon = ensurePolygon(geom, union);
    } finally {
      geom.dispose(union);
    }
  } finally {
    geom.dispose(multi);
  }

  try {
    const [shell, ...holes] = geom.rings(polygon);
    const exterior = smoothPath(shell!, 0.2);
    const minHoleArea = rowSpacing ** 2;
    const interiors: Pt[][] = [];
    for (const hole of holes) {
      const h = geom.polygon(hole);
      let area: number;
      try {
        area = geom.area(h);
      } finally {
        geom.dispose(h);
      }
      if (area > minHoleArea) interiors.push(smoothPath(hole));
    }

    const raw = geom.polygon(exterior, interiors);
    try {
      const valid = geom.makeValid(raw);
      try {
        return ensurePolygon(geom, valid);
      } finally {
        geom.dispose(valid);
      }
    } finally {
      geom.dispose(raw);
    }
  } finally {
    geom.dispose(polygon);
  }
}
