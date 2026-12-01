// Ported from Ink/Stitch v3.3.0 lib/stitches/tatami_fill.py (GPL-3)
//
// The stitch path (F§4): an Euler-style walk over the fill graph that visits every grating
// segment, travel through the travel graph, gap filling and run collapsing. Cited as TF below.
// px throughout. `PathEdge` (TF:38-70) lives in `types.ts` and is re-exported here.

import { InvalidPlanError } from '../errors';
import type { Pt } from '../geometry/point';
import { MultiGraph, nodeKey, type EdgeKey, type Node } from '../graph/multigraph';
import { shortestPath } from '../graph/paths';
import type { FillGraph } from './stitchGraph';
import type { TravelGraph } from './travelGraph';
import { dot, pyMod, rotateLeft, unit, vlen } from './pymath';
import { PathEdge } from './types';

export { PathEdge };

const sameNode = (a: Node, b: Node): boolean => nodeKey(a) === nodeKey(b);

/** `Point.distance` (GEO:319): `(other - self).length()`. */
const nodeDistance = (a: Node, b: Node): number => vlen({ x: b[0] - a[0], y: b[1] - a[1] });

/** TF:128-132 `round_to_multiple_of_2`: odd numbers go up by one. */
export function roundToMultipleOf2(n: number): number {
  return pyMod(n, 2) === 1 ? n + 1 : n;
}

/**
 * TF:595-600 `nearest_node`: the node closest to `point`; the first one wins a tie (`min`).
 * Not upstream: an empty node list throws a plain Error (upstream raises ValueError).
 */
function nearestNode(nodes: readonly Node[], point: Node): Node {
  if (nodes.length === 0) throw new Error('nearestNode: no nodes');
  let best = nodes[0]!;
  let bestD = nodeDistance(best, point);
  for (let i = 1; i < nodes.length; i++) {
    const d = nodeDistance(nodes[i]!, point);
    if (d < bestD) {
      best = nodes[i]!;
      bestD = d;
    }
  }
  return best;
}

/**
 * TF:708-717 `pick_edge`: the first `segment` edge if there is one (long back-and-forth sections),
 * else the first edge. `edges` is `graph.edges(node, keys=True)`: [source, neighbour, key].
 */
export function pickEdge(
  edges: readonly (readonly [Node, Node, EdgeKey, ...unknown[]])[],
): [Node, Node, EdgeKey] {
  for (const [source, node, key] of edges) {
    if (key === 'segment') return [source, node, key];
  }
  // Not upstream: `list(edges)[0]` raises IndexError on an empty list.
  if (edges.length === 0) throw new Error('pickEdge: no edges');
  const [s, n, k] = edges[0]!;
  return [s, n, k];
}

/** The outline index of a node's first travel edge (TF:633-634 `travel_graph[n][first]['outline']['outline']`). */
function outlineOf(travel: TravelGraph, n: Node): number {
  const first = travel.neighbors(n)[0];
  const data =
    first !== undefined && travel.hasEdge(n, first, 'outline')
      ? travel.edgeData(n, first, 'outline')
      : undefined;
  // Not upstream: upstream raises KeyError (no neighbour, or no 'outline' edge to it).
  if (data?.outline === undefined)
    throw new Error('the node has no outline edge in the travel graph');
  return data.outline;
}

const finitePt = (p: Pt): boolean => Number.isFinite(p.x) && Number.isFinite(p.y);

/**
 * TF:603-705 `find_stitch_path`. `start` / `end` are px points (the graph's nodes are px).
 *
 * Termination: the walk removes one edge of the copied graph per push and pops once per push, so it
 * runs at most 2E + 1 iterations on any graph.
 */
export function findStitchPath(
  graph: FillGraph,
  travel: TravelGraph,
  start?: Pt,
  end?: Pt,
  underpath = true,
): PathEdge[] {
  if ((start !== undefined && !finitePt(start)) || (end !== undefined && !finitePt(end))) {
    throw new InvalidPlanError('findStitchPath: start and end points must be finite');
  }
  const work = graph.copy();
  const composed = MultiGraph.compose<Node, Record<string, unknown>>(
    graph as unknown as MultiGraph<Node, Record<string, unknown>>,
    travel as unknown as MultiGraph<Node, Record<string, unknown>>,
  );

  const graphNodes = graph.nodes();
  // Not upstream: `list(graph.nodes.keys())[0]` raises IndexError on an empty graph.
  if (graphNodes.length === 0) throw new Error('findStitchPath: the fill graph has no nodes');
  const startingPoint: Node = start !== undefined ? [start.x, start.y] : graphNodes[0]!;
  const startingNode = nearestNode(graphNodes, startingPoint);

  let endingPoint: Node;
  let endingNode: Node;
  if (end !== undefined) {
    endingPoint = [end.x, end.y];
    endingNode = nearestNode(graphNodes, endingPoint);
  } else {
    endingPoint = startingPoint;
    endingNode = startingNode;
  }

  const outlineStart = outlineOf(travel, startingNode);
  const outlineEnd = outlineOf(travel, endingNode);

  // TF:636-649, adapted from networkx.eulerian_circuit().
  const path: PathEdge[] = [];
  const vertexStack: [Node, EdgeKey | null][] = [[endingNode, null]];
  let lastVertex: Node | undefined;
  let lastKey: EdgeKey | null = null;
  while (vertexStack.length > 0) {
    const [currentVertex, currentKey] = vertexStack[vertexStack.length - 1]!;
    if (work.degree(currentVertex) === 0) {
      if (lastVertex !== undefined) {
        path.push(new PathEdge([lastVertex, currentVertex], lastKey as string));
      }
      lastVertex = currentVertex;
      lastKey = currentKey;
      vertexStack.pop();
    } else {
      const [, nextVertex, nextKey] = pickEdge(work.edges([currentVertex]));
      vertexStack.push([nextVertex, nextKey]);
      work.removeEdge(currentVertex, nextVertex, nextKey);
    }
  }

  // TF:651-682
  if (underpath || outlineStart === outlineEnd) {
    if (!sameNode(startingNode, endingNode)) {
      path.unshift(new PathEdge([startingNode, endingNode], 'initial'));
    }
  } else {
    // Without underpath, start and end on different outlines: walk from start to end along the
    // existing graph and travel edges (they will be duplicated).
    const startPath = shortestPath(composed, startingNode, endingNode, 'weight');
    for (let i = 0; i + 1 < startPath.length; i++) {
      const edge: [Node, Node] = [startPath[i]!, startPath[i + 1]!];
      // add as segment so it won't be collapsed
      const key = composed.keys(edge[0], edge[1]).includes('segment')
        ? 'segment-start'
        : 'outline-start';
      path.splice(i, 0, new PathEdge(edge, `${key}${i}`));
    }
  }

  // TF:684-687: the starting point may fall far from the end of a row of stitches.
  const realStart = nearestNode(travel.nodes(), startingPoint);
  path.unshift(new PathEdge([realStart, startingNode], 'outline'));

  // TF:689-697: the path has to end on the outline of the shape.
  const outlineNodes = travel.nodes().filter((n) => travel.nodeData(n).outline !== undefined);
  const realEnd = nearestNode(outlineNodes, endingPoint);
  path.push(new PathEdge([endingNode, realEnd], 'outline'));
  return path;
}

/**
 * TF:776-802 `remove_loops`: a non-segment edge that returns to a node seen since the last segment
 * deletes everything after that node's first visit, and the returning edge itself.
 */
export function removeLoops(path: PathEdge[]): PathEdge[] {
  if (path.length < 2) return path;
  const newPath: PathEdge[] = [];
  // node -> the index in newPath after that node's edge (a Python dict; only lookups matter)
  const seen = new Map<string, number>();
  for (const edge of path) {
    if (edge.isSegment()) {
      newPath.push(edge);
      seen.clear();
      continue;
    }
    const end = edge.nodes[1];
    const at = seen.get(nodeKey(end));
    if (at !== undefined) {
      newPath.length = at; // del new_path[at:]
      seen.clear();
      continue;
    }
    newPath.push(edge);
    seen.set(nodeKey(end), newPath.length);
  }
  return newPath;
}

/**
 * TF:805-837 `fill_gap`: repeat the last row `numRows` times (a segment back, a segment along),
 * offset by the row spacing, then return to where the path was. Mutates and returns `path`.
 */
export function fillGap(path: PathEdge[], numRows: number): PathEdge[] {
  checkRows(numRows);
  // Not upstream: path[-3] raises IndexError on a path of fewer than 3 edges.
  if (path.length < 3) throw new Error('fillGap: the path needs at least 3 edges');
  const last = path[path.length - 1]!;
  const originalEnd = last.nodes[1];
  let lastRow: [Pt, Pt] = [
    { x: last.nodes[0][0], y: last.nodes[0][1] },
    { x: last.nodes[1][0], y: last.nodes[1][1] },
  ];
  const pen = path[path.length - 3]!;
  const penultimateStart: Pt = { x: pen.nodes[0][0], y: pen.nodes[0][1] };
  const lastRowDirection = unit({ x: lastRow[1].x - lastRow[0].x, y: lastRow[1].y - lastRow[0].y });

  let offsetDirection = rotateLeft(lastRowDirection);
  const toPen = { x: lastRow[1].x - penultimateStart.x, y: lastRow[1].y - penultimateStart.y };
  if (dot(toPen, offsetDirection) < 0) {
    offsetDirection = { x: offsetDirection.x * -1, y: offsetDirection.y * -1 };
  }
  const spacing = dot(toPen, offsetDirection);
  const offset = { x: offsetDirection.x * spacing, y: offsetDirection.y * spacing };

  const tuple = (p: Pt): Node => [p.x, p.y];
  for (let i = 0; i < numRows; i++) {
    // the next row looks like the last row, but backward and offset
    const [end0, start0] = lastRow;
    const startP = { x: start0.x + offset.x, y: start0.y + offset.y };
    const endP = { x: end0.x + offset.x, y: end0.y + offset.y };
    // Called a segment so the underpath algorithm does not turn it into travel stitch.
    path.push(new PathEdge([tuple(lastRow[1]), tuple(startP)], 'segment'));
    path.push(new PathEdge([tuple(startP), tuple(endP)], 'segment'));
    lastRow = [startP, endP];
  }
  // go back to where we started
  path.push(new PathEdge([tuple(lastRow[1]), originalEnd], 'segment'));
  return path;
}

function checkRows(numRows: number): void {
  if (!Number.isInteger(numRows)) {
    throw new InvalidPlanError(`gap fill rows must be a finite integer: ${numRows}`);
  }
}

/**
 * TF:720-773 `fill_gaps`: where a section of back-and-forth rows ends in travel, stitch `numRows`
 * (an even number) extra rows in the gap. Loops: `path.length` iterations plus `numRows` per gap.
 */
export function fillGaps(path: PathEdge[], numRows: number): PathEdge[] {
  checkRows(numRows);
  if (numRows <= 0) return path;
  // our find_stitch_path often adds loops of travel stitching that would hide the gaps
  path = removeLoops(path);
  if (path.length < 3) return path;

  const newPath: PathEdge[] = [];
  let lastEdge: PathEdge | undefined;
  let rowsInSection = 0;
  for (const edge of path) {
    if (lastEdge !== undefined) {
      if (edge.isSegment() && lastEdge.isOutline()) rowsInSection += 1;
      if (edge.isOutline() && lastEdge.isOutline()) {
        // the end of a section of alternating segment-outline-segment-outline
        if (rowsInSection > 3) {
          // the path has already started traveling on to the new section: set that edge aside
          const nextEdge = newPath.pop()!;
          fillGap(newPath, numRows);
          newPath.push(nextEdge);
        }
        rowsInSection = 0;
      }
    }
    lastEdge = edge;
    newPath.push(edge);
  }
  return newPath;
}

/**
 * TF:840-883 `collapse_sequential_outline_edges`: each run of non-segment edges becomes one edge
 * between the run's ends: `outline` when the graph links them directly, else `collapsed`.
 */
export function collapseSequentialOutlineEdges(
  path: readonly PathEdge[],
  graph: FillGraph,
): PathEdge[] {
  let startOfRun: Node | undefined;
  const newPath: PathEdge[] = [];
  for (const edge of path) {
    if (edge.isSegment()) {
      if (startOfRun !== undefined) {
        // Even a neighbouring segment may have been reached by a weird route, so test for a direct edge.
        newPath.push(
          new PathEdge(
            [startOfRun, edge.nodes[0]],
            graph.hasEdge(startOfRun, edge.nodes[0]) ? 'outline' : 'collapsed',
          ),
        );
        startOfRun = undefined;
      }
      newPath.push(edge);
    } else if (startOfRun === undefined) {
      startOfRun = edge.nodes[0];
    }
  }
  const lastEdge = path[path.length - 1];
  if (
    startOfRun !== undefined &&
    lastEdge !== undefined &&
    !sameNode(startOfRun, lastEdge.nodes[1])
  ) {
    // still in a run: close it off
    newPath.push(new PathEdge([startOfRun, lastEdge.nodes[1]], 'collapsed'));
  }
  return newPath;
}
