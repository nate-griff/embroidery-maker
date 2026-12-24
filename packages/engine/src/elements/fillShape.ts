// Ported from Ink/Stitch v3.3.0 lib/elements/fill_stitch.py (GPL-3)
//
// The fill element's shape (F§1), split from ./fill (#34): paths, original_shape and shape
// (FS:924-956) and shrink_or_grow_shape (FS:995-1012), with the polygon helpers the element's
// passes walk. Cited as FS below.
//
// Deviations (AGENTS.md): an empty ring is dropped and a ring that closes to fewer than 4
// coordinates gets the triangle upstream gives a subpath under 3 points (shapely raises there).
// Our islands are rebuilt from coordinates, so they lose the fixed precision model upstream's keep
// from set_precision; `shrinkOrGrow` restores it for the inset and expand buffer, the one place it
// changes the fill's output.

import type { Geom, GeomHandle } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import { ensureMultiPolygon } from '../geometry/shapes';

/** FS:950-955: islands of this area (px²) or less are dropped. */
const MIN_ISLAND_PX2 = 3;
/** FS:950: a valid shape is snapped to this grid (px). */
const VALID_GRID = 1e-10;
/** FS:954: a shape repaired by make_valid is snapped to this finer grid (px). */
const REPAIRED_GRID = 1e-11;

// ---------------------------------------------------------------------------------------------
// Shape

/** The triangle FS:928-930 puts in place of a subpath under 3 points (px). */
const triangleAt = (p: Pt): Pt[] => [
  { x: p.x, y: p.y },
  { x: p.x + 1.0, y: p.y },
  { x: p.x, y: p.y + 1.0 },
];

/**
 * FS:924-956 `paths`, `original_shape` and `shape`, from flattened rings in px: a ring under 3
 * points becomes a 1 px triangle; the largest ring by area is the shell and every other ring a
 * hole; a valid result is snapped to a 1e-10 grid, an invalid one is repaired with make_valid and
 * snapped to 1e-11; islands of 3 px² or less are dropped. The caller disposes `shape`, always a
 * MultiPolygon (empty when nothing is left). `repaired` says make_valid ran; `grid` is the
 * precision grid the islands were snapped to (upstream's islands keep it as their precision model,
 * see `shrinkOrGrow`).
 */
export function buildFillShape(
  geom: Geom,
  rings: Pt[][],
): { shape: GeomHandle; repaired: boolean; grid: number } {
  const paths: Pt[][] = [];
  for (const ring of rings) {
    // Not upstream: flattening never gives an empty subpath, and `path[0]` would raise on one.
    if (ring.length === 0) continue;
    const first = ring[0]!;
    const lastPt = ring[ring.length - 1]!;
    const closedLength = ring.length + (first.x === lastPt.x && first.y === lastPt.y ? 0 : 1);
    // deviation: a ring that closes to fewer than 4 coordinates ([a, b, a]) gets the same
    // triangle, where shapely raises "A linearring requires at least 4 coordinates"
    paths.push(ring.length < 3 || closedLength < 4 ? triangleAt(first) : ring);
  }
  if (paths.length === 0) {
    return { shape: geom.multiPolygon([]), repaired: false, grid: VALID_GRID };
  }

  // FS:937-941: sort by Polygon(ring).area, largest first (stable)
  const areas = paths.map((ring) => {
    const h = geom.polygon(ring);
    try {
      return geom.area(h);
    } finally {
      geom.dispose(h);
    }
  });
  const order = paths.map((_, i) => i).sort((a, b) => areas[b]! - areas[a]!);
  const sorted = order.map((i) => paths[i]!);
  // upstream quirk: the largest ring is the shell and every other ring a hole, whatever their
  // real nesting (F§5.4)
  const original = geom.multiPolygon([{ shell: sorted[0]!, holes: sorted.slice(1) }]);
  try {
    if (geom.isValid(original)) {
      const snapped = geom.setPrecision(original, VALID_GRID);
      try {
        return {
          shape: ensureMultiPolygon(geom, snapped, MIN_ISLAND_PX2),
          repaired: false,
          grid: VALID_GRID,
        };
      } finally {
        geom.dispose(snapped);
      }
    }
    const valid = geom.makeValid(original);
    try {
      // upstream quirk: the repaired shape is snapped to a finer grid than a valid one (F§5.3)
      const snapped = geom.setPrecision(valid, REPAIRED_GRID);
      try {
        return {
          shape: ensureMultiPolygon(geom, snapped, MIN_ISLAND_PX2),
          repaired: true,
          grid: REPAIRED_GRID,
        };
      } finally {
        geom.dispose(snapped);
      }
    } finally {
      geom.dispose(valid);
    }
  } finally {
    geom.dispose(original);
  }
}

/**
 * FS:995-1006 `shrink_or_grow_shape`: `shape` buffered by `amount` px, or `shape` itself when the
 * amount is 0 or the buffer empties it, as a new MultiPolygon the caller disposes. `grid` is the
 * shape's precision grid (`buildFillShape`).
 */
export function shrinkOrGrow(
  geom: Geom,
  shape: GeomHandle,
  amount: number,
  grid: number,
): GeomHandle {
  if (!amount) return ensureMultiPolygon(geom, shape);
  // Upstream's island is a part of set_precision's result and keeps its fixed precision model,
  // so GEOS rounds the buffer's coordinates to that grid. Our islands are rebuilt from
  // coordinates (floating); a pointwise set_precision (the coordinates are on the grid already,
  // so it only restores the model) makes GEOS buffer exactly as upstream does.
  const fixed = geom.setPrecision(shape, grid, 'pointwise');
  let buffered: GeomHandle | undefined;
  try {
    buffered = geom.buffer(fixed, amount);
    // changing the size can empty the shape; then the original shape is used
    return ensureMultiPolygon(geom, geom.isEmpty(buffered) ? shape : buffered);
  } finally {
    geom.dispose(fixed);
    if (buffered !== undefined) geom.dispose(buffered);
  }
}

/** The polygons of a MultiPolygon, each a new handle; the caller disposes them. */
export function polygons(geom: Geom, multi: GeomHandle): GeomHandle[] {
  const out: GeomHandle[] = [];
  const n = geom.isEmpty(multi) ? 0 : geom.numParts(multi);
  try {
    for (let i = 0; i < n; i++) out.push(geom.part(multi, i));
  } catch (e) {
    geom.dispose(...out);
    throw e;
  }
  return out;
}

/**
 * The polygons of `island` shrunk or grown by `amount` px (an empty result keeps the island),
 * yielded one at a time and disposed after each step and on early exit.
 */
export function* eachPolygon(
  geom: Geom,
  island: GeomHandle,
  amount: number,
  grid: number,
): Generator<GeomHandle> {
  const multi = shrinkOrGrow(geom, island, amount, grid);
  let parts: GeomHandle[] = [];
  try {
    parts = polygons(geom, multi);
    for (const part of parts) yield part;
  } finally {
    geom.dispose(...parts, multi);
  }
}
