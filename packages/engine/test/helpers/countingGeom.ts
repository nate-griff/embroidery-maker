// A Geom over a counting wrapper of the real GEOS API: every test in a file that calls
// `useCountingGeom()` fails if its body leaves a GEOS geometry undisposed. `live` holds the pointers
// of geometries (prepared ones included) created and not yet destroyed or handed over to a parent
// (polygon, collection).
// The one shared list of GEOS creators: add every new GEOS op that returns a geometry here.

import { afterEach, beforeAll, expect } from 'vitest';
import { makeGeom, type Geom, type GeosApi } from '../../src/geometry/geos';

const CREATORS = new Set([
  'GEOSGeom_createPoint',
  'GEOSGeom_createLineString',
  'GEOSGeom_createLinearRing',
  'GEOSGeom_createPolygon',
  'GEOSGeom_createCollection',
  'GEOSGeom_createEmptyCollection',
  'GEOSGeom_clone',
  'GEOSBoundary',
  'GEOSBuffer',
  'GEOSBufferWithStyle',
  'GEOSUnion',
  'GEOSDifference',
  'GEOSIntersection',
  'GEOSSymDifference',
  'GEOSUnaryUnion',
  'GEOSSnap',
  'GEOSSimplify',
  'GEOSGeom_setPrecision',
  'GEOSDensify',
  'GEOSMakeValid',
  'GEOSInterpolate',
  'GEOSNode',
  'GEOSPolygonize',
  'GEOSPointOnSurface',
  'GEOSConstrainedDelaunayTriangulation',
  // a prepared geometry is freed with GEOSPreparedGeom_destroy (final review M6)
  'GEOSPrepare',
]);

export interface CountingGeom {
  /** The counting Geom (ready inside tests and in `beforeAll` hooks registered after this call). */
  geom(): Geom;
  /** Geometries created and not yet freed. */
  live(): number;
  /** GEOS C API calls (functions named GEOS*) made so far, by any test in the file. */
  calls(): number;
  /** Geometries created so far (freed or not), by any test in the file. */
  created(): number;
}

/** Registers the hooks (load GEOS before all; assert no leak after each test). */
export function useCountingGeom(): CountingGeom {
  const live = new Set<number>();
  let calls = 0;
  let created = 0;
  let g: Geom | undefined;
  beforeAll(async () => {
    const { default: initGeosJs } = (await import('geos-wasm')) as unknown as {
      default: () => Promise<GeosApi>;
    };
    const real = await initGeosJs();
    const counting = new Proxy(real, {
      get(target, prop, receiver) {
        const v = Reflect.get(target, prop, receiver) as unknown;
        if (typeof v !== 'function' || typeof prop !== 'string') return v;
        return (...args: number[]) => {
          if (prop.startsWith('GEOS')) calls++;
          const r = (v as (...a: number[]) => unknown).apply(target, args);
          if (prop === 'GEOSGeom_createPolygon') {
            live.delete(args[0]!);
            for (let i = 0; i < args[2]!; i++)
              live.delete(real.Module.HEAP32[(args[1]! >> 2) + i]!);
          } else if (prop === 'GEOSGeom_createCollection') {
            for (let i = 0; i < args[2]!; i++)
              live.delete(real.Module.HEAP32[(args[1]! >> 2) + i]!);
          }
          if (CREATORS.has(prop) && typeof r === 'number' && r !== 0) {
            live.add(r);
            created++;
          }
          if (prop === 'GEOSGeom_destroy' || prop === 'GEOSPreparedGeom_destroy') {
            live.delete(args[0]!);
          }
          return r;
        };
      },
    });
    g = makeGeom(counting, { last: '' });
  }, 30_000);
  afterEach(() => {
    const leaked = live.size;
    live.clear();
    expect(leaked, 'GEOS handles leaked by the test body').toBe(0);
  });
  return {
    geom() {
      if (g === undefined) throw new Error('GEOS is not loaded yet');
      return g;
    },
    live: () => live.size,
    calls: () => calls,
    created: () => created,
  };
}
