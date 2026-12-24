import { describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import { intersectRegionWithGrating } from '../../src/fill/grating';
import { findStitchPath, PathEdge } from '../../src/fill/path';
import {
  buildFillStitchGraph,
  fallback,
  graphMakeValid,
  newFillGraph,
  ShapeOutlines,
} from '../../src/fill/stitchGraph';
import {
  checkEulerizeBudget,
  EULERIZE_WORK_BUDGET,
  FILL_STITCH_BUDGET,
  FILL_WORK_BUDGET,
  FILL_WORK_PER_EULERIZE_UNIT,
  FillWorkLedger,
  fillWorkEstimate,
  outlineTravelWork,
  pathToStitches,
  PullCompCache,
  tatamiEstimates,
  tatamiFill,
  travel,
  type TatamiArgs,
} from '../../src/fill/tatami';
import {
  buildTravelEdges,
  buildTravelGraph,
  NoGratingsError,
  type TravelGraph,
} from '../../src/fill/travelGraph';
import { PIXELS_PER_MM } from '../../src/fill/types';
import type { Geom, GeomHandle } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import { MultiGraph, nodeKey } from '../../src/graph/multigraph';
import { useCountingGeom } from '../helpers/countingGeom';
import { loadTrace, polygonFromTrace, toPt, TRACE_CASES, type FillTrace } from './traceFixtures';

const counter = useCountingGeom();
const geom = (): Geom => counter.geom();
const TOL = 1e-6;
const MM = PIXELS_PER_MM; // R9: mm -> px multiplies by PIXELS_PER_MM

/** tatami_fill's arguments from a trace (already upstream px, radians and percent / 100). */
function argsOf(t: FillTrace): TatamiArgs {
  const p = t.input.params;
  return {
    angle: p.angle,
    rowSpacing: p.row_spacing,
    endRowSpacing: p.end_row_spacing,
    maxStitchLength: p.max_stitch_length,
    runningStitchLength: p.running_stitch_length,
    runningStitchTolerance: p.running_stitch_tolerance,
    staggers: p.staggers,
    skipLast: p.skip_last,
    start: t.input.start ? toPt(t.input.start) : undefined,
    end: t.input.end ? toPt(t.input.end) : undefined,
    underpath: p.underpath,
    gapFillRows: p.gap_fill_rows,
    pullCompPx: p.pull_compensation_px,
    pullCompPercent: p.pull_compensation_percent,
  };
}

/** F§1's defaults in px (mm × PIXELS_PER_MM). */
function defaultArgs(over: Partial<TatamiArgs> = {}): TatamiArgs {
  return {
    angle: 0,
    rowSpacing: 0.25 * MM,
    endRowSpacing: null,
    maxStitchLength: 4 * MM,
    runningStitchLength: 2.5 * MM,
    runningStitchTolerance: 0.2 * MM,
    staggers: 4,
    skipLast: false,
    underpath: true,
    gapFillRows: 0,
    pullCompPx: [0, 0],
    pullCompPercent: [0, 0],
    ...over,
  };
}

/**
 * A 40 px × 0.3 px strip at 45° whose long sides have `n` vertices each, placed so the ±45°
 * travel gratings miss it (final review C2).
 */
function noGratingSliver(n: number): Pt[] {
  const u = { x: Math.SQRT1_2, y: Math.SQRT1_2 };
  const v = { x: -Math.SQRT1_2, y: Math.SQRT1_2 };
  const at = (s: number, w: number): Pt => ({
    x: 20 + u.x * s + v.x * (SLIVER_OFFSET + w),
    y: 20 + u.y * s + v.y * (SLIVER_OFFSET + w),
  });
  const side1 = Array.from({ length: n }, (_, i) => at((40 * i) / (n - 1), 0));
  const side2 = Array.from({ length: n }, (_, i) => at(40 - (40 * i) / (n - 1), 0.3));
  return [...side1, ...side2, side1[0]!];
}
const SLIVER_OFFSET = 1.5;

const square = (x0: number, y0: number, s: number): Pt[] => [
  { x: x0, y: y0 },
  { x: x0 + s, y: y0 },
  { x: x0 + s, y: y0 + s },
  { x: x0, y: y0 + s },
  { x: x0, y: y0 },
];

function expectStitches(got: Pt[], want: [number, number][], what: string): void {
  expect(got.length, `${what} stitch count`).toBe(want.length);
  let worst = 0;
  let at = -1;
  want.forEach(([x, y], i) => {
    const d = Math.max(Math.abs(got[i]!.x - x), Math.abs(got[i]!.y - y));
    if (d > worst) {
      worst = d;
      at = i;
    }
  });
  expect(worst, `${what} max point error (at stitch ${at})`).toBeLessThanOrEqual(TOL);
}

describe('tatamiFill against the Ink/Stitch trace', () => {
  for (const name of TRACE_CASES) {
    const t = loadTrace(name);
    it(`reproduces the stitches of ${name}`, () => {
      const g = geom();
      const shape = polygonFromTrace(g, t);
      try {
        expectStitches(tatamiFill(g, shape, argsOf(t)), t.stitches!, name);
      } finally {
        g.dispose(shape);
      }
    }, 30_000); // pullcomp's smoothed outline has 29570 vertices: a few seconds
  }

  it('takes the fallback outline run on sliver (no grating rows), and the normal path on tiny', () => {
    const g = geom();
    const sliver = loadTrace('sliver');
    const tiny = loadTrace('tiny');
    expect(sliver.fallback).toBe('no-rows');
    expect(tiny.fallback).toBeUndefined();
    expect(tiny.path).toBeDefined();
    const shape = polygonFromTrace(g, sliver);
    const outlines = new ShapeOutlines(g, shape);
    try {
      const a = argsOf(sliver);
      const want = fallback(g, outlines, a.runningStitchLength, a.runningStitchTolerance);
      expect(tatamiFill(g, shape, a)).toEqual(want);
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });

  it("leaves the caller's shape alive (with pull compensation, which makes a shape of its own)", () => {
    const g = geom();
    const shape = g.polygon(square(0, 0, 10 * MM));
    try {
      const area = g.area(shape);
      const out = tatamiFill(g, shape, defaultArgs({ pullCompPx: [0.2 * MM, 0.2 * MM] }));
      expect(out.length).toBeGreaterThan(0);
      // the compensated rows reach past the drawn square
      expect(Math.min(...out.map((q) => q.x))).toBeLessThan(0);
      expect(g.area(shape)).toBe(area);
    } finally {
      g.dispose(shape);
    }
  });
});

/** rect-grid's graphs, as path.test.ts builds them. */
function buildGraphs(g: Geom, t: FillTrace, shape: GeomHandle) {
  const outlines = new ShapeOutlines(g, shape);
  const { angle, row_spacing, end_row_spacing, underpath } = t.input.params;
  const segments = intersectRegionWithGrating(g, shape, angle, row_spacing, end_row_spacing).flat();
  const fill = buildFillStitchGraph(g, outlines, segments);
  graphMakeValid(fill);
  const travelGraph = buildTravelGraph(g, fill, shape, outlines, angle, underpath);
  return { outlines, fill, travelGraph };
}

describe('travel', () => {
  it('keeps its first stitch with skipLast only for a non-outline edge', () => {
    const g = geom();
    const t = loadTrace('rect-grid');
    const shape = polygonFromTrace(g, t);
    const { outlines, fill, travelGraph } = buildGraphs(g, t, shape);
    try {
      const a = argsOf(t);
      const [u, v] = fill.edges().find(([, , k]) => k === 'outline')!;
      const run = (key: string, skipLast: boolean): Pt[] =>
        travel(
          g,
          shape,
          travelGraph,
          new PathEdge([u, v], key),
          a.runningStitchLength,
          a.runningStitchTolerance,
          skipLast,
          true,
        );
      const outlineSkip = run('outline', true);
      const collapsedSkip = run('collapsed', true);
      const outlineNoSkip = run('outline', false);
      const collapsedNoSkip = run('collapsed', false);
      expect(collapsedSkip.length).toBe(outlineSkip.length + 1);
      expect(collapsedSkip.slice(1)).toEqual(outlineSkip);
      expect(collapsedSkip[0]).toEqual({ x: u[0], y: u[1] });
      expect(outlineNoSkip).toEqual(outlineSkip);
      expect(collapsedNoSkip).toEqual(outlineSkip);
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });

  it('clamps a path once with a clamp memo and gives the same stitches (#112)', () => {
    const g = geom();
    const t = loadTrace('rect-grid');
    const shape = polygonFromTrace(g, t);
    const { outlines, fill, travelGraph } = buildGraphs(g, t, shape);
    try {
      const a = argsOf(t);
      const [u, v] = fill.edges().find(([, , k]) => k === 'outline')!;
      const run = (memo?: Map<string, Pt[]>): Pt[] =>
        travel(
          g,
          shape,
          travelGraph,
          new PathEdge([u, v], 'collapsed'),
          a.runningStitchLength,
          a.runningStitchTolerance,
          false,
          true,
          true,
          memo,
        );
      const want = run();
      const memo = new Map<string, Pt[]>();
      expect(run(memo)).toEqual(want);
      expect(memo.size).toBe(1);
      const kept = [...memo.values()][0]!;
      const copy = structuredClone(kept);
      // a hit gives the same stitches, and changing them leaves the memo's path as it was
      const again = run(memo);
      expect(again).toEqual(want);
      for (const q of again) q.x += 1;
      expect(memo.size).toBe(1);
      expect([...memo.values()][0]).toEqual(copy);
      expect(run(memo)).toEqual(want);
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });

  it('runs straight to the end when the travel graph has no path', () => {
    const g = geom();
    const shape = g.polygon(square(0, 0, 100));
    try {
      // both nodes in the graph, no edge between them
      const disconnected: TravelGraph = new MultiGraph(nodeKey);
      disconnected.addNode([0, 50]);
      disconnected.addNode([100, 50]);
      const out = travel(
        g,
        shape,
        disconnected,
        new PathEdge(
          [
            [0, 50],
            [100, 50],
          ],
          'collapsed',
        ),
        10,
        1,
        false,
        false,
      );
      expect(out[out.length - 1]).toEqual({ x: 100, y: 50 });
      expect(out.every((p) => p.y === 50)).toBe(true);
    } finally {
      g.dispose(shape);
    }
  });

  it('runs from start to end when the whole path lies outside the shape (Task 9 I2)', () => {
    const g = geom();
    const shape = g.polygon(square(0, 0, 100));
    try {
      // no travel path, so the path is the straight line between the nodes, wholly outside the
      // square; clamp_fully_external_path gives the border piece ending at the start
      const disconnected: TravelGraph = new MultiGraph(nodeKey);
      disconnected.addNode([10, -1]);
      disconnected.addNode([90, -1]);
      const out = travel(
        g,
        shape,
        disconnected,
        new PathEdge(
          [
            [10, -1],
            [90, -1],
          ],
          'collapsed',
        ),
        10,
        1,
        false,
        false,
      );
      const last = out[out.length - 1]!;
      expect(Math.hypot(last.x - 90, last.y)).toBeLessThan(0.05);
      for (let k = 1; k < out.length; k++) expect(out[k]!.x).toBeGreaterThan(out[k - 1]!.x);
    } finally {
      g.dispose(shape);
    }
  });
});

describe('pathToStitches', () => {
  it('starts with the first node when the path opens with travel', () => {
    const g = geom();
    const t = loadTrace('rect-grid');
    const shape = polygonFromTrace(g, t);
    const { outlines, fill, travelGraph } = buildGraphs(g, t, shape);
    try {
      const a = argsOf(t);
      const path = findStitchPath(fill, travelGraph, undefined, undefined, true);
      const out = pathToStitches(
        g,
        shape,
        path,
        travelGraph,
        fill,
        a.angle,
        a.rowSpacing,
        a.maxStitchLength,
        a.runningStitchLength,
        a.runningStitchTolerance,
        a.staggers,
        a.skipLast,
        a.underpath,
      );
      expect(path[0]!.isSegment()).toBe(false);
      expect(out[0]).toEqual({ x: path[0]!.nodes[0][0], y: path[0]!.nodes[0][1] });
      expectStitches(out, t.stitches!, 'rect-grid');
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });
});

describe('tatamiFill edge cases', () => {
  it('returns no stitches for an empty shape', () => {
    const g = geom();
    const empty = g.emptyCollection();
    try {
      expect(tatamiFill(g, empty, defaultArgs())).toEqual([]);
    } finally {
      g.dispose(empty);
    }
  });

  it('rejects a gap fill row count that is not a non-negative integer', () => {
    const g = geom();
    const shape = g.polygon(square(0, 0, 40 * MM));
    try {
      for (const gapFillRows of [-2, 1.5, NaN, Infinity]) {
        expect(() => tatamiFill(g, shape, defaultArgs({ gapFillRows }))).toThrow(InvalidPlanError);
      }
    } finally {
      g.dispose(shape);
    }
  });

  it('rejects non-finite arguments', () => {
    const g = geom();
    const shape = g.polygon(square(0, 0, 10 * MM));
    try {
      expect(() => tatamiFill(g, shape, defaultArgs({ angle: NaN }))).toThrow(InvalidPlanError);
      expect(() => tatamiFill(g, shape, defaultArgs({ maxStitchLength: 0 }))).toThrow(
        InvalidPlanError,
      );
      expect(() => tatamiFill(g, shape, defaultArgs({ runningStitchLength: Infinity }))).toThrow(
        InvalidPlanError,
      );
      expect(() => tatamiFill(g, shape, defaultArgs({ pullCompPx: [NaN, 0] }))).toThrow(
        InvalidPlanError,
      );
      expect(() => tatamiFill(g, shape, defaultArgs({ start: { x: 0, y: NaN } }))).toThrow(
        InvalidPlanError,
      );
    } finally {
      g.dispose(shape);
    }
  });
});

describe('work budgets (Review Focus 4)', () => {
  it('exports the budgets', () => {
    expect(FILL_STITCH_BUDGET).toBe(2_000_000);
    expect(EULERIZE_WORK_BUDGET).toBe(3e8);
    expect(FILL_WORK_PER_EULERIZE_UNIT).toBe(0.13);
    expect(FILL_WORK_BUDGET).toBe(40_000_000);
  });

  it('throws for a 100 mm square with 10 000 holes within 2 s, before the grating', () => {
    const g = geom();
    // a 100 × 100 grid of 0.4 mm holes at a 1 mm pitch: 10 001 rings, 50 005 vertices
    const holes: Pt[][] = [];
    for (let i = 0; i < 100; i++) {
      for (let j = 0; j < 100; j++) {
        holes.push(square((0.3 + i) * MM, (0.3 + j) * MM, 0.4 * MM).reverse());
      }
    }
    const shape = g.polygon(square(0, 0, 100 * MM), holes);
    try {
      expect(fillWorkEstimate(g, shape, defaultArgs())).toBeGreaterThan(FILL_WORK_BUDGET);
      const t0 = performance.now();
      expect(() => tatamiFill(g, shape, defaultArgs())).toThrow(/^fill too large: work /);
      expect(performance.now() - t0).toBeLessThan(2000);
    } finally {
      g.dispose(shape);
    }
  });

  // Issue #37 round 1: every grating row walks every vertex (0.2 a vertex) and pays for every ring
  // (8 a ring); every run of the fill grating starts a travel whose clamp walks the whole
  // boundary (0.03 a vertex). A hole is priced by its ring, a pull-compensated outline of
  // 100 000 vertices by its vertices, so the estimate takes the larger of the ring and run parts.
  describe('prices the grating rows and runs (issue #37 round 1)', () => {
    it('at 0.2 a row per vertex a row crosses plus the larger of 8 a row per ring and 0.03 a run per vertex', () => {
      const g = geom();
      const holed = g.polygon(square(0, 0, 100), [
        square(20, 20, 10).reverse(),
        square(60, 60, 10).reverse(),
      ]);
      const plain = g.polygon(square(0, 0, 100));
      try {
        const args = defaultArgs({ underpath: false });
        const rows = 100 / args.rowSpacing;
        const travel = (h: GeomHandle): number => outlineTravelWork(g, h);
        // a square ring is priced as before round 1: 9 a row
        expect(fillWorkEstimate(g, plain, args) - travel(plain)).toBeCloseTo(
          (0.2 * 5 + 8) * rows,
          6,
        );
        // the holes add 2 rings to every row, but their 10 vertices only to the rows that cross
        // them (issue #41: 10 px tall, so 10 / spacing + 1 rows each); every vertex costs at least
        // 75 rows' worth
        const vertexRows = 5 * rows + 2 * 5 * (10 / args.rowSpacing + 1);
        expect(fillWorkEstimate(g, holed, args) - travel(holed)).toBeCloseTo(
          0.2 * Math.max(vertexRows, 75 * 15) + 8 * 3 * rows,
          6,
        );
      } finally {
        g.dispose(holed, plain);
      }
    });

    it("makes a pass's pull-compensated shape once for its estimate and its stitches (#41)", () => {
      const g = geom();
      const a = g.polygon(square(0, 0, 40 * MM));
      const b = g.polygon(square(0, 0, 40 * MM)); // the same polygon made again
      const c = g.polygon(square(0, 0, 41 * MM));
      const cache = new PullCompCache(g);
      try {
        const args = defaultArgs({ pullCompPx: [0.3 * MM, 0.3 * MM], pullCompPercent: [0.1, 0.1] });
        const first = cache.get(a, args);
        expect(cache.get(b, args)).toBe(first);
        expect(cache.get(c, args)).not.toBe(first);
        expect(cache.get(a, { ...args, angle: 0.5 })).not.toBe(first);
        expect(cache.get(a, { ...args, pullCompPercent: [0.2, 0.1] })).not.toBe(first);
        // the cached shape is the one tatamiFill compensates itself, and its stitches the same
        expect(tatamiEstimates(g, a, args, cache)).toEqual(tatamiEstimates(g, b, args));
        expect(tatamiFill(g, b, args, undefined, cache)).toEqual(tatamiFill(g, a, args));
      } finally {
        cache.dispose();
        g.dispose(a, b, c);
      }
    });

    it('lets a dense grid of many-vertex holes through (issue #41)', () => {
      const g = geom();
      // 1600 round holes of 128 vertices in a 100 mm square: fills in about 5 s, but every row
      // was priced with every hole's vertices (7.75e7 with its runs, over the budget)
      const S = 100 * MM;
      const holes: Pt[][] = [];
      for (let i = 0; i < 40; i++)
        for (let j = 0; j < 40; j++) {
          const ring: Pt[] = [];
          for (let k = 0; k <= 128; k++) {
            const t = ((k % 128) / 128) * 2 * Math.PI;
            ring.push({
              x: (i + 0.5) * (S / 40) + 0.6 * MM * Math.cos(t),
              y: (j + 0.5) * (S / 40) + 0.6 * MM * Math.sin(t),
            });
          }
          holes.push(ring);
        }
      const shape = g.polygon(square(0, 0, S), holes);
      try {
        const args = defaultArgs();
        const runs = intersectRegionWithGrating(g, shape, 0, args.rowSpacing, null).flat().length;
        const work = fillWorkEstimate(g, shape, args, runs);
        expect(work).toBeLessThan(FILL_WORK_BUDGET);
        // still above the measured 5 s
        expect(work).toBeGreaterThan(5e6);
      } finally {
        g.dispose(shape);
      }
    });

    it('counts a run per fill row until the grating gives the runs', () => {
      const g = geom();
      // one ring of 4001 vertices: its runs outweigh its ring
      const circle: Pt[] = [];
      for (let i = 0; i <= 4000; i++) {
        const t = ((i % 4000) / 4000) * 2 * Math.PI;
        circle.push({ x: 50 + 50 * Math.cos(t), y: 50 + 50 * Math.sin(t) });
      }
      const shape = g.polygon(circle);
      try {
        const args = defaultArgs({ underpath: false });
        const v = 4001;
        const rows = fillWorkEstimate(g, shape, args) - outlineTravelWork(g, shape);
        const perRow = 0.2 * v + 0.03 * v; // vertices, and one run a row
        const fillRows = rows / perRow;
        expect(fillRows).toBeCloseTo(100 / args.rowSpacing, 6);
        expect(
          fillWorkEstimate(g, shape, args, 1000) - fillWorkEstimate(g, shape, args),
        ).toBeCloseTo(0.03 * v * (1000 - fillRows), 4);
        // fewer runs than rows never lower it below the ring part
        expect(fillWorkEstimate(g, shape, args, 0) - outlineTravelWork(g, shape)).toBeCloseTo(
          fillRows * (0.2 * v + 8),
          4,
        );
      } finally {
        g.dispose(shape);
      }
    });
  });

  it('throws for a 1300 mm square (the travel grid alone is over the work budget)', () => {
    const g = geom();
    const shape = g.polygon(square(0, 0, 1300 * MM));
    try {
      const args = defaultArgs({ rowSpacing: 1 * MM, maxStitchLength: 10 * MM });
      expect(() => tatamiFill(g, shape, args)).toThrow(/^fill too large: work /);
      // without underpathing there is no travel grid to build, only the outline's ~19 700
      // boundary nodes (issue #41: 60 a node)
      expect(fillWorkEstimate(g, shape, { ...args, underpath: false })).toBeLessThan(
        FILL_WORK_BUDGET / 20,
      );
    } finally {
      g.dispose(shape);
    }
  });

  it('rechecks the stitch estimate with the runs the grating actually made', () => {
    const g = geom();
    // 20 slots across every row: 21 runs a row where the row count alone counts one
    const slots: Pt[][] = [];
    for (let i = 0; i < 20; i++) {
      const x = (4 + 4.6 * i) * MM;
      slots.push(
        [
          { x, y: 1 * MM },
          { x: x + 1 * MM, y: 1 * MM },
          { x: x + 1 * MM, y: 99 * MM },
          { x, y: 99 * MM },
          { x, y: 1 * MM },
        ].reverse(),
      );
    }
    const shape = g.polygon(square(0, 0, 100 * MM), slots);
    try {
      const spacing = 0.25 * MM;
      const rows = (100 * MM) / spacing;
      // a max stitch that brings the first estimate to 1000 under the budget
      const maxStitch = g.area(shape) / (spacing * (FILL_STITCH_BUDGET - 1000 - rows * 2));
      const args = defaultArgs({ rowSpacing: spacing, maxStitchLength: maxStitch });
      const runs = intersectRegionWithGrating(g, shape, 0, spacing).flat().length;
      expect(runs).toBeGreaterThan(rows * 20);
      const second = Math.round(g.area(shape) / (spacing * maxStitch) + runs * 2);
      expect(() => tatamiFill(g, shape, args)).toThrow(`fill too large: about ${second} stitches`);
    } finally {
      g.dispose(shape);
    }
  });

  describe('rechecks pull compensation with the runs its grating made (#33)', () => {
    /** A `w` × `h` mm comb of `teeth` teeth on a 2 mm spine: about `teeth` runs a row. */
    const comb = (teeth: number, w: number, h: number): Pt[] => {
      const pitch = w / teeth;
      const ring: Pt[] = [{ x: 0, y: 0 }];
      for (let i = 0; i < teeth; i++) {
        const x0 = i * pitch;
        const x1 = x0 + pitch / 2;
        ring.push({ x: x0 * MM, y: h * MM }, { x: x1 * MM, y: h * MM }, { x: x1 * MM, y: 2 * MM });
        ring.push(i === teeth - 1 ? { x: x1 * MM, y: 0 } : { x: (x0 + pitch) * MM, y: 2 * MM });
      }
      ring.push({ x: 0, y: 0 });
      return ring.reverse();
    };
    const pulled = defaultArgs({ pullCompPx: [0.3 * MM, 0.3 * MM] });

    it('throws for an 800-tooth comb before buffering its runs (about 40 s of buffering)', () => {
      const g = geom();
      const shape = g.polygon(comb(800, 200, 100));
      try {
        // the checks before the compensation count a run a row, so they let it through
        expect(fillWorkEstimate(g, shape, pulled)).toBeLessThan(FILL_WORK_BUDGET / 10);
        const t0 = performance.now();
        expect(() => tatamiFill(g, shape, pulled)).toThrow(
          /^fill too large: work \S+ for pull compensation's \d+ runs \(the limit is 4e\+7\)$/,
        );
        expect(() => tatamiEstimates(g, shape, pulled)).toThrow(/for pull compensation's/);
        expect(performance.now() - t0).toBeLessThan(5000);
      } finally {
        g.dispose(shape);
      }
    });

    it("counts the compensation's runs in the pass's work, cached or not", () => {
      const g = geom();
      const shape = g.polygon(comb(20, 20, 20));
      const cache = new PullCompCache(g);
      try {
        const runs = intersectRegionWithGrating(g, shape, 0, pulled.rowSpacing).flat().length;
        expect(runs).toBeGreaterThan(((18 * MM) / pulled.rowSpacing) * 10);
        const adjusted = cache.get(shape, pulled);
        const plain = fillWorkEstimate(g, adjusted, pulled);
        expect(tatamiEstimates(g, shape, pulled).work).toBeCloseTo(plain + 200 * runs, 6);
        expect(tatamiEstimates(g, shape, pulled, cache).work).toBeCloseTo(plain + 200 * runs, 6);
        // the stitches are the ones the compensation always gave
        expect(tatamiFill(g, shape, pulled, undefined, cache)).toEqual(
          tatamiFill(g, shape, pulled),
        );
      } finally {
        cache.dispose();
        g.dispose(shape);
      }
    });
  });

  /**
   * `n × n` diamonds 0.8 px tall, each crossed by one row (1 px spacing, rows at whole px). A hole
   * one row crosses leaves two odd nodes, so the grid has `2n²`.
   */
  function diamondGrid(g: Geom, n: number): GeomHandle {
    const holes: Pt[][] = [];
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const cx = 5 + 3 * i;
        const cy = 5.3 + 3 * j;
        holes.push([
          { x: cx, y: cy - 0.4 },
          { x: cx - 0.4, y: cy },
          { x: cx, y: cy + 0.4 },
          { x: cx + 0.4, y: cy },
          { x: cx, y: cy - 0.4 },
        ]);
      }
    }
    return g.polygon(square(0, 0, 10 + 3 * n), holes);
  }

  // R17 calibration: 16 × 16 (512 odd nodes, 2.13e8 work) fills in about 18 s; 17 × 17 (578, 3.02e8)
  // is the smallest grid over; 23 × 23 (1058, 1.74e9) took 160 s under the old 2e9 limit.
  it.each([
    { n: 17, odd: 578 },
    { n: 23, odd: 1058 },
    { n: 24, odd: 1152 },
  ])(
    'throws from tatamiFill before eulerizing a $n × $n diamond grid ($odd odd nodes)',
    ({ n, odd }) => {
      const g = geom();
      const shape = diamondGrid(g, n);
      try {
        const t0 = performance.now();
        expect(() => tatamiFill(g, shape, defaultArgs({ rowSpacing: 1 }))).toThrow(
          new RegExp(`^fill too large: ${odd} odd nodes to pair up`),
        );
        expect(performance.now() - t0).toBeLessThan(5000);
      } finally {
        g.dispose(shape);
      }
    },
  );

  it('lets the 16 × 16 diamond grid through to eulerize', () => {
    const g = geom();
    const shape = diamondGrid(g, 16);
    const outlines = new ShapeOutlines(g, shape);
    try {
      const segments = intersectRegionWithGrating(g, shape, 0, 1).flat();
      const graph = buildFillStitchGraph(g, outlines, segments);
      const args = defaultArgs({ rowSpacing: 1 });
      expect(() => checkEulerizeBudget(graph, fillWorkEstimate(g, shape, args))).not.toThrow();
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });

  it('holds eulerizing and the rest of the fill to FILL_WORK_BUDGET together', () => {
    const graph = newFillGraph();
    // 200 odd nodes: 200 × 199 / 2 pairs × 300 nodes and edges = 5.97e6, well under the
    // eulerize limit alone, but 7.8e5 units on top of a fill already near FILL_WORK_BUDGET
    for (let i = 0; i < 100; i++) graph.addEdge([i, 0], [i, 1], 'segment', {});
    const eulerize = 5.97e6 * FILL_WORK_PER_EULERIZE_UNIT;
    expect(() => checkEulerizeBudget(graph, FILL_WORK_BUDGET - eulerize / 2)).toThrow(
      /^fill too large: 200 odd nodes to pair up on top of the rest of the fill/,
    );
    expect(() => checkEulerizeBudget(graph, FILL_WORK_BUDGET - eulerize * 2)).not.toThrow();
  });

  // Issue #37: a fill element holds all its passes to FILL_WORK_BUDGET together. stitchFill
  // loads the ledger with every pass's estimate (after pull compensation); tatamiFill adds what
  // only a pass's run finds out: its eulerizing, and the outline travel when underpathing finds no
  // travel gratings.
  describe('the element ledger (issue #37)', () => {
    it('is charged with eulerizing, and throws when that takes it over FILL_WORK_BUDGET', () => {
      const g = geom();
      const shape = diamondGrid(g, 4);
      const outlines = new ShapeOutlines(g, shape);
      try {
        const args = defaultArgs({ rowSpacing: 1 });
        const segments = intersectRegionWithGrating(g, shape, 0, 1).flat();
        const eulerize = checkEulerizeBudget(buildFillStitchGraph(g, outlines, segments), 0);
        expect(eulerize).toBeGreaterThan(1000);
        const roomy = new FillWorkLedger(FILL_WORK_BUDGET / 2, 1);
        expect(tatamiFill(g, shape, args, roomy).length).toBeGreaterThan(0);
        expect(roomy.work).toBeCloseTo(FILL_WORK_BUDGET / 2 + eulerize, 3);
        const full = new FillWorkLedger(FILL_WORK_BUDGET - eulerize / 2, 1);
        expect(() => tatamiFill(g, shape, args, full)).toThrow(
          /^fill too large: work .* over 1 pass, eulerizing included \(the limit is 4e\+7\)$/,
        );
      } finally {
        outlines.dispose();
        g.dispose(shape);
      }
    });

    it('is charged with the outline travel when underpathing finds no travel gratings', () => {
      const g = geom();
      const shape = g.polygon(noGratingSliver(40));
      try {
        expect(() => buildTravelEdges(g, shape, 0)).toThrow(NoGratingsError);
        const outline = outlineTravelWork(g, shape);
        const roomy = new FillWorkLedger(0, 1);
        expect(tatamiFill(g, shape, defaultArgs(), roomy).length).toBeGreaterThan(0);
        expect(roomy.work).toBeCloseTo(outline, 9);
        const full = new FillWorkLedger(FILL_WORK_BUDGET - outline / 2, 1);
        expect(() => tatamiFill(g, shape, defaultArgs(), full)).toThrow(
          /^fill too large: work .* over 1 pass, outline travel included/,
        );
      } finally {
        g.dispose(shape);
      }
    });

    it('is charged with the runs the grating makes past one a row', () => {
      const g = geom();
      // a 20 mm comb of 5 teeth whose sides carry 200 vertices each: 5 runs a row over the teeth
      const teeth = 5;
      const pitch = 20 / teeth;
      const side = (x: number, y0: number, y1: number): Pt[] =>
        Array.from({ length: 200 }, (_, k) => ({
          x: x * MM,
          y: (y0 + ((y1 - y0) * k) / 200) * MM,
        }));
      const ring: Pt[] = [{ x: 0, y: 0 }];
      for (let i = 0; i < teeth; i++) {
        const x0 = i * pitch;
        ring.push(...side(x0, 0, 20), ...side(x0 + pitch / 2, 20, 2));
        if (i === teeth - 1) ring.push(...side(x0 + pitch / 2, 2, 0));
        else ring.push({ x: (x0 + pitch) * MM, y: 2 * MM });
      }
      ring.push({ x: 0, y: 0 });
      const shape = g.polygon(ring.reverse());
      try {
        const args = defaultArgs({ underpath: false });
        const runs = intersectRegionWithGrating(g, shape, 0, args.rowSpacing).flat().length;
        const excess = fillWorkEstimate(g, shape, args, runs) - fillWorkEstimate(g, shape, args);
        expect(excess).toBeGreaterThan(0.03 * 1000 * (runs / 2));
        const roomy = new FillWorkLedger(0, 1);
        expect(tatamiFill(g, shape, args, roomy).length).toBeGreaterThan(0);
        expect(roomy.work).toBeGreaterThanOrEqual(excess);
        const full = new FillWorkLedger(FILL_WORK_BUDGET - excess / 2, 1);
        expect(() => tatamiFill(g, shape, args, full)).toThrow(
          /^fill too large: work .* over 1 pass, the grating's runs included/,
        );
      } finally {
        g.dispose(shape);
      }
    });

    it.each(TRACE_CASES.filter((c) => c !== 'pullcomp'))(
      'leaves the stitches of the %s trace as they are',
      (name) => {
        const g = geom();
        const t = loadTrace(name);
        const shape = polygonFromTrace(g, t);
        try {
          const ledger = new FillWorkLedger(0, 1);
          expect(tatamiFill(g, shape, argsOf(t), ledger)).toEqual(tatamiFill(g, shape, argsOf(t)));
          expect(ledger.work).toBeGreaterThanOrEqual(0);
        } finally {
          g.dispose(shape);
        }
      },
    );
  });

  it('throws for a 300 mm square at 0.1 mm spacing and 0.1 mm max stitch within 1 s', () => {
    const g = geom();
    const shape = g.polygon(square(0, 0, 300 * MM));
    try {
      const t0 = performance.now();
      expect(() =>
        tatamiFill(g, shape, defaultArgs({ rowSpacing: 0.1 * MM, maxStitchLength: 0.1 * MM })),
      ).toThrow(/^fill too large:/);
      expect(() =>
        tatamiFill(g, shape, defaultArgs({ rowSpacing: 0.1 * MM, maxStitchLength: 0.1 * MM })),
      ).toThrow(InvalidPlanError);
      expect(performance.now() - t0).toBeLessThan(1000);
    } finally {
      g.dispose(shape);
    }
  });

  // Final review C2: the outline-only travel graph puts a node at every vertex and every whole px
  // of outline. C2 priced each node's projection as a walk over the outline (0.042 × nodes ×
  // vertices); #37 round 1 made it a tree search, and issue #41 prices it by its nodes.
  describe('the outline-only travel graph', () => {
    it('is in the estimate without underpath, at 60 a node (issue #41)', () => {
      const g = geom();
      const shape = g.polygon(square(0, 0, 100));
      try {
        const args = defaultArgs({ underpath: false });
        const rows = 100 / args.rowSpacing;
        // 5 coordinates and 400 px of outline: 60 × 405
        expect(outlineTravelWork(g, shape)).toBeCloseTo(24_300, 6);
        // rows × (0.2 a vertex + 8 a ring): 9 a row, as before issue #37 round 1
        expect(fillWorkEstimate(g, shape, args)).toBeCloseTo((0.2 * 5 + 8) * rows + 24_300, 6);
      } finally {
        g.dispose(shape);
      }
    });

    // C2 priced the 1.5× heart (about 44 500 vertices after compensation) at 8.6e7 and refused
    // it; it fills in about 2 s (measured 2026-12-19; 101.7 s before #37 round 1's tree search)
    it('fills the pull-compensated heart at 1.5× without underpath (issue #41)', () => {
      const g = geom();
      const t = loadTrace('pullcomp');
      const [shell, ...holes] = t.shape;
      const big = (r: [number, number][]): Pt[] => r.map(([x, y]) => ({ x: x * 1.5, y: y * 1.5 }));
      const shape = g.polygon(big(shell!), holes.map(big));
      try {
        expect(tatamiFill(g, shape, { ...argsOf(t), underpath: false }).length).toBeGreaterThan(0);
      } finally {
        g.dispose(shape);
      }
    }, 120_000);

    // Issue #41: round holes in a 100 mm square without underpath. 1600 holes of 128 vertices
    // fill in about 10 s (C2 priced them at 2e9); 1600 of 512 vertices are over the budget
    // without underpath but not with it
    it('lets a grid of many-vertex holes through without underpath (issue #41)', () => {
      const g = geom();
      const holed = (n: number, v: number): GeomHandle => {
        const S = 100 * MM;
        const holes: Pt[][] = [];
        for (let i = 0; i < n; i++)
          for (let j = 0; j < n; j++) {
            const ring: Pt[] = [];
            for (let k = 0; k <= v; k++) {
              const t = ((k % v) / v) * 2 * Math.PI;
              ring.push({
                x: (i + 0.5) * (S / n) + 0.24 * (S / n) * Math.cos(t),
                y: (j + 0.5) * (S / n) + 0.24 * (S / n) * Math.sin(t),
              });
            }
            holes.push(ring);
          }
        return g.polygon(square(0, 0, S), holes);
      };
      const estimate = (shape: GeomHandle, args: TatamiArgs): number => {
        const runs = intersectRegionWithGrating(g, shape, 0, args.rowSpacing, null).flat().length;
        return fillWorkEstimate(g, shape, args, runs);
      };
      const off = defaultArgs({ underpath: false });
      const fits = holed(40, 128);
      const over = holed(40, 512);
      try {
        // still above the measured 10 s
        expect(estimate(fits, off)).toBeLessThan(FILL_WORK_BUDGET);
        expect(estimate(fits, off)).toBeGreaterThan(1e7);
        expect(estimate(over, off)).toBeGreaterThan(FILL_WORK_BUDGET);
        expect(estimate(over, defaultArgs())).toBeLessThan(FILL_WORK_BUDGET);
      } finally {
        g.dispose(fits, over);
      }
    }, 120_000);

    it('throws when underpathing finds no travel gratings and the outline is too dense', () => {
      const g = geom();
      // 600 000 vertices: its outline travel alone is 3.6e7
      const shape = g.polygon(noGratingSliver(300_000));
      try {
        // the travel gratings miss the sliver, so the travel graph is its outline alone
        expect(() => buildTravelEdges(g, shape, 0)).toThrow(NoGratingsError);
        expect(fillWorkEstimate(g, shape, defaultArgs())).toBeLessThan(FILL_WORK_BUDGET);
        const t0 = performance.now();
        expect(() => tatamiFill(g, shape, defaultArgs())).toThrow(
          /^fill too large: work .* with no travel grid/,
        );
        expect(performance.now() - t0).toBeLessThan(30_000);
        // a sparse outline of the same sliver fills as before
        const sparse = g.polygon(noGratingSliver(40));
        try {
          expect(tatamiFill(g, sparse, defaultArgs()).length).toBeGreaterThan(0);
        } finally {
          g.dispose(sparse);
        }
      } finally {
        g.dispose(shape);
      }
    }, 120_000);
  });

  it('counts the smaller end row spacing', () => {
    const g = geom();
    const shape = g.polygon(square(0, 0, 100 * MM));
    try {
      // 100 mm at 4 mm stitches: fine at 0.25 mm, too large when the rows close up to 0.001 mm
      expect(() => tatamiFill(g, shape, defaultArgs({ endRowSpacing: 0.001 * MM }))).toThrow(
        /^fill too large:/,
      );
    } finally {
      g.dispose(shape);
    }
  });

  it('throws before filling an absurd number of gap rows', () => {
    const g = geom();
    const t = loadTrace('gaps');
    const shape = polygonFromTrace(g, t);
    try {
      expect(() => tatamiFill(g, shape, { ...argsOf(t), gapFillRows: 1e9 })).toThrow(
        /^fill too large:/,
      );
    } finally {
      g.dispose(shape);
    }
  });

  // Final review I3: the estimates before the grating see neither gap fill rows nor travel
  describe('the stitches themselves', { timeout: 60_000 }, () => {
    it('stop at FILL_STITCH_BUDGET when gap fill rows pass the edge check', () => {
      const g = geom();
      const t = loadTrace('rect-grid');
      const shape = polygonFromTrace(g, t);
      try {
        // 482 path edges × 4148 rows passes the edge check (R13); at a sixtieth of the max
        // stitch the gap rows make about 2.6M stitches
        const args = { ...argsOf(t), gapFillRows: 4148 };
        args.maxStitchLength /= 60;
        expect(() => tatamiFill(g, shape, args)).toThrow(
          `fill too large: over ${FILL_STITCH_BUDGET} stitches`,
        );
      } finally {
        g.dispose(shape);
      }
    });

    it('stop at FILL_STITCH_BUDGET for travel at a tiny running stitch length', () => {
      const g = geom();
      // 30 rows on a 6 m square, joined by outline travel at 0.03 px, no one travel over the limit
      const shape = g.polygon(square(0, 0, 6000 * MM));
      try {
        const args = defaultArgs({
          rowSpacing: 200 * MM,
          maxStitchLength: 1000 * MM,
          runningStitchLength: 0.03,
          runningStitchTolerance: 0.01,
          underpath: false,
        });
        expect(() => tatamiFill(g, shape, args)).toThrow(
          `fill too large: over ${FILL_STITCH_BUDGET} stitches`,
        );
      } finally {
        g.dispose(shape);
      }
    });

    it('refuse one travel that alone would pass FILL_STITCH_BUDGET, before making it', () => {
      const g = geom();
      const shape = g.polygon(square(0, 0, 12_000 * MM));
      try {
        const args = defaultArgs({
          rowSpacing: 6000 * MM,
          maxStitchLength: 1000 * MM,
          runningStitchLength: 0.01,
          runningStitchTolerance: 0.01,
          underpath: false,
        });
        expect(() => tatamiFill(g, shape, args)).toThrow(
          /^fill too large: about \d+ travel stitches/,
        );
      } finally {
        g.dispose(shape);
      }
    });

    it('stop at FILL_STITCH_BUDGET in the fallback run around the outline (issue #37)', () => {
      const g = geom();
      // a 60 000 px × 0.1 px strip between two rows: no grating rows, so the fallback runs its
      // 120 000 px outline at 0.03 px, some 4M stitches
      const shape = g.polygon([
        { x: 0, y: 3 },
        { x: 60_000, y: 3 },
        { x: 60_000, y: 3.1 },
        { x: 0, y: 3.1 },
      ]);
      try {
        const args = defaultArgs({
          rowSpacing: 10,
          runningStitchLength: 0.03,
          runningStitchTolerance: 0.01,
          underpath: false,
        });
        const t0 = performance.now();
        expect(() => tatamiFill(g, shape, args)).toThrow(
          /^fill too large: about \d+ fallback stitches/,
        );
        expect(performance.now() - t0).toBeLessThan(1000);
      } finally {
        g.dispose(shape);
      }
    });
  });

  it('throws before eulerizing a graph with too many odd nodes', () => {
    const graph = newFillGraph();
    // 4000 odd nodes: 4000 × 3999 / 2 pairs × 6000 nodes and edges = 4.8e10 > 3e8
    for (let i = 0; i < 2000; i++) graph.addEdge([i, 0], [i, 1], 'segment', {});
    expect(() => checkEulerizeBudget(graph, 0)).toThrow(/^fill too large:/);
    expect(() => checkEulerizeBudget(graph, 0)).toThrow(InvalidPlanError);
    // a handful of odd nodes is fine
    const small = newFillGraph();
    for (let i = 0; i < 10; i++) small.addEdge([i, 0], [i, 1], 'segment', {});
    expect(() => checkEulerizeBudget(small, 0)).not.toThrow();
  });

  it('settles on a 100 × 100 mm square with 400 small holes within 30 s', () => {
    const g = geom();
    // a 20 × 20 grid of 2 mm holes at a 5 mm pitch
    const holes: Pt[][] = [];
    for (let i = 0; i < 20; i++) {
      for (let j = 0; j < 20; j++) {
        holes.push(square((1.5 + 5 * i) * MM, (1.5 + 5 * j) * MM, 2 * MM).reverse());
      }
    }
    const shape = g.polygon(square(0, 0, 100 * MM), holes);
    try {
      const t0 = performance.now();
      let outcome: string;
      try {
        const out = tatamiFill(g, shape, defaultArgs());
        outcome = `completed with ${out.length} stitches`;
      } catch (e) {
        expect(e).toBeInstanceOf(InvalidPlanError);
        expect((e as Error).message).toMatch(/^fill too large:/);
        outcome = `threw: ${(e as Error).message}`;
      }
      const ms = performance.now() - t0;
      console.log(`400 holes: ${outcome} in ${ms.toFixed(0)} ms`);
      expect(ms).toBeLessThan(30_000);
    } finally {
      g.dispose(shape);
    }
  }, 60_000);

  it('fills a 100 mm square with the defaults in under 10 s', () => {
    const g = geom();
    const shape = g.polygon(square(0, 0, 100 * MM));
    try {
      const t0 = performance.now();
      const out = tatamiFill(g, shape, defaultArgs());
      const ms = performance.now() - t0;
      console.log(`100 mm square: ${out.length} stitches in ${ms.toFixed(0)} ms`);
      expect(out.length).toBeGreaterThan(1000);
      expect(ms).toBeLessThan(10_000);
    } finally {
      g.dispose(shape);
    }
  }, 30_000);
});
