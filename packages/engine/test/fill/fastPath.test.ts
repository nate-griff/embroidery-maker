// The exact fast paths of issue #56 (rowIntersect.ts for the grating rows, ringCut.ts for the
// travel's border pieces): on every input they answer, the answer is GEOS's, bit for bit; the
// rest goes to GEOS. Differential tests: each runs the same work in `check` mode (both, compared
// wherever the fast path answers) and in `geos` mode, and pins how much the fast path answers.
// The whole engine suite also passes in `check` mode (run it with a setup file that calls
// setFastPathMode('check')).
import { afterEach, describe, expect, it } from 'vitest';
import { clampPathToPolygon } from '../../src/fill/clamp';
import { setFastPathMode, takeFastPathCounts, type FastPathMode } from '../../src/fill/fastPath';
import { intersectRegionWithGrating } from '../../src/fill/grating';
import { ringMinusConvex } from '../../src/fill/ringCut';
import { ddIntersection, rowIntersector } from '../../src/fill/rowIntersect';
import type { Geom, GeomHandle } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import { useCountingGeom } from '../helpers/countingGeom';

const counter = useCountingGeom();
const geom = (): Geom => counter.geom();
afterEach(() => {
  setFastPathMode('fast');
  takeFastPathCounts();
});

/** A deterministic pseudo-random sequence in [0, 1). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** A wobbly star: `n` vertices round (cx, cy), radius between r0 and r1 (closed ring). */
function star(cx: number, cy: number, r0: number, r1: number, n: number, seed: number): Pt[] {
  const rnd = rng(seed);
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    const r = i % 2 === 0 ? r1 : r0 + (r1 - r0) * 0.3 * rnd();
    out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  out.push(out[0]!);
  return out;
}

const circle = (cx: number, cy: number, r: number, n: number): Pt[] => {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  out.push(out[0]!);
  return out;
};

function withMode<T>(mode: FastPathMode, f: () => T): T {
  const prev = setFastPathMode(mode);
  try {
    return f();
  } finally {
    setFastPathMode(prev);
  }
}

/** A star with two round holes, in px (as the fill sees it). */
function shapeOf(g: Geom, seed: number): GeomHandle {
  const raw = g.polygon(star(200, 150, 90, 140, 2400, seed), [
    circle(170, 140, 25, 300).reverse(),
    circle(240, 170, 18, 200).reverse(),
  ]);
  const valid = g.makeValid(raw);
  g.dispose(raw);
  return valid;
}

describe('grating rows (rowIntersect.ts)', () => {
  it.each([
    [0.3, 1.5],
    [1.1, 2.7],
    [Math.PI / 2, 1.512],
    [2.6, 0.75],
  ])(
    'at angle %f, spacing %f: GEOS exactly, and most rows without it',
    (angle, spacing) => {
      const g = geom();
      const shape = shapeOf(g, Math.round(angle * 1000));
      try {
        takeFastPathCounts();
        const checked = withMode('check', () =>
          intersectRegionWithGrating(g, shape, angle, spacing),
        );
        const counts = takeFastPathCounts();
        const viaGeos = withMode('geos', () =>
          intersectRegionWithGrating(g, shape, angle, spacing),
        );
        expect(checked).toEqual(viaGeos);
        expect(counts.fast + counts.geos).toBeGreaterThan(100);
        expect(counts.fast / (counts.fast + counts.geos)).toBeGreaterThan(0.95);
      } finally {
        g.dispose(shape);
      }
    },
    60_000,
  );

  it('declines rows through a vertex or along an edge, which GEOS answers', () => {
    const g = geom();
    // a rectangle whose top and bottom edges and a notch vertex sit on rows (spacing 1, angle 0)
    const ring: Pt[] = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 5, y: 7 },
      { x: 0, y: 10 },
      { x: 0, y: 0 },
    ];
    const shape = g.polygon(ring);
    try {
      takeFastPathCounts();
      const checked = withMode('check', () => intersectRegionWithGrating(g, shape, 0, 1));
      const counts = takeFastPathCounts();
      expect(checked).toEqual(withMode('geos', () => intersectRegionWithGrating(g, shape, 0, 1)));
      expect(counts.geos).toBeGreaterThan(0);
      expect(counts.fast).toBeGreaterThan(0);
    } finally {
      g.dispose(shape);
    }
  });

  it('answers nothing for a line that is not along the rows', () => {
    const ix = rowIntersector([circle(0, 0, 5, 40)], { x: 0, y: 1 });
    expect(ix.runs({ x: -10, y: -1 }, { x: 10, y: 1 })).toBeNull();
    expect(ix.runs({ x: -10, y: 0.5 }, { x: 10, y: 0.5 })).not.toBeNull();
  });
});

describe('ddIntersection (CGAlgorithmsDD::intersection)', () => {
  it('gives the very point GEOS computes for crossing segments', () => {
    const g = geom();
    const rnd = rng(7);
    const v = (): number => (rnd() - 0.5) * 400 + rnd() * 1e-3;
    let compared = 0;
    for (let i = 0; i < 300; i++) {
      const p1 = { x: v(), y: v() };
      const p2 = { x: v(), y: v() };
      const q1 = { x: v(), y: v() };
      const q2 = { x: v(), y: v() };
      const a = g.lineString([p1, p2]);
      const b = g.lineString([q1, q2]);
      try {
        const x = g.intersection(a, b);
        try {
          if (g.typeOf(x) !== 'Point' || g.isEmpty(x)) continue;
          const want = g.coords(x)[0]!;
          expect(ddIntersection(p1, p2, q1, q2)).toEqual({ x: want.x, y: want.y });
          compared++;
        } finally {
          g.dispose(x);
        }
      } finally {
        g.dispose(a, b);
      }
    }
    expect(compared).toBeGreaterThan(30);
  });
});

describe('border pieces (ringCut.ts)', () => {
  it('clamps travel paths across a star exactly as GEOS does, mostly without it', () => {
    const g = geom();
    const shape = shapeOf(g, 3);
    const rnd = rng(11);
    try {
      let n = 0;
      takeFastPathCounts();
      for (let i = 0; i < 20; i++) {
        // a path from inside, out past the border and back in
        const a = 2 * Math.PI * rnd();
        const b = a + 0.2 + 0.6 * rnd();
        const path: Pt[] = [
          { x: 200 + 60 * Math.cos(a), y: 150 + 60 * Math.sin(a) },
          { x: 200 + 160 * Math.cos((a + b) / 2), y: 150 + 160 * Math.sin((a + b) / 2) },
          { x: 200 + 60 * Math.cos(b), y: 150 + 60 * Math.sin(b) },
        ];
        const checked = withMode('check', () => clampPathToPolygon(g, path, shape, 3));
        expect(checked).toEqual(withMode('geos', () => clampPathToPolygon(g, path, shape, 3)));
        n++;
      }
      expect(n).toBe(20);
      const counts = takeFastPathCounts();
      expect(counts.fast).toBeGreaterThan(10);
    } finally {
      g.dispose(shape);
    }
  }, 120_000);

  it('declines a ring that starts inside a cut, or a cut that is not convex', () => {
    const ring = circle(0, 0, 10, 64);
    const square = (c: Pt, h: number): Pt[][] => [
      [
        { x: c.x - h, y: c.y - h },
        { x: c.x + h, y: c.y - h },
        { x: c.x + h, y: c.y + h },
        { x: c.x - h, y: c.y + h },
        { x: c.x - h, y: c.y - h },
      ],
    ];
    expect(ringMinusConvex(ring, [square(ring[0]!, 0.5)])).toBeNull();
    const notch: Pt[][] = [
      [
        { x: -1, y: 9 },
        { x: 1, y: 9 },
        { x: 0, y: 10 },
        { x: 1, y: 11 },
        { x: -1, y: 11 },
        { x: -1, y: 9 },
      ],
    ];
    expect(ringMinusConvex(ring, [notch])).toBeNull();
    // one square across the ring's top: two pieces, round either side
    const cut = ringMinusConvex(ring, [square({ x: 0, y: 10 }, 0.5)]);
    expect(cut).not.toBeNull();
    expect(cut!.length).toBe(2);
  });
});
