import { describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import { intersectRegionWithGrating } from '../../src/fill/grating';
import {
  addEdgesBetweenOutlineNodes,
  buildFillStitchGraph,
  graphMakeValid,
  ShapeOutlines,
  type FillGraph,
} from '../../src/fill/stitchGraph';
import {
  buildTravelEdges,
  buildTravelGraph,
  NoGratingsError,
  processTravelEdges,
  type TravelGraph,
} from '../../src/fill/travelGraph';
import type { Geom, GeomHandle } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import { MultiGraph, nodeKey, type Node } from '../../src/graph/multigraph';
import { useCountingGeom } from '../helpers/countingGeom';
import { loadTrace, toPt, TRACE_CASES, type FillTrace } from './traceFixtures';

const counter = useCountingGeom();
const geom = (): Geom => counter.geom();
const p = (x: number, y: number): Pt => ({ x, y });
const TOL = 1e-9;

function shapeOf(g: Geom, t: FillTrace): GeomHandle {
  const [shell, ...holes] = t.adjustedShape ?? t.shape;
  return g.polygon(
    shell!.map(toPt),
    holes.map((h) => h.map(toPt)),
  );
}

function close(a: number, b: number, what: string): void {
  expect(Math.abs(a - b), what).toBeLessThanOrEqual(TOL);
}

/** The case's fill graph, made valid, then its travel graph; the caller disposes `outlines` and `shape`. */
function build(g: Geom, t: FillTrace) {
  const shape = shapeOf(g, t);
  const outlines = new ShapeOutlines(g, shape);
  const { angle, row_spacing, end_row_spacing, underpath } = t.input.params;
  const segments = intersectRegionWithGrating(g, shape, angle, row_spacing, end_row_spacing).flat();
  const start = t.input.start ? toPt(t.input.start) : undefined;
  const end = t.input.end ? toPt(t.input.end) : undefined;
  const fill = buildFillStitchGraph(g, outlines, segments, start, end);
  graphMakeValid(fill);
  const travel = buildTravelGraph(g, fill, shape, outlines, angle, underpath);
  return { shape, outlines, fill, travel };
}

describe('buildTravelGraph against the Ink/Stitch trace', () => {
  for (const name of TRACE_CASES) {
    const t = loadTrace(name);
    if (t.travelGraph === undefined) continue;
    it(`reproduces the travel graph of ${name}`, () => {
      const g = geom();
      const { shape, outlines, travel } = build(g, t);
      try {
        const want = t.travelGraph!;
        const nodes = travel.nodes();
        expect(nodes.length, 'node count').toBe(want.nodes.length);
        want.nodes.forEach((w, i) => {
          const n = nodes[i]!;
          close(n[0], w[0], `node ${i} x`);
          close(n[1], w[1], `node ${i} y`);
          const d = travel.nodeData(n);
          if (w.length === 2) {
            expect(Object.keys(d), `node ${i} has no data`).toEqual([]);
          } else {
            close(d.outline as number, w[2]!, `node ${i} outline`);
            close(d.projection as number, w[3]!, `node ${i} projection`);
          }
        });
        const edges = travel.edges();
        expect(edges.length, 'edge count').toBe(want.edges.length);
        want.edges.forEach((w, i) => {
          const [u, v, key, data] = edges[i]!;
          expect(key, `edge ${i} key`).toBe(w[2]);
          close(u[0], w[0][0], `edge ${i} u.x`);
          close(u[1], w[0][1], `edge ${i} u.y`);
          close(v[0], w[1][0], `edge ${i} v.x`);
          close(v[1], w[1][1], `edge ${i} v.y`);
          if (w[3] === null) {
            expect(data.weight, `edge ${i} has no weight`).toBeUndefined();
          } else {
            const rel = Math.abs(data.weight! - w[3]) / Math.max(Math.abs(w[3]), 1e-300);
            expect(rel, `edge ${i} weight`).toBeLessThanOrEqual(TOL);
          }
        });
      } finally {
        outlines.dispose();
        g.dispose(shape);
      }
    }, 30_000); // pullcomp's smoothed outline is large; CI runs ~4x slower than local
  }

  it('gives the no-underpath trace boundary nodes and unweighted outline edges', () => {
    const t = loadTrace('no-underpath');
    expect(t.input.params.underpath).toBe(false);
    const g = geom();
    const { shape, outlines, fill, travel } = build(g, t);
    try {
      expect(travel.numberOfNodes()).toBeGreaterThan(fill.numberOfNodes());
      for (const [, , key, data] of travel.edges()) {
        expect(['outline', 'extra']).toContain(key);
        expect(data.weight).toBeUndefined();
      }
      // a node every whole px along each long boundary segment
      const ys = new Set(travel.nodes().map((n) => n[1]));
      expect(ys.size).toBeGreaterThan(fill.numberOfNodes());
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });

  const underpathCases = TRACE_CASES.filter(
    (name) => loadTrace(name).fillGraph?.underpathEdges !== undefined,
  );

  it('has trace cases with underpath edges to check', () => {
    expect(underpathCases.length).toBeGreaterThan(0);
    expect(loadTrace('holes').fillGraph?.underpathEdges).toBeDefined();
  });

  it.each(underpathCases)(
    'records, for every segment edge, the same travel edges as upstream: %s',
    (name) => {
      const t = loadTrace(name);
      const want = t.fillGraph!.underpathEdges!;
      const g = geom();
      const { shape, outlines, fill } = build(g, t);
      try {
        for (const [u, v, key, travelEdges] of want) {
          const data = fill.edgeData([u[0], u[1]], [v[0], v[1]], key);
          const got = data.underpathEdges!;
          expect(got.length, `${name} ${key} count`).toBe(travelEdges.length);
          const unmatched = [...got];
          for (const w of travelEdges) {
            const at = unmatched.findIndex(
              ([a, b]) =>
                Math.abs(a[0] - w[0][0]) <= TOL &&
                Math.abs(a[1] - w[0][1]) <= TOL &&
                Math.abs(b[0] - w[1][0]) <= TOL &&
                Math.abs(b[1] - w[1][1]) <= TOL,
            );
            expect(
              at,
              `${name} ${key} has travel edge ${JSON.stringify(w)}`,
            ).toBeGreaterThanOrEqual(0);
            unmatched.splice(at, 1);
          }
          expect(unmatched).toHaveLength(0);
        }
        // every other segment edge has none
        const listed = new Set(want.map(([u, v, k]) => `${u}|${v}|${k}`));
        for (const [u, v, k, d] of fill.edges()) {
          if (typeof k === 'string' && k.startsWith('segment') && !listed.has(`${u}|${v}|${k}`)) {
            expect(d.underpathEdges, `${name} ${k}`).toHaveLength(0);
          }
        }
      } finally {
        outlines.dispose();
        g.dispose(shape);
      }
    },
    30_000,
  );
});

describe('buildTravelEdges', () => {
  function square(g: Geom, side: number): GeomHandle {
    return g.polygon([p(0, 0), p(side, 0), p(side, side), p(0, side)]);
  }

  it('returns the endpoints of three gratings and the diagonal and vertical edges', () => {
    const g = geom();
    const shape = square(g, 120);
    try {
      const { endpoints, edges } = buildTravelEdges(g, shape, 0);
      expect(endpoints.length).toBeGreaterThan(0);
      expect(edges.length).toBeGreaterThan(0);
      for (const e of edges) expect(e.length).toBeGreaterThanOrEqual(2);
    } finally {
      g.dispose(shape);
    }
  });

  it('densifies the grid for a shape under 10000 px2', () => {
    const g = geom();
    const small = square(g, 90); // 8100 px2: scale 0.5
    const big = square(g, 110); // 12100 px2: scale 1
    try {
      const a = buildTravelEdges(g, small, 0).edges.length;
      const b = buildTravelEdges(g, big, 0).edges.length;
      expect(a).toBeGreaterThan(b);
    } finally {
      g.dispose(small, big);
    }
  });

  it('throws NoGratingsError when a diagonal grating misses the shape', () => {
    const g = geom();
    const shape = g.polygon([p(0.1, 0.1), p(0.3, 0.1), p(0.3, 0.3), p(0.1, 0.3)]);
    try {
      expect(() => buildTravelEdges(g, shape, 0)).toThrow(NoGratingsError);
    } finally {
      g.dispose(shape);
    }
  });

  it('rejects a non-finite angle', () => {
    const g = geom();
    const shape = square(g, 50);
    try {
      expect(() => buildTravelEdges(g, shape, Number.NaN)).toThrow(InvalidPlanError);
    } finally {
      g.dispose(shape);
    }
  });
});

describe('buildTravelGraph fallbacks', () => {
  it('falls back to boundary nodes when the diagonal gratings are empty', () => {
    const g = geom();
    const shape = g.polygon([p(0.1, 0.1), p(0.3, 0.1), p(0.3, 0.3), p(0.1, 0.3)]);
    const outlines = new ShapeOutlines(g, shape);
    try {
      const fill: FillGraph = buildFillStitchGraph(g, outlines, [[p(0.1, 0.2), p(0.3, 0.2)]]);
      graphMakeValid(fill);
      const travel = buildTravelGraph(g, fill, shape, outlines, 0, true);
      // the square's four corners plus the two segment ends, which already lie on its sides
      expect(travel.numberOfNodes()).toBe(6);
      for (const [, , key, data] of travel.edges()) {
        expect(key).not.toBe('travel');
        expect(data.weight).toBeUndefined();
      }
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });

  it('adds the extra edges to the travel graph too (upstream quirk)', () => {
    const g = geom();
    const t = loadTrace('rect-grid');
    const { shape, outlines, travel } = build(g, t);
    try {
      expect(travel.edges().some(([, , k]) => k === 'extra')).toBe(true);
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });
});

describe('processTravelEdges', () => {
  it('weights outline edges 3 x length and overwrites a repeated travel pair (upstream quirk)', () => {
    const g = geom();
    const shape = g.polygon([p(0, 0), p(100, 0), p(100, 100), p(0, 100)]);
    const outlines = new ShapeOutlines(g, shape);
    try {
      const fill = buildFillStitchGraph(g, outlines, [[p(0, 50), p(100, 50)]]);
      graphMakeValid(fill);
      const travel: TravelGraph = buildTravelGraphBase(fill);
      const line = [p(50, 10), p(50, 90)];
      processTravelEdges(g, travel, fill, shape, [line, line.map((q) => ({ ...q }))], 3);
      const a: Node = [0, 50];
      const b: Node = [100, 50];
      const outlineW = travel
        .edges()
        .filter(([, , k]) => k === 'outline')
        .map(([, , , d]) => d.weight);
      for (const w of outlineW) expect(w).toBeGreaterThan(0);
      expect(travel.hasEdge([50, 10], [50, 90], 'travel')).toBe(true);
      expect(travel.keys([50, 10], [50, 90])).toEqual(['travel']);
      // the travel line crosses the segment, once per call; the data object is shared with every
      // segment-k copy graphMakeValid made, and each copy is queried too (as upstream's STRtree holds each)
      const copies = fill.keys(a, b).filter((k) => String(k).startsWith('segment')).length;
      const seg = fill.edgeData(a, b, 'segment');
      expect(seg.underpathEdges).toHaveLength(2 * copies);
      expect(new Set(seg.underpathEdges!.map((e) => JSON.stringify(e))).size).toBe(1);
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });

  it('a repeated travel pair keeps the weight of the last edge, not the first (#33)', () => {
    const g = geom();
    const shape = g.polygon([p(0, 0), p(100, 0), p(100, 100), p(0, 100)]);
    const outlines = new ShapeOutlines(g, shape);
    try {
      const fill = buildFillStitchGraph(g, outlines, [[p(0, 50), p(100, 50)]]);
      graphMakeValid(fill);
      // same ends, so the same (u, v, 'travel') pair; the bent one comes within 5 px of the
      // outline (the straight one 10 px), so its weight differs
      const straight = [p(50, 10), p(50, 90)];
      const bent = [p(50, 10), p(95, 50), p(50, 90)];
      const weightAfter = (lines: Pt[][]): number => {
        const travel = buildTravelGraphBase(fill);
        processTravelEdges(g, travel, fill, shape, lines, 3);
        expect(travel.keys([50, 10], [50, 90])).toEqual(['travel']);
        return travel.edgeData([50, 10], [50, 90], 'travel').weight!;
      };
      const wStraight = weightAfter([straight]);
      const wBent = weightAfter([bent]);
      expect(wBent).not.toBe(wStraight);
      // upstream quirk (F§5.7): the later add_edge overwrites the earlier edge's data
      expect(weightAfter([straight, bent])).toBe(wBent);
      expect(weightAfter([bent, straight])).toBe(wStraight);
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });

  it('never calls crosses on lines whose boxes are apart (no hang on many edges)', () => {
    const g = geom();
    const shape = g.polygon([p(0, 0), p(1000, 0), p(1000, 1000), p(0, 1000)]);
    const outlines = new ShapeOutlines(g, shape);
    try {
      const segs: Pt[][] = [];
      for (let y = 10; y < 1000; y += 10) segs.push([p(0, y), p(1000, y)]);
      const fill = buildFillStitchGraph(g, outlines, segs);
      graphMakeValid(fill);
      const travel = buildTravelGraphBase(fill);
      const edges: Pt[][] = [];
      for (let x = 5; x < 1000; x += 5) edges.push([p(x, 0), p(x, 4)]);
      const spy = crossesSpy(g);
      processTravelEdges(spy.geom, travel, fill, shape, edges, 3);
      expect(spy.calls()).toBeLessThan(edges.length * segs.length * 0.1);
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });
});

/** An outline-only travel graph over the fill graph's nodes, as buildTravelGraph starts one. */
function buildTravelGraphBase(fill: FillGraph): TravelGraph {
  const travel: TravelGraph = new MultiGraph(nodeKey);
  for (const n of fill.nodes()) travel.addNode(n, { ...fill.nodeData(n) });
  addEdgesBetweenOutlineNodes(travel);
  return travel;
}

/** A Geom whose `crosses` counts its calls. */
function crossesSpy(g: Geom): { geom: Geom; calls: () => number } {
  let n = 0;
  const wrapped: Geom = Object.create(g) as Geom;
  wrapped.crosses = (a, b) => {
    n++;
    return g.crosses(a, b);
  };
  return { geom: wrapped, calls: () => n };
}
