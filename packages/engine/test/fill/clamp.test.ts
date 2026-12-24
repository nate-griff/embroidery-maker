import { describe, expect, it } from 'vitest';
import { InvalidPathError } from '../../src/errors';
import { ClampPolygon, clampPathToPolygon } from '../../src/fill/clamp';
import type { Geom } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import { useCountingGeom } from '../helpers/countingGeom';
import { loadTrace, polygonFromTrace, toPt } from './traceFixtures';

const counter = useCountingGeom();
const geom = (): Geom => counter.geom();
const p = (x: number, y: number): Pt => ({ x, y });

describe('clampPathToPolygon against the Ink/Stitch trace (holes shape)', () => {
  const cases = loadTrace('holes').helpers!.clamp!;
  const names = [
    'entirely inside',
    'through the circle hole',
    'across both holes, segmentized, no distance check',
    'entirely outside',
    'leaves through the shell and comes back',
    'starts on the circle hole border',
    'through the circle hole on its centre line (the two ways round tie)',
  ];
  it('has the traced cases', () => expect(cases.length).toBe(names.length));
  const expectPath = (out: Pt[], want: [number, number][]): void => {
    expect(out.length).toBe(want.length);
    for (let k = 0; k < out.length; k++) {
      expect(Math.abs(out[k]!.x - want[k]![0])).toBeLessThanOrEqual(1e-9);
      expect(Math.abs(out[k]!.y - want[k]![1])).toBeLessThanOrEqual(1e-9);
    }
  };
  const pathLength = (pts: [number, number][]): number =>
    pts.slice(1).reduce((s, q, k) => s + Math.hypot(q[0] - pts[k]![0], q[1] - pts[k]![1]), 0);
  for (const [i, t] of cases.entries()) {
    it(`reproduces clamp_path_to_polygon: ${names[i]}`, () => {
      const g = geom();
      const shape = polygonFromTrace(g, loadTrace('holes'));
      try {
        const out = clampPathToPolygon(
          g,
          t.path.map(toPt),
          shape,
          t.maxStitchLength,
          t.checkDistance,
        );
        // Where upstream's fixed precision model decides an exact tie, our floating shape (see the
        // deviation row on fill islands) matches upstream on the same floating shape instead
        expectPath(out, t.outFloating ?? t.out);
        if (t.outFloating) {
          // the tie: both ways round are the same length, and start and end at the same points
          expect(pathLength(t.outFloating)).toBeCloseTo(pathLength(t.out), 9);
          expect(t.outFloating[0]).toEqual(t.out[0]);
          expect(t.outFloating.at(-1)).toEqual(t.out.at(-1));
        }
      } finally {
        g.dispose(shape);
      }
    });
  }

  it('records the centred-hole tie as the one case where the precision model changes the way (#31)', () => {
    // upstream goes over the circle hole on its fixed grid (the two border pieces come out exactly
    // equal and min() keeps the first) and under it on the floating shape, as we do
    expect(cases.map((t) => t.outFloating !== undefined)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
    const t = cases[6]!;
    expect(t.out[2]![1]).toBeLessThan(t.path[0]![1]); // over (y down)
    expect(t.outFloating![2]![1]).toBeGreaterThan(t.path[0]![1]); // under
  });

  it('gives the same results through one ClampPolygon reused for every case', () => {
    const g = geom();
    const shape = polygonFromTrace(g, loadTrace('holes'));
    const target = new ClampPolygon(g, shape);
    try {
      for (const t of cases) {
        const path = t.path.map(toPt);
        expect(clampPathToPolygon(g, path, target, t.maxStitchLength, t.checkDistance)).toEqual(
          clampPathToPolygon(g, path, shape, t.maxStitchLength, t.checkDistance),
        );
      }
    } finally {
      target.dispose();
      target.dispose(); // safe twice
      g.dispose(shape);
    }
  });

  it('hands back a path entirely inside the polygon unchanged', () => {
    const g = geom();
    const shape = polygonFromTrace(g, loadTrace('holes'));
    try {
      const path = loadTrace('holes').helpers!.clamp![0]!.path.map(toPt);
      const out = clampPathToPolygon(g, path, shape);
      expect(out).toBe(path);
    } finally {
      g.dispose(shape);
    }
  });
});

describe('clampPathToPolygon', () => {
  it('throws InvalidPathError for a path of fewer than 2 points', () => {
    const g = geom();
    const sq = g.polygon([p(0, 0), p(10, 0), p(10, 10), p(0, 10)]);
    try {
      expect(() => clampPathToPolygon(g, [p(1, 1)], sq)).toThrow(InvalidPathError);
      expect(() => clampPathToPolygon(g, [], sq)).toThrow(InvalidPathError);
    } finally {
      g.dispose(sq);
    }
  });

  it('follows the border where a path leaves a square and comes back', () => {
    const g = geom();
    const sq = g.polygon([p(0, 0), p(10, 0), p(10, 10), p(0, 10)]);
    try {
      const out = clampPathToPolygon(g, [p(2, 2), p(5, 5), p(12, 5), p(12, 8), p(5, 8)], sq);
      // every point stays on or inside the square (within the 0.01 border tolerance), in x and,
      // since #31, in y
      for (const q of out) {
        expect(q.x).toBeGreaterThanOrEqual(-0.011);
        expect(q.x).toBeLessThanOrEqual(10.011);
        expect(q.y).toBeGreaterThanOrEqual(-0.011);
        expect(q.y).toBeLessThanOrEqual(10.011);
      }
      expect(out[0]).toEqual(p(2, 2));
      expect(out[out.length - 1]).toEqual(p(5, 8));
      expect(out.some((q) => Math.abs(q.x - 10) < 0.011)).toBe(true);
    } finally {
      g.dispose(sq);
    }
  });

  it('refuses a ClampPolygon used after dispose, rather than leaking new handles (M6)', () => {
    const g = geom();
    const sq = g.polygon([p(0, 0), p(10, 0), p(10, 10), p(0, 10)]);
    const point = g.point(p(5, 5));
    try {
      const target = new ClampPolygon(g, sq);
      target.dispose();
      expect(() => target.prepared()).toThrow(/after dispose/);
      expect(() => target.findBorderIndex(point)).toThrow(/after dispose/);
      target.dispose(); // still safe to call twice
    } finally {
      g.dispose(point, sq);
    }
  });
});
