// Constrained Delaunay triangulation of a densified polygon (K§3.3, K§3.4 step 3): delaunator +
// constrainautor, keeping the inside by a half-edge flood fill, and falling back to GEOS's
// constrained Delaunay triangulation when the JS libraries throw. Original code (no upstream source).
//
// delaunator and constrainautor are loaded on first use only, by `loadOutlineLibs()`, so they stay
// out of the main app chunk.

import { InvalidPlanError } from '../errors';
import type { Geom } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import type ConstrainautorClass from '@kninnug/constrainautor';
import type DelaunatorClass from 'delaunator';

interface OutlineLibs {
  Delaunator: typeof DelaunatorClass;
  Constrainautor: typeof ConstrainautorClass;
}

let libs: OutlineLibs | undefined;
let loading: Promise<void> | undefined;

/**
 * Loads the triangulation libraries (delaunator 5.1.0, constrainautor 4.1.0) once. Call it, and
 * await it, before the first `analyseOutline`. Concurrent calls share one load; a failed load is
 * not cached, so a later call can retry.
 */
export function loadOutlineLibs(): Promise<void> {
  loading ??= Promise.all([import('delaunator'), import('@kninnug/constrainautor')])
    .then(([d, c]) => {
      libs = { Delaunator: d.default, Constrainautor: c.default };
    })
    .catch((e: unknown) => {
      loading = undefined;
      throw e;
    });
  return loading;
}

function requireLibs(): OutlineLibs {
  if (libs === undefined) {
    throw new InvalidPlanError('outline: libraries not loaded (await loadOutlineLibs() first)');
  }
  return libs;
}

/** Throws unless `loadOutlineLibs()` has finished. */
export function assertOutlineLibsLoaded(): void {
  requireLibs();
}

/**
 * The inside triangles of a polygon, with their adjacency.
 *
 * Every triangle has a negative cross product (b − a) × (c − a): delaunator's winding, which is
 * counter-clockwise on screen (y down). Edge k of triangle t runs from `tris[3t + k]` to
 * `tris[3t + (k + 1) % 3]`.
 */
export interface Mesh {
  xs: Float64Array;
  ys: Float64Array;
  tris: Int32Array;
  /** The inside triangle across edge k of triangle t, or -1 where the edge is on the outline. */
  adj: Int32Array;
  /** Per vertex: its ring (0 = shell) and its index in that ring; -1 if it is in no ring. */
  ringOf: Int32Array;
  posOf: Int32Array;
  method: 'constrainautor' | 'geos';
}

export type TriangulateMethod = 'auto' | 'geos';

/**
 * Triangulates the polygon whose shell is `rings[0]` and holes are the rest (each ring without a
 * closing repeat, valid and non-crossing). `method: 'geos'` skips the JS path (tests use it to
 * exercise the fallback).
 */
export function triangulateRings(
  rings: Pt[][],
  geom: Geom,
  method: TriangulateMethod = 'auto',
): Mesh {
  if (method === 'auto') {
    const { Delaunator, Constrainautor } = requireLibs();
    try {
      return triangulateJs(rings, Delaunator, Constrainautor);
    } catch {
      // constrainautor throws on constraints it cannot honour (a vertex on another ring's edge,
      // nearly collinear runs); GEOS's triangulator handles those (K§3.3, K§6.4).
    }
  }
  return triangulateGeos(rings, geom);
}

/** Vertex table shared by both paths: exact duplicates (rings touching at a vertex) are merged. */
class Vertices {
  readonly xs: number[] = [];
  readonly ys: number[] = [];
  readonly ringOf: number[] = [];
  readonly posOf: number[] = [];
  private readonly index = new Map<string, number>();

  id(p: Pt, ring: number, pos: number): number {
    const key = `${p.x},${p.y}`;
    const found = this.index.get(key);
    if (found !== undefined) return found;
    const id = this.xs.length;
    this.index.set(key, id);
    this.xs.push(p.x);
    this.ys.push(p.y);
    this.ringOf.push(ring);
    this.posOf.push(pos);
    return id;
  }

  lookup(p: Pt): number | undefined {
    return this.index.get(`${p.x},${p.y}`);
  }
}

function ringVertices(rings: Pt[][]): { verts: Vertices; ringIds: number[][] } {
  const verts = new Vertices();
  const ringIds = rings.map((r, ri) => r.map((p, pi) => verts.id(p, ri, pi)));
  return { verts, ringIds };
}

/** Absolute area enclosed by the rings (shell minus holes). */
function polygonArea(rings: Pt[][]): number {
  let total = 0;
  rings.forEach((r, i) => {
    let s = 0;
    for (let j = 0; j < r.length; j++) {
      const a = r[j]!;
      const b = r[(j + 1) % r.length]!;
      s += a.x * b.y - b.x * a.y;
    }
    total += i === 0 ? Math.abs(s) / 2 : -Math.abs(s) / 2;
  });
  return total;
}

function cross(xs: ArrayLike<number>, ys: ArrayLike<number>, a: number, b: number, c: number) {
  return (xs[b]! - xs[a]!) * (ys[c]! - ys[a]!) - (ys[b]! - ys[a]!) * (xs[c]! - xs[a]!);
}

function finish(
  verts: Vertices,
  tris: number[],
  adj: number[],
  rings: Pt[][],
  method: Mesh['method'],
): Mesh {
  const mesh: Mesh = {
    xs: Float64Array.from(verts.xs),
    ys: Float64Array.from(verts.ys),
    tris: Int32Array.from(tris),
    adj: Int32Array.from(adj),
    ringOf: Int32Array.from(verts.ringOf),
    posOf: Int32Array.from(verts.posOf),
    method,
  };
  // The inside triangles must tile the polygon exactly; anything else means a constraint was lost.
  let area = 0;
  for (let t = 0; t < mesh.tris.length; t += 3) {
    area -= cross(mesh.xs, mesh.ys, mesh.tris[t]!, mesh.tris[t + 1]!, mesh.tris[t + 2]!) / 2;
  }
  const want = polygonArea(rings);
  if (!(Math.abs(area - want) <= 1e-7 * Math.max(1, want))) {
    throw new Error(`outline: ${method} triangles cover ${area} mm², polygon is ${want} mm²`);
  }
  return mesh;
}

/**
 * Most segment tests one `constrainOne` call may make: 20 per point, plus 1,000. constrainautor
 * 4.1.0 can flip forever on long, nearly collinear densified edges (oswald '7' at 50 mm); every turn
 * of its flip loop tests a segment, so this bound turns that hang into a throw, and the GEOS
 * fallback takes over. A constraint crosses each triangulation edge at most a few times, so honest
 * work stays far below it.
 */
const STEPS_PER_POINT = 20;
const STEPS_BASE = 1000;

const guardedClasses = new WeakMap<object, OutlineLibs['Constrainautor']>();

/**
 * `Constrainautor` with a step budget on each `constrainOne`. This leans on constrainautor 4.1.0's
 * internals (#60): `constrainOne` resets the count and `intersectSegments`, which its flip loop
 * calls through `this` on every turn, spends it. Should an upgrade rename either or stop calling
 * `intersectSegments` that way, the cap would silently go and the hang come back, so the version
 * is pinned and `test/outline/triangulate.test.ts` checks both hooks.
 */
function guarded(Base: OutlineLibs['Constrainautor']): OutlineLibs['Constrainautor'] {
  const hit = guardedClasses.get(Base);
  if (hit !== undefined) return hit;
  class Guarded extends Base {
    private steps = 0;
    private limit = 0;
    constrainOne(segP1: number, segP2: number): number {
      this.steps = 0;
      this.limit = STEPS_PER_POINT * (this.del.coords.length >> 1) + STEPS_BASE;
      return super.constrainOne(segP1, segP2);
    }
    intersectSegments(p1: number, p2: number, p3: number, p4: number): boolean {
      if (++this.steps > this.limit) throw new Error('outline: constrainautor step budget spent');
      return super.intersectSegments(p1, p2, p3, p4);
    }
  }
  guardedClasses.set(Base, Guarded);
  return Guarded;
}

function triangulateJs(
  rings: Pt[][],
  Delaunator: OutlineLibs['Delaunator'],
  Constrainautor: OutlineLibs['Constrainautor'],
): Mesh {
  const { verts, ringIds } = ringVertices(rings);
  const coords = new Float64Array(verts.xs.length * 2);
  for (let i = 0; i < verts.xs.length; i++) {
    coords[2 * i] = verts.xs[i]!;
    coords[2 * i + 1] = verts.ys[i]!;
  }
  const edges: [number, number][] = [];
  for (const ids of ringIds) {
    for (let j = 0; j < ids.length; j++) {
      const a = ids[j]!;
      const b = ids[(j + 1) % ids.length]!;
      if (a !== b) edges.push([a, b]);
    }
  }
  const del = new Delaunator(coords);
  const con = new (guarded(Constrainautor))(del);
  con.constrainAll(edges);
  con.delaunify();

  const { triangles, halfedges } = del;
  const nt = triangles.length / 3;
  // Half-edge flood fill (K§3.3): start from the hull (inside exactly when the hull edge is a
  // constraint) and flip inside/outside on every constrained edge crossed.
  const state = new Int8Array(nt).fill(-1);
  const queue: number[] = [];
  for (let e = 0; e < triangles.length; e++) {
    if (halfedges[e] !== -1) continue;
    const t = (e / 3) | 0;
    const s = con.isConstrained(e) ? 1 : 0;
    if (state[t] === -1) {
      state[t] = s;
      queue.push(t);
    } else if (state[t] !== s) throw new Error('outline: inconsistent hull');
  }
  for (let qi = 0; qi < queue.length; qi++) {
    const t = queue[qi]!;
    for (let k = 0; k < 3; k++) {
      const e = 3 * t + k;
      const o = halfedges[e]!;
      if (o === -1) continue;
      const u = (o / 3) | 0;
      const s = con.isConstrained(e) ? 1 - state[t]! : state[t]!;
      if (state[u] === -1) {
        state[u] = s;
        queue.push(u);
      } else if (state[u] !== s) throw new Error('outline: inconsistent inside/outside');
    }
  }

  const newId = new Int32Array(nt).fill(-1);
  let count = 0;
  for (let t = 0; t < nt; t++) if (state[t] === 1) newId[t] = count++;
  const tris: number[] = new Array<number>(count * 3);
  const adj: number[] = new Array<number>(count * 3);
  for (let t = 0; t < nt; t++) {
    const n = newId[t]!;
    if (n < 0) continue;
    for (let k = 0; k < 3; k++) {
      const e = 3 * t + k;
      tris[3 * n + k] = triangles[e]!;
      const o = halfedges[e]!;
      adj[3 * n + k] = o === -1 || con.isConstrained(e) ? -1 : newId[(o / 3) | 0]!;
    }
  }
  return finish(verts, tris, adj, rings, 'constrainautor');
}

function triangulateGeos(rings: Pt[][], geom: Geom): Mesh {
  const { verts } = ringVertices(rings);
  const poly = geom.polygon(rings[0]!, rings.slice(1));
  let raw: Pt[][];
  try {
    raw = geom.constrainedDelaunay(poly);
  } finally {
    geom.dispose(poly);
  }
  const tris: number[] = [];
  for (const t of raw) {
    if (t.length !== 3) continue;
    // GEOS adds no vertices, so every corner is one of the rings' points.
    const ids = t.map((p) => verts.lookup(p) ?? verts.id(p, -1, -1)) as [number, number, number];
    const c = cross(verts.xs, verts.ys, ids[0], ids[1], ids[2]);
    if (c === 0) continue;
    if (c > 0) tris.push(ids[0], ids[2], ids[1]);
    else tris.push(ids[0], ids[1], ids[2]);
  }
  // Adjacency by shared edge.
  const nv = verts.xs.length;
  const firstOwner = new Map<number, number>();
  const adj: number[] = new Array<number>(tris.length).fill(-1);
  for (let e = 0; e < tris.length; e++) {
    const a = tris[e]!;
    const b = tris[e % 3 === 2 ? e - 2 : e + 1]!;
    const key = Math.min(a, b) * nv + Math.max(a, b);
    const other = firstOwner.get(key);
    if (other === undefined) firstOwner.set(key, e);
    else {
      adj[e] = (other / 3) | 0;
      adj[other] = (e / 3) | 0;
    }
  }
  return finish(verts, tris, adj, rings, 'geos');
}
