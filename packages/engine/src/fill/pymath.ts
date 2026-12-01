// Ported from Ink/Stitch v3.3.0 lib/utils/geometry.py (GPL-3), Point arithmetic only
// shapelyRotateBounds follows shapely 2.1.2 shapely/affinity.py (rotate, affine_transform) (BSD-3-Clause)
//
// Python and shapely arithmetic the fill port reproduces exactly, because the grating phase, the
// stagger and the row-end test round on these results. Points are px (see src/fill/types.ts).

import type { Pt } from '../geometry/point';

/** Python's float `a % b` (CPython float_rem): fmod, then shifted to the divisor's sign; a zero result takes the divisor's sign. */
export function pyMod(a: number, b: number): number {
  let m = a % b;
  if (m !== 0) {
    if (b < 0 !== m < 0) m += b;
  } else {
    m = b < 0 ? -0 : 0;
  }
  return m;
}

/** Python's `round(x)` with no digits: nearest integer, halves to even. */
export function pyRound(x: number): number {
  const f = Math.floor(x);
  const d = x - f; // exact for any double
  let r: number;
  if (d > 0.5) r = f + 1;
  else if (d < 0.5) r = f;
  else r = f % 2 === 0 ? f : f + 1;
  return r === 0 ? 0 : r; // Python returns int 0, never -0
}

/** `Point.length()` (GEO:316): `(x ** 2 + y ** 2) ** 0.5`, which is the correctly rounded sqrt of `x*x + y*y` (not `hypot`). */
export const vlen = (p: Pt): number => Math.sqrt(p.x * p.x + p.y * p.y);

/** `Point.rotate(angle)` (GEO:334): `(x cos a − y sin a, y cos a + x sin a)`. */
export const rotate = (p: Pt, a: number): Pt => ({
  x: p.x * Math.cos(a) - p.y * Math.sin(a),
  y: p.y * Math.cos(a) + p.x * Math.sin(a),
});

/** `Point.rotate_left()` (GEO:331): `(-y, x)`. */
export const rotateLeft = (p: Pt): Pt => ({ x: -p.y, y: p.x });

/** `Point.unit()` (GEO:322): the zero vector stays zero. */
export function unit(p: Pt): Pt {
  const l = vlen(p);
  return l === 0 ? { x: 0, y: 0 } : { x: p.x / l, y: p.y / l };
}

/** `Point * Point` (GEO:286): the dot product. */
export const dot = (a: Pt, b: Pt): number => a.x * b.x + a.y * b.y;

/**
 * `shapely.affinity.rotate(geom, angle, origin='center', use_radians=True).bounds` for a geometry
 * whose coordinates are `rings` (every ring, holes included, as GEOS's envelope reads them):
 * cos and sin under 2.5e-16 in magnitude are zeroed, the origin is the bbox centre, and the matrix
 * is applied as shapely's `affine_transform` writes it. Empty input gives NaN bounds, as shapely.
 */
export function shapelyRotateBounds(
  rings: Pt[][],
  angle: number,
): [number, number, number, number] {
  let minx = Infinity;
  let miny = Infinity;
  let maxx = -Infinity;
  let maxy = -Infinity;
  for (const ring of rings) {
    for (const { x, y } of ring) {
      if (x < minx) minx = x;
      if (x > maxx) maxx = x;
      if (y < miny) miny = y;
      if (y > maxy) maxy = y;
    }
  }
  if (minx === Infinity) return [NaN, NaN, NaN, NaN];
  let cosp = Math.cos(angle);
  let sinp = Math.sin(angle);
  if (Math.abs(cosp) < 2.5e-16) cosp = 0;
  if (Math.abs(sinp) < 2.5e-16) sinp = 0;
  const x0 = (maxx + minx) / 2;
  const y0 = (maxy + miny) / 2;
  // matrix (a, b, d, e, xoff, yoff) = (cos, -sin, sin, cos, x0 - x0 cos + y0 sin, y0 - x0 sin - y0 cos)
  const a = cosp;
  const b = -sinp;
  const d = sinp;
  const e = cosp;
  const xoff = x0 - x0 * cosp + y0 * sinp;
  const yoff = y0 - x0 * sinp - y0 * cosp;
  let rminx = Infinity;
  let rminy = Infinity;
  let rmaxx = -Infinity;
  let rmaxy = -Infinity;
  for (const ring of rings) {
    for (const { x, y } of ring) {
      const xp = a * x + b * y + xoff;
      const yp = d * x + e * y + yoff;
      if (xp < rminx) rminx = xp;
      if (xp > rmaxx) rmaxx = xp;
      if (yp < rminy) rminy = yp;
      if (yp > rmaxy) rmaxy = yp;
    }
  }
  return [rminx, rminy, rmaxx, rmaxy];
}
