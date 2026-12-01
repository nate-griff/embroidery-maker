// Ported from Ink/Stitch v3.3.0 lib/stitches/tatami_fill.py (GPL-3)
//
// The travel graph (F§3): the outline of the shape, plus, when underpathing, a cross-hatched grid
// of edges inside it. Cited as TF below. px throughout.

import type { Geom, GeomHandle } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import { ensureMultiLineString } from '../geometry/shapes';
import { MultiGraph, nodeKey, type Node } from '../graph/multigraph';
import { intersectRegionWithGrating } from './grating';
import { vlen } from './pymath';
import {
  addEdgesBetweenOutlineNodes,
  tagNodesWithOutlineAndProjection,
  type FillGraph,
  type ShapeOutlines,
} from './stitchGraph';
import { PIXELS_PER_MM } from './types';

/** The travel graph's edge data: outline/extra edges carry `outline` and `index`; every edge a `weight` when underpathing. */
export type TravelEdgeData = { outline?: number; index?: number; weight?: number };
export type TravelGraph = MultiGraph<Node, TravelEdgeData>;

/** TF:36 `NoGratingsError`: a diagonal travel grating is empty, so there is no interior grid. */
export class NoGratingsError extends Error {
  constructor() {
    super('no travel gratings');
    this.name = 'NoGratingsError';
  }
}

const toNode = (p: Pt): Node => [p.x, p.y];

/** Python `Point.distance`: `((other - self).x ** 2 + ...y ** 2) ** 0.5`. */
const pointDistance = (a: Node, b: Node): number => vlen({ x: b[0] - a[0], y: b[1] - a[1] });

/**
 * TF:403-453 `build_travel_graph`. `graph` is the (valid) fill stitch graph. Without underpath, or
 * when the shape has no travel gratings, the graph holds the shape's outline only, with a node
 * every whole px on the boundary.
 */
export function buildTravelGraph(
  geom: Geom,
  graph: FillGraph,
  shape: GeomHandle,
  outlines: ShapeOutlines,
  angle: number,
  underpath: boolean,
): TravelGraph {
  const travel: TravelGraph = new MultiGraph<Node, TravelEdgeData>(nodeKey);

  // TF:429: every node of the fill graph, with its data (a shallow copy, as add_nodes_from).
  for (const n of graph.nodes()) travel.addNode(n, { ...graph.nodeData(n) });

  let grating = true;
  let travelEdges: Pt[][] = [];
  if (underpath) {
    try {
      const built = buildTravelEdges(geom, shape, angle);
      travelEdges = built.edges;
      // TF:437-440: so that a path traveling inside the shape can reach its target on the outline.
      tagNodesWithOutlineAndProjection(
        travel as unknown as FillGraph,
        outlines,
        built.endpoints.map(toNode),
      );
    } catch (e) {
      if (!(e instanceof NoGratingsError)) throw e;
      grating = false;
    }
  }

  if (!underpath || !grating) addBoundaryTravelNodes(geom, travel, outlines);

  // upstream quirk: this also adds the `extra` edges (F§5.9)
  addEdgesBetweenOutlineNodes(travel as unknown as FillGraph);

  if (underpath && grating) processTravelEdges(geom, travel, graph, shape, travelEdges);
  return travel;
}

/**
 * TF:312-333 `add_boundary_travel_nodes`: a node at every vertex of every outline and one at every
 * whole px along the straight segments longer than 1 px.
 */
function addBoundaryTravelNodes(geom: Geom, travel: TravelGraph, outlines: ShapeOutlines): void {
  outlines.lines.forEach((outline, outlineIndex) => {
    let prev: Pt | undefined;
    for (const point of outline) {
      if (prev !== undefined) {
        const length = vlen({ x: point.x - prev.x, y: point.y - prev.y });
        if (length > 1) {
          const segment = geom.lineString([prev, point]);
          try {
            // TF:326: a point every pixel; Python's `int(length)` truncates
            for (let i = 1; i < Math.trunc(length); i++) {
              const sub = geom.interpolate(segment, i);
              travel.addNode(toNode(sub), {
                projection: outlines.project(sub, outlineIndex),
                outline: outlineIndex,
              });
            }
          } finally {
            geom.dispose(segment);
          }
        }
      }
      travel.addNode(toNode(point), {
        projection: outlines.project(point, outlineIndex),
        outline: outlineIndex,
      });
      prev = point;
    }
  });
}

/** The parts of a (multi) line geometry as coordinate lists; `ensure_multi_line_string(g).geoms`. */
function linesOf(geom: Geom, h: GeomHandle): Pt[][] {
  const multi = ensureMultiLineString(geom, h);
  try {
    const out: Pt[][] = [];
    const n = geom.isEmpty(multi) ? 0 : geom.numParts(multi);
    for (let i = 0; i < n; i++) {
      const part = geom.part(multi, i);
      try {
        out.push(geom.coords(part));
      } finally {
        geom.dispose(part);
      }
    }
    return out;
  } finally {
    geom.dispose(multi);
  }
}

/** TF:526-530 `travel_grating`: the segments of `intersect_region_with_grating`, as coordinate lists. */
function travelGrating(geom: Geom, shape: GeomHandle, angle: number, spacing: number): Pt[][] {
  return intersectRegionWithGrating(geom, shape, angle, spacing).flat();
}

/**
 * TF:533-592 `build_travel_edges`: three gratings at +45, -45 and +90 degrees from the fill angle.
 * Returns every coordinate of every grating line (the points on the shape's boundary) and the
 * edges to travel on. Throws `NoGratingsError` when either diagonal grating is empty.
 */
export function buildTravelEdges(
  geom: Geom,
  shape: GeomHandle,
  fillAngle: number,
): { endpoints: Pt[]; edges: Pt[][] } {
  // TF:556-559: a smaller shape gets a denser grid
  const scale = geom.area(shape) < 10000 ? 0.5 : 1.0;

  const grating1 = travelGrating(geom, shape, fillAngle + Math.PI / 4, scale * 2 * PIXELS_PER_MM);
  const grating2 = travelGrating(geom, shape, fillAngle - Math.PI / 4, scale * 2 * PIXELS_PER_MM);
  const grating3 = travelGrating(
    geom,
    shape,
    fillAngle - Math.PI / 2,
    scale * Math.sqrt(2) * PIXELS_PER_MM,
  );

  const endpoints = [grating1, grating2, grating3].flatMap((g) => g.flat());
  if (grating1.length === 0 || grating2.length === 0) throw new NoGratingsError();

  const handles: GeomHandle[] = [];
  const track = (h: GeomHandle): GeomHandle => {
    handles.push(h);
    return h;
  };
  try {
    const g1 = track(geom.multiLineString(grating1));
    const g2 = track(geom.multiLineString(grating2));
    const g3 = track(geom.multiLineString(grating3));
    const diagonalHandle = track(geom.symDifference(g1, g2));
    const diagonal = linesOf(geom, diagonalHandle);
    const diagonalMulti = track(ensureMultiLineString(geom, diagonalHandle));
    const rest = track(geom.difference(g3, g1));
    // TF:588: without the snap, floating point inaccuracies keep the intersection points from lining up
    const snapped = track(geom.snap(rest, diagonalMulti, 0.005));
    const vertical = linesOf(geom, snapped);
    return { endpoints, edges: [...diagonal, ...vertical] };
  } finally {
    geom.dispose(...handles);
  }
}

type Box = [number, number, number, number];

function boxOf(line: Pt[]): Box {
  let minx = Infinity;
  let miny = Infinity;
  let maxx = -Infinity;
  let maxy = -Infinity;
  for (const q of line) {
    if (q.x < minx) minx = q.x;
    if (q.x > maxx) maxx = q.x;
    if (q.y < miny) miny = q.y;
    if (q.y > maxy) maxy = q.y;
  }
  return [minx, miny, maxx, maxy];
}

const boxesTouch = (a: Box, b: Box): boolean =>
  a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/**
 * TF:473-523 `process_travel_edges`: weight the boundary edges 3 x length, record for every fill
 * segment the travel edges that cross it (`underpathEdges`, appended to the data object the fill
 * graph shares between a `segment` edge and its `segment-k` copies), and add the travel edges with
 * a weight that favours edges far from the outline.
 */
export function processTravelEdges(
  geom: Geom,
  travel: TravelGraph,
  graph: FillGraph,
  shape: GeomHandle,
  edges: Pt[][],
  boundaryWeight = 3,
): void {
  // TF:458-463: weight_edges_by_length
  for (const [start, end, , data] of travel.edges()) {
    data.weight = boundaryWeight * pointDistance(start, end);
  }

  // TF:466-470 get_segments: every `segment*` edge's geometry, copies included
  const segments: { line: Pt[]; box: Box; handle?: GeomHandle }[] = [];
  for (const [, , key, data] of graph.edges()) {
    if (typeof key === 'string' && key.startsWith('segment')) {
      const line = data.geometry!;
      segments.push({ line, box: boxOf(line) });
    }
  }

  const boundary = geom.boundary(shape);
  const handles: GeomHandle[] = [boundary];
  try {
    const simplified = geom.simplify(boundary, 0.5 * PIXELS_PER_MM);
    handles.push(simplified);
    // TF:490: not high precision, just faster distance calculations
    const outline = geom.setPrecision(simplified, 0.000001);
    handles.push(outline);

    for (const coords of edges) {
      const p1 = toNode(coords[0]!);
      const p2 = toNode(coords[coords.length - 1]!);
      const edge: [Node, Node, 'travel'] = [p1, p2, 'travel'];
      const ls = geom.lineString(coords);
      try {
        const box = boxOf(coords);
        for (const seg of segments) {
          // `crosses` needs the interiors to meet, so a pair whose boxes are apart cannot cross
          if (!boxesTouch(box, seg.box)) continue;
          seg.handle ??= geom.lineString(seg.line);
          if (!geom.crosses(ls, seg.handle)) continue;
          const start = toNode(seg.line[0]!);
          const end = toNode(seg.line[seg.line.length - 1]!);
          graph.edgeData(start, end, 'segment').underpathEdges!.push(edge);
        }
        // TF:511-517: a bonus for edges far from the outline, so travel hugs the centre of the shape
        const weight = pointDistance(p1, p2) / (geom.distance(ls, outline) + 0.1);
        // upstream quirk: a repeated (u, v, 'travel') overwrites the earlier edge's data (F§5.7)
        travel.addEdge(p1, p2, 'travel', { weight });
      } finally {
        geom.dispose(ls);
      }
    }
  } finally {
    for (const s of segments) if (s.handle !== undefined) geom.dispose(s.handle);
    geom.dispose(...handles);
  }
}
