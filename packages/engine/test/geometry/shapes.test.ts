import { beforeAll, describe, expect, it } from 'vitest';
import { loadGeometry, type Geom, type GeomHandle, type GeosApi } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import {
  ensureMultiLineString,
  ensureMultiPolygon,
  ensurePolygon,
} from '../../src/geometry/shapes';

const p = (x: number, y: number): Pt => ({ x, y });
const square = (x: number, y: number, s: number): Pt[] => [
  p(x, y),
  p(x + s, y),
  p(x + s, y + s),
  p(x, y + s),
];

let g: Geom;
beforeAll(async () => {
  g = await loadGeometry();
}, 30_000);

/** A GEOS collection made from handles; consumed handles are cloned so the inputs stay the caller's. */
function collectionOf(...parts: GeomHandle[]): GeomHandle {
  // Build via symDifference of disjoint parts is unreliable; union of different dimensions yields a collection.
  let acc = g.emptyCollection();
  for (const part of parts) {
    const next = g.union(acc, part);
    g.dispose(acc);
    acc = next;
  }
  return acc;
}

describe('ensureMultiPolygon', () => {
  it('wraps a polygon and keeps a multipolygon', () => {
    const poly = g.polygon(square(0, 0, 10), [square(2, 2, 2)]);
    const a = ensureMultiPolygon(g, poly);
    expect(g.typeOf(a)).toBe('MultiPolygon');
    expect(g.area(a)).toBeCloseTo(96, 9);
    const b = ensureMultiPolygon(g, a);
    expect(g.numParts(b)).toBe(1);
    g.dispose(poly, a, b);
  });

  it('returns an empty multipolygon for empty input', () => {
    const e = g.emptyCollection();
    const m = ensureMultiPolygon(g, e);
    expect(g.typeOf(m)).toBe('MultiPolygon');
    expect(g.isEmpty(m)).toBe(true);
    g.dispose(e, m);
  });

  it('keeps only polygons of a GeometryCollection', () => {
    const poly = g.polygon(square(0, 0, 4));
    const line = g.lineString([p(10, 10), p(20, 20)]);
    const col = collectionOf(poly, line);
    expect(g.typeOf(col)).toBe('GeometryCollection');
    const m = ensureMultiPolygon(g, col);
    expect(g.typeOf(m)).toBe('MultiPolygon');
    expect(g.numParts(m)).toBe(1);
    expect(g.area(m)).toBeCloseTo(16, 9);
    g.dispose(poly, line, col, m);
  });

  it('drops polygons whose area is not above minSize', () => {
    const mp = g.multiPolygon([
      { shell: [p(0, 0), p(2, 0), p(2, 1), p(0, 1)], holes: [] }, // area 2
      { shell: square(10, 10, 4), holes: [] }, // area 16
    ]);
    const m = ensureMultiPolygon(g, mp, 3);
    expect(g.numParts(m)).toBe(1);
    expect(g.area(m)).toBeCloseTo(16, 9);
    g.dispose(mp, m);
  });

  it('returns empty for a non-polygon input', () => {
    const l = g.lineString([p(0, 0), p(1, 1)]);
    const m = ensureMultiPolygon(g, l);
    expect(g.isEmpty(m)).toBe(true);
    g.dispose(l, m);
  });
});

describe('ensurePolygon', () => {
  it('returns the larger of two squares', () => {
    const mp = g.multiPolygon([
      { shell: square(0, 0, 2), holes: [] },
      { shell: square(10, 10, 5), holes: [] },
    ]);
    const r = ensurePolygon(g, mp);
    expect(g.typeOf(r)).toBe('Polygon');
    expect(g.area(r)).toBeCloseTo(25, 9);
    g.dispose(mp, r);
  });

  it('takes the first on equal areas', () => {
    const mp = g.multiPolygon([
      { shell: square(0, 0, 3), holes: [] },
      { shell: square(10, 10, 3), holes: [] },
    ]);
    const r = ensurePolygon(g, mp);
    expect(g.bounds(r)).toEqual([0, 0, 3, 3]);
    g.dispose(mp, r);
  });

  it('clones a plain polygon and handles a collection', () => {
    const poly = g.polygon(square(0, 0, 3));
    const r = ensurePolygon(g, poly);
    expect(r).not.toBe(poly);
    expect(g.area(r)).toBeCloseTo(9, 12);
    const line = g.lineString([p(10, 10), p(20, 20)]);
    const col = collectionOf(poly, line);
    const r2 = ensurePolygon(g, col);
    expect(g.area(r2)).toBeCloseTo(9, 12);
    g.dispose(poly, r, line, col, r2);
  });

  it('throws on a geometry with no polygon', () => {
    const e = g.emptyCollection();
    expect(() => ensurePolygon(g, e)).toThrow();
    g.dispose(e);
  });
});

describe('ensureMultiLineString', () => {
  it('wraps a line, filters by length, ignores polygons', () => {
    const l = g.lineString([p(0, 0), p(3, 4)]);
    const m = ensureMultiLineString(g, l);
    expect(g.typeOf(m)).toBe('MultiLineString');
    expect(g.numParts(m)).toBe(1);
    const short = ensureMultiLineString(g, l, 5);
    expect(g.isEmpty(short)).toBe(true);
    const poly = g.polygon(square(0, 0, 1));
    const none = ensureMultiLineString(g, poly);
    expect(g.isEmpty(none)).toBe(true);
    g.dispose(l, m, short, poly, none);
  });

  it('collects lines out of a GeometryCollection', () => {
    const l = g.lineString([p(0, 0), p(10, 0)]);
    const poly = g.polygon(square(20, 20, 2));
    const col = collectionOf(l, poly);
    const m = ensureMultiLineString(g, col);
    expect(g.numParts(m)).toBe(1);
    expect(g.length(m)).toBeCloseTo(10, 12);
    g.dispose(l, poly, col, m);
  });
});

describe('handle accounting', () => {
  it('leaves no live GEOS geometry after a test body', async () => {
    const { default: initGeosJs } = (await import('geos-wasm')) as unknown as {
      default: () => Promise<GeosApi>;
    };
    const real = await initGeosJs();
    const live = new Set<number>();
    const creators = new Set([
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
    const heap32 = (): Int32Array => real.Module.HEAP32;
    const counting = new Proxy(real, {
      get(target, prop, receiver) {
        const v = Reflect.get(target, prop, receiver) as unknown;
        if (typeof v !== 'function' || typeof prop !== 'string') return v;
        return (...args: number[]) => {
          const r = (v as (...a: number[]) => unknown).apply(target, args);
          if (prop === 'GEOSGeom_createPolygon') {
            live.delete(args[0]!);
            for (let i = 0; i < args[2]!; i++) live.delete(heap32()[(args[1]! >> 2) + i]!);
          } else if (prop === 'GEOSGeom_createCollection') {
            for (let i = 0; i < args[2]!; i++) live.delete(heap32()[(args[1]! >> 2) + i]!);
          }
          if (creators.has(prop) && typeof r === 'number' && r !== 0) live.add(r);
          if (prop === 'GEOSGeom_destroy') live.delete(args[0]!);
          return r;
        };
      },
    });
    const { makeGeom } = await import('../../src/geometry/geos');
    const cg = makeGeom(counting, { last: '' });

    const poly = cg.polygon(square(0, 0, 10), [square(2, 2, 2)]);
    const mp = ensureMultiPolygon(cg, poly, 1);
    const one = ensurePolygon(cg, mp);
    const b = cg.boundary(poly);
    const ml = ensureMultiLineString(cg, b);
    const q = cg.point(p(13, 5));
    cg.nearestPoints(poly, q);
    cg.bounds(poly);
    const prep = cg.prepare(poly);
    cg.preparedContains(prep, q);
    cg.disposePrepared(prep);
    const part = cg.part(mp, 0);
    const col = cg.emptyCollection();
    cg.dispose(poly, mp, one, b, ml, q, part, col);
    expect([...live]).toEqual([]);
    expect(live.size).toBe(0);
  }, 30_000);
});
