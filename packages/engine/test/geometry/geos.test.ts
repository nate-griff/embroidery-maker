import { beforeAll, describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import {
  loadGeometry,
  makeGeom,
  type Geom,
  type GeomHandle,
  type GeosApi,
} from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import { useCountingGeom } from '../helpers/countingGeom';

const p = (x: number, y: number): Pt => ({ x, y });
const square = (x: number, y: number, s: number): Pt[] => [
  p(x, y),
  p(x + s, y),
  p(x + s, y + s),
  p(x, y + s),
];

// Every test runs through the shared counting wrapper (test/helpers/countingGeom.ts), which
// fails a test that leaks a GEOS handle (#31).
const counter = useCountingGeom();
let g: Geom;
beforeAll(() => {
  g = counter.geom();
});

describe('loadGeometry', () => {
  it('reports GEOS 3.13', () => {
    expect(g.version.startsWith('3.13')).toBe(true);
  });

  it('is memoized across concurrent calls', async () => {
    const [a, b] = await Promise.all([loadGeometry(), loadGeometry()]);
    expect(a).toBe(b);
    expect(await loadGeometry()).toBe(a);
  });

  it('measures a unit square', () => {
    const h = g.polygon(square(0, 0, 1));
    expect(g.area(h)).toBeCloseTo(1, 12);
    expect(g.length(h)).toBeCloseTo(4, 12);
    g.dispose(h);
  });

  it('handles polygon holes and rings()', () => {
    const h = g.polygon(square(0, 0, 10), [square(2, 2, 2)]);
    expect(g.area(h)).toBeCloseTo(96, 9);
    const rs = g.rings(h);
    expect(rs).toHaveLength(2);
    expect(rs[0]!.length).toBe(5);
    expect(rs[0]![0]).toEqual(rs[0]![4]);
    g.dispose(h);
  });

  it('buffers a line into a stadium', () => {
    const l = g.lineString([p(0, 0), p(10, 0)]);
    const b = g.buffer(l, 1);
    expect(Math.abs(g.area(b) / (20 + Math.PI) - 1)).toBeLessThan(0.01);
    g.dispose(l, b);
  });

  it('computes union, difference and intersection', () => {
    const a = g.polygon(square(0, 0, 2));
    const b = g.polygon(square(1, 1, 2));
    const u = g.union(a, b);
    const d = g.difference(a, b);
    const i = g.intersection(a, b);
    expect(g.area(u)).toBeCloseTo(7, 9);
    expect(g.area(d)).toBeCloseTo(3, 9);
    expect(g.area(i)).toBeCloseTo(1, 9);
    g.dispose(a, b, u, d, i);
  });

  it('interpolates and projects along a line', () => {
    const l = g.lineString([p(0, 0), p(10, 0)]);
    expect(g.interpolate(l, 5)).toEqual({ x: 5, y: 0 });
    expect(g.project(l, p(5, 3))).toBeCloseTo(5, 12);
    expect(g.rings(l)).toEqual([[p(0, 0), p(10, 0)]]);
    g.dispose(l);
  });

  it('detects and repairs a bowtie', () => {
    const bow = g.polygon([p(0, 0), p(1, 1), p(1, 0), p(0, 1)]);
    expect(g.isValid(bow)).toBe(false);
    const fixed = g.makeValid(bow);
    expect(g.isValid(fixed)).toBe(true);
    expect(g.area(fixed)).toBeCloseTo(2 * 0.25, 9);
    expect(g.rings(fixed)).toHaveLength(2);
    g.dispose(bow, fixed);
  });

  it('rejects non-finite coordinates', () => {
    expect(() => g.polygon([p(0, 0), p(1, 0), p(NaN, 1)])).toThrow(InvalidPlanError);
    expect(() => g.lineString([p(0, 0), p(Infinity, 1)])).toThrow(InvalidPlanError);
    expect(() => g.polygon(square(0, 0, 1), [[p(0, 0), p(1, 0), p(0, Infinity)]])).toThrow(
      InvalidPlanError,
    );
  });

  it('survives 10,000 create/buffer/dispose cycles quickly', () => {
    const t0 = performance.now();
    let sum = 0;
    for (let n = 0; n < 10_000; n++) {
      const h = g.polygon(square(n % 7, 0, 3));
      const b = g.buffer(h, 0.5);
      const rs = g.rings(b);
      for (const ring of rs) for (const q of ring) sum += q.x + q.y;
      g.dispose(h, b);
    }
    expect(Number.isFinite(sum)).toBe(true);
    expect(performance.now() - t0).toBeLessThan(5000);
  }, 30_000);

  it('flattens points, multipolygons and empty results in rings()', () => {
    const a = g.polygon(square(0, 0, 1));
    const touch = g.polygon(square(1, 1, 1));
    const far = g.polygon(square(5, 5, 1));
    const pt = g.intersection(a, touch);
    expect(g.rings(pt)).toEqual([[p(1, 1)]]);
    const multi = g.union(a, far);
    const rs = g.rings(multi);
    expect(rs).toHaveLength(2);
    expect(rs.map((r) => Math.min(...r.map((q) => q.x))).sort()).toEqual([0, 5]);
    const none = g.intersection(a, far);
    expect(g.rings(none)).toEqual([]);
    g.dispose(a, touch, far, pt, multi, none);
  });

  it('rejects non-finite distances and probe points', () => {
    const l = g.lineString([p(0, 0), p(10, 0)]);
    expect(() => g.buffer(l, NaN)).toThrow(InvalidPlanError);
    expect(() => g.buffer(l, Infinity)).toThrow(InvalidPlanError);
    expect(() => g.interpolate(l, NaN)).toThrow(InvalidPlanError);
    expect(() => g.project(l, p(NaN, 0))).toThrow(InvalidPlanError);
    g.dispose(l);
  });
});

describe('offsetCurve (shapely offset_curve defaults)', () => {
  it('offsets (0,0)→(10,0) by 2 to the line at y 2, and by -2 to y -2, keeping direction', () => {
    const l = g.lineString([p(0, 0), p(10, 0)]);
    const up = g.offsetCurve(l, 2);
    const down = g.offsetCurve(l, -2);
    expect(g.typeOf(up)).toBe('LineString');
    expect(g.coords(up)).toEqual([p(0, 2), p(10, 2)]);
    expect(g.coords(down)).toEqual([p(0, -2), p(10, -2)]);
    g.dispose(l, up, down);
  });

  it('rounds the outside of a corner with quad_segs 8: a 90° join in 8 segments', () => {
    // Turning toward +y puts the corner's outside on the -y (right) side.
    const l = g.lineString([p(0, 0), p(10, 0), p(10, 10)]);
    const o = g.offsetCurve(l, -2);
    const pts = g.coords(o);
    expect(pts).toHaveLength(11);
    expect(pts[0]).toEqual(p(0, -2));
    expect(pts[10]).toEqual(p(12, 10));
    for (const q of pts.slice(1, 10)) {
      expect(Math.hypot(q.x - 10, q.y)).toBeCloseTo(2, 9);
    }
    g.dispose(l, o);
  });

  it('rejects a non-finite distance', () => {
    const l = g.lineString([p(0, 0), p(10, 0)]);
    expect(() => g.offsetCurve(l, NaN)).toThrow(InvalidPlanError);
    expect(() => g.offsetCurve(l, -Infinity)).toThrow(InvalidPlanError);
    g.dispose(l);
  });

  it("throws Error('GEOS offsetCurve failed') when GEOS returns null", () => {
    const fake = { GEOSversion: () => 'fake', GEOSOffsetCurve: () => 0 } as unknown as GeosApi;
    expect(() => makeGeom(fake, { last: '' }).offsetCurve(1 as never, 1)).toThrow(
      new Error('GEOS offsetCurve failed'),
    );
  });
});

describe('GEOS error messages', () => {
  it('clears the last GEOS message before each operation, so a failure never quotes a stale one', () => {
    const errors = { last: 'stale message from an earlier call' };
    const fake = { GEOSversion: () => 'fake', GEOSUnion: () => 0 } as unknown as GeosApi;
    const geom = makeGeom(fake, errors);
    let thrown: unknown;
    try {
      geom.union(1 as never, 2 as never);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe('GEOS union failed');
  });

  it('still reports a message GEOS raised during the failing call', () => {
    const errors = { last: '' };
    const fake = {
      GEOSversion: () => 'fake',
      GEOSUnion: () => {
        errors.last = 'TopologyException';
        return 0;
      },
    } as unknown as GeosApi;
    expect(() => makeGeom(fake, errors).union(1 as never, 2 as never)).toThrow(
      'GEOS union failed: TopologyException',
    );
  });
});

describe('fill geometry extensions', () => {
  const sq10 = (): GeomHandle => g.polygon(square(0, 0, 10), [square(2, 2, 2)]);

  it('boundary gives exterior then hole ring', () => {
    const h = sq10();
    const b = g.boundary(h);
    expect(g.typeOf(b)).toBe('MultiLineString');
    const rs = g.rings(b);
    expect(rs).toHaveLength(2);
    expect(rs[0]![0]).toEqual(p(0, 0));
    expect(rs[1]![0]).toEqual(p(2, 2));
    g.dispose(h, b);
  });

  it('bounds, distance and nearestPoints', () => {
    const h = sq10();
    const q = g.point(p(13, 5));
    expect(g.bounds(h)).toEqual([0, 0, 10, 10]);
    expect(g.distance(h, q)).toBeCloseTo(3, 12);
    const [a, b] = g.nearestPoints(h, q);
    expect(a.x).toBeCloseTo(10, 12);
    expect(a.y).toBeCloseTo(5, 12);
    expect(b).toEqual(p(13, 5));
    g.dispose(h, q);
  });

  it('typeOf, isEmpty, numParts, part, coords', () => {
    const e = g.emptyCollection();
    expect(g.typeOf(e)).toBe('GeometryCollection');
    expect(g.isEmpty(e)).toBe(true);
    expect(g.numParts(e)).toBe(0);
    const mp = g.multiPolygon([
      { shell: square(0, 0, 1), holes: [] },
      { shell: square(5, 5, 2), holes: [] },
    ]);
    expect(g.typeOf(mp)).toBe('MultiPolygon');
    expect(g.numParts(mp)).toBe(2);
    const part = g.part(mp, 1);
    expect(g.area(part)).toBeCloseTo(4, 12);
    expect(g.polygonRings(mp)).toHaveLength(2);
    const l = g.lineString([p(0, 0), p(3, 4)]);
    expect(g.coords(l)).toEqual([p(0, 0), p(3, 4)]);
    expect(() => g.coords(mp)).toThrow();
    const ml = g.multiLineString([
      [p(0, 0), p(1, 0)],
      [p(0, 1), p(1, 1)],
    ]);
    expect(g.typeOf(ml)).toBe('MultiLineString');
    expect(g.numParts(ml)).toBe(2);
    g.dispose(e, mp, part, l, ml);
  });

  it('polygonRings returns shell and holes', () => {
    const h = sq10();
    const [r] = g.polygonRings(h);
    expect(r!.shell).toHaveLength(5);
    expect(r!.holes).toHaveLength(1);
    g.dispose(h);
  });

  it('symDifference of two crossing lines splits at the crossing', () => {
    const a = g.lineString([p(0, 0), p(10, 10)]);
    const b = g.lineString([p(0, 10), p(10, 0)]);
    const s = g.symDifference(a, b);
    expect(g.numParts(s)).toBe(4);
    expect(g.length(s)).toBeCloseTo(2 * 10 * Math.SQRT2, 9);
    g.dispose(a, b, s);
  });

  it('unaryUnion merges overlapping polygons in a collection', () => {
    const mp = g.multiPolygon([
      { shell: square(0, 0, 2), holes: [] },
      { shell: square(1, 1, 2), holes: [] },
    ]);
    const u = g.unaryUnion(mp);
    expect(g.area(u)).toBeCloseTo(7, 9);
    g.dispose(mp, u);
  });

  it('snap moves a point within tolerance onto the target', () => {
    const a = g.point(p(1, 1.05));
    const b = g.point(p(1, 1));
    const s = g.snap(a, b, 0.1);
    expect(g.coords(s)).toEqual([p(1, 1)]);
    g.dispose(a, b, s);
  });

  it('simplify of a small zigzag returns its endpoints', () => {
    const l = g.lineString([p(0, 0), p(1, 0.1), p(2, 0), p(3, 0.1), p(4, 0)]);
    const s = g.simplify(l, 1);
    expect(g.coords(s)).toEqual([p(0, 0), p(4, 0)]);
    g.dispose(l, s);
  });

  it('setPrecision rounds to the grid', () => {
    const q = g.point(p(0.1234567, 0.7654321));
    const r = g.setPrecision(q, 1e-6);
    const [c] = g.coords(r);
    expect(c!.x).toBeCloseTo(0.123457, 12);
    expect(c!.y).toBeCloseTo(0.765432, 12);
    g.dispose(q, r);
  });

  it('setPrecision pointwise keeps the ring order; a buffer of the result is on the grid', () => {
    // a square starting at its top-left corner, coordinates already off a 1e-3 grid
    const ring = [p(0.0004, 10.0004), p(10.0004, 10.0004), p(10.0004, 0.0004), p(0.0004, 0.0004)];
    const poly = g.polygon(ring);
    const kept = g.setPrecision(poly, 1e-3, 'pointwise');
    const rounded = g.rings(kept)[0]!;
    expect(rounded).toHaveLength(5);
    // pointwise rounding: same vertices in the same order, each on the grid
    rounded.slice(0, 4).forEach((q, i) => {
      expect(q.x).toBeCloseTo(Math.round(ring[i]!.x * 1e3) / 1e3, 12);
      expect(q.y).toBeCloseTo(Math.round(ring[i]!.y * 1e3) / 1e3, 12);
    });
    // GEOS buffers a fixed-precision geometry on its grid (shapely does the same); a floating one
    // keeps the full double
    const fixed = g.buffer(kept, -0.12345);
    const floating = g.buffer(poly, -0.12345);
    const onGrid = (v: number): boolean => Math.abs(v * 1e3 - Math.round(v * 1e3)) < 1e-6;
    expect(g.rings(fixed)[0]!.every((q) => onGrid(q.x) && onGrid(q.y))).toBe(true);
    expect(g.rings(floating)[0]!.some((q) => !onGrid(q.x))).toBe(true);
    g.dispose(poly, kept, fixed, floating);
  });

  it('densify splits a 25-long line at 10 into 4 points', () => {
    const l = g.lineString([p(0, 0), p(25, 0)]);
    const d = g.densify(l, 10);
    expect(g.coords(d)).toHaveLength(4);
    g.dispose(l, d);
  });

  it('constrainedDelaunay triangulates a square with a hole inside it, using only its vertices', () => {
    const poly = g.polygon(square(0, 0, 10), [square(3, 3, 4)]);
    const tris = g.constrainedDelaunay(poly);
    // 8 vertices, 1 hole: 8 + 2·1 − 2 = 8 triangles
    expect(tris).toHaveLength(8);
    const corners = new Set([...square(0, 0, 10), ...square(3, 3, 4)].map((q) => `${q.x},${q.y}`));
    let area = 0;
    for (const t of tris) {
      expect(t).toHaveLength(3);
      for (const q of t) expect(corners.has(`${q.x},${q.y}`)).toBe(true);
      const [a, b, c] = t as [Pt, Pt, Pt];
      area += Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2;
    }
    expect(area).toBeCloseTo(84, 9);
    g.dispose(poly);
  });

  it('intersects: touching counts, apart does not', () => {
    const poly = g.polygon(square(0, 0, 10));
    const touch = g.lineString([p(-5, 5), p(0, 5)]);
    const apart = g.lineString([p(-5, 5), p(-1, 5)]);
    expect(g.intersects(touch, poly)).toBe(true);
    expect(g.intersects(apart, poly)).toBe(false);
    g.dispose(poly, touch, apart);
  });

  it('buffer takes shapely quad_segs: 1 gives a diamond, the default a 16-gon per quarter', () => {
    const pt = g.point(p(0, 0));
    const diamond = g.buffer(pt, 0.01, 1);
    const round = g.buffer(pt, 0.01);
    expect(g.rings(diamond)[0]!.length).toBe(5);
    expect(g.rings(round)[0]!.length).toBe(65);
    g.dispose(pt, diamond, round);
  });

  it('buffer refuses a quadSegs that is not a whole number >= 1 (#31)', () => {
    const pt = g.point(p(0, 0));
    for (const q of [0, -1, 1.5, NaN, Infinity]) {
      expect(() => g.buffer(pt, 1, q)).toThrow(InvalidPlanError);
      expect(() => g.buffer(pt, 1, q, 'mitre')).toThrow(InvalidPlanError);
    }
    g.dispose(pt);
  });

  it('bounds of an empty geometry throws (shapely gives NaNs), as documented (#31)', () => {
    const empty = g.emptyCollection();
    expect(g.isEmpty(empty)).toBe(true);
    expect(() => g.bounds(empty)).toThrow('GEOS bounds failed');
    g.dispose(empty);
  });

  it('crosses: through a segment yes, touching an endpoint no', () => {
    const poly = g.polygon(square(0, 0, 10));
    const through = g.lineString([p(-5, 5), p(15, 5)]);
    const touch = g.lineString([p(-5, 5), p(0, 5)]);
    // a line ending inside the polygon crosses it too (#31: the lineA case, restored)
    const lineA = g.lineString([p(-5, 5), p(5, 5)]);
    const inside = g.lineString([p(2, 5), p(8, 5)]);
    expect(g.crosses(through, poly)).toBe(true);
    expect(g.crosses(touch, poly)).toBe(false);
    expect(g.crosses(lineA, poly)).toBe(true);
    expect(g.crosses(inside, poly)).toBe(false);
    g.dispose(poly, through, touch, lineA, inside);
  });

  it('prepared contains', () => {
    const poly = g.polygon(square(0, 0, 10));
    const prep = g.prepare(poly);
    const inside = g.point(p(5, 5));
    const outside = g.point(p(15, 5));
    expect(g.preparedContains(prep, inside)).toBe(true);
    expect(g.preparedContains(prep, outside)).toBe(false);
    g.disposePrepared(prep);
    g.dispose(poly, inside, outside);
  });

  it('refuses to dispose a source before its prepared geometry, freeing nothing (#31)', () => {
    const poly = g.polygon(square(0, 0, 10));
    const other = g.point(p(5, 5));
    const first = g.prepare(poly);
    const second = g.prepare(poly);
    const live = counter.live();
    expect(() => g.dispose(other, poly)).toThrow('GEOS dispose refused');
    // nothing was freed: `other` is still usable and both prepared geometries still answer
    expect(counter.live()).toBe(live);
    expect(g.preparedContains(first, other)).toBe(true);
    g.disposePrepared(first);
    // one prepared geometry is still live over poly
    expect(() => g.dispose(poly)).toThrow('GEOS dispose refused');
    expect(g.preparedContains(second, other)).toBe(true);
    g.disposePrepared(second);
    g.dispose(other, poly);
  });

  it('rejects non-finite tolerances and points', () => {
    const l = g.lineString([p(0, 0), p(1, 1)]);
    expect(() => g.simplify(l, Number.NaN)).toThrow(InvalidPlanError);
    expect(() => g.point(p(Number.NaN, 0))).toThrow(InvalidPlanError);
    g.dispose(l);
  });

  it('fails with a plain GEOS error when an operation returns null', () => {
    const fake = { GEOSversion: () => 'fake', GEOSBoundary: () => 0 } as unknown as GeosApi;
    expect(() => makeGeom(fake, { last: '' }).boundary(1 as never)).toThrow('GEOS boundary failed');
  });
});

describe('GEOS wrapper ownership and error paths (#12)', () => {
  it('refuses a ring that is only A, B, A with InvalidPlanError, not a GEOS error', () => {
    expect(() => g.polygon([p(0, 0), p(1, 0), p(0, 0)])).toThrow(InvalidPlanError);
    expect(() => g.polygon(square(0, 0, 4), [[p(1, 1), p(2, 1), p(1, 1)]])).toThrow(
      InvalidPlanError,
    );
    // three distinct points still close into a valid 4-point ring
    const h = g.polygon([p(0, 0), p(1, 0), p(0, 1)]);
    expect(g.area(h)).toBeCloseTo(0.5, 12);
    g.dispose(h);
  });

  it('fails on a geometry type it does not know instead of skipping it in rings()', () => {
    for (const type of [-1, 8, 15]) {
      const fake = {
        GEOSversion: () => 'fake',
        GEOSGeomTypeId: () => type,
      } as unknown as GeosApi;
      expect(() => makeGeom(fake, { last: '' }).rings(1 as never)).toThrow(
        `GEOS rings (geometry type ${type}) failed`,
      );
    }
  });

  it('destroys the shell and the rings made so far when a hole ring fails', () => {
    const destroyed: number[] = [];
    let next = 100;
    const fake = {
      GEOSversion: () => 'fake',
      Module: {
        HEAPF64: new Float64Array(64),
        HEAP32: new Int32Array(64),
        _malloc: () => 8,
        _free: () => undefined,
      },
      GEOSCoordSeq_copyFromBuffer: () => 1,
      // shell, first hole, then the second hole fails
      GEOSGeom_createLinearRing: () => (next === 102 ? 0 : next++),
      GEOSGeom_destroy: (h: number) => destroyed.push(h),
    } as unknown as GeosApi;
    const holes = [square(1, 1, 1), square(3, 3, 1)];
    expect(() => makeGeom(fake, { last: '' }).polygon(square(0, 0, 10), holes)).toThrow(
      'GEOS polygon hole failed',
    );
    expect(destroyed.sort()).toEqual([100, 101]);
  });

  it('leaves the rings to GEOS when GEOSGeom_createPolygon fails, and frees the hole array', () => {
    // GEOS 3.13.0 capi/geos_ts_c.cpp GEOSGeom_createPolygon_r takes the shell and holes over even
    // when it fails (trac #1111), so destroying them here would double free.
    const destroyed: number[] = [];
    const freed: number[] = [];
    let next = 100;
    const fake = {
      GEOSversion: () => 'fake',
      Module: {
        HEAPF64: new Float64Array(64),
        HEAP32: new Int32Array(64),
        _malloc: (n: number) => (n === 4 ? 40 : 8),
        _free: (ptr: number) => freed.push(ptr),
      },
      GEOSCoordSeq_copyFromBuffer: () => 1,
      GEOSGeom_createLinearRing: () => next++,
      GEOSGeom_createPolygon: () => 0,
      GEOSGeom_destroy: (h: number) => destroyed.push(h),
    } as unknown as GeosApi;
    expect(() => makeGeom(fake, { last: '' }).polygon(square(0, 0, 10), [square(1, 1, 1)])).toThrow(
      'GEOS polygon failed',
    );
    expect(destroyed).toEqual([]);
    expect(freed).toContain(40); // the hole pointer array
  });

  it('leaks no geometry, coordinate sequence or heap block over 10,000 cycles', async () => {
    // A second counting wrapper over the same GEOS instance (geos-wasm keeps one per process; the
    // first init's options win), whose API counts what the wrapper owns: every geometry or sequence
    // GEOS hands back is +1, every destroy or hand-over to a constructor -1. The 10k cycle test
    // above only measures speed.
    const { default: initGeosJs } = (await import('geos-wasm')) as unknown as {
      default: (config?: { errorHandler?: (m: string) => void }) => Promise<GeosApi>;
    };
    const errors = { last: '' };
    const real = await initGeosJs({ errorHandler: (m) => void (errors.last = m) });
    const live = { geoms: 0, seqs: 0, heap: 0 };
    const MAKES_GEOM = new Set([
      'GEOSGeom_createPoint',
      'GEOSGeom_createLineString',
      'GEOSGeom_createLinearRing',
      'GEOSGeom_createPolygon',
      'GEOSBuffer',
      'GEOSIntersection',
      'GEOSUnion',
      'GEOSInterpolate',
    ]);
    const mod = new Proxy(real.Module, {
      get(t, k) {
        if (k === '_malloc')
          return (n: number) => {
            live.heap++;
            return t._malloc(n);
          };
        if (k === '_free')
          return (ptr: number) => {
            live.heap--;
            t._free(ptr);
          };
        return Reflect.get(t, k) as unknown;
      },
    });
    const api = new Proxy(real, {
      get(t, k) {
        if (k === 'Module') return mod;
        const v = Reflect.get(t, k) as unknown;
        if (typeof v !== 'function' || typeof k !== 'string') return v;
        return (...args: number[]) => {
          const r = (v as (...a: number[]) => number)(...args);
          if (k === 'GEOSCoordSeq_copyFromBuffer' && r !== 0) live.seqs++;
          if (k.startsWith('GEOSGeom_create') && k !== 'GEOSGeom_createEmptyCollection') {
            live.seqs -= k === 'GEOSGeom_createPolygon' ? 0 : 1; // it took the sequence
          }
          if (k === 'GEOSGeom_createPolygon' && r !== 0) live.geoms -= 1 + args[2]!; // took the rings
          if (MAKES_GEOM.has(k) && r !== 0) live.geoms++;
          if (k === 'GEOSGeom_destroy') live.geoms--;
          return r;
        };
      },
    }) as GeosApi;
    const geom = makeGeom(api, errors);
    for (let n = 0; n < 10_000; n++) {
      const a = geom.polygon(square(n % 7, 0, 3), [square((n % 7) + 1, 1, 1)]);
      const b = geom.buffer(a, 0.5);
      const line = geom.lineString([p(0, 0), p(10, n % 5)]);
      const c = geom.intersection(a, line);
      const u = geom.union(a, b);
      geom.rings(u);
      geom.polygonRings(u);
      geom.area(b);
      geom.interpolate(line, 2);
      geom.project(line, p(3, 1));
      geom.dispose(a, b, line, c, u);
    }
    expect(live).toEqual({ geoms: 0, seqs: 0, heap: 0 });
  }, 60_000);
});
