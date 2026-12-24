import { describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import { intersectRegionWithGrating } from '../../src/fill/grating';
import {
  collapseSequentialOutlineEdges,
  fillGap,
  fillGaps,
  findStitchPath,
  PathEdge,
  pickEdge,
  removeLoops,
  roundToMultipleOf2,
} from '../../src/fill/path';
import {
  buildFillStitchGraph,
  graphMakeValid,
  newFillGraph,
  ShapeOutlines,
} from '../../src/fill/stitchGraph';
import { buildTravelGraph } from '../../src/fill/travelGraph';
import type { Geom, GeomHandle } from '../../src/geometry/geos';
import type { Node } from '../../src/graph/multigraph';
import { useCountingGeom } from '../helpers/countingGeom';
import { loadTrace, toPt, TRACE_CASES, type FillTrace, type TracePathEdge } from './traceFixtures';

const counter = useCountingGeom();
const geom = (): Geom => counter.geom();
const TOL = 1e-9;
const n = (x: number, y: number): Node => [x, y];

function shapeOf(g: Geom, t: FillTrace): GeomHandle {
  const [shell, ...holes] = t.adjustedShape ?? t.shape;
  return g.polygon(
    shell!.map(toPt),
    holes.map((h) => h.map(toPt)),
  );
}

/** The case's valid fill graph and travel graph, as travelGraph.test.ts builds them. */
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
  return { shape, outlines, fill, travel, start, end };
}

function expectPath(got: PathEdge[], want: TracePathEdge[], what: string): void {
  expect(got.length, `${what} length`).toBe(want.length);
  want.forEach((w, i) => {
    const e = got[i]!;
    expect(e.key, `${what} ${i} key`).toBe(w[0]);
    [w[1], w[2]].forEach((wp, j) => {
      expect(Math.abs(e.nodes[j]![0] - wp[0]), `${what} ${i} node ${j} x`).toBeLessThanOrEqual(TOL);
      expect(Math.abs(e.nodes[j]![1] - wp[1]), `${what} ${i} node ${j} y`).toBeLessThanOrEqual(TOL);
    });
  });
}

describe('findStitchPath and fillGaps against the Ink/Stitch trace', () => {
  for (const name of TRACE_CASES) {
    const t = loadTrace(name);
    if (t.path === undefined) continue;
    it(`reproduces the path of ${name}`, () => {
      const g = geom();
      const { shape, outlines, fill, travel, start, end } = build(g, t);
      try {
        const found = findStitchPath(fill, travel, start, end, t.input.params.underpath);
        expectPath(found, t.path!.found, 'found');
        // as tatami_fill does (TF:120), through round_to_multiple_of_2 (#33)
        const filled = fillGaps(found, roundToMultipleOf2(t.input.params.gap_fill_rows));
        expectPath(filled, t.path!.filled, 'filled');
      } finally {
        outlines.dispose();
        g.dispose(shape);
      }
    }, 30_000); // pullcomp's smoothed outline is large; CI runs ~4x slower than local
  }

  it('has a trace with an odd gap_fill_rows, so the rounding up is checked (#33)', () => {
    const t = loadTrace('gaps-odd');
    expect(t.input.params.gap_fill_rows).toBe(3);
    expect(roundToMultipleOf2(3)).toBe(4);
    const g = geom();
    const { shape, outlines, fill, travel, start, end } = build(g, t);
    try {
      const found = findStitchPath(fill, travel, start, end, t.input.params.underpath);
      // 3 rows unrounded fill differently from upstream's 4 (226 path edges, not 230)
      expect(fillGaps(found, 3).length).not.toBe(t.path!.filled.length);
      expect(fillGaps(found, 4).length).toBe(t.path!.filled.length);
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });

  it('does not touch the graph it is given', () => {
    const t = loadTrace('rect-grid');
    const g = geom();
    const { shape, outlines, fill, travel } = build(g, t);
    try {
      const edges = fill.numberOfEdges();
      findStitchPath(fill, travel, undefined, undefined, true);
      expect(fill.numberOfEdges()).toBe(edges);
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });

  it('adds the segment-start / outline-start prefix when start and end are on different outlines without underpath', () => {
    const t = loadTrace('no-underpath');
    expect(t.input.params.underpath).toBe(false);
    const g = geom();
    const { shape, outlines, fill, travel, start, end } = build(g, t);
    try {
      const found = findStitchPath(fill, travel, start, end, false);
      const keys = found.map((e) => e.key);
      expect(keys[0]).toBe('outline');
      const prefix = keys.filter((k) => /-start\d+$/.test(k));
      expect(prefix.length).toBeGreaterThan(0);
      prefix.forEach((k, i) => expect(k).toMatch(new RegExp(`^(segment|outline)-start${i}$`)));
      // the prefix follows the opening outline edge directly
      expect(keys.slice(1, 1 + prefix.length)).toEqual(prefix);
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });

  it('rejects non-finite start and end points', () => {
    const g = geom();
    const t = loadTrace('rect-grid');
    const { shape, outlines, fill, travel } = build(g, t);
    try {
      expect(() => findStitchPath(fill, travel, { x: NaN, y: 0 })).toThrow(InvalidPlanError);
      expect(() => findStitchPath(fill, travel, undefined, { x: 0, y: Infinity })).toThrow(
        InvalidPlanError,
      );
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });

  it('throws a plain Error for an empty graph', () => {
    const g = geom();
    const t = loadTrace('rect-grid');
    const { shape, outlines, travel } = build(g, t);
    try {
      expect(() => findStitchPath(newFillGraph(), travel)).toThrow(/no nodes/);
    } finally {
      outlines.dispose();
      g.dispose(shape);
    }
  });
});

describe('pickEdge (TF:708)', () => {
  const a = n(0, 0);
  const b = n(1, 0);
  const c = n(2, 0);
  it('prefers the first segment edge', () => {
    expect(
      pickEdge([
        [a, b, 'outline'],
        [a, c, 'segment'],
        [a, b, 'segment'],
      ]),
    ).toEqual([a, c, 'segment']);
  });
  it('otherwise takes the first edge', () => {
    expect(
      pickEdge([
        [a, b, 'extra'],
        [a, c, 'outline'],
      ]),
    ).toEqual([a, b, 'extra']);
    // keys that merely start with segment are not segments here
    expect(pickEdge([[a, b, 'segment-1']])).toEqual([a, b, 'segment-1']);
  });
  it('throws on no edges', () => {
    expect(() => pickEdge([])).toThrow();
  });
});

describe('roundToMultipleOf2 (TF:128)', () => {
  it('raises odd numbers by one', () => {
    expect(roundToMultipleOf2(3)).toBe(4);
    expect(roundToMultipleOf2(4)).toBe(4);
    expect(roundToMultipleOf2(0)).toBe(0);
    expect(roundToMultipleOf2(-3)).toBe(-2);
    expect(roundToMultipleOf2(2.5)).toBe(2.5);
  });
});

describe('collapseSequentialOutlineEdges (TF:840)', () => {
  const A = n(0, 0);
  const B = n(10, 0);
  const C = n(10, 1);
  const D = n(0, 1);
  const E = n(0, 2);
  const seg = (u: Node, v: Node) => new PathEdge([u, v], 'segment');

  it('collapses a run into one outline edge when the fill graph links the ends, else collapsed', () => {
    const graph = newFillGraph();
    graph.addEdge(B, D, 'extra', {}); // B-D directly linked
    const path = [
      seg(A, B),
      new PathEdge([B, C], 'outline'),
      new PathEdge([C, D], 'outline'),
      seg(D, E),
      new PathEdge([E, A], 'outline'),
      new PathEdge([A, C], 'extra'),
      seg(C, B),
    ];
    const out = collapseSequentialOutlineEdges(path, graph);
    expect(out.map((e) => e.key)).toEqual([
      'segment',
      'outline',
      'segment',
      'collapsed',
      'segment',
    ]);
    expect(out[1]!.nodes).toEqual([B, D]);
    expect(out[3]!.nodes).toEqual([E, C]);
  });

  it('closes a trailing run, unless it ends where it began', () => {
    const graph = newFillGraph();
    const open = collapseSequentialOutlineEdges(
      [seg(A, B), new PathEdge([B, C], 'outline'), new PathEdge([C, D], 'outline')],
      graph,
    );
    expect(open.map((e) => [e.key, e.nodes])).toEqual([
      ['segment', [A, B]],
      ['collapsed', [B, D]],
    ]);
    const closed = collapseSequentialOutlineEdges(
      [seg(A, B), new PathEdge([B, C], 'outline'), new PathEdge([C, B], 'outline')],
      graph,
    );
    expect(closed.map((e) => e.key)).toEqual(['segment']);
    expect(collapseSequentialOutlineEdges([], graph)).toEqual([]);
  });

  it('treats -0 and 0 as one node when closing a run', () => {
    const graph = newFillGraph();
    const out = collapseSequentialOutlineEdges(
      [new PathEdge([n(0, 5), n(3, 5)], 'outline'), new PathEdge([n(3, 5), n(-0, 5)], 'outline')],
      graph,
    );
    expect(out).toEqual([]);
  });
});

describe('removeLoops (TF:776)', () => {
  const A = n(0, 0);
  const B = n(1, 0);
  const C = n(2, 0);
  const D = n(3, 0);
  const o = (u: Node, v: Node) => new PathEdge([u, v], 'outline');

  it('drops a travel loop that returns to a seen node, and the returning edge', () => {
    // A->B, B->C, C->B: B was seen (index 1), so everything after it and the C->B edge go.
    const out = removeLoops([o(A, B), o(B, C), o(C, B), o(B, D)]);
    expect(out.map((e) => e.nodes)).toEqual([
      [A, B],
      [B, D],
    ]);
  });

  it('forgets seen nodes at a segment', () => {
    const seg = new PathEdge([B, C], 'segment');
    const out = removeLoops([o(A, B), seg, o(C, B), o(B, D)]);
    expect(out.length).toBe(4);
  });

  it('leaves short paths alone', () => {
    const p = [o(A, B)];
    expect(removeLoops(p)).toBe(p);
  });
});

describe('fillGap and fillGaps (TF:720, 805)', () => {
  const seg = (u: Node, v: Node) => new PathEdge([u, v], 'segment');
  const o = (u: Node, v: Node) => new PathEdge([u, v], 'outline');

  it('repeats the last row offset by the row spacing, then goes back to the end', () => {
    // rows 1 apart: (0,0)->(10,0), (10,1)->(0,1)
    const path = [seg(n(0, 0), n(10, 0)), o(n(10, 0), n(10, 1)), seg(n(10, 1), n(0, 1))];
    // path[-3] starts at (0,0), the last row ends at (0,1): spacing 1
    fillGap(path, 2);
    expect(path.length).toBe(3 + 2 * 2 + 1);
    expect(path.slice(3).map((e) => [e.key, e.nodes])).toEqual([
      ['segment', [n(0, 1), n(0, 2)]],
      ['segment', [n(0, 2), n(10, 2)]],
      ['segment', [n(10, 2), n(10, 3)]],
      ['segment', [n(10, 3), n(0, 3)]],
      ['segment', [n(0, 3), n(0, 1)]],
    ]);
  });

  it('leaves the path alone for zero rows and rejects non-integer rows', () => {
    const path = [o(n(0, 0), n(1, 0))];
    expect(fillGaps(path, 0)).toBe(path);
    expect(fillGaps(path, -1)).toBe(path);
    expect(() => fillGaps(path, 1.5)).toThrow(InvalidPlanError);
    expect(() => fillGaps(path, NaN)).toThrow(InvalidPlanError);
    expect(() => fillGap([], 2)).toThrow();
  });

  it('adds rows only after a section of more than three rows', () => {
    const build = (count: number): PathEdge[] => {
      const p: PathEdge[] = [];
      for (let r = 0; r < count; r++) {
        const y = r;
        const [x0, x1] = r % 2 === 0 ? [0, 10] : [10, 0];
        p.push(seg(n(x0, y), n(x1, y)));
        p.push(o(n(x1, y), n(x1, y + 1)));
      }
      // travel away: two outline edges in a row end the section
      p.push(o(n(0, 50), n(0, 51)));
      return p;
    };
    expect(fillGaps(build(3), 2).length).toBe(build(3).length);
    expect(fillGaps(build(5), 2).length).toBeGreaterThan(build(5).length);
  });
});
