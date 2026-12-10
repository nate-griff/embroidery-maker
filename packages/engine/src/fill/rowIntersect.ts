// A fast path for the grating's row intersections (issue #56). Not upstream: original code that
// gives, for the rows it answers, exactly the runs GEOS's `intersection(line, shape)` gives
// (GEOS 3.13, as geos-wasm builds it), and declines every other row so the caller asks GEOS.
//
// One GEOS intersection per grating row walks every vertex of the shape and crosses the
// WebAssembly boundary several times; for the large, detailed fills of the legacy app's display fonts that
// was about half the planning time. Here the shape's edges are bucketed once along the rows'
// normal, so a row looks only at the edges near it.
//
// A row is answered only when every edge it meets crosses it properly: both of the edge's ends
// lie strictly on opposite sides of the row line, decided by a floating-point orientation whose
// error bound proves the sign (Shewchuk's ccwerrboundA), and the row's two ends lie strictly on
// opposite sides of each such edge's line. Then GEOS's overlay nodes the line at exactly those
// crossings, each computed by `CGAlgorithmsDD::intersection` (double-double arithmetic, replayed
// here operation for operation; WebAssembly has no fused multiply-add, so the bits agree), and
// the runs are the stretches between consecutive crossings, alternately outside and
// inside. A row through a vertex, along an edge, with an uncertain sign, with a crossing outside
// a segment's envelope (LineIntersector then takes an endpoint), with two crossings at the same
// point or with an odd count is declined. The runs come out as GEOS orders them: each
// from the end nearer the line's start, in order along the line (pinned by the differential test
// in test/fill/rowIntersect.test.ts).

import type { Pt } from '../geometry/point';

/** Shewchuk's ccwerrboundA = (3 + 16ε)ε, ε = 2^-53. */
const CCW_ERRBOUND_A = (3 + 16 * 2 ** -53) * 2 ** -53;

/** GEOS DD's split constant, 2^27 + 1. */
const SPLIT = 134217729.0;

/** A double-double number (hi, lo), as geos::math::DD. */
interface DD {
  hi: number;
  lo: number;
}

/** DD::selfAdd(yhi, ylo). */
function ddAdd(a: DD, yhi: number, ylo: number): DD {
  const S = a.hi + yhi;
  const T = a.lo + ylo;
  let e = S - a.hi;
  const f = T - a.lo;
  let s = S - e;
  let t = T - f;
  s = yhi - e + (a.hi - s);
  t = ylo - f + (a.lo - t);
  e = s + T;
  const H = S + e;
  const h = e + (S - H);
  e = t + h;
  const zhi = H + e;
  return { hi: zhi, lo: e + (H - zhi) };
}

/** DD operator-(lhs, rhs): selfSubtract, which is selfAdd(-1 * hi, -1 * lo). */
const ddSub = (a: DD, b: DD): DD => ddAdd(a, -1 * b.hi, -1 * b.lo);

/** DD::selfMultiply(yhi, ylo). */
function ddMul(a: DD, b: DD): DD {
  const yhi = b.hi;
  const ylo = b.lo;
  let C = SPLIT * a.hi;
  let hx = C - a.hi;
  let c = SPLIT * yhi;
  hx = C - hx;
  const tx = a.hi - hx;
  let hy = c - yhi;
  C = a.hi * yhi;
  hy = c - hy;
  const ty = yhi - hy;
  c = hx * hy - C + hx * ty + tx * hy + tx * ty + (a.hi * ylo + a.lo * yhi);
  const zhi = C + c;
  hx = C - zhi;
  return { hi: zhi, lo: c + hx };
}

/** DD::selfDivide(yhi, ylo). */
function ddDiv(a: DD, b: DD): DD {
  const yhi = b.hi;
  const ylo = b.lo;
  const C = a.hi / yhi;
  let c = SPLIT * C;
  let hc = c - C;
  let u = SPLIT * yhi;
  hc = c - hc;
  const tc = C - hc;
  let hy = u - yhi;
  const U = C * yhi;
  hy = u - hy;
  const ty = yhi - hy;
  u = hc * hy - U + hc * ty + tc * hy + tc * ty;
  c = (a.hi - U - u + a.lo - C * ylo) / yhi;
  u = C + c;
  return { hi: u, lo: C - u + c };
}

const dd = (x: number): DD => ({ hi: x, lo: 0 });

/**
 * `CGAlgorithmsDD::intersection(p1, p2, q1, q2)` (GEOS 3.13): the intersection of the two lines,
 * or null when it is not finite.
 * @internal Exported for the tests.
 */
export function ddIntersection(p1: Pt, p2: Pt, q1: Pt, q2: Pt): Pt | null {
  const q1x = dd(q1.x);
  const q1y = dd(q1.y);
  const q2x = dd(q2.x);
  const q2y = dd(q2.y);
  const p1x = dd(p1.x);
  const p1y = dd(p1.y);
  const p2x = dd(p2.x);
  const p2y = dd(p2.y);
  const px = ddSub(p1y, p2y);
  const py = ddSub(p2x, p1x);
  const pw = ddSub(ddMul(p1x, p2y), ddMul(p2x, p1y));
  const qx = ddSub(q1y, q2y);
  const qy = ddSub(q2x, q1x);
  const qw = ddSub(ddMul(q1x, q2y), ddMul(q2x, q1y));
  const x = ddSub(ddMul(py, qw), ddMul(qy, pw));
  const y = ddSub(ddMul(qx, pw), ddMul(px, qw));
  const w = ddSub(ddMul(px, qy), ddMul(qx, py));
  const xq = ddDiv(x, w);
  const yq = ddDiv(y, w);
  const xi = xq.hi + xq.lo;
  const yi = yq.hi + yq.lo;
  if (!Number.isFinite(xi) || !Number.isFinite(yi)) return null;
  return { x: xi, y: yi };
}

/**
 * The sign of orient(a, b, c) when the floating-point value proves it, else 0 (unsure or zero).
 * @internal
 */
export function sureSide(a: Pt, b: Pt, c: Pt): number {
  const l = (b.x - a.x) * (c.y - a.y);
  const r = (b.y - a.y) * (c.x - a.x);
  const det = l - r;
  const bound = CCW_ERRBOUND_A * (Math.abs(l) + Math.abs(r));
  if (det > bound) return 1;
  if (-det > bound) return -1;
  return 0;
}

/** @internal Whether `p` lies in the envelope of the segment a-b. */
export const inEnvelope = (p: Pt, a: Pt, b: Pt): boolean =>
  p.x >= Math.min(a.x, b.x) &&
  p.x <= Math.max(a.x, b.x) &&
  p.y >= Math.min(a.y, b.y) &&
  p.y <= Math.max(a.y, b.y);

/** Rows' edges, bucketed along the row normal. */
export interface RowIntersector {
  /**
   * The runs of the line p0 → p1 with the shape, as GEOS's intersection gives them (each run its
   * two ends), or null when this row is not one the fast path answers (ask GEOS).
   */
  runs(p0: Pt, p1: Pt): Pt[][] | null;
}

/**
 * A row intersector for a shape given by its rings (every ring of a valid Polygon or
 * MultiPolygon, closed or open), for rows perpendicular to `normal`.
 */
export function rowIntersector(rings: readonly Pt[][], normal: Pt): RowIntersector {
  const ax: number[] = [];
  const ay: number[] = [];
  const bx: number[] = [];
  const by: number[] = [];
  const lo: number[] = [];
  const hi: number[] = [];
  let magnitude = 0;
  for (const r of rings) {
    const n = r.length;
    if (n < 2) continue;
    const closed = r[0]!.x === r[n - 1]!.x && r[0]!.y === r[n - 1]!.y;
    const m = closed ? n - 1 : n;
    for (let i = 0; i < m; i++) {
      const a = r[i]!;
      const b = r[(i + 1) % n]!;
      if (a.x === b.x && a.y === b.y) continue;
      const ta = normal.x * a.x + normal.y * a.y;
      const tb = normal.x * b.x + normal.y * b.y;
      ax.push(a.x);
      ay.push(a.y);
      bx.push(b.x);
      by.push(b.y);
      lo.push(Math.min(ta, tb));
      hi.push(Math.max(ta, tb));
      magnitude = Math.max(magnitude, Math.abs(a.x), Math.abs(a.y));
    }
  }
  const count = lo.length;
  let tMin = Infinity;
  let tMax = -Infinity;
  for (let i = 0; i < count; i++) {
    tMin = Math.min(tMin, lo[i]!);
    tMax = Math.max(tMax, hi[i]!);
  }
  // Generous: a candidate edge only has to come within this of the row along the normal; the
  // orientation tests decide.
  const slack = 1e-6 * (magnitude + 1);
  const nb = Math.max(1, Math.min(4096, Math.ceil(count / 4)));
  const width = (tMax - tMin) / nb || 1;
  const buckets: number[][] = Array.from({ length: nb }, () => []);
  const bucketOf = (t: number): number =>
    Math.min(nb - 1, Math.max(0, Math.floor((t - tMin) / width)));
  for (let i = 0; i < count; i++) {
    const b0 = bucketOf(lo[i]! - slack);
    const b1 = bucketOf(hi[i]! + slack);
    for (let b = b0; b <= b1; b++) buckets[b]!.push(i);
  }

  const a: Pt = { x: 0, y: 0 };
  const b: Pt = { x: 0, y: 0 };
  return {
    runs(p0, p1) {
      if (count === 0) return null;
      const t0 = normal.x * p0.x + normal.y * p0.y;
      const t1 = normal.x * p1.x + normal.y * p1.y;
      const tRow = (t0 + t1) / 2;
      // The line must lie along the rows (its ends at one t, within rounding).
      if (Math.abs(t0 - t1) > slack) return null;
      if (tRow < tMin - slack || tRow > tMax + slack) return null;
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const cuts: { s: number; p: Pt }[] = [];
      for (const i of buckets[bucketOf(tRow)]!) {
        if (lo[i]! > tRow + slack || hi[i]! < tRow - slack) continue;
        a.x = ax[i]!;
        a.y = ay[i]!;
        b.x = bx[i]!;
        b.y = by[i]!;
        const sa = sureSide(p0, p1, a);
        const sb = sureSide(p0, p1, b);
        if (sa === 0 || sb === 0) {
          // Unsure, or a vertex on the row: GEOS's answer may differ, unless the edge plainly
          // misses the line (both ends far on one side, which sureSide would have proved).
          return null;
        }
        if (sa === sb) continue;
        const s0 = sureSide(a, b, p0);
        const s1 = sureSide(a, b, p1);
        if (s0 === 0 || s1 === 0 || s0 === s1) return null;
        const p = ddIntersection(p0, p1, a, b);
        // Outside an envelope GEOS takes the nearest endpoint, which depends on the order the
        // noder passes the segments in: ask GEOS.
        if (p === null || !inEnvelope(p, p0, p1) || !inEnvelope(p, a, b)) return null;
        cuts.push({ s: (p.x - p0.x) * dx + (p.y - p0.y) * dy, p: { x: p.x, y: p.y } });
      }
      if (cuts.length % 2 !== 0) return null;
      cuts.sort((u, v) => u.s - v.s);
      for (let k = 1; k < cuts.length; k++) {
        const u = cuts[k - 1]!.p;
        const v = cuts[k]!.p;
        if (u.x === v.x && u.y === v.y) return null;
      }
      const out: Pt[][] = [];
      for (let k = 0; k < cuts.length; k += 2) out.push([cuts[k]!.p, cuts[k + 1]!.p]);
      return out;
    },
  };
}
