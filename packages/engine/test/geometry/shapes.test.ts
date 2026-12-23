import { beforeAll, describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import type { Geom, GeomHandle, PolygonRings } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import {
  ensureMultiLineString,
  ensureMultiPolygon,
  ensurePolygon,
} from '../../src/geometry/shapes';
import { useCountingGeom } from '../helpers/countingGeom';

const p = (x: number, y: number): Pt => ({ x, y });
const square = (x: number, y: number, s: number): Pt[] => [
  p(x, y),
  p(x + s, y),
  p(x + s, y + s),
  p(x, y + s),
];

// Every test runs through the shared counting wrapper (test/helpers/countingGeom.ts), which
// fails a test that leaks a GEOS handle.
const counter = useCountingGeom();
let g: Geom;
beforeAll(() => {
  g = counter.geom();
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

  it('throws InvalidPlanError for a collection with no polygon (#31)', () => {
    const col = g.emptyCollection();
    const empty = g.multiPolygon([]);
    try {
      expect(() => ensurePolygon(g, col)).toThrow(InvalidPlanError);
      expect(() => ensurePolygon(g, empty)).toThrow(InvalidPlanError);
    } finally {
      g.dispose(col, empty);
    }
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
    expect(counter.live()).toBe(1);
    g.dispose(h);
    expect(counter.live()).toBe(0);
  });

  it('tracks prepared geometries until they are disposed (final review M6)', () => {
    const poly = g.polygon(square(0, 0, 5));
    const prep = g.prepare(poly);
    expect(counter.live()).toBe(2);
    g.disposePrepared(prep);
    expect(counter.live()).toBe(1);
    g.dispose(poly);
  });

  it('tracks polygons built with holes and collections, then frees them', () => {
    const mp = g.multiPolygon([{ shell: square(0, 0, 5), holes: [square(1, 1, 1)] }]);
    expect(counter.live()).toBe(1);
    g.dispose(mp);
  });

  it('frees partially built handles when multiPolygon / multiLineString fail', () => {
    const bad: PolygonRings[] = [
      { shell: square(0, 0, 5), holes: [] },
      { shell: [p(0, 0), p(1, 1)], holes: [] }, // too few points
    ];
    // the first part is really built before the second fails, so there is something to free
    // (#31); the after-each leak check proves it was freed
    let before = counter.created();
    expect(() => g.multiPolygon(bad)).toThrow();
    expect(counter.created() - before).toBeGreaterThanOrEqual(1);
    before = counter.created();
    expect(() => g.multiLineString([[p(0, 0), p(1, 1)], [p(0, 0)]])).toThrow();
    expect(counter.created() - before).toBeGreaterThanOrEqual(1);
    expect(counter.live()).toBe(0);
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
    expect(counter.live()).toBeGreaterThan(0);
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
    expect(counter.live()).toBeGreaterThan(0);
    const m = ensureMultiPolygon(g, col, 1);
    const one = ensurePolygon(g, col);
    const lines = ensureMultiLineString(g, col, 1);
    g.dispose(poly, line, col, m, one, lines);
  });
});
