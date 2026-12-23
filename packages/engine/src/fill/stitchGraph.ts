// Ported from Ink/Stitch v3.3.0 lib/stitches/tatami_fill.py (GPL-3)
//
// The fill stitch graph (F§3): grating segments as edges, the outline between their endpoints as
// edges, and the graph_make_valid / fallback steps. Cited as TF below. px throughout.

import { InvalidPlanError } from '../errors';
import type { Geom, GeomHandle } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import { LineProjector } from '../geometry/project';
import { ensureMultiLineString } from '../geometry/shapes';
import { eulerize, isEulerian } from '../graph/euler';
import { MultiGraph, nodeKey, type Node } from '../graph/multigraph';
import { evenRunningStitch } from '../stitches/runningStitch';
import { boxOf, NearestParts } from './boxes';
import { FILL_STITCH_BUDGET } from './types';

/** Node data (TF:307): the outline a node lies on and its distance along that outline. */
export type FillNodeData = { outline: number; projection: number };

/** Edge data: outline/extra edges carry `outline` and `index`; segment edges `underpathEdges` and `geometry`. */
export type FillEdgeData = {
  outline?: number;
  index?: number;
  underpathEdges?: [Node, Node, 'travel'][];
  geometry?: Pt[];
};

export type FillGraph = MultiGraph<Node, FillEdgeData>;

/**
 * The edge data the outline helpers write: `outline` and `index`. Both the fill graph and the
 * travel graph carry it, so the helpers take either without a cast (#33).
 */
export type OutlineEdgeData = { outline?: number; index?: number };

const toNode = (p: Pt): Node => [p.x, p.y];
const toPt = (n: Node): Pt => ({ x: n[0], y: n[1] });

/** A new, empty fill graph. */
export function newFillGraph(): FillGraph {
  return new MultiGraph<Node, FillEdgeData>(nodeKey);
}

/**
 * The boundary lines of a shape, exterior first then holes (TF:187-191,
 * `ensure_multi_line_string(shape.boundary).geoms`), cached for `which_outline` and `project`.
 * Owns GEOS handles: call `dispose()`.
 */
export class ShapeOutlines {
  readonly lines: Pt[][] = [];
  readonly handles: GeomHandle[] = [];
  private readonly projectors: LineProjector[] = [];
  private index: NearestParts | undefined;
  private disposed = false;

  constructor(
    private readonly geom: Geom,
    shape: GeomHandle,
  ) {
    const boundary = geom.boundary(shape);
    let multi: GeomHandle | undefined;
    try {
      multi = ensureMultiLineString(geom, boundary);
      const n = geom.numParts(multi);
      for (let i = 0; i < n; i++) {
        const part = geom.part(multi, i);
        this.handles.push(part);
        this.lines.push(geom.coords(part));
      }
    } catch (e) {
      this.dispose();
      throw e;
    } finally {
      if (multi !== undefined) geom.dispose(multi);
      geom.dispose(boundary);
    }
  }

  /** TF:170-184: the index of the outline nearest the point (the first one on a tie). */
  whichOutline(p: Pt): number {
    // Not upstream: `min` of an empty list raises ValueError there.
    if (this.handles.length === 0) throw new Error('the shape has no outline');
    const n = this.handles.length;
    if (n === 1) return 0;
    // Not upstream (speed, same answer): the GEOS distance is measured only to the outlines whose
    // bounding box is close enough to hold a nearest point; upstream measures every outline,
    // which is outlines × nodes work on a shape with many holes. A box's distance never exceeds
    // the outline's, so a skipped outline can neither win nor tie; ties keep the lowest index, as
    // `min` does.
    const index = (this.index ??= new NearestParts(this.lines.map(boxOf)));
    const pt = this.geom.point(p);
    try {
      return index.nearest([p.x, p.y, p.x, p.y], (i) =>
        this.geom.distance(this.handles[i]!, pt),
      )[0];
    } finally {
      this.geom.dispose(pt);
    }
  }

  /**
   * TF:194-202: the distance along the outline at which the point resides. Not upstream (speed,
   * same answer): `LineProjector` is GEOS's project in JS, the same double without a GEOS point
   * per call or a walk over every vertex. A point GEOS would refuse (not finite, or a line with no
   * segment) still goes to GEOS, so it fails the same way.
   */
  project(p: Pt, outline: number): number {
    const line = this.lines[outline];
    if (!this.disposed && line !== undefined && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      const d = (this.projectors[outline] ??= new LineProjector(line)).project(p);
      if (d >= 0) return d;
    }
    return this.geom.project(this.handles[outline]!, p);
  }

  /** The point `distance` along an outline. */
  interpolate(outline: number, distance: number): Pt {
    return this.geom.interpolate(this.handles[outline]!, distance);
  }

  /** Frees every GEOS handle; safe to call twice. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.geom.dispose(...this.handles);
    this.handles.length = 0;
  }
}

/** Distance from a two-point line `a`-`b` to `p` (GEOS, as shapely's `LineString(edge).distance`). */
function edgeDistance(geom: Geom, a: Node, b: Node, p: Pt): number {
  const line = geom.lineString([toPt(a), toPt(b)]);
  try {
    // made inside the try, so a failing point() does not leak the line (#33)
    const pt = geom.point(p);
    try {
      return geom.distance(line, pt);
    } finally {
      geom.dispose(pt);
    }
  } finally {
    geom.dispose(line);
  }
}

/**
 * TF:206-263 `build_fill_stitch_graph`. `segments` are the grating runs; each becomes a `segment`
 * edge between its first and last coordinate. Then every node is tagged, the outline edges added
 * (`duplicate_every_other=True`), and the start and end points inserted.
 */
export function buildFillStitchGraph(
  geom: Geom,
  outlines: ShapeOutlines,
  segments: Pt[][],
  start?: Pt,
  end?: Pt,
): FillGraph {
  const graph = newFillGraph();
  for (const segment of segments) {
    graph.addEdge(toNode(segment[0]!), toNode(segment[segment.length - 1]!), 'segment', {
      underpathEdges: [],
      geometry: segment.map((q) => ({ x: q.x, y: q.y })),
    });
  }
  tagNodesWithOutlineAndProjection(graph, outlines, graph.nodes());
  addEdgesBetweenOutlineNodes(graph, true);
  if (start !== undefined) insertNode(geom, graph, outlines, start);
  if (end !== undefined) insertNode(geom, graph, outlines, end);
  return graph;
}

/** TF:266-299 `insert_node`: add a node to the graph, splitting one of the outline edges. Returns the node. */
export function insertNode(geom: Geom, graph: FillGraph, outlines: ShapeOutlines, p: Pt): Node {
  const outline = outlines.whichOutline(p);
  const projection = outlines.project(p, outline);
  const projected = outlines.interpolate(outline, projection);
  const node = toNode(projected);

  let candidates: { u: Node; v: Node; data: FillEdgeData }[] = [];
  for (const [u, v, key, data] of graph.edges()) {
    if (key === 'outline' && data.outline === outline) candidates.push({ u, v, data });
  }
  const nearest = (): { u: Node; v: Node; data: FillEdgeData } => {
    // Not upstream: `min` of an empty list raises ValueError there.
    if (candidates.length === 0) throw new Error('the graph has no outline edge to split');
    let best = candidates[0]!;
    let bestD = edgeDistance(geom, best.u, best.v, projected);
    for (let i = 1; i < candidates.length; i++) {
      const d = edgeDistance(geom, candidates[i]!.u, candidates[i]!.v, projected);
      if (d < bestD) {
        best = candidates[i]!;
        bestD = d;
      }
    }
    return best;
  };

  if (candidates.length > 0) {
    const { u, v, data } = nearest();
    graph.removeEdge(u, v, 'outline');
    graph.addEdge(u, node, 'outline', { ...data });
    graph.addEdge(node, v, 'outline', { ...data });
  } else {
    // The node lies on an outline which has no intersection with any segment: connect it to the
    // nearest outline edge of any other outline with two segment edges (TF:286-297).
    candidates = [];
    for (const [u, v, key, data] of graph.edges()) {
      if (key === 'outline') candidates.push({ u, v, data });
    }
    const { u, v } = nearest();
    let line: Pt[] = [toPt(u), toPt(node)];
    const dx = line[1]!.x - line[0]!.x;
    const dy = line[1]!.y - line[0]!.y;
    if (Math.sqrt(dx * dx + dy * dy) > 10) {
      line = densifyLine(geom, line, 10);
    }
    graph.addEdge(u, node, 'segment', { underpathEdges: [], geometry: line });
    graph.addEdge(node, v, 'segment', { underpathEdges: [], geometry: [...line].reverse() });
  }
  tagNodesWithOutlineAndProjection(graph, outlines, [node]);
  return node;
}

/** `shapely.segmentize(LineString(line), max)` (TF:295). */
function densifyLine(geom: Geom, line: Pt[], maxLen: number): Pt[] {
  const ls = geom.lineString(line);
  let dense: GeomHandle | undefined;
  try {
    dense = geom.densify(ls, maxLen);
    return geom.coords(dense);
  } finally {
    if (dense !== undefined) geom.dispose(dense);
    geom.dispose(ls);
  }
}

/** TF:302-309: tag each node with the outline it lies on and its projection onto it. */
export function tagNodesWithOutlineAndProjection(
  graph: MultiGraph<Node, OutlineEdgeData>,
  outlines: ShapeOutlines,
  nodes: readonly Node[],
): void {
  for (const node of nodes) {
    const outline = outlines.whichOutline(toPt(node));
    const projection = outlines.project(toPt(node), outline);
    graph.addNode(node, { outline, projection });
  }
}

/**
 * TF:336-362 `add_edges_between_outline_nodes`: connect consecutive nodes around each outline with
 * an `outline` edge, and every other one with an `extra` edge as well. A single node gets a
 * self-loop.
 */
// upstream quirk: `duplicate_every_other` is never read (TF:355-360); the `extra` edges are
// added on every call, so the travel graph gets them too (F§5.9).
export function addEdgesBetweenOutlineNodes(
  graph: MultiGraph<Node, OutlineEdgeData>,
  duplicateEveryOther = false,
): void {
  void duplicateEveryOther;
  const all = graph.nodes().map((n) => {
    const d = graph.nodeData(n) as Partial<FillNodeData>;
    if (d.outline === undefined || d.projection === undefined) {
      throw new Error('a node has no outline tag'); // Python raises KeyError
    }
    return { node: n, outline: d.outline, projection: d.projection };
  });
  all.sort((a, b) => a.outline - b.outline || a.projection - b.projection); // stable, as Python's sort

  let i = 0;
  while (i < all.length) {
    let j = i;
    while (j < all.length && all[j]!.outline === all[i]!.outline) j++;
    const outline = all[i]!.outline;
    const nodes = all.slice(i, j).map((e) => e.node);
    for (let k = 0; k < nodes.length; k++) {
      const n1 = nodes[k]!;
      // upstream quirk: an outline with a single node wraps to itself and gets a self-loop (F§5.8)
      const n2 = nodes[(k + 1) % nodes.length]!;
      graph.addEdge(n1, n2, 'outline', { outline, index: k });
      if (k % 2 === 0) graph.addEdge(n1, n2, 'extra', { outline, index: k });
    }
    i = j;
  }
}

/**
 * TF:365-384 `graph_make_valid`: eulerize the graph if it is not Eulerian, then give each edge the
 * eulerization added a `segment-k` / `outline-k` / `extra-k` / `initial-k` key, copying the data
 * of the first of `segment`, `outline`, `extra`, `initial` between those nodes.
 */
export function graphMakeValid(graph: FillGraph): void {
  if (isEulerian(graph)) return;
  const newGraph = eulerize(graph);
  for (const [start, end, key] of newGraph.edges()) {
    if (typeof key !== 'number') continue;
    const keys = graph.keys(start, end);
    for (const base of ['segment', 'outline', 'extra', 'initial']) {
      if (keys.includes(base)) {
        graph.addEdge(start, end, `${base}-${key}`, { ...graph.edgeData(start, end, base) });
        break;
      }
    }
  }
}

/**
 * TF:387-399 `fallback`: running stitch around the outer outline, for shapes the tatami fill
 * cannot handle. Lengths in px. Not upstream (no input may hang; issue #37): throws
 * `InvalidPlanError('fill too large: …')` rather than make more than `FILL_STITCH_BUDGET`
 * stitches.
 */
export function fallback(
  _geom: Geom,
  outlines: ShapeOutlines,
  runningStitchLength: number,
  tolerance: number,
): Pt[] {
  // Not upstream: `boundary.geoms[0]` raises IndexError there.
  if (outlines.lines.length === 0) throw new Error('the shape has no outline');
  const line = outlines.lines[0]!;
  // Not upstream (issue #37): refuse an outline whose length over the running stitch length (as
  // `travel` measures a travel, final review I3) passes the budget, before stitching it, and
  // cap the stitches themselves.
  let length = 0;
  for (let i = 1; i < line.length; i++) {
    length += Math.hypot(line[i]!.x - line[i - 1]!.x, line[i]!.y - line[i - 1]!.y);
  }
  if (length / runningStitchLength > FILL_STITCH_BUDGET) {
    throw new InvalidPlanError(
      `fill too large: about ${Math.round(length / runningStitchLength)} fallback stitches (the limit is ${FILL_STITCH_BUDGET})`,
    );
  }
  const stitches = evenRunningStitch(line, [runningStitchLength], tolerance);
  if (stitches.length > FILL_STITCH_BUDGET) {
    throw new InvalidPlanError(
      `fill too large: ${stitches.length} fallback stitches (the limit is ${FILL_STITCH_BUDGET})`,
    );
  }
  return stitches;
}
