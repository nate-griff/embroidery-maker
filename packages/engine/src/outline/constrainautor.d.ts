// Minimal typings for the parts of @kninnug/constrainautor 4.1.0 that triangulate.ts uses. The
// package's own "types" entry is its TypeScript source, which does not compile under this repo's
// strict settings (noUncheckedIndexedAccess), so tsconfig `paths` maps the module here instead.

export interface DelaunatorLike {
  coords: { readonly length: number; readonly [n: number]: number };
  triangles: { readonly length: number; [n: number]: number };
  halfedges: { readonly length: number; [n: number]: number };
  hull: { readonly length: number; readonly [n: number]: number };
}

/** Constrains a delaunator triangulation in place (Sloan's algorithm). */
export default class Constrainautor {
  constructor(del: DelaunatorLike, edges?: readonly [number, number][]);
  /** The triangulation it works on. */
  del: DelaunatorLike;
  /** Constrains the edge between two point ids; throws if it crosses a constrained edge or a point. */
  constrainOne(segP1: number, segP2: number): number;
  constrainAll(edges: readonly [number, number][]): this;
  /** Restores the Delaunay property on edges that are not constrained. */
  delaunify(deep?: boolean): this;
  isConstrained(edg: number): boolean;
  /** Whether segment p1-p2 crosses segment p3-p4 (point ids); constrainOne calls it on every step. */
  intersectSegments(p1: number, p2: number, p3: number, p4: number): boolean;
}
