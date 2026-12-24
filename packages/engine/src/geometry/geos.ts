// Lazy GEOS loader. geos-wasm (https://github.com/chrispahm/geos-wasm) is LGPL-3.0-or-later and is
// loaded dynamically, only from loadGeometry(), so it stays out of the main bundle.
//
// Wraps GEOS's C API (reentrant-free "default handle" variants) behind a small handle-based
// interface. Handles are plain numbers (GEOS geometry pointers) and must be disposed with
// dispose(), exactly once: there is no double-dispose guard, because a freed pointer can be handed
// out again by the next allocation, so a handle cannot tell "already disposed" from "a new
// geometry at the same address". Disposing twice, or using a handle after dispose, is a caller
// bug (heap corruption in the WebAssembly module). Every temporary heap pointer allocated here is
// freed before the call returns.

import { InvalidPlanError } from '../errors';
import type { Pt } from './point';

declare const handleBrand: unique symbol;
/** Opaque geometry handle: valid until passed to `dispose`. */
export type GeomHandle = number & { readonly [handleBrand]: true };

declare const preparedBrand: unique symbol;
/** Opaque prepared-geometry handle: valid until passed to `disposePrepared`, and only while its source geometry lives. */
export type PreparedHandle = number & { readonly [preparedBrand]: true };

export type GeomType =
  | 'Point'
  | 'LineString'
  | 'LinearRing'
  | 'Polygon'
  | 'MultiPoint'
  | 'MultiLineString'
  | 'MultiPolygon'
  | 'GeometryCollection';

export interface PolygonRings {
  shell: Pt[];
  holes: Pt[][];
}

export interface Geom {
  /** GEOS version string, for example `3.13.0-CAPI-1.19.0`. */
  readonly version: string;
  /** Polygon from an exterior ring and optional holes. Rings are closed automatically. */
  polygon(shell: Pt[], holes?: Pt[][]): GeomHandle;
  lineString(pts: Pt[]): GeomHandle;
  area(h: GeomHandle): number;
  length(h: GeomHandle): number;
  /**
   * Shapely's `buffer(distance, quad_segs=16)`; `quadSegs` is shapely's `quad_segs`, a whole
   * number >= 1 (else InvalidPlanError). `join` is `round` (the default, `GEOSBuffer`) or `mitre`
   * (`GEOSBufferWithStyle`, round caps, mitre limit 5).
   */
  buffer(h: GeomHandle, distance: number, quadSegs?: number, join?: 'round' | 'mitre'): GeomHandle;
  /**
   * Shapely's `offset_curve(distance)` (quad_segs 8, round join, mitre limit 5). A positive
   * distance offsets to the left (GEOS): toward +y for a line running along +x. The direction is
   * kept for either sign.
   */
  offsetCurve(h: GeomHandle, distance: number): GeomHandle;
  union(a: GeomHandle, b: GeomHandle): GeomHandle;
  difference(a: GeomHandle, b: GeomHandle): GeomHandle;
  intersection(a: GeomHandle, b: GeomHandle): GeomHandle;
  isValid(h: GeomHandle): boolean;
  makeValid(h: GeomHandle): GeomHandle;
  /** Point at `distance` along a line. */
  interpolate(h: GeomHandle, distance: number): Pt;
  /** Distance along a line of the point nearest to `p`. */
  project(h: GeomHandle, p: Pt): number;
  /** Polygon: exterior then holes. Line: one ring of coordinates. Multi geometries are flattened in order. */
  rings(h: GeomHandle): Pt[][];
  multiPolygon(polys: PolygonRings[]): GeomHandle;
  multiLineString(lines: Pt[][]): GeomHandle;
  point(p: Pt): GeomHandle;
  emptyCollection(): GeomHandle;
  typeOf(h: GeomHandle): GeomType;
  isEmpty(h: GeomHandle): boolean;
  /** Number of parts of a multi geometry or collection (1 for a simple geometry). */
  numParts(h: GeomHandle): number;
  /** A deep copy of the whole geometry; the caller disposes it. */
  clone(h: GeomHandle): GeomHandle;
  /** A clone of part `i`; the caller disposes it. */
  part(h: GeomHandle, i: number): GeomHandle;
  /** Coordinates of a Point, LineString or LinearRing. */
  coords(h: GeomHandle): Pt[];
  /** Shell and holes of each polygon of a Polygon or MultiPolygon. */
  polygonRings(h: GeomHandle): PolygonRings[];
  boundary(h: GeomHandle): GeomHandle;
  /**
   * `[minX, minY, maxX, maxY]`. An empty geometry has no extent: this throws `GEOS bounds failed`,
   * where shapely returns four NaNs (#31). Check `isEmpty` first.
   */
  bounds(h: GeomHandle): [number, number, number, number];
  distance(a: GeomHandle, b: GeomHandle): number;
  /** Nearest point on `a`, then nearest point on `b`. */
  nearestPoints(a: GeomHandle, b: GeomHandle): [Pt, Pt];
  symDifference(a: GeomHandle, b: GeomHandle): GeomHandle;
  unaryUnion(h: GeomHandle): GeomHandle;
  /** `GEOSNode`: the linework of `h` split at every crossing and touch, duplicates dissolved. */
  node(h: GeomHandle): GeomHandle;
  /**
   * `GEOSPolygonize`: a collection of the polygons (faces) enclosed by the given lines. The lines
   * stay owned by the caller. Holes of a face are its interior rings; nested faces are separate.
   */
  polygonize(lines: GeomHandle[]): GeomHandle;
  /** `GEOSPointOnSurface`: a point guaranteed to lie in the interior of a polygon. */
  pointOnSurface(h: GeomHandle): Pt;
  snap(a: GeomHandle, b: GeomHandle, tol: number): GeomHandle;
  /** Douglas-Peucker, not topology-preserving. */
  simplify(h: GeomHandle, tol: number): GeomHandle;
  /**
   * Shapely's `set_precision(h, grid, mode)`: coordinates rounded to `grid`, and the result keeps
   * that fixed precision model, so GEOS rounds the output of later unary operations on it (a
   * buffer) to the same grid. `valid_output` (the default, GEOS flags 0) repairs the topology the
   * rounding breaks and may rewrite the rings; `pointwise` (GEOS_PREC_NO_TOPO) only rounds each
   * coordinate, keeping every ring and its vertex order.
   */
  setPrecision(h: GeomHandle, grid: number, mode?: 'valid_output' | 'pointwise'): GeomHandle;
  /** Shapely's `segmentize`. */
  densify(h: GeomHandle, maxSegLen: number): GeomHandle;
  /**
   * `GEOSConstrainedDelaunayTriangulation`: the constrained Delaunay triangles of a polygon (or
   * multipolygon), inside it only, holes respected, no added vertices. Each triangle is its 3
   * corners, without the closing repeat. The input stays owned by the caller.
   */
  constrainedDelaunay(h: GeomHandle): Pt[][];
  crosses(a: GeomHandle, b: GeomHandle): boolean;
  intersects(a: GeomHandle, b: GeomHandle): boolean;
  /**
   * A prepared geometry over `h`. It reads `h`, so `h` must outlive it: dispose the prepared
   * geometry (`disposePrepared`) before `h`. `dispose(h)` refuses while one is still live (#31).
   */
  prepare(h: GeomHandle): PreparedHandle;
  preparedContains(p: PreparedHandle, h: GeomHandle): boolean;
  disposePrepared(p: PreparedHandle): void;
  /**
   * Frees each handle. Throws a plain `Error`, freeing none of them, when one still has a live
   * prepared geometry (#31: a prepared geometry left over a freed source reads freed memory).
   */
  dispose(...hs: GeomHandle[]): void;
}

// The slice of the geos-wasm API we use (its bundled typings are ambient, not importable).
export interface GeosModule {
  HEAPF64: Float64Array;
  _malloc(size: number): number;
  _free(ptr: number): void;
  getValue(ptr: number, type: string): number;
  HEAP32: Int32Array;
}
export interface GeosApi {
  Module: GeosModule;
  GEOSversion(): string;
  GEOSCoordSeq_copyFromBuffer(buf: number, size: number, hasZ: number, hasM: number): number;
  GEOSCoordSeq_copyToBuffer(s: number, buf: number, hasZ: number, hasM: number): number;
  GEOSCoordSeq_getSize(s: number, sizePtr: number): number;
  GEOSCoordSeq_destroy(s: number): void;
  GEOSGeom_createPoint(s: number): number;
  GEOSGeom_createLineString(s: number): number;
  GEOSGeom_createLinearRing(s: number): number;
  GEOSGeom_createPolygon(shell: number, holes: number, nholes: number): number;
  GEOSGeom_destroy(g: number): void;
  GEOSGeom_getCoordSeq(g: number): number;
  GEOSGeomTypeId(g: number): number;
  GEOSGetExteriorRing(g: number): number;
  GEOSGetInteriorRingN(g: number, n: number): number;
  GEOSGetNumInteriorRings(g: number): number;
  GEOSGetNumGeometries(g: number): number;
  GEOSGetGeometryN(g: number, n: number): number;
  GEOSArea(g: number, out: number): number;
  GEOSLength(g: number, out: number): number;
  GEOSBuffer(g: number, width: number, quadsegs: number): number;
  GEOSBufferWithStyle(
    g: number,
    width: number,
    quadsegs: number,
    endCapStyle: number,
    joinStyle: number,
    mitreLimit: number,
  ): number;
  GEOSOffsetCurve(
    g: number,
    width: number,
    quadsegs: number,
    joinStyle: number,
    mitreLimit: number,
  ): number;
  GEOSUnion(a: number, b: number): number;
  GEOSDifference(a: number, b: number): number;
  GEOSIntersection(a: number, b: number): number;
  GEOSisValid(g: number): number;
  GEOSMakeValid(g: number): number;
  GEOSInterpolate(g: number, d: number): number;
  GEOSProject(line: number, point: number): number;
  GEOSGeom_createCollection(type: number, geoms: number, n: number): number;
  GEOSGeom_createEmptyCollection(type: number): number;
  GEOSGeom_clone(g: number): number;
  GEOSisEmpty(g: number): number;
  GEOSBoundary(g: number): number;
  GEOSGeom_getExtent(g: number, xmin: number, ymin: number, xmax: number, ymax: number): number;
  GEOSDistance(a: number, b: number, out: number): number;
  GEOSNearestPoints(a: number, b: number): number;
  GEOSSymDifference(a: number, b: number): number;
  GEOSUnaryUnion(g: number): number;
  GEOSNode(g: number): number;
  GEOSPolygonize(geoms: number, n: number): number;
  GEOSPointOnSurface(g: number): number;
  GEOSSnap(a: number, b: number, tol: number): number;
  GEOSSimplify(g: number, tol: number): number;
  GEOSGeom_setPrecision(g: number, grid: number, flags: number): number;
  GEOSDensify(g: number, tol: number): number;
  GEOSConstrainedDelaunayTriangulation(g: number): number;
  GEOSCrosses(a: number, b: number): number;
  GEOSIntersects(a: number, b: number): number;
  GEOSPrepare(g: number): number;
  GEOSPreparedContains(p: number, g: number): number;
  GEOSPreparedGeom_destroy(p: number): void;
}

// GEOS geometry type ids.
const POINT = 0;
const LINESTRING = 1;
const LINEARRING = 2;
const POLYGON = 3;
const MULTIPOINT = 4; // 4..7: multi geometries and collections
const MULTILINESTRING = 5;
const MULTIPOLYGON = 6;
const GEOMETRYCOLLECTION = 7;
const TYPE_NAMES: GeomType[] = [
  'Point',
  'LineString',
  'LinearRing',
  'Polygon',
  'MultiPoint',
  'MultiLineString',
  'MultiPolygon',
  'GeometryCollection',
];
const BUFFER_QUAD_SEGS = 16; // Shapely's default, which Ink/Stitch relies on
// Shapely's offset_curve defaults: quad_segs 8, join_style round (GEOSBUF_JOIN_ROUND = 1), mitre 5.
const OFFSET_QUAD_SEGS = 8;
const JOIN_ROUND = 1;
const JOIN_MITRE = 2;
const CAP_ROUND = 1;
const OFFSET_MITRE_LIMIT = 5;

let loading: Promise<Geom> | undefined;

/**
 * Loads GEOS (WebAssembly, about 2.5 MB, inlined in geos-wasm) on first use. Concurrent and repeated
 * calls resolve to the same instance. A failed load is not cached, so a later call can retry.
 */
export function loadGeometry(): Promise<Geom> {
  loading ??= init().catch((e: unknown) => {
    loading = undefined;
    throw e;
  });
  return loading;
}

async function init(): Promise<Geom> {
  const { default: initGeosJs } = (await import('geos-wasm')) as unknown as {
    default: (config?: { errorHandler?: (m: string) => void }) => Promise<GeosApi>;
  };
  const errors: GeosErrors = { last: '' };
  const api = await initGeosJs({
    errorHandler: (m) => {
      errors.last = m;
    },
  });
  return makeGeom(api, errors);
}

/** The most recent message from GEOS's error handler; cleared before every operation. */
export interface GeosErrors {
  last: string;
}

/** @internal Exported for tests only (they pass a fake `api`); use `loadGeometry`. */
export function makeGeom(api: GeosApi, errors: GeosErrors): Geom {
  const lastError = (): string => errors.last;
  // #31: each live prepared geometry's source, and how many live prepared geometries each source
  // has, so dispose() can refuse a source that a prepared geometry still reads
  const preparedSource = new Map<number, number>();
  const livePrepared = new Map<number, number>();
  const mod = api.Module;
  const fail = (what: string): never => {
    throw new Error(`GEOS ${what} failed${lastError() ? `: ${lastError()}` : ''}`);
  };
  const handle = (ptr: number, what: string): GeomHandle =>
    (ptr === 0 ? fail(what) : ptr) as GeomHandle;

  const checkFinite = (pts: Pt[], what: string): void => {
    for (const q of pts) {
      if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) {
        throw new InvalidPlanError(`${what}: non-finite coordinate (${q.x}, ${q.y})`);
      }
    }
  };

  /** Builds a coordinate sequence from points. The caller passes it to a GEOS constructor, which takes it over. */
  const seqFrom = (pts: Pt[]): number => {
    const buf = mod._malloc(pts.length * 16);
    if (buf === 0) fail('malloc');
    try {
      const heap = mod.HEAPF64; // read after malloc: the heap may have grown
      const base = buf / 8;
      for (let i = 0; i < pts.length; i++) {
        heap[base + 2 * i] = pts[i]!.x;
        heap[base + 2 * i + 1] = pts[i]!.y;
      }
      const seq = api.GEOSCoordSeq_copyFromBuffer(buf, pts.length, 0, 0);
      if (seq === 0) fail('coordinate sequence');
      return seq;
    } finally {
      mod._free(buf);
    }
  };

  const checkDistance = (d: number, what: string): void => {
    if (!Number.isFinite(d)) throw new InvalidPlanError(`${what}: non-finite distance (${d})`);
  };

  const ring = (pts: Pt[], what: string): number => {
    checkFinite(pts, what);
    if (pts.length < 3) throw new InvalidPlanError(`${what}: a ring needs at least 3 points`);
    const first = pts[0];
    const last = pts[pts.length - 1];
    const closed =
      first && last && first.x === last.x && first.y === last.y ? pts : [...pts, first!];
    // GEOS needs 4 points in a closed ring; an already-closed A, B, A would otherwise surface as a
    // generic GEOS error.
    if (closed.length < 4) {
      throw new InvalidPlanError(`${what}: a ring needs at least 3 distinct points before closing`);
    }
    const g = api.GEOSGeom_createLinearRing(seqFrom(closed));
    if (g === 0) fail(what);
    return g;
  };

  const readDouble = (call: (out: number) => number, what: string): number => {
    const out = mod._malloc(8);
    try {
      if (call(out) === 0) fail(what);
      return mod.getValue(out, 'double');
    } finally {
      mod._free(out);
    }
  };

  /** Reads a geometry's coordinate sequence (borrowed, not owned) into points. */
  const readSeq = (seq: number): Pt[] => {
    const sizePtr = mod._malloc(4);
    let n: number;
    try {
      if (api.GEOSCoordSeq_getSize(seq, sizePtr) === 0) fail('coordinate count');
      n = mod.getValue(sizePtr, 'i32');
    } finally {
      mod._free(sizePtr);
    }
    const buf = mod._malloc(Math.max(n, 1) * 16);
    try {
      if (api.GEOSCoordSeq_copyToBuffer(seq, buf, 0, 0) === 0) fail('coordinate read');
      const heap = mod.HEAPF64;
      const base = buf / 8;
      const out: Pt[] = new Array<Pt>(n);
      for (let i = 0; i < n; i++) out[i] = { x: heap[base + 2 * i]!, y: heap[base + 2 * i + 1]! };
      return out;
    } finally {
      mod._free(buf);
    }
  };

  const collectRings = (g: number, out: Pt[][]): void => {
    const type = api.GEOSGeomTypeId(g);
    if (type === POINT) {
      // GEOSGetNumGeometries(point) is 1 and GetGeometryN returns the point itself: don't recurse.
      const pts = readSeq(api.GEOSGeom_getCoordSeq(g));
      if (pts.length > 0) out.push(pts);
    } else if (type === POLYGON) {
      const ext = api.GEOSGetExteriorRing(g);
      if (ext === 0) fail('exterior ring');
      const pts = readSeq(api.GEOSGeom_getCoordSeq(ext));
      if (pts.length > 0) out.push(pts); // an empty polygon has no rings
      const nh = api.GEOSGetNumInteriorRings(g);
      for (let i = 0; i < nh; i++) {
        const hole = api.GEOSGetInteriorRingN(g, i);
        if (hole === 0) fail('interior ring');
        out.push(readSeq(api.GEOSGeom_getCoordSeq(hole)));
      }
    } else if (type === LINESTRING || type === LINEARRING) {
      const pts = readSeq(api.GEOSGeom_getCoordSeq(g));
      if (pts.length > 0) out.push(pts);
    } else if (type >= MULTIPOINT && type <= GEOMETRYCOLLECTION) {
      const n = api.GEOSGetNumGeometries(g);
      for (let i = 0; i < n; i++) {
        const part = api.GEOSGetGeometryN(g, i);
        if (part === 0) fail('geometry part');
        collectRings(part, out);
      }
    } else {
      // -1 is GEOS's error value; anything else is a type this wrapper does not know (a curved
      // geometry from a newer GEOS). Skipping it would silently drop part of the shape.
      fail(`rings (geometry type ${type})`);
    }
  };

  const binary =
    (op: (a: number, b: number) => number, what: string) => (a: GeomHandle, b: GeomHandle) =>
      handle(op(a, b), what);

  const boolResult = (r: number, what: string): boolean => {
    if (r === 2) fail(what);
    return r === 1;
  };

  /** Builds a collection of `type` from owned geometries. GEOS takes them over, even when it fails. */
  const collection = (type: number, parts: number[], what: string): GeomHandle => {
    if (parts.length === 0) return handle(api.GEOSGeom_createEmptyCollection(type), what);
    const ptr = mod._malloc(parts.length * 4);
    if (ptr === 0) {
      for (const q of parts) api.GEOSGeom_destroy(q);
      fail('malloc');
    }
    try {
      for (let i = 0; i < parts.length; i++) mod.HEAP32[(ptr >> 2) + i] = parts[i]!;
      return handle(api.GEOSGeom_createCollection(type, ptr, parts.length), what);
    } finally {
      mod._free(ptr);
    }
  };

  const polygonRingsOf = (g: number, out: PolygonRings[]): void => {
    const ext = api.GEOSGetExteriorRing(g);
    if (ext === 0) fail('exterior ring');
    const shell = readSeq(api.GEOSGeom_getCoordSeq(ext));
    if (shell.length === 0) return; // an empty polygon
    const holes: Pt[][] = [];
    const nh = api.GEOSGetNumInteriorRings(g);
    for (let i = 0; i < nh; i++) {
      const hole = api.GEOSGetInteriorRingN(g, i);
      if (hole === 0) fail('interior ring');
      holes.push(readSeq(api.GEOSGeom_getCoordSeq(hole)));
    }
    out.push({ shell, holes });
  };

  const unary = (op: (g: number) => number, what: string) => (h: GeomHandle) => handle(op(h), what);

  const geom: Geom = {
    version: api.GEOSversion(),

    polygon(shell, holes = []) {
      const shellRing = ring(shell, 'polygon shell');
      const holeRings: number[] = [];
      let holesPtr = 0;
      try {
        for (const h of holes) holeRings.push(ring(h, 'polygon hole'));
        if (holeRings.length > 0) {
          holesPtr = mod._malloc(holeRings.length * 4);
          if (holesPtr === 0) fail('malloc');
          for (let i = 0; i < holeRings.length; i++)
            mod.HEAP32[(holesPtr >> 2) + i] = holeRings[i]!;
        }
      } catch (e) {
        api.GEOSGeom_destroy(shellRing);
        for (const r of holeRings) api.GEOSGeom_destroy(r);
        if (holesPtr !== 0) mod._free(holesPtr);
        throw e;
      }
      try {
        // On success the polygon owns the shell and hole rings.
        const poly = api.GEOSGeom_createPolygon(shellRing, holesPtr, holeRings.length);
        // GEOS owns the rings even when it fails, so destroying them here again would double free.
        // Checked against GEOS 3.13.0 (geos-wasm 3.1.1's build), capi/geos_ts_c.cpp
        // GEOSGeom_createPolygon_r: it deletes the shell and holes itself when one isn't a
        // LinearRing (trac #1111) and otherwise wraps them in unique_ptrs before building, so a
        // throw frees them too. Tested against the real build in geos.test.ts (#12).
        if (poly === 0) fail('polygon');
        return poly as GeomHandle;
      } finally {
        if (holesPtr !== 0) mod._free(holesPtr);
      }
    },

    lineString(pts) {
      checkFinite(pts, 'lineString');
      if (pts.length < 2) throw new InvalidPlanError('lineString: needs at least 2 points');
      return handle(api.GEOSGeom_createLineString(seqFrom(pts)), 'lineString');
    },

    area: (h) => readDouble((out) => api.GEOSArea(h, out), 'area'),
    length: (h) => readDouble((out) => api.GEOSLength(h, out), 'length'),
    buffer(h, distance, quadSegs = BUFFER_QUAD_SEGS, join = 'round') {
      checkDistance(distance, 'buffer');
      // GEOS takes an int: a fraction would be cut silently and 0 or less gives no curve (#31)
      if (!Number.isInteger(quadSegs) || quadSegs < 1) {
        throw new InvalidPlanError(`buffer: quadSegs must be a whole number >= 1 (${quadSegs})`);
      }
      if (join === 'mitre') {
        return handle(
          api.GEOSBufferWithStyle(h, distance, quadSegs, CAP_ROUND, JOIN_MITRE, OFFSET_MITRE_LIMIT),
          'buffer',
        );
      }
      return handle(api.GEOSBuffer(h, distance, quadSegs), 'buffer');
    },
    offsetCurve(h, distance) {
      checkDistance(distance, 'offsetCurve');
      return handle(
        api.GEOSOffsetCurve(h, distance, OFFSET_QUAD_SEGS, JOIN_ROUND, OFFSET_MITRE_LIMIT),
        'offsetCurve',
      );
    },
    union: binary((a, b) => api.GEOSUnion(a, b), 'union'),
    difference: binary((a, b) => api.GEOSDifference(a, b), 'difference'),
    intersection: binary((a, b) => api.GEOSIntersection(a, b), 'intersection'),

    isValid(h) {
      const r = api.GEOSisValid(h);
      if (r === 2) fail('isValid');
      return r === 1;
    },
    makeValid: (h) => handle(api.GEOSMakeValid(h), 'makeValid'),

    interpolate(h, distance) {
      checkDistance(distance, 'interpolate');
      const pt = handle(api.GEOSInterpolate(h, distance), 'interpolate');
      try {
        const pts = readSeq(api.GEOSGeom_getCoordSeq(pt));
        if (pts.length === 0) fail('interpolate');
        return pts[0]!;
      } finally {
        api.GEOSGeom_destroy(pt);
      }
    },

    project(h, q) {
      checkFinite([q], 'project');
      const pt = handle(api.GEOSGeom_createPoint(seqFrom([q])), 'point');
      try {
        const d = api.GEOSProject(h, pt);
        if (d < 0 || Number.isNaN(d)) fail('project');
        return d;
      } finally {
        api.GEOSGeom_destroy(pt);
      }
    },

    rings(h) {
      const out: Pt[][] = [];
      collectRings(h, out);
      return out;
    },

    multiPolygon(polys) {
      const made: number[] = [];
      try {
        for (const { shell, holes } of polys) made.push(geom.polygon(shell, holes));
      } catch (e) {
        for (const q of made) api.GEOSGeom_destroy(q);
        throw e;
      }
      return collection(MULTIPOLYGON, made, 'multiPolygon');
    },

    multiLineString(lines) {
      const made: number[] = [];
      try {
        for (const l of lines) made.push(geom.lineString(l));
      } catch (e) {
        for (const q of made) api.GEOSGeom_destroy(q);
        throw e;
      }
      return collection(MULTILINESTRING, made, 'multiLineString');
    },

    point(p) {
      checkFinite([p], 'point');
      return handle(api.GEOSGeom_createPoint(seqFrom([p])), 'point');
    },

    emptyCollection: () =>
      handle(api.GEOSGeom_createEmptyCollection(GEOMETRYCOLLECTION), 'emptyCollection'),

    typeOf(h) {
      const t = api.GEOSGeomTypeId(h);
      const name = TYPE_NAMES[t];
      if (name === undefined) fail('typeOf');
      return name!;
    },

    isEmpty: (h) => boolResult(api.GEOSisEmpty(h), 'isEmpty'),

    numParts(h) {
      const n = api.GEOSGetNumGeometries(h);
      if (n < 0) fail('numParts');
      return n;
    },

    clone: (h) => handle(api.GEOSGeom_clone(h), 'clone'),

    part(h, i) {
      const q = api.GEOSGetGeometryN(h, i);
      if (q === 0) fail('part');
      return handle(api.GEOSGeom_clone(q), 'part');
    },

    coords(h) {
      const t = api.GEOSGeomTypeId(h);
      if (t !== POINT && t !== LINESTRING && t !== LINEARRING)
        throw new Error('GEOS coords failed: not a point, line or ring');
      return readSeq(api.GEOSGeom_getCoordSeq(h));
    },

    polygonRings(h) {
      const t = api.GEOSGeomTypeId(h);
      const out: PolygonRings[] = [];
      if (t === POLYGON) polygonRingsOf(h, out);
      else if (t === MULTIPOLYGON) {
        const n = api.GEOSGetNumGeometries(h);
        for (let i = 0; i < n; i++) {
          const part = api.GEOSGetGeometryN(h, i);
          if (part === 0) fail('geometry part');
          polygonRingsOf(part, out);
        }
      } else throw new Error('GEOS polygonRings failed: not a polygon or multipolygon');
      return out;
    },

    boundary: unary((g) => api.GEOSBoundary(g), 'boundary'),

    bounds(h) {
      const buf = mod._malloc(32);
      if (buf === 0) fail('malloc');
      try {
        if (api.GEOSGeom_getExtent(h, buf, buf + 8, buf + 16, buf + 24) === 0) fail('bounds');
        const v = (o: number): number => mod.getValue(buf + o, 'double');
        return [v(0), v(8), v(16), v(24)];
      } finally {
        mod._free(buf);
      }
    },

    distance: (a, b) => readDouble((out) => api.GEOSDistance(a, b, out), 'distance'),

    nearestPoints(a, b) {
      const seq = api.GEOSNearestPoints(a, b);
      if (seq === 0) fail('nearestPoints');
      try {
        const pts = readSeq(seq);
        if (pts.length < 2) fail('nearestPoints');
        return [pts[0]!, pts[1]!];
      } finally {
        api.GEOSCoordSeq_destroy(seq);
      }
    },

    symDifference: binary((a, b) => api.GEOSSymDifference(a, b), 'symDifference'),
    unaryUnion: unary((g) => api.GEOSUnaryUnion(g), 'unaryUnion'),

    node: unary((g) => api.GEOSNode(g), 'node'),

    polygonize(lines) {
      if (lines.length === 0)
        return handle(api.GEOSGeom_createEmptyCollection(GEOMETRYCOLLECTION), 'polygonize');
      const ptr = mod._malloc(lines.length * 4);
      if (ptr === 0) fail('malloc');
      try {
        for (let i = 0; i < lines.length; i++) mod.HEAP32[(ptr >> 2) + i] = lines[i]!;
        return handle(api.GEOSPolygonize(ptr, lines.length), 'polygonize');
      } finally {
        mod._free(ptr);
      }
    },

    pointOnSurface(h) {
      const pt = handle(api.GEOSPointOnSurface(h), 'pointOnSurface');
      try {
        const pts = readSeq(api.GEOSGeom_getCoordSeq(pt));
        if (pts.length === 0) fail('pointOnSurface');
        return pts[0]!;
      } finally {
        api.GEOSGeom_destroy(pt);
      }
    },

    snap(a, b, tol) {
      checkDistance(tol, 'snap');
      return handle(api.GEOSSnap(a, b, tol), 'snap');
    },

    simplify(h, tol) {
      checkDistance(tol, 'simplify');
      return handle(api.GEOSSimplify(h, tol), 'simplify');
    },

    setPrecision(h, grid, mode = 'valid_output') {
      checkDistance(grid, 'setPrecision');
      // GEOS_PREC_NO_TOPO = 1
      const flags = mode === 'pointwise' ? 1 : 0;
      return handle(api.GEOSGeom_setPrecision(h, grid, flags), 'setPrecision');
    },

    densify(h, maxSegLen) {
      checkDistance(maxSegLen, 'densify');
      return handle(api.GEOSDensify(h, maxSegLen), 'densify');
    },

    constrainedDelaunay(h) {
      const tris = handle(api.GEOSConstrainedDelaunayTriangulation(h), 'constrainedDelaunay');
      try {
        const out: Pt[][] = [];
        collectRings(tris, out);
        return out.map((r) => {
          const f = r[0]!;
          const l = r[r.length - 1]!;
          return r.length > 1 && f.x === l.x && f.y === l.y ? r.slice(0, -1) : r;
        });
      } finally {
        api.GEOSGeom_destroy(tris);
      }
    },

    crosses: (a, b) => boolResult(api.GEOSCrosses(a, b), 'crosses'),
    intersects: (a, b) => boolResult(api.GEOSIntersects(a, b), 'intersects'),

    prepare(h) {
      const p = api.GEOSPrepare(h);
      if (p === 0) fail('prepare');
      preparedSource.set(p, h);
      livePrepared.set(h, (livePrepared.get(h) ?? 0) + 1);
      return p as PreparedHandle;
    },
    preparedContains: (p, h) => boolResult(api.GEOSPreparedContains(p, h), 'preparedContains'),
    disposePrepared(p) {
      const source = preparedSource.get(p);
      if (source !== undefined) {
        preparedSource.delete(p);
        const n = livePrepared.get(source)! - 1;
        if (n === 0) livePrepared.delete(source);
        else livePrepared.set(source, n);
      }
      api.GEOSPreparedGeom_destroy(p);
    },

    dispose(...hs) {
      // #31: the prepared-before-source order is enforced, not only documented; checked before
      // anything is freed, so a refused call leaves every handle valid
      for (const h of hs) {
        if (livePrepared.has(h)) {
          throw new Error('GEOS dispose refused: a prepared geometry still uses this geometry');
        }
      }
      for (const h of hs) api.GEOSGeom_destroy(h);
    },
  };

  // Clear the last GEOS message before each operation, so a failure never quotes a stale one.
  const wrapped: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(geom)) {
    wrapped[k] =
      typeof v === 'function'
        ? (...args: unknown[]) => {
            errors.last = '';
            return (v as (...a: unknown[]) => unknown)(...args);
          }
        : v;
  }
  return wrapped as unknown as Geom;
}
