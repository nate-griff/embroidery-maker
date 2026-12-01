// Lazy GEOS loader. geos-wasm (https://github.com/chrispahm/geos-wasm) is LGPL-3.0-or-later and is
// loaded dynamically, only from loadGeometry(), so it stays out of the main bundle.
//
// Wraps GEOS's C API (reentrant-free "default handle" variants) behind a small handle-based
// interface. Handles are plain numbers (GEOS geometry pointers) and must be disposed with
// dispose(). Every temporary heap pointer allocated here is freed before the call returns.

import { InvalidPlanError } from '../errors';
import type { Pt } from './point';

declare const handleBrand: unique symbol;
/** Opaque geometry handle: valid until passed to `dispose`. */
export type GeomHandle = number & { readonly [handleBrand]: true };

export interface Geom {
  /** GEOS version string, for example `3.13.0-CAPI-1.19.0`. */
  readonly version: string;
  /** Polygon from an exterior ring and optional holes. Rings are closed automatically. */
  polygon(shell: Pt[], holes?: Pt[][]): GeomHandle;
  lineString(pts: Pt[]): GeomHandle;
  area(h: GeomHandle): number;
  length(h: GeomHandle): number;
  buffer(h: GeomHandle, distance: number): GeomHandle;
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
  GEOSUnion(a: number, b: number): number;
  GEOSDifference(a: number, b: number): number;
  GEOSIntersection(a: number, b: number): number;
  GEOSisValid(g: number): number;
  GEOSMakeValid(g: number): number;
  GEOSInterpolate(g: number, d: number): number;
  GEOSProject(line: number, point: number): number;
}

// GEOS geometry type ids.
const POINT = 0;
const LINESTRING = 1;
const LINEARRING = 2;
const POLYGON = 3;
const MULTIPOINT = 4; // 4..7: multi geometries and collections
const BUFFER_QUAD_SEGS = 16; // Shapely's default, which Ink/Stitch relies on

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
    } else if (type >= MULTIPOINT) {
      const n = api.GEOSGetNumGeometries(g);
      for (let i = 0; i < n; i++) {
        const part = api.GEOSGetGeometryN(g, i);
        if (part === 0) fail('geometry part');
        collectRings(part, out);
      }
    }
  };

  const binary =
    (op: (a: number, b: number) => number, what: string) => (a: GeomHandle, b: GeomHandle) =>
      handle(op(a, b), what);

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
        // GEOS 3.13 wraps the rings in unique_ptrs on entry, so it owns (and frees) them even when it
        // fails; destroying them here again would double free. The C API docs only say "NULL on exception".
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
    buffer(h, distance) {
      checkDistance(distance, 'buffer');
      return handle(api.GEOSBuffer(h, distance, BUFFER_QUAD_SEGS), 'buffer');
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

    dispose(...hs) {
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
