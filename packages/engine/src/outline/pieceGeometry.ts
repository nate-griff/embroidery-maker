// Plain-JS geometry for planPieces (algorithm 7, part 2): walking the densified outline between
// chord ends, terminal caps, point-in-polygon, distances and simplification. No GEOS calls, so the
// per-chord work stays cheap (K§3.4 step 5's lesson). Original code (no upstream source).

import type { PolygonRings } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import type { Chord } from './skeleton';

export const ptKey = (q: Pt): string => `${q.x},${q.y}`;
export const same = (a: Pt, b: Pt): boolean => a.x === b.x && a.y === b.y;
export const distance = (a: Pt, b: Pt): number => Math.hypot(b.x - a.x, b.y - a.y);
export const dot = (a: Pt, b: Pt): number => a.x * b.x + a.y * b.y;

export function unit(v: Pt): Pt {
  const l = Math.hypot(v.x, v.y);
  return l > 0 ? { x: v.x / l, y: v.y / l } : { x: 1, y: 0 };
}

/** Angle between two directions, in degrees, 0-180. */
export function turnDeg(u: Pt, v: Pt): number {
  const c = Math.max(-1, Math.min(1, dot(unit(u), unit(v))));
  return (Math.acos(c) * 180) / Math.PI;
}

/** The chord seen from the other direction: order and sides swapped. */
export function flipChord(c: Chord): Chord {
  return { a: c.b, b: c.a, mid: c.mid, widthMM: c.widthMM, tri: c.tri };
}

/** Appends `pts` to `out`, skipping exact repeats of the last point. */
export function pushAll(out: Pt[], pts: readonly Pt[]): void {
  for (const q of pts) if (out.length === 0 || !same(out[out.length - 1]!, q)) out.push(q);
}

/** The prepared outline's rings, open, with a vertex index for walking between chord ends. */
export class OutlineRings {
  readonly rings: Pt[][];
  private readonly where = new Map<string, { ring: number; idx: number }>();
  private readonly cum: Float64Array[];

  constructor(polygon: PolygonRings) {
    const open = (r: Pt[]): Pt[] =>
      r.length > 1 && same(r[0]!, r[r.length - 1]!) ? r.slice(0, -1) : r;
    this.rings = [polygon.shell, ...polygon.holes].map(open);
    this.cum = this.rings.map((r, ri) => {
      const c = new Float64Array(r.length + 1);
      r.forEach((q, i) => {
        if (!this.where.has(ptKey(q))) this.where.set(ptKey(q), { ring: ri, idx: i });
        c[i + 1] = c[i]! + distance(q, r[(i + 1) % r.length]!);
      });
      return c;
    });
  }

  locate(q: Pt): { ring: number; idx: number } | undefined {
    return this.where.get(ptKey(q));
  }

  /** Arc length from vertex `from` to `to` of `ring`, walking in direction `dir`. */
  arcLength(ring: number, from: number, to: number, dir: 1 | -1): number {
    const c = this.cum[ring]!;
    const total = c[c.length - 1]!;
    const fwd = to >= from ? c[to]! - c[from]! : total - (c[from]! - c[to]!);
    return dir === 1 ? fwd : from === to ? 0 : total - fwd;
  }

  /** The vertices after `from` up to and including `to`, walking in direction `dir`. */
  walk(ring: number, from: number, to: number, dir: 1 | -1): Pt[] {
    const r = this.rings[ring]!;
    const n = r.length;
    const out: Pt[] = [];
    for (let i = from; i !== to;) {
      i = (i + dir + n) % n;
      out.push(r[i]!);
    }
    return out;
  }

  /**
   * The outline between two outline points, `from` excluded and `to` included, the shorter way
   * round, when both lie on one ring and `accept` (given the vertices strictly between) agrees.
   * Otherwise the straight segment: `[to]`.
   */
  connect(from: Pt, to: Pt, accept?: (between: Pt[]) => boolean): Pt[] {
    if (same(from, to)) return [];
    const f = this.locate(from);
    const t = this.locate(to);
    if (f === undefined || t === undefined || f.ring !== t.ring) return [to];
    const dir: 1 | -1 =
      this.arcLength(f.ring, f.idx, t.idx, 1) <= this.arcLength(f.ring, f.idx, t.idx, -1) ? 1 : -1;
    const pts = this.walk(f.ring, f.idx, t.idx, dir);
    if (accept !== undefined && !accept(pts.slice(0, -1))) return [to];
    return pts;
  }

  /** Edges (ring, start vertex) bucketed in a grid; made on first use by `nearEdge`. */
  private grid:
    | { x0: number; y0: number; cell: number; nx: number; ny: number; cells: Map<number, number[]> }
    | undefined;
  private edgeA: Pt[] = [];
  private edgeB: Pt[] = [];

  /**
   * Whether some outline edge lies within `d` of `q` (segmentDistance ≤ d), the same answer as a
   * walk over every edge, found through a grid of the edges' boxes (issue #56: that walk, once per
   * probe of every satin span, was a third of planning a script font).
   */
  nearEdge(q: Pt, d: number): boolean {
    const g = (this.grid ??= this.buildGrid());
    const cx0 = Math.max(0, Math.floor((q.x - d - g.x0) / g.cell));
    const cx1 = Math.min(g.nx - 1, Math.floor((q.x + d - g.x0) / g.cell));
    const cy0 = Math.max(0, Math.floor((q.y - d - g.y0) / g.cell));
    const cy1 = Math.min(g.ny - 1, Math.floor((q.y + d - g.y0) / g.cell));
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        for (const e of g.cells.get(cy * g.nx + cx) ?? []) {
          if (segmentDistance(q, this.edgeA[e]!, this.edgeB[e]!) <= d) return true;
        }
      }
    }
    return false;
  }

  private buildGrid(): NonNullable<OutlineRings['grid']> {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const r of this.rings) {
      for (let i = 0; i < r.length; i++) {
        const a = r[i]!;
        this.edgeA.push(a);
        this.edgeB.push(r[(i + 1) % r.length]!);
        x0 = Math.min(x0, a.x);
        y0 = Math.min(y0, a.y);
        x1 = Math.max(x1, a.x);
        y1 = Math.max(y1, a.y);
      }
    }
    const n = this.edgeA.length;
    if (n === 0) return { x0: 0, y0: 0, cell: 1, nx: 1, ny: 1, cells: new Map() };
    const cell = Math.max(x1 - x0, y1 - y0, 1e-9) / Math.max(1, Math.ceil(Math.sqrt(n)));
    const nx = Math.ceil((x1 - x0) / cell) + 1;
    const ny = Math.ceil((y1 - y0) / cell) + 1;
    const cells = new Map<number, number[]>();
    for (let e = 0; e < n; e++) {
      const a = this.edgeA[e]!;
      const b = this.edgeB[e]!;
      const cx0 = Math.floor((Math.min(a.x, b.x) - x0) / cell);
      const cx1 = Math.floor((Math.max(a.x, b.x) - x0) / cell);
      const cy0 = Math.floor((Math.min(a.y, b.y) - y0) / cell);
      const cy1 = Math.floor((Math.max(a.y, b.y) - y0) / cell);
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const k = cy * nx + cx;
          const list = cells.get(k);
          if (list === undefined) cells.set(k, [e]);
          else list.push(e);
        }
      }
    }
    return { x0, y0, cell, nx, ny, cells };
  }

  /** Even-odd point in polygon over every ring. */
  contains(q: Pt): boolean {
    let inside = false;
    for (const r of this.rings) if (inRing(q, r)) inside = !inside;
    return inside;
  }
}

/** Ray-cast test against one open or closed ring. */
export function inRing(q: Pt, r: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!;
    const b = r[j]!;
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

export function segmentDistance(q: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(a.x + t * dx - q.x, a.y + t * dy - q.y);
}

/** Distance from `q` to an open polyline. */
export function polylineDistance(q: Pt, pl: readonly Pt[]): number {
  if (pl.length === 1) return distance(q, pl[0]!);
  let best = Infinity;
  for (let i = 1; i < pl.length; i++) best = Math.min(best, segmentDistance(q, pl[i - 1]!, pl[i]!));
  return best;
}

/** Distance from `q` to a polygon (0 inside); rings open or closed, even-odd. */
export function polygonDistance(q: Pt, rings: readonly Pt[][]): number {
  let inside = false;
  let best = Infinity;
  for (const r of rings) {
    if (inRing(q, r)) inside = !inside;
    for (let i = 0; i < r.length; i++) {
      best = Math.min(best, segmentDistance(q, r[i]!, r[(i + 1) % r.length]!));
    }
  }
  return inside ? 0 : best;
}

/** Douglas-Peucker on an open polyline (end points kept). */
export function simplify(pl: readonly Pt[], tol: number): Pt[] {
  if (pl.length <= 2) return [...pl];
  const keep = new Uint8Array(pl.length);
  keep[0] = 1;
  keep[pl.length - 1] = 1;
  const stack: [number, number][] = [[0, pl.length - 1]];
  while (stack.length > 0) {
    const [i, j] = stack.pop()!;
    let worst = -1;
    let at = -1;
    for (let k = i + 1; k < j; k++) {
      const dk = segmentDistance(pl[k]!, pl[i]!, pl[j]!);
      if (dk > worst) {
        worst = dk;
        at = k;
      }
    }
    if (at >= 0 && worst > tol) {
      keep[at] = 1;
      stack.push([i, at], [at, j]);
    }
  }
  return pl.filter((_, k) => keep[k] === 1);
}

/** Cumulative arc length along a polyline (one entry per point). */
export function arcLengths(pl: readonly Pt[]): number[] {
  const s = [0];
  for (let i = 1; i < pl.length; i++) s.push(s[i - 1]! + distance(pl[i - 1]!, pl[i]!));
  return s;
}

/** The point at arc length `t` along `pl` (clamped), given its `arcLengths`. */
export function pointAt(pl: readonly Pt[], s: readonly number[], t: number): Pt {
  if (t <= 0) return pl[0]!;
  const total = s[s.length - 1]!;
  if (t >= total) return pl[pl.length - 1]!;
  let lo = 0;
  let hi = s.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (s[m]! <= t) lo = m;
    else hi = m;
  }
  const seg = s[hi]! - s[lo]!;
  const f = seg > 0 ? (t - s[lo]!) / seg : 0;
  const a = pl[lo]!;
  const b = pl[hi]!;
  return { x: a.x + f * (b.x - a.x), y: a.y + f * (b.y - a.y) };
}

/**
 * Direction pointing out of a stroke end: from the point `reach` mm in along `mids` (which start at
 * the end chord and run inward) to `mids[0]`.
 */
export function outwardTangent(mids: readonly Pt[], reach: number): Pt {
  const s = arcLengths(mids);
  const inner = pointAt(mids, s, Math.min(reach, s[s.length - 1]!));
  const v = { x: mids[0]!.x - inner.x, y: mids[0]!.y - inner.y };
  return Math.hypot(v.x, v.y) > 0 ? unit(v) : { x: 0, y: 0 };
}

/**
 * A terminal cap (K§3.6): from the end chord, both rails continue along the outline arc that closes
 * the stroke off, each as far as it keeps moving outward (along `out`). Where the two meet (a
 * pointed or round end) they share the apex; where they stop apart (a square end) the cap's last
 * edge becomes the end rung. `inner` is the chord before `end`, used to tell the cap arc from the
 * body. Returns the extra rail points in outward order.
 */
export function terminalCap(
  outline: OutlineRings,
  end: Chord,
  inner: Chord | undefined,
  out: Pt,
  d: number,
): { a: Pt[]; b: Pt[]; rung: [Pt, Pt] | null } {
  const none = { a: [], b: [], rung: null };
  const la = outline.locate(end.a);
  const lb = outline.locate(end.b);
  if (la === undefined || lb === undefined || la.ring !== lb.ring || la.idx === lb.idx) return none;
  const arcs = ([1, -1] as const).map((dir) => ({
    pts: [end.a, ...outline.walk(la.ring, la.idx, lb.idx, dir)],
    len: outline.arcLength(la.ring, la.idx, lb.idx, dir),
  }));
  const body = (pts: Pt[]): boolean =>
    inner !== undefined && pts.slice(1, -1).some((q) => same(q, inner.a) || same(q, inner.b));
  const ok = arcs.filter((a) => !body(a.pts));
  const cap = (ok.length === 1 ? ok : arcs).reduce((x, y) => (y.len < x.len ? y : x));
  const P = cap.pts;
  const proj = (q: Pt): number => dot(q, out);
  // A step counts as outward only when it heads within ~75° of `out`: the end tangent comes from
  // chord midpoints and is never exact, and a square end's last edge must not count.
  const outward = (from: Pt, to: Pt): boolean =>
    proj(to) - proj(from) > CAP_MIN_OUTWARD * distance(from, to) + 1e-9;
  // Nor may the cap grow much wider than the stroke: a wide spur at the end is not satin.
  const widest = Math.max(CAP_MAX_GROWTH * distance(end.a, end.b), distance(end.a, end.b) + 2 * d);
  let i = 0;
  let j = P.length - 1;
  while (i + 1 < j) {
    const canI = outward(P[i]!, P[i + 1]!) && distance(P[i + 1]!, P[j]!) <= widest;
    const canJ = outward(P[j]!, P[j - 1]!) && distance(P[i]!, P[j - 1]!) <= widest;
    if (!canI && !canJ) break;
    if (canI && (!canJ || proj(P[i]!) <= proj(P[j]!))) i++;
    else j--;
  }
  const a = P.slice(1, i + 1);
  const b = P.slice(j, P.length - 1).reverse();
  if (i + 1 === j && distance(P[i]!, P[j]!) <= 1.5 * d) {
    // Pointed or round: both rails end at the apex (K§3.6, "rails that share an end point").
    if (proj(P[j]!) > proj(P[i]!)) a.push(P[j]!);
    else b.push(P[i]!);
    return { a, b, rung: null };
  }
  return { a, b, rung: distance(P[i]!, P[j]!) > 1e-9 ? [P[i]!, P[j]!] : null };
}

/** cos 75°: the least outward share of a step along a terminal cap (see terminalCap). */
const CAP_MIN_OUTWARD = 0.26;
/** A terminal cap's rails stay within this × the end chord's length of each other. */
const CAP_MAX_GROWTH = 1.5;
