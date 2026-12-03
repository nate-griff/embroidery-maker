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
