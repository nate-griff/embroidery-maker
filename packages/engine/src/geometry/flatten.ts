// Flattens subpaths to polylines by adaptive de Casteljau subdivision.

import { InvalidPlanError } from '../errors';
import { dist, lerp, type Pt } from './point';
import type { Subpath } from './svgPath';

/**
 * Safety net, not a tolerance: at depth 16 a cubic is cut into 65536 pieces, finer than any
 * tolerance at hoop scale needs, so a chord accepted here may miss the tolerance only for absurd
 * input (a curve kilometres long at a micrometre tolerance). It bounds the work and the output.
 */
const MAX_DEPTH = 16;

/** Distance from p to the segment a-b (to the point a when the segment is degenerate). */
function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function flattenCubic(p0: Pt, c1: Pt, c2: Pt, p3: Pt, tol: number, depth: number, out: Pt[]): void {
  if (
    depth >= MAX_DEPTH ||
    (distToSegment(c1, p0, p3) <= tol && distToSegment(c2, p0, p3) <= tol)
  ) {
    out.push({ x: p3.x, y: p3.y });
    return;
  }
  const a = lerp(p0, c1, 0.5);
  const b = lerp(c1, c2, 0.5);
  const c = lerp(c2, p3, 0.5);
  const ab = lerp(a, b, 0.5);
  const bc = lerp(b, c, 0.5);
  const mid = lerp(ab, bc, 0.5);
  flattenCubic(p0, a, ab, mid, tol, depth + 1, out);
  flattenCubic(mid, bc, c, p3, tol, depth + 1, out);
}

const finite = (q: Pt): boolean => Number.isFinite(q.x) && Number.isFinite(q.y);

/**
 * Polyline for one subpath, including the start point, as new points (none shared with `sp`). A
 * closed subpath repeats its start point at the end (unless the last segment already ends exactly
 * there), so a closed subpath with no segments is the 2-point ring [start, start]. Throws
 * InvalidPlanError for a non-finite point (`parsePath` never makes one; a hand-built subpath can).
 */
export function flattenSubpath(sp: Subpath, toleranceMM = 0.05): Pt[] {
  if (!Number.isFinite(toleranceMM) || toleranceMM <= 0) {
    throw new InvalidPlanError(`tolerance must be a positive finite number, got ${toleranceMM}`);
  }
  if (!finite(sp.start)) throw new InvalidPlanError('flatten: non-finite subpath start');
  for (const seg of sp.segments) {
    if (!finite(seg.to) || (seg.kind === 'cubic' && !(finite(seg.c1) && finite(seg.c2)))) {
      throw new InvalidPlanError('flatten: non-finite subpath point');
    }
  }
  const out: Pt[] = [{ x: sp.start.x, y: sp.start.y }];
  let cur = sp.start;
  for (const seg of sp.segments) {
    if (seg.kind === 'line') out.push({ x: seg.to.x, y: seg.to.y });
    else flattenCubic(cur, seg.c1, seg.c2, seg.to, toleranceMM, 0, out);
    cur = seg.to;
  }
  if (sp.closed && (sp.segments.length === 0 || cur.x !== sp.start.x || cur.y !== sp.start.y)) {
    out.push({ x: sp.start.x, y: sp.start.y });
  }
  return out;
}

export function flattenSubpaths(sps: Subpath[], toleranceMM = 0.05): Pt[][] {
  return sps.map((sp) => flattenSubpath(sp, toleranceMM));
}
