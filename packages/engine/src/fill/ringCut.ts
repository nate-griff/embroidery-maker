// A fast path for clamp.ts's `ringMinusPolygons` (issue #56). Not upstream: original code that
// gives, for the inputs it answers, exactly the lines GEOS's `ring.difference(MultiPolygon((p, q)))`
// gives (GEOS 3.13, as geos-wasm builds it), and declines every other input so the caller asks
// GEOS.
//
// The fill's travel clamps each path to the shape, and where a path leaves and re-enters it the
// way round is a ring of the shape minus two tiny squares (0.01 px buffers) at the exit and entry
// points. GEOS walks the whole ring for each, which for the detailed outlines of the legacy app's display
// fonts was most of the travel's time. Here the ring is walked in JavaScript, testing only the
// edges near the squares.
//
// An input is answered only when the cut polygons are small convex rings that every ring edge
// near them either misses or crosses properly (the edge's ends strictly on opposite sides of the
// polygon edge and the polygon edge's ends strictly on opposite sides of the ring edge, each sign
// proved by its floating-point error bound), the ring starts outside both, and no two cuts fall on
// one point. Then GEOS nodes the ring at exactly those crossings (CGAlgorithmsDD::intersection,
// replayed in rowIntersect.ts) and keeps the stretches outside the polygons, in ring order from
// the ring's start, the ring's own vertices copied (pinned by the differential test in
// test/fill/ringCut.test.ts).

import type { Pt } from '../geometry/point';
import { lineLength } from '../geometry/project';
import { ddIntersection, inEnvelope, sureSide } from './rowIntersect';

type Box = [number, number, number, number];

const boxOfRing = (r: readonly Pt[]): Box => {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const q of r) {
    x0 = Math.min(x0, q.x);
    y0 = Math.min(y0, q.y);
    x1 = Math.max(x1, q.x);
    y1 = Math.max(y1, q.y);
  }
  return [x0, y0, x1, y1];
};

/** Whether the segment a-b's box meets `b` widened by `pad`. */
const segNearBox = (a: Pt, c: Pt, b: Box, pad: number): boolean =>
  Math.max(a.x, c.x) >= b[0] - pad &&
  Math.min(a.x, c.x) <= b[2] + pad &&
  Math.max(a.y, c.y) >= b[1] - pad &&
  Math.min(a.y, c.y) <= b[3] + pad;

/** The cut polygon's ring as a closed convex ring, counter-clockwise, or null when it is not one. */
function convexRing(rings: readonly Pt[][]): Pt[] | null {
  if (rings.length !== 1) return null;
  let r = rings[0]!;
  if (r.length < 4 || r.length > 64) return null;
  const n = r.length;
  if (r[0]!.x !== r[n - 1]!.x || r[0]!.y !== r[n - 1]!.y) return null;
  let sign = 0;
  for (let i = 0; i < n - 1; i++) {
    const s = sureSide(r[i]!, r[(i + 1) % (n - 1)]!, r[(i + 2) % (n - 1)]!);
    if (s === 0) return null;
    if (sign === 0) sign = s;
    else if (s !== sign) return null;
  }
  if (sign < 0) r = [...r].reverse();
  return r;
}

/** 1 strictly inside the convex counter-clockwise ring, -1 strictly outside, 0 unsure. */
function insideConvex(r: readonly Pt[], q: Pt): number {
  let inside = true;
  for (let i = 0; i < r.length - 1; i++) {
    const s = sureSide(r[i]!, r[i + 1]!, q);
    if (s === 0) return 0;
    if (s < 0) inside = false;
  }
  return inside ? 1 : -1;
}

/**
 * `ring` (a closed ring's coordinates, first point = last) minus the polygons whose rings are
 * `cutRings` (each given as GEOS's polygonRings: shell then holes), as GEOS's difference gives the
 * lines, or null when the input is not one the fast path answers (ask GEOS).
 */
export function ringMinusConvex(ring: readonly Pt[], cutRings: readonly Pt[][][]): Pt[][] | null {
  const n = ring.length;
  if (n < 4) return null;
  if (ring[0]!.x !== ring[n - 1]!.x || ring[0]!.y !== ring[n - 1]!.y) return null;
  const cuts: { r: Pt[]; box: Box }[] = [];
  for (const rings of cutRings) {
    const r = convexRing(rings);
    if (r === null) return null;
    cuts.push({ r, box: boxOfRing(r) });
  }
  let magnitude = 0;
  for (const c of cuts) {
    magnitude = Math.max(magnitude, ...c.box.map(Math.abs));
  }
  const pad = 1e-9 * (magnitude + 1);

  // Inside or outside of every cut at a ring vertex near it (ring vertices far from all cuts are
  // outside).
  const insideAt = (q: Pt): number => {
    let inside = 0;
    for (const c of cuts) {
      if (
        q.x < c.box[0] - pad ||
        q.x > c.box[2] + pad ||
        q.y < c.box[1] - pad ||
        q.y > c.box[3] + pad
      ) {
        continue;
      }
      const s = insideConvex(c.r, q);
      if (s === 0) return 0;
      if (s > 0) inside++;
    }
    return inside > 0 ? 1 : -1;
  };
  if (insideAt(ring[0]!) !== -1) return null;

  const out: Pt[][] = [];
  let cur: Pt[] = [{ x: ring[0]!.x, y: ring[0]!.y }];
  let depth = 0; // cuts the walk is inside of
  for (let i = 0; i < n - 1; i++) {
    const a = ring[i]!;
    const b = ring[i + 1]!;
    // GEOS drops a repeated point
    if (a.x === b.x && a.y === b.y) continue;
    const hits: { t: number; p: Pt; enter: boolean }[] = [];
    let near = false;
    for (const c of cuts) {
      if (!segNearBox(a, b, c.box, pad)) continue;
      near = true;
      for (let k = 0; k < c.r.length - 1; k++) {
        const d0 = c.r[k]!;
        const d1 = c.r[k + 1]!;
        if (!segNearBox(d0, d1, boxOfRing([a, b]), pad)) continue;
        const s0 = sureSide(a, b, d0);
        const s1 = sureSide(a, b, d1);
        if (s0 === 0 || s1 === 0) return null;
        if (s0 === s1) continue;
        const sa = sureSide(d0, d1, a);
        const sb = sureSide(d0, d1, b);
        if (sa === 0 || sb === 0) return null;
        if (sa === sb) continue;
        const p = ddIntersection(a, b, d0, d1);
        if (p === null || !inEnvelope(p, a, b) || !inEnvelope(p, d0, d1)) return null;
        // the cut ring is counter-clockwise: a on its right (outside) means the edge enters
        hits.push({ t: (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y), p, enter: sa < 0 });
      }
    }
    if (near && insideAt(b) === 0) return null;
    hits.sort((u, v) => u.t - v.t);
    for (let k = 1; k < hits.length; k++) {
      if (hits[k]!.t === hits[k - 1]!.t) return null;
    }
    for (const h of hits) {
      if (h.enter) {
        if (depth === 0) {
          cur.push(h.p);
          out.push(cur);
          cur = [];
        }
        depth++;
      } else {
        depth--;
        if (depth < 0) return null;
        if (depth === 0) cur = [h.p];
      }
    }
    if (!near && depth !== 0) return null;
    if (depth === 0) cur.push({ x: b.x, y: b.y });
    // The depth must agree with the vertex's own inside test.
    if (near && depth > 0 !== (insideAt(b) === 1)) return null;
  }
  if (depth !== 0) return null;
  out.push(cur);
  for (const piece of out) if (piece.length < 2) return null;
  return out;
}

// ---------------------------------------------------------------------------------------------
// The border piece clamp.ts follows: shortest(fix_starting_point(pieces)), without walking or
// copying the whole ring.

/** A ring's edges in a grid, and its cumulative length, made once per ring array. */
interface RingIndex {
  cum: number[];
  x0: number;
  y0: number;
  cell: number;
  nx: number;
  ny: number;
  cells: Map<number, number[]>;
}

const indexCache = new WeakMap<readonly Pt[], RingIndex>();

function ringIndex(ring: readonly Pt[]): RingIndex {
  const hit = indexCache.get(ring);
  if (hit !== undefined) return hit;
  const n = ring.length;
  const cum = new Array<number>(n);
  cum[0] = 0;
  for (let i = 1; i < n; i++) {
    cum[i] = cum[i - 1]! + Math.hypot(ring[i]!.x - ring[i - 1]!.x, ring[i]!.y - ring[i - 1]!.y);
  }
  const [x0, y0, x1, y1] = boxOfRing(ring);
  const side = Math.max(x1 - x0, y1 - y0, 1e-9);
  const cell = side / Math.max(1, Math.ceil(Math.sqrt(n)));
  const nx = Math.max(1, Math.ceil((x1 - x0) / cell) + 1);
  const ny = Math.max(1, Math.ceil((y1 - y0) / cell) + 1);
  const cells = new Map<number, number[]>();
  for (let i = 0; i < n - 1; i++) {
    const a = ring[i]!;
    const b = ring[i + 1]!;
    const cx0 = Math.floor((Math.min(a.x, b.x) - x0) / cell);
    const cx1 = Math.floor((Math.max(a.x, b.x) - x0) / cell);
    const cy0 = Math.floor((Math.min(a.y, b.y) - y0) / cell);
    const cy1 = Math.floor((Math.max(a.y, b.y) - y0) / cell);
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const k = cy * nx + cx;
        const list = cells.get(k);
        if (list === undefined) cells.set(k, [i]);
        else list.push(i);
      }
    }
  }
  const idx = { cum, x0, y0, cell, nx, ny, cells };
  indexCache.set(ring, idx);
  return idx;
}

/** Edge indices whose cells meet the box. */
function edgesNear(idx: RingIndex, b: Box, out: Set<number>): void {
  const clampX = (v: number): number => Math.min(idx.nx - 1, Math.max(0, v));
  const clampY = (v: number): number => Math.min(idx.ny - 1, Math.max(0, v));
  const cx0 = clampX(Math.floor((b[0] - idx.x0) / idx.cell));
  const cx1 = clampX(Math.floor((b[2] - idx.x0) / idx.cell));
  const cy0 = clampY(Math.floor((b[1] - idx.y0) / idx.cell));
  const cy1 = clampY(Math.floor((b[3] - idx.y0) / idx.cell));
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      for (const i of idx.cells.get(cy * idx.nx + cx) ?? []) out.add(i);
    }
  }
}

/** A stretch of the ring: from `from` through ring[i0..i1] to `to`. */
interface Stretch {
  from: Pt;
  i0: number;
  i1: number;
  to: Pt;
}

/** Its points as ringMinusConvex gives them (a repeated ring point dropped). */
function pointsOf(ring: readonly Pt[], st: Stretch): Pt[] {
  const out: Pt[] = [{ x: st.from.x, y: st.from.y }];
  // the ring point before the stretch: a repeat of it is dropped too
  let prev: Pt | undefined = st.i0 > 0 ? ring[st.i0 - 1] : undefined;
  for (let k = st.i0; k <= st.i1; k++) {
    const q = ring[k]!;
    if (prev !== undefined && prev.x === q.x && prev.y === q.y) continue;
    out.push({ x: q.x, y: q.y });
    prev = q;
  }
  const last = ring[st.i1];
  // the stretch's end, unless it is the ring's own last point already pushed
  if (!(st.i1 === ring.length - 1 && last !== undefined && last === st.to)) {
    out.push({ x: st.to.x, y: st.to.y });
  }
  return out;
}

/**
 * `shortest(fixStartingPoint(ringMinusConvex(ring, cutRings)))` as clamp.ts computes it from GEOS's
 * pieces (the first shortest piece of fix_starting_point's list), or null when ringMinusConvex
 * would decline. Only the edges near the cuts are tested and only the chosen piece is built: the
 * pieces' lengths come from the ring's cumulative length, and where two are within rounding of
 * each other both are built and measured as `lineLength` measures them.
 */
export function shortestRingPiece(ring: readonly Pt[], cutRings: readonly Pt[][][]): Pt[] | null {
  const n = ring.length;
  if (n < 4) return null;
  if (ring[0]!.x !== ring[n - 1]!.x || ring[0]!.y !== ring[n - 1]!.y) return null;
  const cuts: { r: Pt[]; box: Box }[] = [];
  let magnitude = 0;
  for (const rings of cutRings) {
    const r = convexRing(rings);
    if (r === null) return null;
    const box = boxOfRing(r);
    cuts.push({ r, box });
    magnitude = Math.max(magnitude, ...box.map(Math.abs));
  }
  const pad = 1e-9 * (magnitude + 1);
  const idx = ringIndex(ring);
  const near = new Set<number>();
  for (const c of cuts) {
    edgesNear(idx, [c.box[0] - pad, c.box[1] - pad, c.box[2] + pad, c.box[3] + pad], near);
  }
  /** How many cuts hold `q` strictly inside; -1 when a sign is unsure. */
  const depthAt = (q: Pt): number => {
    let d = 0;
    for (const c of cuts) {
      if (
        q.x < c.box[0] - pad ||
        q.x > c.box[2] + pad ||
        q.y < c.box[1] - pad ||
        q.y > c.box[3] + pad
      ) {
        continue;
      }
      const s = insideConvex(c.r, q);
      if (s === 0) return -1;
      if (s > 0) d++;
    }
    return d;
  };
  if (depthAt(ring[0]!) !== 0) return null;

  const edges = [...near].sort((u, v) => u - v);
  const hits: { i: number; t: number; p: Pt; enter: boolean }[] = [];
  for (const i of edges) {
    const a = ring[i]!;
    const b = ring[i + 1]!;
    if (a.x === b.x && a.y === b.y) continue;
    const eb: Box = [
      Math.min(a.x, b.x),
      Math.min(a.y, b.y),
      Math.max(a.x, b.x),
      Math.max(a.y, b.y),
    ];
    const da = depthAt(a);
    const db = depthAt(b);
    if (da < 0 || db < 0) return null;
    const mine: { i: number; t: number; p: Pt; enter: boolean }[] = [];
    for (const c of cuts) {
      if (!segNearBox(a, b, c.box, pad)) continue;
      for (let k = 0; k < c.r.length - 1; k++) {
        const d0 = c.r[k]!;
        const d1 = c.r[k + 1]!;
        if (!segNearBox(d0, d1, eb, pad)) continue;
        const s0 = sureSide(a, b, d0);
        const s1 = sureSide(a, b, d1);
        if (s0 === 0 || s1 === 0) return null;
        if (s0 === s1) continue;
        const sa = sureSide(d0, d1, a);
        const sb = sureSide(d0, d1, b);
        if (sa === 0 || sb === 0) return null;
        if (sa === sb) continue;
        const p = ddIntersection(a, b, d0, d1);
        if (p === null || !inEnvelope(p, a, b) || !inEnvelope(p, d0, d1)) return null;
        mine.push({
          i,
          t: (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y),
          p,
          enter: sa < 0,
        });
      }
    }
    mine.sort((u, v) => u.t - v.t);
    for (let k = 1; k < mine.length; k++) if (mine[k]!.t === mine[k - 1]!.t) return null;
    // the crossings must take the depth from a's to b's
    let d = da;
    for (const h of mine) d += h.enter ? 1 : -1;
    if (d !== db) return null;
    hits.push(...mine);
  }

  // The pieces, in ring order from the ring's start.
  const pieces: Stretch[] = [];
  let depth = 0;
  let from: Pt = ring[0]!;
  let i0 = 0;
  for (const h of hits) {
    if (h.enter) {
      if (depth === 0) pieces.push({ from, i0, i1: h.i, to: h.p });
      depth++;
    } else {
      depth--;
      if (depth < 0) return null;
      if (depth === 0) {
        from = h.p;
        i0 = h.i + 1;
      }
    }
  }
  if (depth !== 0) return null;
  pieces.push({ from, i0, i1: n - 1, to: ring[n - 1]! });
  // the first piece starts at ring[0] itself: it is its own `from`, not a ring point after it
  if (pieces[0]!.i0 === 0) pieces[0] = { ...pieces[0]!, i0: 1 };

  const len = (st: Stretch): number => {
    if (st.i0 > st.i1) return Math.hypot(st.to.x - st.from.x, st.to.y - st.from.y);
    const a = ring[st.i0]!;
    const b = ring[st.i1]!;
    return (
      Math.hypot(a.x - st.from.x, a.y - st.from.y) +
      (idx.cum[st.i1]! - idx.cum[st.i0]!) +
      Math.hypot(st.to.x - b.x, st.to.y - b.y)
    );
  };
  // fix_starting_point: three pieces become [the middle, the last joined to the first]
  type Cand = { parts: Stretch[]; approx: number };
  const cands: Cand[] =
    pieces.length === 3
      ? [
          { parts: [pieces[1]!], approx: len(pieces[1]!) },
          { parts: [pieces[2]!, pieces[0]!], approx: len(pieces[2]!) + len(pieces[0]!) },
        ]
      : pieces.map((st) => ({ parts: [st], approx: len(st) }));
  const build = (c: Cand): Pt[] => {
    const first = pointsOf(ring, c.parts[0]!);
    for (const st of c.parts.slice(1)) first.push(...pointsOf(ring, st).slice(1));
    return first;
  };
  let best = 0;
  for (let k = 1; k < cands.length; k++) if (cands[k]!.approx < cands[best]!.approx) best = k;
  const tol = 1e-9 * (idx.cum[n - 1]! + magnitude + 1);
  const close = cands.filter(
    (c, k) => k !== best && Math.abs(c.approx - cands[best]!.approx) <= tol,
  );
  if (close.length === 0) return build(cands[best]!);
  // too close to call by the cumulative lengths: measure as shortest() does, first shortest wins
  let bestPts = build(cands[0]!);
  let bestLen = lineLength(bestPts);
  for (let k = 1; k < cands.length; k++) {
    const pts = build(cands[k]!);
    const l = lineLength(pts);
    if (l < bestLen) {
      bestPts = pts;
      bestLen = l;
    }
  }
  return bestPts;
}
