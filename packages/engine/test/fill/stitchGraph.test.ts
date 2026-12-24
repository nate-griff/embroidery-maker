import { describe, expect, it } from 'vitest';
import { intersectRegionWithGrating } from '../../src/fill/grating';
import {
  addEdgesBetweenOutlineNodes,
  buildFillStitchGraph,
  fallback,
  graphMakeValid,
  insertNode,
  newFillGraph,
  ShapeOutlines,
  tagNodesWithOutlineAndProjection,
  type FillGraph,
} from '../../src/fill/stitchGraph';
import { FILL_STITCH_BUDGET } from '../../src/fill/types';
import type { Geom, GeomHandle } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import { isEulerian } from '../../src/graph/euler';
import type { Node } from '../../src/graph/multigraph';
import { useCountingGeom } from '../helpers/countingGeom';
import {
  loadTrace,
  toPt,
  TRACE_CASES,
  type FillTrace,
  type TPt,
  type TraceFillGraph,
} from './traceFixtures';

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

function expectGraph(graph: FillGraph, want: TraceFillGraph, label: string): void {
  const nodes = graph.nodes();
  expect(nodes.length, `${label} node count`).toBe(want.nodes.length);
  want.nodes.forEach((w, i) => {
    const n = nodes[i]!;
    close(n[0], w[0], `${label} node ${i} x`);
    close(n[1], w[1], `${label} node ${i} y`);
    const d = graph.nodeData(n);
    close(d.outline as number, w[2]!, `${label} node ${i} outline`);
    close(d.projection as number, w[3]!, `${label} node ${i} projection`);
  });
  const edges = graph.edges();
  expect(edges.length, `${label} edge count`).toBe(want.edges.length);
  want.edges.forEach((w, i) => {
    const [u, v, key, data] = edges[i]!;
    expect(key, `${label} edge ${i} key`).toBe(w[2]);
    close(u[0], w[0][0], `${label} edge ${i} u.x`);
    close(u[1], w[0][1], `${label} edge ${i} u.y`);
    close(v[0], w[1][0], `${label} edge ${i} v.x`);
    close(v[1], w[1][1], `${label} edge ${i} v.y`);
    const wd = w[3];
    if (wd === null) {
      // a segment whose geometry is just [u, v]: those two points, in that order (#33)
      const geo = data.geometry!;
      expect(geo, `${label} edge ${i} geometry`).toHaveLength(2);
      close(geo[0]!.x, u[0], `${label} edge ${i} geometry 0 x`);
      close(geo[0]!.y, u[1], `${label} edge ${i} geometry 0 y`);
      close(geo[1]!.x, v[0], `${label} edge ${i} geometry 1 x`);
      close(geo[1]!.y, v[1], `${label} edge ${i} geometry 1 y`);
    } else if (typeof wd[0] === 'number') {
      expect(data.outline, `${label} edge ${i} outline`).toBe(wd[0]);
      expect(data.index, `${label} edge ${i} index`).toBe(wd[1]);
    } else {
      const geo = data.geometry!;
      const wg = wd as TPt[];
      expect(geo.length).toBe(wg.length);
      wg.forEach((c, j) => {
        close(geo[j]!.x, c[0], `${label} edge ${i} geometry ${j} x`);
        close(geo[j]!.y, c[1], `${label} edge ${i} geometry ${j} y`);
      });
    }
  });
}

function square(
  g: Geom,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  holes: Pt[][] = [],
): GeomHandle {
  return g.polygon([p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1)], holes);
}

describe('buildFillStitchGraph and graphMakeValid against the Ink/Stitch trace', () => {
  for (const name of TRACE_CASES) {
    const t = loadTrace(name);
    if (t.fillGraph === undefined) continue;
    it(`reproduces the graph of ${name}`, () => {
      const g = geom();
      const shape = shapeOf(g, t);
      const outlines = new ShapeOutlines(g, shape);
      try {
        // the rows of the (pull-compensated) shape the graph is built on, as tatami_fill computes them
        const { angle, row_spacing, end_row_spacing } = t.input.params;
        const segments = intersectRegionWithGrating(
          g,
          shape,
          angle,
          row_spacing,
          end_row_spacing,
        ).flat();
        const start = t.input.start ? toPt(t.input.start) : undefined;
        const end = t.input.end ? toPt(t.input.end) : undefined;
        const graph = buildFillStitchGraph(g, outlines, segments, start, end);
        expectGraph(graph, t.fillGraph!.built, `${name} built`);
        graphMakeValid(graph);
        expectGraph(graph, t.fillGraph!.valid ?? t.fillGraph!.built, `${name} valid`);
        expect(isEulerian(graph)).toBe(true);
      } finally {
        outlines.dispose();
        g.dispose(shape);
      }
    }, 30_000); // pullcomp's smoothed outline is large; CI runs ~4x slower than local
  }

  it('records make-valid and edge-on-row as the cases where graphMakeValid changed the graph', () => {
    expect(loadTrace('make-valid').fillGraph!.valid).toBeDefined();
    expect(loadTrace('edge-on-row').fillGraph!.valid).toBeDefined();
  });

  it('records segment-copy as the case where eulerize copies a segment edge (#33)', () => {
    const keys = (edges: readonly unknown[][]): string[] => edges.map((e) => String(e[2]));
    const fg = loadTrace('segment-copy').fillGraph!;
    expect(keys(fg.built.edges).some((k) => k.startsWith('segment-'))).toBe(false);
    expect(keys(fg.valid!.edges).filter((k) => k.startsWith('segment-')).length).toBeGreaterThan(0);
  });
});

describe('ShapeOutlines', () => {
  it('lists the exterior then the holes and frees every handle on dispose', () => {
    const g = geom();
    const shape = square(g, 0, 0, 100, 100, [[p(40, 40), p(60, 40), p(60, 60), p(40, 60)]]);
    const outlines = new ShapeOutlines(g, shape);
    try {
      expect(outlines.lines).toHaveLength(2);
      expect(outlines.handles).toHaveLength(2);
      expect(outlines.lines[0]![0]).toEqual(outlines.lines[0]![outlines.lines[0]!.length - 1]);
      expect(outlines.whichOutline(p(50, 41))).toBe(1);
      expect(outlines.whichOutline(p(1, 50))).toBe(0);
      expect(outlines.project(p(50, 40), 1)).toBeGreaterThanOrEqual(0);
      expect(counter.live()).toBeGreaterThan(1);
    } finally {
      outlines.dispose();
      outlines.dispose(); // idempotent
      g.dispose(shape);
    }
    expect(counter.live()).toBe(0);
  });

  it('throws for a shape with no outline instead of returning an index', () => {
    const g = geom();
    const empty = g.point(p(0, 0)); // the boundary of a point is empty
    const outlines = new ShapeOutlines(g, empty);
    try {
      expect(outlines.lines).toHaveLength(0);
      expect(() => outlines.whichOutline(p(0, 0))).toThrow('no outline');
      expect(() => fallback(g, outlines, 9, 0.7)).toThrow('no outline');
    } finally {
      outlines.dispose();
      g.dispose(empty);
    }
  });
});

describe('addEdgesBetweenOutlineNodes', () => {
  function taggedSquare(g: Geom, shape: GeomHandle, nodes: Node[]) {
    const outlines = new ShapeOutlines(g, shape);
    const graph = newFillGraph();
    for (const n of nodes) graph.addNode(n);
    tagNodesWithOutlineAndProjection(graph, outlines, nodes);
    return { outlines, graph };
  }

  it('adds the extra edges whether duplicateEveryOther is true or false (upstream quirk)', () => {
    const g = geom();
    const shape = square(g, 0, 0, 100, 100);
    const nodes: Node[] = [
      [0, 20],
      [0, 60],
      [100, 30],
      [100, 70],
    ];
    const keysFor = (flag: boolean): string[] => {
      const { outlines, graph } = taggedSquare(g, shape, nodes);
      try {
        addEdgesBetweenOutlineNodes(graph, flag);
        return graph.edges().map(([, , k]) => String(k));
      } finally {
        outlines.dispose();
      }
    };
    const withFlag = keysFor(true);
    const without = keysFor(false);
    g.dispose(shape);
    expect(without).toEqual(withFlag);
    expect(withFlag.filter((k) => k === 'extra')).toHaveLength(2);
    expect(withFlag.filter((k) => k === 'outline')).toHaveLength(4);
  });

  it('gives an outline with exactly one node a self-loop with keys outline and extra', () => {
    const g = geom();
    const shape = square(g, 0, 0, 100, 100);
    const { outlines, graph } = taggedSquare(g, shape, [[0, 50]]);
    try {
      addEdgesBetweenOutlineNodes(graph);
      const edges = graph.edges();
      expect(edges.map(([u, v, k]) => [u, v, k])).toEqual([
        [[0, 50], [0, 50], 'outline'],
        [[0, 50], [0, 50], 'extra'],
      ]);
      expect(graph.degree([0, 50])).toBe(4);
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });

  it('refuses a node without an outline tag', () => {
    const graph = newFillGraph();
    graph.addNode([1, 2]);
    expect(() => addEdgesBetweenOutlineNodes(graph)).toThrow('no outline tag');
  });
});

describe('insertNode', () => {
  it('adds no node for a point that projects exactly onto an existing node, and keeps every degree even', () => {
    const g = geom();
    const shape = square(g, 0, 0, 100, 100);
    const outlines = new ShapeOutlines(g, shape);
    try {
      const graph = buildFillStitchGraph(g, outlines, [
        [p(0, 20), p(100, 20)],
        [p(0, 60), p(100, 60)],
      ]);
      const before = graph.numberOfNodes();
      const node = insertNode(g, graph, outlines, p(-5, 20)); // projects onto (0, 20)
      expect(node).toEqual([0, 20]);
      expect(graph.numberOfNodes()).toBe(before);
      for (const n of graph.nodes()) expect(graph.degree(n) % 2).toBe(0);
      // the split edge became a self-loop on the node plus the edge back to its neighbour
      expect(graph.hasEdge([0, 20], [0, 20], 'outline')).toBe(true);
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });

  it('treats -0 and 0 as one node', () => {
    const g = geom();
    const shape = square(g, 0, 0, 100, 100);
    const outlines = new ShapeOutlines(g, shape);
    try {
      const graph = buildFillStitchGraph(g, outlines, [[p(0, 20), p(100, 20)]]);
      const n = graph.numberOfNodes();
      graph.addEdge([-0, 20], [100, 20], 'segment');
      graph.addNode([-0, 20], { outline: 0, projection: 0 });
      expect(graph.numberOfNodes()).toBe(n);
      expect(graph.hasNode([-0, 20])).toBe(true);
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });

  it('builds one node from segment ends at -0 and 0 (#33: through buildFillStitchGraph)', () => {
    const g = geom();
    const shape = square(g, 0, 0, 100, 100);
    const outlines = new ShapeOutlines(g, shape);
    try {
      // one segment starts at (-0, 20), the next at (0, 20): as with two equal ends, three nodes
      // (four if -0 and 0 were two)
      const graph = buildFillStitchGraph(g, outlines, [
        [p(-0, 20), p(100, 20)],
        [p(0, 20), p(100, 50)],
      ]);
      expect(graph.numberOfNodes()).toBe(3);
      expect(graph.degree([0, 20])).toBe(graph.degree([-0, 20]));
      expect(graph.keys([0, 20], [100, 20])).toContain('segment');
      expect(graph.keys([-0, 20], [100, 50])).toContain('segment');
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });

  it('merges two segments that share an endpoint into one node with consistent degrees', () => {
    const g = geom();
    const shape = square(g, 0, 0, 100, 100);
    const outlines = new ShapeOutlines(g, shape);
    try {
      const graph = buildFillStitchGraph(g, outlines, [
        [p(0, 20), p(100, 20)],
        [p(0, 20), p(100, 50)],
      ]);
      expect(graph.numberOfNodes()).toBe(3);
      graphMakeValid(graph);
      expect(isEulerian(graph)).toBe(true);
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });

  it('connects a node on an outline with no segment endpoints with the two segment edges of TF:291-297', () => {
    const g = geom();
    // a hole lying between the rows at y = 20 and y = 80: the grating never touches it
    const hole = [p(40, 45), p(60, 45), p(60, 55), p(40, 55)];
    const shape = square(g, 0, 0, 100, 100, [hole]);
    const outlines = new ShapeOutlines(g, shape);
    try {
      const graph = buildFillStitchGraph(g, outlines, [
        [p(0, 20), p(100, 20)],
        [p(0, 80), p(100, 80)],
      ]);
      const node = insertNode(g, graph, outlines, p(50, 46)); // on the hole (outline 1)
      expect(node[0]).toBeCloseTo(50, 9);
      expect(node[1]).toBeCloseTo(45, 9);
      expect(graph.nodeData(node).outline).toBe(1);
      const segs = graph.edges().filter(([, , k, d]) => k === 'segment' && d.geometry!.length > 2);
      expect(segs).toHaveLength(2);
      const [first, second] = segs.map(([, , , d]) => d.geometry!);
      // the second geometry is the first one reversed; the line was longer than 10 px so it is densified
      expect(first!.length).toBeGreaterThan(2);
      expect(second).toEqual([...first!].reverse());
      expect(graph.degree(node)).toBe(2);
      // which edge (#33): of the exterior's outline edges, (0, 20)-(100, 20), the wrap round the
      // bottom, is nearest to the node as a straight line (25 px; y = 80 is 35, the sides 50).
      // The node is tied to its two ends, and that outline edge is kept, not split.
      const ends = segs
        .map(([u, v]) => (u === node || (u[0] === node[0] && u[1] === node[1]) ? v : u))
        .map((n) => `${n[0]},${n[1]}`)
        .sort();
      expect(ends).toEqual(['0,20', '100,20']);
      expect(first![0]).toEqual(p(0, 20));
      expect(
        graph.hasEdge([0, 20], [100, 20], 'outline') ||
          graph.hasEdge([100, 20], [0, 20], 'outline'),
      ).toBe(true);
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });

  it('throws instead of failing in min() when the graph has no outline edge', () => {
    const g = geom();
    const shape = square(g, 0, 0, 100, 100);
    const outlines = new ShapeOutlines(g, shape);
    try {
      expect(() => insertNode(g, newFillGraph(), outlines, p(10, 10))).toThrow('no outline edge');
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });
});

describe('graphMakeValid', () => {
  it('leaves an Eulerian graph alone', () => {
    const g = geom();
    const shape = square(g, 0, 0, 100, 100);
    const outlines = new ShapeOutlines(g, shape);
    try {
      const graph = buildFillStitchGraph(g, outlines, [
        [p(0, 20), p(100, 20)],
        [p(0, 60), p(100, 60)],
      ]);
      const before = graph.numberOfEdges();
      graphMakeValid(graph);
      expect(graph.numberOfEdges()).toBe(before);
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });
});

describe('fallback', () => {
  it('reproduces the outline running stitch of the sliver trace', () => {
    const g = geom();
    const t = loadTrace('sliver');
    const shape = shapeOf(g, t);
    const outlines = new ShapeOutlines(g, shape);
    try {
      const { running_stitch_length, running_stitch_tolerance } = t.input.params;
      const out = fallback(g, outlines, running_stitch_length, running_stitch_tolerance);
      const want = t.stitches!;
      expect(out).toHaveLength(want.length);
      want.forEach((w, i) => {
        close(out[i]!.x, w[0], `stitch ${i} x`);
        close(out[i]!.y, w[1], `stitch ${i} y`);
      });
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });

  // Issue #37: the outline run had no cap. A 45 000 px square's outline at 0.03 px stitches is
  // 6M stitches (the port before #37 made them, in about 2 s).
  it('throws fill too large rather than make more than FILL_STITCH_BUDGET stitches', () => {
    const g = geom();
    const s = 45_000;
    const shape = g.polygon([p(0, 0), p(s, 0), p(s, s), p(0, s)]);
    const outlines = new ShapeOutlines(g, shape);
    try {
      const t0 = performance.now();
      expect(() => fallback(g, outlines, 0.03, 0.01)).toThrow(
        `fill too large: about ${Math.round((4 * s) / 0.03)} fallback stitches (the limit is ${FILL_STITCH_BUDGET})`,
      );
      expect(performance.now() - t0).toBeLessThan(500);
      // the same outline at a length that keeps it under the cap still stitches
      expect(fallback(g, outlines, 1000, 0.01)).toHaveLength(181);
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });
});
