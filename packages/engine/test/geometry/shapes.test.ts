import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  makeGeom,
  type Geom,
  type GeomHandle,
  type GeosApi,
  type PolygonRings,
} from '../../src/geometry/geos';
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

// Every test runs through a counting wrapper around the real GEOS API. `live` holds the pointers of
// geometries created and not yet destroyed or handed over to a parent (polygon, collection).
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
const live = new Set<number>();
let g: Geom;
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
          for (let i = 0; i < args[2]!; i++) live.delete(real.Module.HEAP32[(args[1]! >> 2) + i]!);
        } else if (prop === 'GEOSGeom_createCollection') {
          for (let i = 0; i < args[2]!; i++) live.delete(real.Module.HEAP32[(args[1]! >> 2) + i]!);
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

/** A GeometryCollection holding `parts`: union of an empty collection with each part keeps mixed dimensions. */
function collectionOf(...parts: GeomHandle[]): GeomHandle {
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

  it('drops a polygon whose area equals minSize (upstream uses >)', () => {
    const poly = g.polygon(square(0, 0, 2)); // area 4
    const m = ensureMultiPolygon(g, poly, 4);
    expect(g.isEmpty(m)).toBe(true);
    const keep = ensureMultiPolygon(g, poly, 3.9);
    expect(g.numParts(keep)).toBe(1);
    g.dispose(poly, m, keep);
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

  it('clones a whole multi-part non-polygon rather than returning its first part', () => {
    const ml = g.multiLineString([
      [p(0, 0), p(1, 0)],
      [p(0, 5), p(1, 5)],
    ]);
    const r = ensurePolygon(g, ml);
    expect(r).not.toBe(ml);
    expect(g.typeOf(r)).toBe('MultiLineString');
    expect(g.numParts(r)).toBe(2);
    g.dispose(ml, r);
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
  it('control: the tracker sees live handles until they are disposed', () => {
    const h = g.point(p(1, 2));
    expect(live.size).toBe(1);
    g.dispose(h);
    expect(live.size).toBe(0);
  });

  it('tracks polygons built with holes and collections, then frees them', () => {
    const mp = g.multiPolygon([{ shell: square(0, 0, 5), holes: [square(1, 1, 1)] }]);
    expect(live.size).toBe(1);
    g.dispose(mp);
  });

  it('frees partially built handles when multiPolygon / multiLineString fail', () => {
    const bad: PolygonRings[] = [
      { shell: square(0, 0, 5), holes: [] },
      { shell: [p(0, 0), p(1, 1)], holes: [] }, // too few points
    ];
    expect(() => g.multiPolygon(bad)).toThrow();
    expect(() => g.multiLineString([[p(0, 0), p(1, 1)], [p(0, 0)]])).toThrow();
  });

  it('releases every handle of the remaining helpers', () => {
    const a = g.lineString([p(0, 0), p(10, 10)]);
    const b = g.lineString([p(0, 10), p(10, 0)]);
    const poly = g.polygon(square(0, 0, 10), [square(2, 2, 2)]);
    const results = [
      g.symDifference(a, b),
      g.unaryUnion(poly),
      g.snap(a, b, 0.1),
      g.simplify(a, 1),
      g.setPrecision(a, 1e-6),
      g.densify(a, 3),
      g.boundary(poly),
      g.clone(poly),
      g.part(poly, 0),
    ];
    expect(live.size).toBeGreaterThan(0);
    g.crosses(a, b);
    g.nearestPoints(a, b);
    g.bounds(poly);
    const prep = g.prepare(poly);
    g.preparedContains(prep, a);
    g.disposePrepared(prep);
    g.dispose(a, b, poly, ...results);
  });

  it('releases handles of the GeometryCollection branches of the ensure helpers', () => {
    const poly = g.polygon(square(0, 0, 4));
    const line = g.lineString([p(10, 10), p(20, 20)]);
    const col = collectionOf(poly, line);
    expect(live.size).toBeGreaterThan(0);
    const m = ensureMultiPolygon(g, col, 1);
    const one = ensurePolygon(g, col);
    const lines = ensureMultiLineString(g, col, 1);
    g.dispose(poly, line, col, m, one, lines);
  });
});
