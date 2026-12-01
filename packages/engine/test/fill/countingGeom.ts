// A Geom over a counting wrapper of the real GEOS API (the same wrapper as
// test/geometry/shapes.test.ts): every test that calls `useCountingGeom()` fails if its body leaves
// a GEOS geometry undisposed.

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
]);

/** Registers the hooks and returns a getter for the counting Geom (ready inside tests). */
export function useCountingGeom(): () => Geom {
  const live = new Set<number>();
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
          const r = (v as (...a: number[]) => unknown).apply(target, args);
          if (prop === 'GEOSGeom_createPolygon') {
            live.delete(args[0]!);
            for (let i = 0; i < args[2]!; i++)
              live.delete(real.Module.HEAP32[(args[1]! >> 2) + i]!);
          } else if (prop === 'GEOSGeom_createCollection') {
            for (let i = 0; i < args[2]!; i++)
              live.delete(real.Module.HEAP32[(args[1]! >> 2) + i]!);
          }
          if (CREATORS.has(prop) && typeof r === 'number' && r !== 0) live.add(r);
          if (prop === 'GEOSGeom_destroy') live.delete(args[0]!);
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
  return () => {
    if (g === undefined) throw new Error('GEOS is not loaded yet');
    return g;
  };
}
