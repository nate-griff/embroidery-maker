// Ported from Ink/Stitch v3.3.0 lib/utils/geometry.py (offset_points, line 225) and
// lib/elements/satin_column.py (_stitch_distance, line 1215) (GPL-3)

import { InvalidPlanError } from '../errors';
import type { Pt } from '../geometry/point';
import { PX, type Pair } from './types';

function requireFinitePt(p: Pt, what: string): void {
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
    throw new InvalidPlanError(`${what} must be a finite point`);
  }
}

function requireFinitePair(v: readonly [number, number], what: string): void {
  if (!Array.isArray(v) || v.length !== 2 || !Number.isFinite(v[0]) || !Number.isFinite(v[1])) {
    throw new InvalidPlanError(`${what} must be two finite numbers`);
  }
}

/**
 * Expand (positive) or contract (negative) a pair of points about their midpoint. `offMM` is an
 * absolute offset per side and `offProp` a proportion of the pair distance per side. A total
 * contraction beyond the pair distance is scaled back so the points meet but never cross.
 * `coincidentBelow` is GEO:225's `distance < 0.0001` in the caller's units: the default is that
 * threshold in px written in mm (satin works in mm); the fill passes `0.0001` (it works in px).
 */
export function offsetPoints(
  p1: Pt,
  p2: Pt,
  offMM: [number, number],
  offProp: [number, number],
  coincidentBelow: number = 0.0001 * PX,
): Pair {
  requireFinitePt(p1, 'offsetPoints p1');
  requireFinitePt(p2, 'offsetPoints p2');
  requireFinitePair(offMM, 'offsetPoints offMM');
  requireFinitePair(offProp, 'offsetPoints offProp');

  const dx = p1.x - p2.x;
  const dy = p1.y - p2.y;
  // `(pos1 - pos2).length()` is `(x ** 2 + y ** 2) ** 0.5` (GEO:316), not hypot: an ulp here moves
  // the pull-compensated fill outline enough to change a clamped travel stitch (the pullcomp trace).
  const d = Math.sqrt(dx * dx + dy * dy);
  // GEO:225 `distance < 0.0001` (px): the points coincide, so there is no direction to offset in.
  if (d < coincidentBelow) return [p1, p2];

  let a = offMM[0] + d * offProp[0];
  let b = offMM[1] + d * offProp[1];
  const total = a + b;
  // Don't contract beyond the midpoint, or the points start expanding again.
  if (total < -d) {
    const s = -d / total;
    a *= s;
    b *= s;
  }
  const ux = dx / d;
  const uy = dy / d;
  return [
    { x: p1.x + ux * a, y: p1.y + uy * a },
    { x: p2.x - ux * b, y: p2.y - uy * b },
  ];
}

/** Distance from point `p` to the segment a-b. */
function pointSegmentDistance(p: Pt, a: Pt, b: Pt): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const l2 = vx * vx + vy * vy;
  if (l2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / l2));
  return Math.hypot(p.x - (a.x + t * vx), p.y - (a.y + t * vy));
}

/**
 * Distance from one stitch (pos0-pos1) to the previous one (prev0-prev1): the perpendicular
 * spacing, taking the larger of the two ends so a curve measures its outside.
 */
export function stitchDistance(pos0: Pt, pos1: Pt, prev0: Pt, prev1: Pt): number {
  requireFinitePt(pos0, 'stitchDistance pos0');
  requireFinitePt(pos1, 'stitchDistance pos1');
  requireFinitePt(prev0, 'stitchDistance prev0');
  requireFinitePt(prev1, 'stitchDistance prev1');

  const px = prev1.x - prev0.x;
  const py = prev1.y - prev0.y;
  const pl = Math.hypot(px, py);
  // SC:1218 `previous_stitch.length() < 0.01` (px)
  if (pl < 0.01 * PX) return pointSegmentDistance(prev0, pos0, pos1);
  // unit(prev).rotate_left() = (-y, x) / |prev|
  const nx = -py / pl;
  const ny = px / pl;
  const d0 = Math.abs((pos0.x - prev0.x) * nx + (pos0.y - prev0.y) * ny);
  const d1 = Math.abs((pos1.x - prev1.x) * nx + (pos1.y - prev1.y) * ny);
  return Math.max(d0, d1);
}
