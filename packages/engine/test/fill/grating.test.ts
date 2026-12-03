import { describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import { fastPathMode, takeFastPathCounts } from '../../src/fill/fastPath';
import { intersectRegionWithGrating, runsOfIntersection } from '../../src/fill/grating';
import { FILL_STITCH_BUDGET } from '../../src/fill/types';
import type { Geom } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import { useCountingGeom } from '../helpers/countingGeom';
import { loadTrace, polygonFromTrace, TRACE_CASES, type TPt } from './traceFixtures';

const counter = useCountingGeom();
const geom = (): Geom => counter.geom();
const p = (x: number, y: number): Pt => ({ x, y });

function expectRows(ours: Pt[][][], theirs: TPt[][][], tol: number): void {
  expect(ours.length).toBe(theirs.length);
  for (let r = 0; r < theirs.length; r++) {
    const row = theirs[r]!;
    expect(ours[r]!.length, `row ${r} run count`).toBe(row.length);
    for (let s = 0; s < row.length; s++) {
      const run = row[s]!;
      const our = ours[r]![s]!;
      expect(our.length, `row ${r} run ${s} length`).toBe(run.length);
      for (let i = 0; i < run.length; i++) {
        expect(Math.abs(our[i]!.x - run[i]![0]), `row ${r} run ${s} x`).toBeLessThanOrEqual(tol);
        expect(Math.abs(our[i]!.y - run[i]![1]), `row ${r} run ${s} y`).toBeLessThanOrEqual(tol);
      }
    }
  }
}

describe('intersectRegionWithGrating against the Ink/Stitch trace', () => {
  for (const name of TRACE_CASES) {
    it(`reproduces the rows of ${name}`, () => {
      const g = geom();
      const t = loadTrace(name);
      const { angle, row_spacing, end_row_spacing } = t.input.params;
      const shape = polygonFromTrace(g, t);
      try {
        const rows = intersectRegionWithGrating(g, shape, angle, row_spacing, end_row_spacing);
        expectRows(rows, t.rows!, 1e-9);
      } finally {
        g.dispose(shape);
      }
    });
  }

  it('keeps the first rect-grid row off the top edge, as the trace does', () => {
    const g = geom();
    const t = loadTrace('rect-grid');
    const top = Math.min(...t.shape[0]!.map((c) => c[1]));
    const shape = polygonFromTrace(g, t);
    try {
      const rows = intersectRegionWithGrating(g, shape, 0, t.input.params.row_spacing);
      // The row line nearest the edge (140 x 0.25 mm = 132.2834646 px) lies just above the edge
      // (35 mm x 3.779528 = 132.28348 px), so it misses the shape and the first row is the next one.
      expect(top).toBe(132.28348);
      expect(rows[0]![0]![0]!.y).toBe(t.rows![0]![0]![0]![1]);
      expect(rows[0]![0]![0]!.y).toBeGreaterThan(top);
      expect(rows[0]![0]![0]!.y - top).toBeLessThan(t.input.params.row_spacing);
    } finally {
      g.dispose(shape);
    }
  });
});

describe('intersectRegionWithGrating edge cases', () => {
  it('keeps a row lying exactly on a horizontal edge (edge-on-row trace)', () => {
    const g = geom();
    const t = loadTrace('edge-on-row');
    const shape = polygonFromTrace(g, t);
    try {
      const rows = intersectRegionWithGrating(g, shape, 0, t.input.params.row_spacing);
      // the top edge y = 60 is a collinear overlap: one run along the edge
      expect(rows[0]).toEqual([[p(10, 60), p(40, 60)]]);
      // the inner edge (y = 80, x 25..40) splits its row into two runs at the corner
      expect(rows[20]).toEqual([
        [p(10, 80), p(25, 80)],
        [p(25, 80), p(40, 80)],
      ]);
      expect(rows).toHaveLength(40);
    } finally {
      g.dispose(shape);
    }
  });

  it('returns [] for a shape of zero height', () => {
    const g = geom();
    const flat = g.polygon([p(0, 0), p(10, 0), p(5, 0)]);
    const empty = g.emptyCollection();
    try {
      expect(intersectRegionWithGrating(g, flat, 0, 1)).toEqual([]);
      expect(intersectRegionWithGrating(g, empty, 0.3, 1)).toEqual([]);
    } finally {
      g.dispose(flat, empty);
    }
  });

  it('drops the Point of a row that also crosses the shape (shapely 2.1.2 output)', () => {
    const g = geom();
    // a spike whose apex (7, 1) touches the y ~ 1 row while the left column crosses it
    const spike = g.polygon([
      p(0, 0),
      p(4, 0),
      p(4, 3),
      p(6, 3),
      p(7, 1),
      p(8, 3),
      p(10, 3),
      p(10, 5),
      p(0, 5),
    ]);
    try {
      const rows = intersectRegionWithGrating(g, spike, 0, 1);
      expectRows(
        rows,
        [
          [
            [
              [0, 4.440892098500626e-16],
              [4, 4.440892098500626e-16],
            ],
          ],
          // GEOMETRYCOLLECTION (LINESTRING (0 1.0000000000000004, 4 1.0000000000000004), POINT (7 1.0000000000000004))
          [
            [
              [0, 1.0000000000000004],
              [4, 1.0000000000000004],
            ],
          ],
          [
            [
              [0, 2.0000000000000004],
              [4, 2.0000000000000004],
            ],
            [
              [6.5, 2.0000000000000004],
              [7.5, 2.0000000000000004],
            ],
          ],
          [
            [
              [0, 3.0000000000000004],
              [10, 3.0000000000000004],
            ],
          ],
          [
            [
              [0, 4],
              [10, 4],
            ],
          ],
        ],
        0,
      );
    } finally {
      g.dispose(spike);
    }
  });

  it('flips the run order and each run', () => {
    const g = geom();
    const t = loadTrace('concave');
    const shape = polygonFromTrace(g, t);
    try {
      const { angle, row_spacing } = t.input.params;
      const plain = intersectRegionWithGrating(g, shape, angle, row_spacing);
      const flipped = intersectRegionWithGrating(g, shape, angle, row_spacing, null, true);
      expect(flipped).toEqual(
        plain.map((row) => [...row].reverse().map((run) => [...run].reverse())),
      );
    } finally {
      g.dispose(shape);
    }
  });

  it('throws InvalidPlanError for a spacing that cannot advance', () => {
    const g = geom();
    const sq = g.polygon([p(0, 0), p(10, 0), p(10, 10), p(0, 10)]);
    try {
      expect(() => intersectRegionWithGrating(g, sq, 0, 0)).toThrow(InvalidPlanError);
      expect(() => intersectRegionWithGrating(g, sq, 0, NaN)).toThrow(InvalidPlanError);
      expect(() => intersectRegionWithGrating(g, sq, NaN, 1)).toThrow(InvalidPlanError);
      expect(() => intersectRegionWithGrating(g, sq, 0, 1, -1)).toThrow(InvalidPlanError);
      expect(() => intersectRegionWithGrating(g, sq, 0, 1, Infinity)).toThrow(InvalidPlanError);
    } finally {
      g.dispose(sq);
    }
  });

  // Final review C1: the variable step `r + (e - r) * (y - start) / height` converges to
  // `height * r / (r - e)`, which lies below the loop's end (height + the phase shift) for some
  // positions when e is small; upstream loops forever there.
  describe('a variable spacing whose rows never reach the end', { timeout: 30_000 }, () => {
    const MM = 96 / 25.4;
    const sq = (y0: number, s: number): Pt[] => [p(0, y0), p(s, y0), p(s, y0 + s), p(0, y0 + s)];

    it.each([
      ['a 10 mm square at y = 0.1 mm, 0.25 → 0.0001 mm', 0.1, 10, 0.25, 0.0001],
      ['a 10 mm square at y = 0.7 mm, 1 → 0.05 mm', 0.7, 10, 1, 0.05],
      ['a 2 mm square at y = 0.3 mm, 0.5 → 0.05 mm', 0.3, 2, 0.5, 0.05],
    ])('throws fill too large for %s, quickly', (_name, y0, s, r, e) => {
      const g = geom();
      const shape = g.polygon(sq(y0 * MM, s * MM));
      try {
        const t0 = performance.now();
        let err: unknown;
        try {
          intersectRegionWithGrating(g, shape, 0, r * MM, e * MM);
        } catch (x) {
          err = x;
        }
        // Brent's check finds the repeat within a few thousand rows
        expect(performance.now() - t0).toBeLessThan(10_000);
        expect(err).toBeInstanceOf(InvalidPlanError);
        expect((err as Error).message).toMatch(/^fill too large: /);
      } finally {
        g.dispose(shape);
      }
    });

    it('lets rows that step back and then overshoot the end finish, as upstream', () => {
      // a 1 px square, r = 5, e = 0.1, phase 4.5: the second step goes back 19.5 px (outside the
      // shape) and the third jumps past the end, so upstream ends with the one middle row
      const g = geom();
      const shape = g.polygon(sq(4.5, 1));
      try {
        const rows = intersectRegionWithGrating(g, shape, 0, 5, 0.1);
        expect(rows).toHaveLength(1);
        expect(rows[0]![0]![0]!.y).toBeCloseTo(5, 12);
      } finally {
        g.dispose(shape);
      }
    });

    it('still grates the same square where the rows do reach the end', () => {
      const g = geom();
      const shape = g.polygon(sq(0, 10 * MM));
      try {
        const rows = intersectRegionWithGrating(g, shape, 0, 0.25 * MM, 0.0001 * MM);
        expect(rows.length).toBeGreaterThan(40);
      } finally {
        g.dispose(shape);
      }
    });
  });

  // Issue #37 (final review C1 residual): with r − e just under twice the height the rows swing
  // across the fixed point and the swing dies away by a factor 1 − 1e-7 a row, so floating point
  // takes some 36 / 1e-7 rows to reach the repeat Brent's check finds, and the rows on the low
  // side of the swing lie below the shape and push nothing. Upstream (and the port before #37)
  // ran a GEOS intersection on each of them for minutes.
  describe('a slowly damped variable spacing', { timeout: 60_000 }, () => {
    const R = 24.999999;
    const E = 5;
    const sq10 = (y0: number): Pt[] => [p(0, y0), p(10, y0), p(10, y0 + 10), p(0, y0 + 10)];

    /** `g` with its intersection calls counted. */
    function countingIntersections(g: Geom): { geom: Geom; calls: () => number } {
      let calls = 0;
      const spy = new Proxy(g, {
        get(target, prop, receiver) {
          const v = Reflect.get(target, prop, receiver) as unknown;
          if (prop !== 'intersection' || typeof v !== 'function') return v;
          return (...args: unknown[]) => {
            calls++;
            return (v as (...a: unknown[]) => unknown).apply(target, args);
          };
        },
      });
      return { geom: spy, calls: () => calls };
    }

    function attempt(g: Geom, y0: number): { err: unknown; ms: number } {
      const shape = g.polygon(sq10(y0));
      const t0 = performance.now();
      let err: unknown;
      try {
        intersectRegionWithGrating(g, shape, 0, R, E);
      } catch (x) {
        err = x;
      } finally {
        g.dispose(shape);
      }
      return { err, ms: performance.now() - t0 };
    }

    it('throws fill too large for the 10 px square at y = 24.99999 px (the #37 repro), in seconds', () => {
      // the swing meets the shape on 4 rows, then stays below it
      const { err, ms } = attempt(geom(), 24.99999);
      expect(err).toBeInstanceOf(InvalidPlanError);
      expect((err as Error).message).toMatch(/^fill too large: /);
      expect(ms).toBeLessThan(5_000);
    });

    it(`stops after ${FILL_STITCH_BUDGET + 4} steps however few rows have runs, within 5 s`, () => {
      // at y = 24.9 px the high side leaves the shape after about 40 000 rows; every later row is
      // below the shape
      const { geom: g, calls } = countingIntersections(geom());
      takeFastPathCounts();
      const { err, ms } = attempt(g, 24.9);
      const rows = takeFastPathCounts();
      expect(err).toBeInstanceOf(InvalidPlanError);
      expect((err as Error).message).toBe(
        `fill too large: over ${FILL_STITCH_BUDGET + 4} grating row steps (row spacing ${R} px, end row spacing ${E} px)`,
      );
      expect(ms).toBeLessThan(5_000);
      // rows outside the shape's y-range skip the intersection: only the rows that can meet it
      // (some 40 000, about every other step while the swing reaches the shape) are intersected,
      // by the fast path (#56) or, where it declines, by GEOS
      expect(rows.fast + rows.geos).toBeGreaterThan(30_000);
      expect(rows.fast + rows.geos).toBeLessThan(100_000);
      // (in check mode every row also goes to GEOS)
      expect(calls()).toBe(fastPathMode() === 'check' ? rows.fast + rows.geos : rows.geos);
    });
  });
});

describe('runsOfIntersection (FL:165-171)', () => {
  it('keeps LineStrings and drops points and empties', () => {
    const g = geom();
    const line = g.lineString([p(0, 0), p(2, 0)]);
    const pt = g.point(p(5, 0));
    const empty = g.emptyCollection();
    const mls = g.multiLineString([
      [p(0, 1), p(1, 1)],
      [p(3, 1), p(4, 1)],
    ]);
    const gc = g.union(empty, line);
    const gcWithPoint = g.union(gc, pt);
    const emptyLine = g.intersection(line, pt);
    const pt2 = g.point(p(6, 0));
    const mp = g.union(pt, pt2);
    try {
      expect(runsOfIntersection(g, line)).toEqual([[p(0, 0), p(2, 0)]]);
      expect(runsOfIntersection(g, pt)).toEqual([]);
      expect(runsOfIntersection(g, empty)).toEqual([]);
      expect(runsOfIntersection(g, emptyLine)).toEqual([]);
      expect(g.typeOf(mp)).toBe('MultiPoint');
      expect(runsOfIntersection(g, mp)).toEqual([]);
      expect(runsOfIntersection(g, mls)).toEqual([
        [p(0, 1), p(1, 1)],
        [p(3, 1), p(4, 1)],
      ]);
      expect(g.typeOf(gcWithPoint)).toBe('GeometryCollection');
      expect(runsOfIntersection(g, gcWithPoint)).toEqual([[p(0, 0), p(2, 0)]]);
    } finally {
      g.dispose(line, pt, empty, mls, gc, gcWithPoint, emptyLine, pt2, mp);
    }
  });
});
