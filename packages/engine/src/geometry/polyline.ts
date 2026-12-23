// Ported from Ink/Stitch v3.3.0 lib/utils/geometry.py (GPL-3): `cut` (GEO:17) and `cut_multiple`
// (GEO:47) are literal ports. The rest is a pure-TS replacement for the shapely LineString
// operations the satin port needs (length, interpolate, project, substring, nearest_points,
// intersection, scale, set_precision, reverse); GEOS is not used.
//
// A Polyline is a list of points. All functions accept 1 or more points (a single point has
// length 0); none mutates its input. Non-finite input throws InvalidPlanError.

import { InvalidPlanError } from '../errors';
import { dist, pushAll, type Pt } from './point';

export type Polyline = readonly Pt[];

function checkPoly(p: Polyline, name = 'polyline'): void {
  if (p.length === 0) throw new InvalidPlanError(`${name} has no points`);
  for (const q of p) {
    if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) {
      throw new InvalidPlanError(`${name} has a non-finite coordinate`);
    }
  }
}
function checkPt(q: Pt, name = 'point'): void {
  if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) {
    throw new InvalidPlanError(`${name} has a non-finite coordinate`);
  }
}
function checkNum(v: number, name: string): void {
  if (!Number.isFinite(v)) throw new InvalidPlanError(`${name} must be finite`);
}

function lengthOf(p: Polyline): number {
  let total = 0;
  for (let i = 1; i < p.length; i++) total += dist(p[i - 1]!, p[i]!);
  return total;
}

/** Total length of the polyline. */
export function polylineLength(p: Polyline): number {
  checkPoly(p);
  return lengthOf(p);
}

/** Arc length at each vertex: `[0, d1, d2, ...]`, same length as `p`. */
export function cumulativeLengths(p: Polyline): number[] {
  checkPoly(p);
  return cumulative(p);
}

function cumulative(p: Polyline): number[] {
  const out = [0];
  let total = 0;
  for (let i = 1; i < p.length; i++) {
    total += dist(p[i - 1]!, p[i]!);
    out.push(total);
  }
  return out;
}

function interpolateRaw(p: Polyline, cum: readonly number[], d: number): Pt {
  const n = p.length;
  const total = cum[n - 1]!;
  if (n === 1 || d <= 0) return { ...p[0]! };
  if (d >= total) return { ...p[n - 1]! };
  // first index i with cum[i] >= d (binary search); the segment is i-1..i
  let lo = 1;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid]! >= d) hi = mid;
    else lo = mid + 1;
  }
  const a = p[lo - 1]!;
  const b = p[lo]!;
  const segLen = cum[lo]! - cum[lo - 1]!;
  if (segLen === 0) return { ...b };
  const along = d - cum[lo - 1]!;
  return { x: a.x + ((b.x - a.x) * along) / segLen, y: a.y + ((b.y - a.y) * along) / segLen };
}

/**
 * Point at arc length `d` from the start, clamped to the ends (shapely `interpolate`). A
 * precomputed `cum` (from `cumulativeLengths`) skips rebuilding the length table, but each call
 * still validates the whole polyline, so it stays O(n). For repeated calls on one polyline,
 * `normalizedInterpolator` (by fraction of the length) validates once and is O(log n) a call.
 */
export function interpolate(p: Polyline, d: number, cum?: readonly number[]): Pt {
  checkPoly(p);
  checkNum(d, 'distance');
  return interpolateRaw(p, cum ?? cumulative(p), d);
}

/** Point at fraction `t` (clamped to 0..1) of the length (shapely `interpolate(normalized)`). */
export function interpolateNormalized(p: Polyline, t: number, cum?: readonly number[]): Pt {
  checkPoly(p);
  checkNum(t, 't');
  const c = cum ?? cumulative(p);
  return interpolateRaw(p, c, Math.min(1, Math.max(0, t)) * c[c.length - 1]!);
}

/**
 * `interpolateNormalized` bound to one polyline: validates and builds the length table once, so
 * each call is O(log n). For loops that interpolate the same polyline many times.
 */
export function normalizedInterpolator(p: Polyline): (t: number) => Pt {
  checkPoly(p);
  const c = cumulative(p);
  const total = c[c.length - 1]!;
  return (t: number): Pt => {
    checkNum(t, 't');
    return interpolateRaw(p, c, Math.min(1, Math.max(0, t)) * total);
  };
}

/** Closest point on segment a-b to q, as the distance along the segment (0..len). */
function alongSegment(q: Pt, a: Pt, b: Pt, len: number): number {
  if (len === 0) return 0;
  const s = ((q.x - a.x) * (b.x - a.x) + (q.y - a.y) * (b.y - a.y)) / len;
  return Math.min(len, Math.max(0, s));
}

/**
 * Arc length of the point on `p` nearest to `q` (shapely `project`). The first minimum wins on
 * ties.
 */
export function project(p: Polyline, q: Pt, cum?: readonly number[]): number {
  checkPoly(p);
  checkPt(q, 'query point');
  const c = cum ?? cumulative(p);
  if (p.length === 1) return 0;
  let best = Infinity;
  let bestArc = 0;
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1]!;
    const b = p[i]!;
    const segLen = c[i]! - c[i - 1]!;
    const s = alongSegment(q, a, b, segLen);
    const px = segLen === 0 ? a.x : a.x + ((b.x - a.x) * s) / segLen;
    const py = segLen === 0 ? a.y : a.y + ((b.y - a.y) * s) / segLen;
    const d2 = (q.x - px) ** 2 + (q.y - py) ** 2;
    if (d2 < best) {
      best = d2;
      bestArc = c[i - 1]! + s;
    }
  }
  return bestArc;
}

/**
 * Slice between two arc lengths (shapely `ops.substring`, not normalized): a negative value counts
 * from the end, and both are clamped to the line. Returns a single-point polyline when
 * `start >= end` after normalisation. (Shapely would reverse a start > end slice; the satin port
 * never relies on that, so this follows the task brief and returns the point at `start`.)
 */
export function substring(p: Polyline, start: number, end: number): Pt[] {
  checkPoly(p);
  checkNum(start, 'start');
  checkNum(end, 'end');
  const cum = cumulative(p);
  const total = cum[cum.length - 1]!;
  const norm = (v: number): number => Math.min(total, Math.max(0, v < 0 ? total + v : v));
  const s = norm(start);
  const e = norm(end);
  if (s >= e) return [interpolateRaw(p, cum, s)];
  const out: Pt[] = [interpolateRaw(p, cum, s)];
  for (let i = 0; i < p.length; i++) {
    if (cum[i]! > s && cum[i]! < e) out.push({ ...p[i]! });
  }
  out.push(interpolateRaw(p, cum, e));
  return out;
}

/**
 * Cut a polyline in two at distance `d` from its start (GEO:17). `d <= 0` gives `[null, p]`,
 * `d >= length` gives `[p, null]`; a cut exactly on a vertex reuses that vertex in both halves.
 */
export function cut(p: Polyline, d: number): [Polyline | null, Polyline | null] {
  checkPoly(p);
  checkNum(d, 'distance');
  return cutRaw(p, d);
}

function cutRaw(p: Polyline, d: number): [Polyline | null, Polyline | null] {
  if (d <= 0) return [null, p];
  if (d >= lengthOf(p)) return [p, null];
  let traveled = 0;
  let last = p[0]!;
  for (let i = 1; i < p.length; i++) {
    const pt = p[i]!;
    traveled += dist(pt, last);
    last = pt;
    if (traveled === d) return [p.slice(0, i + 1), p.slice(i)];
    if (traveled > d) {
      const cp = interpolateRaw(p, cumulative(p), d);
      return [
        [...p.slice(0, i), cp],
        [cp, ...p.slice(i)],
      ];
    }
  }
  // Unreachable unless float summation disagrees with lengthOf; upstream would raise here.
  return [p, null];
}

/**
 * Cut at several distances (GEO:47): N distances give N + 1 members, some possibly null.
 * Literal port.
 * upstream quirk: a null produced by a distance at/before the current segment start stays in
 * place (in the middle or at the front), while a null from a distance past the end is moved to
 * the back, so nulls are not always trailing.
 */
export function cutMultiple(p: Polyline, distances: readonly number[]): (Polyline | null)[] {
  checkPoly(p);
  for (const d of distances) checkNum(d, 'distance');
  const sorted = [...distances].sort((a, b) => a - b);
  const segments: (Polyline | null)[] = [p];
  let distanceSoFar = 0;
  const nones: null[] = [];
  for (const d of sorted) {
    const segment = segments.pop() as Polyline;
    const [before, after] = cutRaw(segment, d - distanceSoFar);
    segments.push(before);
    if (after === null) {
      nones.push(after);
    } else {
      if (before !== null) distanceSoFar += lengthOf(before);
      segments.push(after);
    }
  }
  pushAll(segments, nones);
  return segments;
}

function closestOnSegment(q: Pt, a: Pt, b: Pt): Pt {
  const len = dist(a, b);
  if (len === 0) return { ...a };
  const s = alongSegment(q, a, b, len);
  if (s === 0) return { ...a };
  if (s === len) return { ...b };
  return { x: a.x + ((b.x - a.x) * s) / len, y: a.y + ((b.y - a.y) * s) / len };
}

const cross2 = (ax: number, ay: number, bx: number, by: number): number => ax * by - ay * bx;

/** Inclusive intersection of segments a0-a1 and b0-b1: 0, 1 or 2 points (2 = collinear overlap). */
function segIntersect(a0: Pt, a1: Pt, b0: Pt, b1: Pt, eps: number): Pt[] {
  const rx = a1.x - a0.x;
  const ry = a1.y - a0.y;
  const sx = b1.x - b0.x;
  const sy = b1.y - b0.y;
  const lr = Math.hypot(rx, ry);
  const ls = Math.hypot(sx, sy);
  const onSeg = (q: Pt, a: Pt, b: Pt): boolean => dist(q, closestOnSegment(q, a, b)) <= eps;
  if (lr === 0 || ls === 0) {
    if (lr === 0 && onSeg(a0, b0, b1)) return [a0];
    if (ls === 0 && onSeg(b0, a0, a1)) return [b0];
    return [];
  }
  const rs = cross2(rx, ry, sx, sy);
  const qx = b0.x - a0.x;
  const qy = b0.y - a0.y;
  if (Math.abs(rs) <= 1e-12 * lr * ls) {
    // parallel: only collinear overlap can intersect; report the endpoints that lie on the other
    if (Math.abs(cross2(qx, qy, rx, ry)) / lr > eps) return [];
    const cands: Pt[] = [];
    if (onSeg(a0, b0, b1)) cands.push(a0);
    if (onSeg(a1, b0, b1)) cands.push(a1);
    if (onSeg(b0, a0, a1)) cands.push(b0);
    if (onSeg(b1, a0, a1)) cands.push(b1);
    if (cands.length === 0) return [];
    const key = (q: Pt): number => (q.x - a0.x) * rx + (q.y - a0.y) * ry;
    cands.sort((u, v) => key(u) - key(v));
    const first = cands[0]!;
    const last = cands[cands.length - 1]!;
    return dist(first, last) <= eps ? [first] : [first, last];
  }
  const t = cross2(qx, qy, sx, sy) / rs;
  const u = cross2(qx, qy, rx, ry) / rs;
  const tolA = eps / lr;
  const tolB = eps / ls;
  if (t < -tolA || t > 1 + tolA || u < -tolB || u > 1 + tolB) return [];
  // snap to an exact endpoint when touching so callers get exact coordinates
  if (Math.abs(t) <= tolA) return [a0];
  if (Math.abs(t - 1) <= tolA) return [a1];
  if (Math.abs(u) <= tolB) return [b0];
  if (Math.abs(u - 1) <= tolB) return [b1];
  return [{ x: a0.x + rx * t, y: a0.y + ry * t }];
}

// ---- segment index (issue #19) ----
//
// nearestPoints, intersectionPoints and intersects used to test every segment pair, O(n*m): two
// 10k-vertex satin rails took 15 s to classify. Long inputs now go through a packed bounding-box
// hierarchy over b's segments, built bottom-up in polyline order (consecutive segments are close,
// so chunks of FANOUT segments make tight boxes): O(m) to build, about O(log m + k) per query.
// The index only skips pairs that cannot matter; every pair it keeps is evaluated exactly as the
// scan did and in the scan's order (i, then j), so the results are identical, ties included.
//
// A pair is skipped only when the segments' padded boxes are apart (intersections) or farther
// apart than the best distance so far (nearest). The padding (`segPad`) covers the scan's own
// rounding, so a pair the scan would report is never skipped. It has three terms:
//
// - 2 * tol: `segIntersect` accepts points within tol of each segment (with slack).
// - 1e-9 * max |coord|: endpoint and `closestOnSegment` candidates, and the box arithmetic
//   itself, are off by a few ulps (about 1e-16 relative); this keeps computed distances >= the
//   box gap that `nearestPoints` prunes on.
// - 1e-3 * length: this one is NOT slack. In `segIntersect`'s general branch, reached only when
//   |rs| > 1e-12 * lr * ls, rs = rx*sy - ry*sx carries an error up to 3u * (|rx*sy| + |ry*sx|)
//   (u = 2^-53), as do the numerators of t and u with q = b0 - a0. Dividing by |rs| >= 1e-12 *
//   lr * ls gives |dt| * lr + |du| * ls <= (3u / 1e-12) * (2|q| + |t|*lr + |u|*ls); with t, u in
//   [0, 1] and |q| <= lr + ls (q = r*t - s*u), that is about 3.3e-4 * 3 * (lr + ls) at worst, and
//   about 1e-3 * |sin 2a| * (lr + ls) for direction a, since the products scale with it. So a
//   near-parallel pair can be reported as touching with the true lines' crossing (and the
//   computed hit) up to that far beyond either segment, e.g. two segments end to end with a
//   1e-4 * length gap. Each box carries 1e-3 * (|dx| + |dy|), which is 1e-3 * len * (|cos a| +
//   |sin a|), so the two pads together cover the bound with margin (worst ratio 1/sqrt 2 at 45
//   degrees; a 7M-pair stress run saw at most 0.1 of the pad used). Removing the term, or cutting
//   it to 1e-5, misses such pairs: test/geometry/polylineIndex.test.ts generates them.

/** Segment k of p runs from p[k] to p[min(k + 1, n - 1)]; a single point is one empty segment. */
function segCount(p: Polyline): number {
  return Math.max(1, p.length - 1);
}

/** Below this many segment pairs the plain scan is as fast as building an index. */
const SCAN_PAIRS = 256;
const FANOUT = 8;

/**
 * A segment's box padding for tolerance `tol`: covers the scan's rounding (derivation above; the
 * 1e-3 * length term bounds a near-parallel pair's stray crossing and must not be shrunk).
 */
function segPad(a: Pt, b: Pt, tol: number): number {
  // |dx| + |dy| bounds the length from above and is much cheaper than Math.hypot
  const len = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
  const mag = Math.max(Math.abs(a.x), Math.abs(a.y), Math.abs(b.x), Math.abs(b.y));
  return 2 * Math.max(0, tol) + 1e-3 * len + 1e-9 * mag;
}

/** Packed box hierarchy over a polyline's segments (level 0: one box per segment; top: root). */
interface SegmentIndex {
  /** minX, minY, maxX, maxY per node; level 0 first. */
  boxes: Float64Array;
  /** First node of each level. */
  starts: number[];
  /** Node count of each level. */
  counts: number[];
}

function buildIndex(p: Polyline, tol: number): SegmentIndex {
  const m = segCount(p);
  const counts: number[] = [];
  const starts: number[] = [];
  let total = 0;
  for (let c = m; ; c = Math.ceil(c / FANOUT)) {
    starts.push(total);
    counts.push(c);
    total += c;
    if (c === 1) break;
  }
  const bx = new Float64Array(total * 4);
  for (let k = 0; k < m; k++) {
    const a = p[k]!;
    const b = p[Math.min(k + 1, p.length - 1)]!;
    const pad = segPad(a, b, tol);
    bx[4 * k] = Math.min(a.x, b.x) - pad;
    bx[4 * k + 1] = Math.min(a.y, b.y) - pad;
    bx[4 * k + 2] = Math.max(a.x, b.x) + pad;
    bx[4 * k + 3] = Math.max(a.y, b.y) + pad;
  }
  for (let level = 1; level < counts.length; level++) {
    const below = starts[level - 1]!;
    const belowCount = counts[level - 1]!;
    for (let t = 0; t < counts[level]!; t++) {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      const c1 = Math.min((t + 1) * FANOUT, belowCount);
      for (let c = t * FANOUT; c < c1; c++) {
        const g = 4 * (below + c);
        x0 = Math.min(x0, bx[g]!);
        y0 = Math.min(y0, bx[g + 1]!);
        x1 = Math.max(x1, bx[g + 2]!);
        y1 = Math.max(y1, bx[g + 3]!);
      }
      const g = 4 * (starts[level]! + t);
      bx[g] = x0;
      bx[g + 1] = y0;
      bx[g + 2] = x1;
      bx[g + 3] = y1;
    }
  }
  return { boxes: bx, starts, counts };
}

/** A query box: segment i of `p` with the same padding as the index. */
function queryBox(p: Polyline, i: number, tol: number): [number, number, number, number] {
  const a = p[i]!;
  const b = p[Math.min(i + 1, p.length - 1)]!;
  const pad = segPad(a, b, tol);
  return [
    Math.min(a.x, b.x) - pad,
    Math.min(a.y, b.y) - pad,
    Math.max(a.x, b.x) + pad,
    Math.max(a.y, b.y) + pad,
  ];
}

/** Squared gap between node `node` (global index) and box `q`; 0 when they overlap. */
function gap2(bx: Float64Array, node: number, q: readonly number[]): number {
  const g = 4 * node;
  const dx = Math.max(0, bx[g]! - q[2]!, q[0]! - bx[g + 2]!);
  const dy = Math.max(0, bx[g + 1]! - q[3]!, q[1]! - bx[g + 3]!);
  return dx * dx + dy * dy;
}

/**
 * The indexed segments within squared gap `limit` of box `q` (overlapping when `limit` is 0), in
 * ascending order, written into `out`.
 */
function segmentsNear(ix: SegmentIndex, q: readonly number[], limit: number, out: number[]): void {
  out.length = 0;
  const top = ix.counts.length - 1;
  if (gap2(ix.boxes, ix.starts[top]!, q) > limit) return;
  if (top === 0) {
    out.push(0);
    return;
  }
  const levels: number[] = [ix.counts.length - 1];
  const nodes: number[] = [0];
  while (levels.length > 0) {
    const level = levels.pop()!;
    const t = nodes.pop()!;
    if (gap2(ix.boxes, ix.starts[level]! + t, q) > limit) continue;
    if (level === 0) {
      out.push(t);
      continue;
    }
    const c1 = Math.min((t + 1) * FANOUT, ix.counts[level - 1]!);
    for (let c = t * FANOUT; c < c1; c++) {
      levels.push(level - 1);
      nodes.push(c);
    }
  }
  out.sort((u, v) => u - v);
}

/**
 * Smallest candidate distance (as `scanPair` computes it) from box `q`'s segment of `a` to the
 * indexed segments of `b`, when below `bound`; else `bound`. Best-first descent with pruning.
 */
function nearestBelow(
  ix: SegmentIndex,
  q: readonly number[],
  bound: number,
  pairMin: (j: number) => number,
): number {
  let best = bound;
  const levels: number[] = [ix.counts.length - 1];
  const nodes: number[] = [0];
  const gaps: number[] = [gap2(ix.boxes, ix.starts[ix.counts.length - 1]!, q)];
  const order: number[] = [];
  while (levels.length > 0) {
    const level = levels.pop()!;
    const t = nodes.pop()!;
    if (gaps.pop()! > best) continue;
    if (level === 0) {
      const d = pairMin(t);
      if (d < best) best = d;
      continue;
    }
    const below = ix.starts[level - 1]!;
    const c0 = t * FANOUT;
    const c1 = Math.min(c0 + FANOUT, ix.counts[level - 1]!);
    order.length = 0;
    for (let c = c0; c < c1; c++) order.push(c);
    const childGap = order.map((c) => gap2(ix.boxes, below + c, q));
    // push the farthest first so the nearest child is explored first
    const idx = order.map((_, k) => k).sort((u, v) => childGap[v]! - childGap[u]!);
    for (const k of idx) {
      if (childGap[k]! > best) continue;
      levels.push(level - 1);
      nodes.push(order[k]!);
      gaps.push(childGap[k]!);
    }
  }
  return best;
}

/**
 * One pair of `nearestPoints`'s scan: a crossing gives the crossing twice, otherwise each end
 * point against the other segment. Returns true for a crossing.
 */
function scanPair(a0: Pt, a1: Pt, b0: Pt, b1: Pt, consider: (pa: Pt, pb: Pt) => void): boolean {
  const hit = segIntersect(a0, a1, b0, b1, 0)[0];
  if (hit) {
    consider({ ...hit }, { ...hit });
    return true;
  }
  consider({ ...a0 }, closestOnSegment(a0, b0, b1));
  consider({ ...a1 }, closestOnSegment(a1, b0, b1));
  consider(closestOnSegment(b0, a0, a1), { ...b0 });
  consider(closestOnSegment(b1, a0, a1), { ...b1 });
  return false;
}

/**
 * Closest pair of points between two polylines: `[point on a, point on b]`. Crossing polylines
 * give the crossing point twice. The first closest pair in scan order (segments of a, then of b)
 * wins on ties, and a crossing ends the scan. Long inputs use a segment index (issue #19), with
 * the same result as the O(n*m) scan.
 */
export function nearestPoints(a: Polyline, b: Polyline): [Pt, Pt] {
  checkPoly(a, 'a');
  checkPoly(b, 'b');
  let best = Infinity;
  let pair: [Pt, Pt] = [{ ...a[0]! }, { ...b[0]! }];
  const consider = (pa: Pt, pb: Pt): void => {
    const d = (pa.x - pb.x) ** 2 + (pa.y - pb.y) ** 2;
    if (d < best) {
      best = d;
      pair = [pa, pb];
    }
  };
  const na = segCount(a);
  const nb = segCount(b);
  const segA = (i: number): [Pt, Pt] => [a[i]!, a[Math.min(i + 1, a.length - 1)]!];
  const segB = (j: number): [Pt, Pt] => [b[j]!, b[Math.min(j + 1, b.length - 1)]!];

  if (na * nb <= SCAN_PAIRS) {
    for (let i = 0; i < na; i++) {
      const [a0, a1] = segA(i);
      for (let j = 0; j < nb; j++) {
        const [b0, b1] = segB(j);
        // nothing beats 0, and the first 0 found stays (strict <)
        if (scanPair(a0, a1, b0, b1, consider) && best === 0) return pair;
      }
    }
    return pair;
  }

  // The scan returns the first candidate (in its order) with the smallest distance. Pass 1 finds
  // that distance, `bound`; pass 2 evaluates, in scan order, every pair whose boxes are within
  // it, which includes every pair holding a candidate that small.
  const ix = buildIndex(b, 0);
  const boxes = Array.from({ length: na }, (_, i) => queryBox(a, i, 0));
  let bound = Infinity;
  for (let i = 0; i < na && bound > 0; i++) {
    const [a0, a1] = segA(i);
    bound = nearestBelow(ix, boxes[i]!, bound, (j) => {
      const [b0, b1] = segB(j);
      let m = Infinity;
      scanPair(a0, a1, b0, b1, (pa, pb) => {
        const d = (pa.x - pb.x) ** 2 + (pa.y - pb.y) ** 2;
        if (d < m) m = d;
      });
      return m;
    });
  }
  const near: number[] = [];
  for (let i = 0; i < na; i++) {
    segmentsNear(ix, boxes[i]!, bound, near);
    const [a0, a1] = segA(i);
    for (const j of near) {
      const [b0, b1] = segB(j);
      scanPair(a0, a1, b0, b1, consider);
      if (best === 0) return pair;
    }
  }
  return pair;
}

/**
 * Collects points, dropping any within `eps` of one already kept (the first stays), as the scan's
 * linear check did. A positive `eps` uses a hash grid of 2 * eps cells (the neighbouring cells hold
 * every kept point within eps) while coordinates up to `mag` keep the cell index exact enough; an
 * `eps` of 0 drops exact repeats only; a negative one drops nothing.
 */
class PointSet {
  readonly out: Pt[] = [];
  private readonly cell: number;
  private readonly grid: Map<string, Pt[]> | null;
  constructor(
    private readonly eps: number,
    mag: number,
  ) {
    this.cell = eps === 0 ? 0 : 2 * eps;
    this.grid = eps === 0 || (eps > 0 && (mag + eps) / this.cell <= 2 ** 40) ? new Map() : null;
  }
  add(q: Pt): void {
    if (this.eps < 0) {
      this.out.push({ ...q });
      return;
    }
    if (this.grid === null) {
      if (!this.out.some((o) => dist(o, q) <= this.eps)) this.out.push({ ...q });
      return;
    }
    // with eps 0, dist(o, q) <= 0 exactly when the coordinates are equal (0 and -0 alike)
    const cx = this.cell === 0 ? q.x : Math.floor(q.x / this.cell);
    const cy = this.cell === 0 ? q.y : Math.floor(q.y / this.cell);
    const reach = this.cell === 0 ? 0 : 1;
    for (let dx = -reach; dx <= reach; dx++) {
      for (let dy = -reach; dy <= reach; dy++) {
        const bucket = this.grid.get(`${cx + dx},${cy + dy}`);
        if (bucket?.some((o) => dist(o, q) <= this.eps)) return;
      }
    }
    const kept = { ...q };
    this.out.push(kept);
    const key = `${cx},${cy}`;
    const bucket = this.grid.get(key);
    if (bucket) bucket.push(kept);
    else this.grid.set(key, [kept]);
  }
}

function magnitude(p: Polyline): number {
  let m = 0;
  for (const q of p) m = Math.max(m, Math.abs(q.x), Math.abs(q.y));
  return m;
}

/**
 * Intersection points of two polylines. Inclusive: touching counts, and a collinear overlap gives
 * the overlap's end points (as GEOS does). Points within `eps` of each other are deduped (the
 * first found stays, in scan order: segments of a, then of b). Long inputs use a segment index
 * (issue #19), with the same result as the O(n*m) scan.
 *
 * deviation: segments within `eps` (1e-9 mm) count as touching; shapely's predicates are exact.
 */
export function intersectionPoints(a: Polyline, b: Polyline, eps = 1e-9): Pt[] {
  checkPoly(a, 'a');
  checkPoly(b, 'b');
  checkNum(eps, 'eps');
  const set = new PointSet(eps, Math.max(magnitude(a), magnitude(b)));
  if (a.length === 1 || b.length === 1) {
    const [pa, pb] = nearestPoints(a, b);
    if (dist(pa, pb) <= eps) set.add(pa);
    return set.out;
  }
  const na = a.length - 1;
  const nb = b.length - 1;
  if (na * nb <= SCAN_PAIRS) {
    for (let i = 1; i < a.length; i++) {
      for (let j = 1; j < b.length; j++) {
        for (const q of segIntersect(a[i - 1]!, a[i]!, b[j - 1]!, b[j]!, eps)) set.add(q);
      }
    }
    return set.out;
  }
  const ix = buildIndex(b, eps);
  const near: number[] = [];
  for (let i = 0; i < na; i++) {
    segmentsNear(ix, queryBox(a, i, eps), 0, near);
    for (const j of near) {
      for (const q of segIntersect(a[i]!, a[i + 1]!, b[j]!, b[j + 1]!, eps)) set.add(q);
    }
  }
  return set.out;
}

/**
 * True when the polylines share at least one point (inclusive). Long inputs use a segment index
 * (issue #19), with the same result as the O(n*m) scan.
 *
 * deviation: within 1e-9 mm counts as sharing a point; shapely's `intersects` is exact.
 */
export function intersects(a: Polyline, b: Polyline): boolean {
  checkPoly(a, 'a');
  checkPoly(b, 'b');
  if (a.length === 1 || b.length === 1) {
    const [pa, pb] = nearestPoints(a, b);
    return dist(pa, pb) <= 1e-9;
  }
  const na = a.length - 1;
  const nb = b.length - 1;
  if (na * nb <= SCAN_PAIRS) {
    for (let i = 1; i < a.length; i++) {
      for (let j = 1; j < b.length; j++) {
        if (segIntersect(a[i - 1]!, a[i]!, b[j - 1]!, b[j]!, 1e-9).length > 0) return true;
      }
    }
    return false;
  }
  const ix = buildIndex(b, 1e-9);
  const near: number[] = [];
  for (let i = 0; i < na; i++) {
    segmentsNear(ix, queryBox(a, i, 1e-9), 0, near);
    for (const j of near) {
      if (segIntersect(a[i]!, a[i + 1]!, b[j]!, b[j + 1]!, 1e-9).length > 0) return true;
    }
  }
  return false;
}

/** Scale by `f` about the centre of the bounding box (shapely `scale(origin='center')`). */
export function scaleAboutBBoxCentre(p: Polyline, f: number): Pt[] {
  checkPoly(p);
  checkNum(f, 'factor');
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const q of p) {
    minX = Math.min(minX, q.x);
    maxX = Math.max(maxX, q.x);
    minY = Math.min(minY, q.y);
    maxY = Math.max(maxY, q.y);
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return p.map((q) => ({ x: cx + (q.x - cx) * f, y: cy + (q.y - cy) * f }));
}

/**
 * Round coordinates to `grid` and drop consecutive duplicates (shapely `set_precision`). The
 * result can collapse to a single point when the whole line is within one grid cell.
 *
 * deviation: the satin port calls this with the default 1e-5 in mm, where upstream snaps rails at
 * 1e-5 px (SC:711-712); the difference is far below a stitch.
 */
export function snapToGrid(p: Polyline, grid = 1e-5): Pt[] {
  checkPoly(p);
  checkNum(grid, 'grid');
  if (grid <= 0) throw new InvalidPlanError('grid must be positive');
  const out: Pt[] = [];
  for (const q of p) {
    const s = { x: Math.round(q.x / grid) * grid, y: Math.round(q.y / grid) * grid };
    const last = out[out.length - 1];
    if (!last || last.x !== s.x || last.y !== s.y) out.push(s);
  }
  return out;
}

/** The points in reverse order (a new array). */
export function reversePolyline(p: Polyline): Pt[] {
  checkPoly(p);
  return p.map((q) => ({ ...q })).reverse();
}
