import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Pt } from '../../src/geometry/point';
import { loadOutlineLibs, triangulateRings, type Mesh } from '../../src/outline/triangulate';
import { useCountingGeom } from '../helpers/countingGeom';
import * as S from './shapes';

const ctx = useCountingGeom();
beforeAll(async () => {
  await loadOutlineLibs();
});

function area(m: Mesh): number {
  let a = 0;
  for (let t = 0; t < m.tris.length; t += 3) {
    const [i, j, k] = [m.tris[t]!, m.tris[t + 1]!, m.tris[t + 2]!];
    const c =
      (m.xs[j]! - m.xs[i]!) * (m.ys[k]! - m.ys[i]!) - (m.ys[j]! - m.ys[i]!) * (m.xs[k]! - m.xs[i]!);
    expect(c).toBeLessThan(0); // one winding throughout
    a -= c / 2;
  }
  return a;
}

function boundaryEdges(m: Mesh): number {
  return [...m.adj].filter((n) => n === -1).length;
}

describe('triangulateRings', () => {
  const cases: [string, Pt[][], number][] = [
    ['bar', S.BAR, 40],
    ['square with hole', S.SQUARE_WITH_HOLE, 84],
    ['ring', S.RING, Number.NaN],
  ];
  it.each(cases)(
    '%s: constrainautor and the GEOS fallback tile the polygon alike',
    (_, rings, want) => {
      const js = triangulateRings(rings, ctx.geom());
      const geos = triangulateRings(rings, ctx.geom(), 'geos');
      expect(js.method).toBe('constrainautor');
      expect(geos.method).toBe('geos');
      const points = rings.reduce((s, r) => s + r.length, 0);
      // n + 2·holes − 2 triangles, every outline edge a boundary edge, neighbours symmetric
      for (const m of [js, geos]) {
        expect(m.tris.length / 3).toBe(points + 2 * (rings.length - 1) - 2);
        expect(boundaryEdges(m)).toBe(points);
        for (let e = 0; e < m.adj.length; e++) {
          const n = m.adj[e]!;
          if (n >= 0)
            expect([m.adj[3 * n], m.adj[3 * n + 1], m.adj[3 * n + 2]]).toContain((e / 3) | 0);
        }
      }
      if (!Number.isNaN(want)) expect(area(js)).toBeCloseTo(want, 9);
      expect(area(geos)).toBeCloseTo(area(js), 9);
    },
  );

  it('maps every vertex to its ring and position', () => {
    const m = triangulateRings(S.SQUARE_WITH_HOLE, ctx.geom());
    for (let v = 0; v < m.xs.length; v++) {
      const ring = S.SQUARE_WITH_HOLE[m.ringOf[v]!]!;
      expect(ring[m.posOf[v]!]).toEqual({ x: m.xs[v], y: m.ys[v] });
    }
  });
});

describe('loadOutlineLibs', () => {
  it('analyseOutline refuses to run before the libraries are loaded', async () => {
    vi.resetModules();
    const fresh = await import('../../src/outline');
    const errors = await import('../../src/errors');
    expect(() => fresh.analyseOutline(S.BAR, ctx.geom())).toThrow(errors.InvalidPlanError);
    expect(() => fresh.analyseOutline(S.BAR, ctx.geom())).toThrow(/^outline: libraries not loaded/);
    await fresh.loadOutlineLibs();
    expect(fresh.analyseOutline(S.BAR, ctx.geom()).parts).toHaveLength(1);
  });

  it('is shared across concurrent calls', async () => {
    const [a, b] = [loadOutlineLibs(), loadOutlineLibs()];
    expect(a).toBe(b);
    await a;
  });
});

describe("the step guard's hold on constrainautor (#60)", () => {
  // triangulate.ts caps constrainautor's flip loop by overriding two of its internal methods. If an
  // upgrade renames them or stops calling intersectSegments through `this`, the cap silently goes
  // and oswald '7' (skeleton.test.ts) hangs CI instead of failing; a timeout cannot stop that
  // synchronous loop, so this checks the hooks themselves.
  it('constrainOne calls intersectSegments through this on every step', async () => {
    const [{ default: Delaunator }, { default: Constrainautor }] = await Promise.all([
      import('delaunator'),
      import('@kninnug/constrainautor'),
    ]);
    expect(typeof Constrainautor.prototype.constrainOne).toBe('function');
    expect(typeof Constrainautor.prototype.intersectSegments).toBe('function');
    // a 4 × 4 grid, slightly jittered so the Delaunay diagonals are fixed; constraining corner to
    // corner crosses several edges, so the flip loop must test segments
    const coords: number[] = [];
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) coords.push(x + 0.01 * y * y, y + 0.013 * x);
    }
    let tests = 0;
    class Counting extends Constrainautor {
      intersectSegments(p1: number, p2: number, p3: number, p4: number): boolean {
        tests++;
        return super.intersectSegments(p1, p2, p3, p4);
      }
    }
    const del = new Delaunator(coords);
    new Counting(del).constrainOne(0, 15);
    expect(tests).toBeGreaterThan(0);
  });
});
