// The chordal-axis skeleton of a polygon (algorithm 7, K§3.4 steps 1-6 and the first bullet of
// step 7): prepare the outline, densify, triangulate, class each triangle by its boundary edges
// (with the ear-hug rule), chain sleeves into limbs with chords and widths, mark spurs, merge
// junction clusters and dissolve junctions left with fewer than three real limbs (unless large).
// Original code (no upstream source). It works on any polygon in mm and knows nothing of fonts.

import { InvalidPlanError } from '../errors';
import type { Geom, GeomHandle, PolygonRings } from '../geometry/geos';
import { nonzeroUnion } from '../geometry/nonzero';
import type { Pt } from '../geometry/point';
import {
  JUNCTION_CLUSTER_RATIO,
  OUTLINE_PRECISION_MM,
  resolveOutlineParams,
  type OutlineParams,
} from './params';
import { assertOutlineLibsLoaded, triangulateRings, type Mesh } from './triangulate';

/**
 * A chord: an internal edge of the triangulation, from one side of a stroke to the other. `a` and
 * `b` are outline vertices; along a limb every `a` lies on the same side. `widthMM` is 2 × the
 * distance from `mid` to the outline. `tri` is the triangle (index into `SkeletonPart.triangles`)
 * the limb enters when it crosses the chord in its own direction.
 */
export interface Chord {
  a: Pt;
  b: Pt;
  mid: Pt;
  widthMM: number;
  tri: number;
}

/**
 * How a limb ends. `terminal`: the outline closes it off; `tri` is the end triangle, or, for a
 * limb whose junction dissolved into a cap (the only real limb left there), the junction triangle
 * at its mouth. Spurs that were caps of that junction end at their own mouth triangle, so a limb
 * and its caps can be matched by triangle. `junction`: it ends at `SkeletonPart.nodes[node]`.
 */
export type LimbEnd = { kind: 'terminal'; tri: number } | { kind: 'junction'; node: number };

export interface Limb {
  id: number;
  /** In limb order, from `ends[0]` to `ends[1]` (for a loop, round it once). */
  chords: Chord[];
  /** `null` for a closed loop. */
  ends: [LimbEnd, LimbEnd] | null;
  /** Length of the polyline through the chord midpoints (closed for a loop). */
  lengthMM: number;
  medianWidthMM: number;
  maxWidthMM: number;
  /** A short limb with a terminal end (K§3.4 step 6): a corner, short serif or nub. Kept in `limbs`. */
  spur: boolean;
}

export interface JunctionNode {
  id: number;
  /** Its junction triangles, plus those of the short limbs merged into it and of its spurs, ascending. */
  tris: number[];
  /** Every limb ending here, spurs included, ascending. */
  limbs: number[];
  areaMM2: number;
  /** Area-weighted centroid of `tris`. */
  center: Pt;
}

export interface SkeletonPart {
  /** The prepared, densified outline (closed rings, first point repeated), which every chord end lies on. */
  polygon: PolygonRings;
  limbs: Limb[];
  nodes: JunctionNode[];
  /** Every inside triangle of the triangulation, in index order. */
  triangles: [Pt, Pt, Pt][];
  /** The densify step d (K§3.4 step 2). */
  densifyMM: number;
}

export interface Skeleton {
  parts: SkeletonPart[];
  dropped: { reason: 'tiny-part' | 'hole-too-small'; areaMM2: number }[];
}

/**
 * The skeleton of the nonzero union of `rings` (mm, any orientation, overlaps allowed). Parts and
 * holes under `minPartAreaMM2` are dropped and reported. Throws `InvalidPlanError` for non-finite
 * input or bad parameters, and `InvalidPlanError('outline too complex: …')` past the work budget.
 * Call `await loadOutlineLibs()` once first.
 */
export function analyseOutline(
  rings: Pt[][],
  geom: Geom,
  params?: Partial<OutlineParams>,
): Skeleton {
  assertOutlineLibsLoaded();
  const p = resolveOutlineParams(params);
  for (const r of rings) {
    for (const q of r) {
      if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) {
        throw new InvalidPlanError(`outline: non-finite coordinate (${q.x}, ${q.y})`);
      }
    }
  }

  const dropped: Skeleton['dropped'] = [];
  const parts: SkeletonPart[] = [];
  let triangles = 0;
  for (const poly of prepareOutline(rings, geom)) {
    const kept = dropSmall(poly, p.minPartAreaMM2, dropped);
    if (kept === null) continue;
    const { holes, area } = kept;
    const part = analysePart(poly.shell, holes, area, geom, p, triangles);
    triangles += part.triangles.length;
    parts.push(part);
  }
  return { parts, dropped };
}

/**
 * @internal K§3.4 step 1's drops: the holes under `minAreaMM2`, then the part when what is left of
 * it is under `minAreaMM2`, each pushed onto `dropped`. Returns the holes kept and the part's area
 * less theirs, or null when the part is dropped. analyseOutline and outlineToElements (emit.ts)
 * both drop with it, so they agree on what is dropped (#58).
 */
export function dropSmall(
  poly: { shell: Pt[]; holes: Pt[][] },
  minAreaMM2: number,
  dropped: Skeleton['dropped'],
): { holes: Pt[][]; area: number } | null {
  const holes: Pt[][] = [];
  for (const h of poly.holes) {
    const a = Math.abs(signedArea(h));
    if (a < minAreaMM2) dropped.push({ reason: 'hole-too-small', areaMM2: a });
    else holes.push(h);
  }
  const area =
    Math.abs(signedArea(poly.shell)) - holes.reduce((s, h) => s + Math.abs(signedArea(h)), 0);
  if (area < minAreaMM2) {
    dropped.push({ reason: 'tiny-part', areaMM2: area });
    return null;
  }
  return { holes, area };
}

// ---------------------------------------------------------------------------------------------
// Step 1: prepare.

/** Open ring (closing repeat removed). */
function open(r: Pt[]): Pt[] {
  const f = r[0];
  const l = r[r.length - 1];
  return r.length > 1 && f !== undefined && l !== undefined && f.x === l.x && f.y === l.y
    ? r.slice(0, -1)
    : r;
}

function closed(r: Pt[]): Pt[] {
  return r.length > 0 ? [...r, r[0]!] : r;
}

function signedArea(r: Pt[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!;
    const b = r[(i + 1) % r.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

/**
 * Step 1 without the drops: the nonzero union, snapped to the precision grid, as open rings, its
 * polygons ordered by bounds minX, then minY. Not validated: callers check coordinates first.
 * outlineToElements (emit.ts) uses it to analyse each connected part on its own.
 */
export function prepareOutline(rings: Pt[][], geom: Geom): PolygonRings[] {
  const union = nonzeroUnion(rings, geom);
  if (union.length === 0) return [];
  const owned: GeomHandle[] = [];
  try {
    const mp = geom.multiPolygon(union);
    owned.push(mp);
    const snapped = geom.setPrecision(mp, OUTLINE_PRECISION_MM);
    owned.push(snapped);
    if (geom.isEmpty(snapped)) return [];
    const t = geom.typeOf(snapped);
    if (t !== 'Polygon' && t !== 'MultiPolygon') return [];
    const out = geom
      .polygonRings(snapped)
      .map((q) => ({ shell: open(q.shell), holes: q.holes.map(open).filter((h) => h.length >= 3) }))
      .filter((q) => q.shell.length >= 3);
    const minOf = (q: PolygonRings, k: 'x' | 'y'): number => Math.min(...q.shell.map((v) => v[k]));
    return out
      .map((q) => ({ q, x: minOf(q, 'x'), y: minOf(q, 'y') }))
      .sort((a, b) => a.x - b.x || a.y - b.y)
      .map((e) => e.q);
  } finally {
    geom.dispose(...owned);
  }
}

// ---------------------------------------------------------------------------------------------
// Steps 2-6 (+ step 7, first bullet) for one connected part.

function analysePart(
  shell: Pt[],
  holes: Pt[][],
  area: number,
  geom: Geom,
  p: OutlineParams,
  trianglesSoFar: number,
): SkeletonPart {
  // Step 2: densify at d = clamp(w̃ / 6, min, max), w̃ = 2·area / perimeter.
  const ringsIn = [shell, ...holes];
  let perimeter = 0;
  let estimate = 0;
  for (const r of ringsIn) {
    for (let i = 0; i < r.length; i++) {
      const a = r[i]!;
      const b = r[(i + 1) % r.length]!;
      perimeter += Math.hypot(b.x - a.x, b.y - a.y);
    }
  }
  const wEst = (2 * area) / perimeter;
  const d = Math.min(p.densifyMaxMM, Math.max(p.densifyMinMM, wEst / 6));
  for (const r of ringsIn) {
    for (let i = 0; i < r.length; i++) {
      const a = r[i]!;
      const b = r[(i + 1) % r.length]!;
      estimate += Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / d));
    }
  }
  if (estimate > p.maxPointsPerPart) {
    throw new InvalidPlanError(
      `outline too complex: a part needs ${estimate} points at ${d} mm (max ${p.maxPointsPerPart})`,
    );
  }
  const rings = densifyRings(shell, holes, d, geom);
  const points = rings.reduce((s, r) => s + r.length, 0);
  if (points > p.maxPointsPerPart) {
    throw new InvalidPlanError(
      `outline too complex: a part has ${points} points (max ${p.maxPointsPerPart})`,
    );
  }

  // Step 3: triangulate.
  const mesh = triangulateRings(rings, geom);
  const nt = mesh.tris.length / 3;
  if (trianglesSoFar + nt > p.maxTrianglesPerCall) {
    throw new InvalidPlanError(
      `outline too complex: ${trianglesSoFar + nt} triangles (max ${p.maxTrianglesPerCall})`,
    );
  }

  const triangles: [Pt, Pt, Pt][] = [];
  for (let t = 0; t < nt; t++) {
    triangles.push([
      vtx(mesh, mesh.tris[3 * t]!),
      vtx(mesh, mesh.tris[3 * t + 1]!),
      vtx(mesh, mesh.tris[3 * t + 2]!),
    ]);
  }
  const { limbs, nodes } = skeletonOf(mesh, rings, d, p);
  return {
    polygon: { shell: closed(rings[0]!), holes: rings.slice(1).map(closed) },
    limbs,
    nodes,
    triangles,
    densifyMM: d,
  };
}

function densifyRings(shell: Pt[], holes: Pt[][], d: number, geom: Geom): Pt[][] {
  const poly = geom.polygon(shell, holes);
  let dense: GeomHandle | undefined;
  try {
    dense = geom.densify(poly, d);
    const [q] = geom.polygonRings(dense);
    if (q === undefined) throw new Error('outline: densify lost the polygon');
    return [open(q.shell), ...q.holes.map(open)];
  } finally {
    geom.dispose(poly, ...(dense === undefined ? [] : [dense]));
  }
}

function vtx(mesh: Mesh, v: number): Pt {
  return { x: mesh.xs[v]!, y: mesh.ys[v]! };
}

// ---------------------------------------------------------------------------------------------
// Widths: uniform grid over the outline's segments (K§3.4 step 5), no GEOS calls per chord.

class SegmentGrid {
  private readonly x0: number;
  private readonly y0: number;
  private readonly cell: number;
  private readonly nx: number;
  private readonly ny: number;
  private readonly start: Int32Array;
  private readonly items: Int32Array;
  private readonly seg: Float64Array;

  constructor(rings: Pt[][], d: number) {
    const segs: number[] = [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const r of rings) {
      for (let i = 0; i < r.length; i++) {
        const a = r[i]!;
        const b = r[(i + 1) % r.length]!;
        segs.push(a.x, a.y, b.x, b.y);
        minX = Math.min(minX, a.x);
        minY = Math.min(minY, a.y);
        maxX = Math.max(maxX, a.x);
        maxY = Math.max(maxY, a.y);
      }
    }
    this.seg = Float64Array.from(segs);
    const n = segs.length / 4;
    // About one segment per cell, but never finer than 4 d (cells of a few segments each).
    this.cell = Math.max(4 * d, Math.sqrt(((maxX - minX) * (maxY - minY)) / Math.max(1, n)));
    this.x0 = minX;
    this.y0 = minY;
    this.nx = Math.max(1, Math.floor((maxX - minX) / this.cell) + 1);
    this.ny = Math.max(1, Math.floor((maxY - minY) / this.cell) + 1);
    const counts = new Int32Array(this.nx * this.ny + 1);
    const cellsOf = (i: number, visit: (c: number) => void): void => {
      const s = this.seg;
      const cx0 = this.cx(Math.min(s[4 * i]!, s[4 * i + 2]!));
      const cx1 = this.cx(Math.max(s[4 * i]!, s[4 * i + 2]!));
      const cy0 = this.cy(Math.min(s[4 * i + 1]!, s[4 * i + 3]!));
      const cy1 = this.cy(Math.max(s[4 * i + 1]!, s[4 * i + 3]!));
      for (let y = cy0; y <= cy1; y++) for (let x = cx0; x <= cx1; x++) visit(y * this.nx + x);
    };
    for (let i = 0; i < n; i++) cellsOf(i, (c) => counts[c + 1]!++);
    for (let c = 0; c < this.nx * this.ny; c++) counts[c + 1]! += counts[c]!;
    this.start = counts.slice();
    const fill = counts.slice();
    this.items = new Int32Array(counts[this.nx * this.ny]!);
    for (let i = 0; i < n; i++) cellsOf(i, (c) => (this.items[fill[c]!++] = i));
  }

  private cx(x: number): number {
    return Math.min(this.nx - 1, Math.max(0, Math.floor((x - this.x0) / this.cell)));
  }

  private cy(y: number): number {
    return Math.min(this.ny - 1, Math.max(0, Math.floor((y - this.y0) / this.cell)));
  }

  /** Distance from `q` to the nearest outline segment. */
  distance(q: Pt): number {
    const cx = this.cx(q.x);
    const cy = this.cy(q.y);
    let best = Infinity;
    const maxRing = Math.max(this.nx, this.ny);
    for (let k = 0; k <= maxRing; k++) {
      for (let y = cy - k; y <= cy + k; y++) {
        if (y < 0 || y >= this.ny) continue;
        const edge = y === cy - k || y === cy + k;
        for (let x = cx - k; x <= cx + k; x += edge ? 1 : 2 * k) {
          if (x >= 0 && x < this.nx) best = Math.min(best, this.cellDistance(y * this.nx + x, q));
          if (k === 0) break;
        }
      }
      // Anything not yet seen lies in a cell at ring k + 1 or further: at least k cells away.
      if (best <= k * this.cell) break;
    }
    return best;
  }

  private cellDistance(c: number, q: Pt): number {
    let best = Infinity;
    const s = this.seg;
    for (let j = this.start[c]!; j < this.start[c + 1]!; j++) {
      const i = this.items[j]!;
      const ax = s[4 * i]!;
      const ay = s[4 * i + 1]!;
      const dx = s[4 * i + 2]! - ax;
      const dy = s[4 * i + 3]! - ay;
      const len2 = dx * dx + dy * dy;
      let t = len2 > 0 ? ((q.x - ax) * dx + (q.y - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      best = Math.min(best, Math.hypot(ax + t * dx - q.x, ay + t * dy - q.y));
    }
    return best;
  }
}

// ---------------------------------------------------------------------------------------------
// Steps 4-6 and 7 (clusters).

/** Internal end: terminal at a triangle, junction at a J triangle, or none (loop). */
type End = { kind: 'T'; tri: number } | { kind: 'J'; tri: number };

interface WorkLimb {
  chords: Chord[];
  /** Triangles walked, end triangles included (a loop repeats its first). */
  seq: number[];
  ends: [End, End] | null;
  spur: boolean;
  alive: boolean;
}

function skeletonOf(
  mesh: Mesh,
  rings: Pt[][],
  d: number,
  p: OutlineParams,
): { limbs: Limb[]; nodes: JunctionNode[] } {
  const nt = mesh.tris.length / 3;
  const { tris, adj } = mesh;

  // Step 4: classify, with the ear-hug rule.
  const cum = rings.map((r) => {
    const c = new Float64Array(r.length + 1);
    for (let i = 0; i < r.length; i++) {
      const a = r[i]!;
      const b = r[(i + 1) % r.length]!;
      c[i + 1] = c[i]! + Math.hypot(b.x - a.x, b.y - a.y);
    }
    return c;
  });
  const link = new Int32Array(nt * 3);
  const kind = new Uint8Array(nt); // number of boundary edges: 0 J, 1 S, 2 T, 3 I
  for (let t = 0; t < nt; t++) {
    for (let k = 0; k < 3; k++) {
      let n = adj[3 * t + k]!;
      if (n !== -1 && p.hugRatio > 0) {
        const u = tris[3 * t + k]!;
        const v = tris[3 * t + ((k + 1) % 3)]!;
        const ru = mesh.ringOf[u]!;
        if (ru >= 0 && ru === mesh.ringOf[v]) {
          const c = cum[ru]!;
          const total = c[c.length - 1]!;
          const along = Math.abs(c[mesh.posOf[u]!]! - c[mesh.posOf[v]!]!);
          const arc = Math.min(along, total - along);
          const len = Math.hypot(mesh.xs[v]! - mesh.xs[u]!, mesh.ys[v]! - mesh.ys[u]!);
          if (arc <= p.hugRatio * len) n = -1;
        }
      }
      link[3 * t + k] = n;
      if (n === -1) kind[t]!++;
    }
  }

  // Step 5: chain sleeves into limbs.
  const grid = new SegmentGrid(rings, d);
  const chordOf = (t: number, k: number, next: number): Chord => {
    const u = tris[3 * t + k]!;
    const v = tris[3 * t + ((k + 1) % 3)]!;
    const a = vtx(mesh, u);
    const b = vtx(mesh, v);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    return { a, b, mid, widthMM: 2 * grid.distance(mid), tri: next };
  };
  /** Edge of `t` leading back to `from`. */
  const edgeTo = (t: number, from: number): number => {
    for (let k = 0; k < 3; k++) if (link[3 * t + k] === from) return k;
    throw new Error('outline: broken adjacency');
  };
  const edgeDone = new Uint8Array(nt * 3);
  const sleeveDone = new Uint8Array(nt);
  const work: WorkLimb[] = [];

  const walk = (t0: number, k0: number): WorkLimb => {
    const chords: Chord[] = [];
    const seq = [t0];
    let cur = t0;
    let k = k0;
    for (;;) {
      const next = link[3 * cur + k]!;
      edgeDone[3 * cur + k] = 1;
      const back = edgeTo(next, cur);
      edgeDone[3 * next + back] = 1;
      chords.push(chordOf(cur, k, next));
      seq.push(next);
      if (kind[next] !== 1 || next === t0) break;
      sleeveDone[next] = 1;
      let exit = -1;
      for (let j = 0; j < 3; j++) if (j !== back && link[3 * next + j] !== -1) exit = j;
      cur = next;
      k = exit;
    }
    return { chords, seq, ends: null, spur: false, alive: true };
  };
  const endAt = (t: number): End => (kind[t] === 0 ? { kind: 'J', tri: t } : { kind: 'T', tri: t });

  for (let t = 0; t < nt; t++) {
    if (kind[t] === 1 || kind[t] === 3) continue;
    for (let k = 0; k < 3; k++) {
      if (link[3 * t + k] === -1 || edgeDone[3 * t + k]) continue;
      const l = walk(t, k);
      l.ends = [endAt(t), endAt(l.seq[l.seq.length - 1]!)];
      work.push(l);
    }
  }
  // Whatever sleeves are left form closed loops.
  for (let t = 0; t < nt; t++) {
    if (kind[t] !== 1 || sleeveDone[t]) continue;
    sleeveDone[t] = 1;
    let k = 0;
    while (link[3 * t + k] === -1) k++;
    work.push(walk(t, k));
  }

  // Step 6: spurs.
  for (const l of work) {
    if (l.ends === null) continue;
    if (l.ends[0].kind !== 'T' && l.ends[1].kind !== 'T') continue;
    const { lengthMM, maxWidthMM } = measure(l.chords, false);
    l.spur = lengthMM < Math.max(p.spurRatio * maxWidthMM, p.spurMinMM);
  }

  // Step 7, first bullet: junctions joined by a limb shorter than its width merge.
  const parent = new Int32Array(nt);
  for (let t = 0; t < nt; t++) parent[t] = t;
  const find = (t: number): number => {
    while (parent[t] !== t) {
      parent[t] = parent[parent[t]!]!;
      t = parent[t]!;
    }
    return t;
  };
  const absorbed: WorkLimb[] = [];
  for (const l of work) {
    if (l.ends === null || l.ends[0].kind !== 'J' || l.ends[1].kind !== 'J') continue;
    const { lengthMM, maxWidthMM } = measure(l.chords, false);
    if (lengthMM < JUNCTION_CLUSTER_RATIO * maxWidthMM) {
      const ra = find(l.ends[0].tri);
      const rb = find(l.ends[1].tri);
      if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
      l.alive = false;
      absorbed.push(l);
    }
  }
  // Cluster id = its smallest junction triangle (union keeps the smaller root).
  const clusterOf = (t: number): number => find(t);

  // Attachments: the (limb, end) pairs at each cluster.
  const att = new Map<number, { limb: number; end: 0 | 1 }[]>();
  const clusters: number[] = [];
  for (let t = 0; t < nt; t++) {
    if (kind[t] === 0 && clusterOf(t) === t) {
      clusters.push(t);
      att.set(t, []);
    }
  }
  work.forEach((l, i) => {
    if (!l.alive || l.ends === null) return;
    for (const e of [0, 1] as const) {
      const end = l.ends[e];
      if (end.kind === 'J') att.get(clusterOf(end.tri))!.push({ limb: i, end: e });
    }
  });

  // A cluster's area: its junction triangles, the short limbs merged into it and its spurs (the
  // triangles its node would own).
  const triArea = (t: number): number => {
    const [a, b, c] = [tris[3 * t]!, tris[3 * t + 1]!, tris[3 * t + 2]!];
    return (
      Math.abs(
        (mesh.xs[b]! - mesh.xs[a]!) * (mesh.ys[c]! - mesh.ys[a]!) -
          (mesh.ys[b]! - mesh.ys[a]!) * (mesh.xs[c]! - mesh.xs[a]!),
      ) / 2
    );
  };
  const clusterArea = new Map<number, number>();
  const addArea = (c: number, t: number): void => {
    clusterArea.set(c, (clusterArea.get(c) ?? 0) + triArea(t));
  };
  for (let t = 0; t < nt; t++) if (kind[t] === 0) addArea(clusterOf(t), t);
  for (const l of absorbed) {
    for (const t of l.seq.slice(1, -1)) addArea(clusterOf((l.ends![0] as End).tri), t);
  }
  for (const c of clusters) {
    for (const a of att.get(c)!) {
      const l = work[a.limb]!;
      if (!l.spur) continue;
      for (const t of a.end === 0 ? l.seq.slice(1) : l.seq.slice(0, -1)) addArea(c, t);
    }
  }

  const bigJoint = (c: number, real: { limb: number }[]): boolean => {
    if (real.length !== 2) return false;
    const w =
      (measure(work[real[0]!.limb]!.chords, false).medianWidthMM +
        measure(work[real[1]!.limb]!.chords, false).medianWidthMM) /
      2;
    return (clusterArea.get(c) ?? 0) > p.junctionFillAreaFactor * w * w;
  };

  // Junctions left with fewer than three real limbs: one → a cap (terminal end), two → the limbs
  // join through it, none → kept as a node (a blob of spurs). Two real limbs at a junction larger
  // than junctionFillAreaFactor × w² (w their mean median width) stay a node: K§3.4 step 7 makes
  // such a node a fill, and joined through it the satin's rails would wrap round the whole blob
  // (the centre of a heavy X or K, where the short arms merged into the junction).
  const kept: number[] = [];
  for (const c of clusters) {
    const list = att.get(c)!;
    const real = list.filter((a) => !work[a.limb]!.spur);
    if (real.length >= 3 || real.length === 0 || bigJoint(c, real)) {
      kept.push(c);
      continue;
    }
    for (const a of list) {
      const l = work[a.limb]!;
      if (!l.spur && real.length === 2) continue;
      l.ends![a.end] = { kind: 'T', tri: (l.ends![a.end] as End).tri };
    }
    if (real.length === 2) joinThrough(work, att, clusterOf, real[0]!, real[1]!);
  }

  // Final numbering: limbs in discovery order, nodes by smallest triangle.
  const limbIds = new Int32Array(work.length).fill(-1);
  const limbs: Limb[] = [];
  work.forEach((l, i) => {
    if (!l.alive) return;
    limbIds[i] = limbs.length;
    limbs.push({
      id: limbs.length,
      chords: l.chords,
      ends: null,
      lengthMM: 0,
      medianWidthMM: 0,
      maxWidthMM: 0,
      spur: l.spur,
    });
  });
  const nodeOf = new Map<number, number>();
  kept.forEach((c, i) => nodeOf.set(c, i));
  const nodeTris: number[][] = kept.map(() => []);
  for (let t = 0; t < nt; t++)
    if (kind[t] === 0 && nodeOf.has(clusterOf(t))) nodeTris[nodeOf.get(clusterOf(t))!]!.push(t);
  for (const l of absorbed) {
    const n = nodeOf.get(clusterOf((l.ends![0] as End).tri));
    if (n !== undefined) nodeTris[n]!.push(...l.seq.slice(1, -1));
  }
  const nodeLimbs: number[][] = kept.map(() => []);
  work.forEach((l, i) => {
    if (!l.alive) return;
    const out = limbs[limbIds[i]!]!;
    const m = measure(l.chords, l.ends === null);
    out.lengthMM = m.lengthMM;
    out.medianWidthMM = m.medianWidthMM;
    out.maxWidthMM = m.maxWidthMM;
    if (l.ends === null) return;
    out.ends = l.ends.map((e, which): LimbEnd => {
      if (e.kind === 'T') return { kind: 'terminal', tri: e.tri };
      const node = nodeOf.get(clusterOf(e.tri))!;
      nodeLimbs[node]!.push(out.id);
      // A spur's triangles join its junction (K§3.4 step 6).
      if (l.spur) nodeTris[node]!.push(...(which === 0 ? l.seq.slice(1) : l.seq.slice(0, -1)));
      return { kind: 'junction', node };
    }) as [LimbEnd, LimbEnd];
  });

  const nodes: JunctionNode[] = kept.map((_, i) => {
    const ts = [...new Set(nodeTris[i])].sort((a, b) => a - b);
    let area = 0;
    let cx = 0;
    let cy = 0;
    for (const t of ts) {
      const [a, b, c] = [tris[3 * t]!, tris[3 * t + 1]!, tris[3 * t + 2]!];
      const ar =
        Math.abs(
          (mesh.xs[b]! - mesh.xs[a]!) * (mesh.ys[c]! - mesh.ys[a]!) -
            (mesh.ys[b]! - mesh.ys[a]!) * (mesh.xs[c]! - mesh.xs[a]!),
        ) / 2;
      area += ar;
      cx += (ar * (mesh.xs[a]! + mesh.xs[b]! + mesh.xs[c]!)) / 3;
      cy += (ar * (mesh.ys[a]! + mesh.ys[b]! + mesh.ys[c]!)) / 3;
    }
    return {
      id: i,
      tris: ts,
      limbs: [...new Set(nodeLimbs[i])].sort((a, b) => a - b),
      areaMM2: area,
      center: area > 0 ? { x: cx / area, y: cy / area } : vtx(mesh, tris[3 * ts[0]!]!),
    };
  });
  return { limbs, nodes };
}

/** Joins limbs `x` and `y` through the junction they meet at (both attachments are at it). */
function joinThrough(
  work: WorkLimb[],
  att: Map<number, { limb: number; end: 0 | 1 }[]>,
  clusterOf: (t: number) => number,
  x: { limb: number; end: 0 | 1 },
  y: { limb: number; end: 0 | 1 },
): void {
  const A = work[x.limb]!;
  if (x.limb === y.limb) {
    // Both ends of one limb: it becomes a closed loop through the junction.
    A.ends = null;
    return;
  }
  const B = work[y.limb]!;
  if (x.end === 0) reverse(A); // A now ends at the junction
  if (y.end === 1) reverse(B); // B now starts at it
  const farA = A.ends![0];
  const farB = B.ends![1];
  // Point the far clusters' attachments at the joined limb (kept in A's slot).
  const repoint = (far: End, limb: number, oldEnd: 0 | 1, newEnd: 0 | 1): void => {
    if (far.kind !== 'J') return;
    const list = att.get(clusterOf(far.tri))!;
    const entry = list.find((a) => a.limb === limb && a.end === oldEnd);
    if (entry !== undefined) {
      entry.limb = x.limb;
      entry.end = newEnd;
    }
  };
  repoint(farA, x.limb, x.end === 0 ? 1 : 0, 0);
  repoint(farB, y.limb, y.end === 1 ? 0 : 1, 1);
  A.chords = [...A.chords, ...B.chords];
  A.seq = [...A.seq, ...B.seq.slice(1)];
  A.ends = [farA, farB];
  B.alive = false;
}

/** Reverses a limb's direction: chords in reverse order, sides swapped, `tri` re-pointed. */
function reverse(l: WorkLimb): void {
  const seq = [...l.seq].reverse();
  l.chords = [...l.chords]
    .reverse()
    .map((c, i) => ({ a: c.b, b: c.a, mid: c.mid, widthMM: c.widthMM, tri: seq[i + 1]! }));
  l.seq = seq;
  if (l.ends !== null) l.ends = [l.ends[1], l.ends[0]];
}

function measure(
  chords: Chord[],
  loop: boolean,
): { lengthMM: number; medianWidthMM: number; maxWidthMM: number } {
  let length = 0;
  for (let i = 1; i < chords.length; i++) {
    length += Math.hypot(
      chords[i]!.mid.x - chords[i - 1]!.mid.x,
      chords[i]!.mid.y - chords[i - 1]!.mid.y,
    );
  }
  if (loop && chords.length > 1) {
    const f = chords[0]!.mid;
    const l = chords[chords.length - 1]!.mid;
    length += Math.hypot(f.x - l.x, f.y - l.y);
  }
  const w = chords.map((c) => c.widthMM).sort((a, b) => a - b);
  const n = w.length;
  const median = n === 0 ? 0 : n % 2 === 1 ? w[(n - 1) / 2]! : (w[n / 2 - 1]! + w[n / 2]!) / 2;
  return { lengthMM: length, medianWidthMM: median, maxWidthMM: n === 0 ? 0 : w[n - 1]! };
}
