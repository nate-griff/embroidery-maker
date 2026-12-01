import { beforeAll, describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import { loadGeometry, makeGeom, type Geom, type GeosApi } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';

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

describe('loadGeometry', () => {
  it('reports GEOS 3.13', () => {
    expect(g.version.startsWith('3.13')).toBe(true);
  });

  it('is memoized across concurrent calls', async () => {
    const [a, b] = await Promise.all([loadGeometry(), loadGeometry()]);
    expect(a).toBe(b);
    expect(a).toBe(g);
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
