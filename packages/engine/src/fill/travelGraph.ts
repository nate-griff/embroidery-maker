// Ported from Ink/Stitch v3.3.0 lib/stitches/tatami_fill.py (GPL-3)
//
// The travel graph (F§3): the outline of the shape, plus, when underpathing, a cross-hatched grid
// of edges inside it. Cited as TF below. px throughout.

import type { Geom, GeomHandle } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import { ensureMultiLineString } from '../geometry/shapes';
import { MultiGraph, nodeKey, type Node } from '../graph/multigraph';
import { boxOf, boxesTouch, NearestParts, type Box } from './boxes';
import { intersectRegionWithGrating } from './grating';
import { memoFillPrep } from './prepMemo';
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
 * every whole px on the boundary. Not upstream: `beforeOutlineOnly` runs just before that outline
 * graph is built when underpathing found no travel gratings (`tatamiFill` checks its work budget
 * there; final review C2).
 */
export function buildTravelGraph(
  geom: Geom,
  graph: FillGraph,
  shape: GeomHandle,
  outlines: ShapeOutlines,
  angle: number,
  underpath: boolean,
  beforeOutlineOnly?: () => void,
): TravelGraph {
  const travel: TravelGraph = new MultiGraph<Node, TravelEdgeData>(nodeKey);

  // TF:429: every node of the fill graph, with its data (a shallow copy, as add_nodes_from).
  for (const n of graph.nodes()) travel.addNode(n, { ...graph.nodeData(n) });

  let grating = true;
  let travelEdges: Pt[][] = [];
  if (underpath) {
    try {
      // #112: the travel grid depends on the shape and the angle alone, so a second pass over the
      // same shape (the plan's after algorithm 7's check) reuses it
      const built = memoFillPrep(geom, shape, `travel ${angle}`, () => {
        try {
          return buildTravelEdges(geom, shape, angle);
        } catch (e) {
          if (!(e instanceof NoGratingsError)) throw e;
          return null;
        }
      });
      if (built === null) throw new NoGratingsError();
      travelEdges = built.edges;
      // TF:437-440: so that a path traveling inside the shape can reach its target on the outline.
      tagNodesWithOutlineAndProjection(travel, outlines, built.endpoints.map(toNode));
    } catch (e) {
      if (!(e instanceof NoGratingsError)) throw e;
      grating = false;
    }
  }

  if (underpath && !grating) beforeOutlineOnly?.();
  if (!underpath || !grating) addBoundaryTravelNodes(geom, travel, outlines);

  // upstream quirk: this also adds the `extra` edges (F§5.9)
  addEdgesBetweenOutlineNodes(travel);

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
    const rest = track(geom.difference(g3, g1));
    // TF:588: without the snap, floating point inaccuracies keep the intersection points from lining up
    const vertical = snapLinesLocally(geom, linesOf(geom, rest), diagonal, 0.005);
    return { endpoints, edges: [...diagonal, ...vertical] };
  } finally {
    geom.dispose(...handles);
  }
}

/** How far beyond a line's box `snapLinesLocally` looks for snap points (px; 200 snap tolerances). */
const SNAP_REACH = 1;

/**
 * `ensure_multi_line_string(snap(MultiLineString(lines), target, tol)).geoms` (TF:588), one line at
 * a time against only the target points near it. Not upstream, which snaps the whole grid at once:
 * GEOS's snap compares every source vertex and segment with every target point, which made a
 * 300 mm square spend 24 s here. GEOS snaps each line of a collection on its own, against the
 * target's distinct coordinates in order, and a target point acts on a line only within `tol`
 * of it, so giving each line the target points within `SNAP_REACH` of its box, in their original
 * order, gives the same coordinates.
 *
 * The bound this rests on (#33, ruling R17): a snap moves a vertex by at most `tol`, and a target
 * point it adds to a segment lies within `tol` of that segment, so a line can drift past its box
 * only through a chain of snaps, each within `tol` of the last. Points beyond `SNAP_REACH` are
 * reached only by a chain of more than `SNAP_REACH / tol` (200 at build_travel_edges' 0.005) such
 * snaps. The target's points are the diagonal grid's crossings and ends, which mostly lie about a
 * grid step (1 or 2 mm) apart, far more than `tol`, so such a chain is not expected; it is an
 * assumption, not a proof.
 * `test/fill/speedups.test.ts` checks the result against the whole-grid snap on every trace case
 * and on a holed shape at several angles.
 */
export function snapLinesLocally(geom: Geom, lines: Pt[][], target: Pt[][], tol: number): Pt[][] {
  // the target's distinct coordinates, first occurrence first (GEOS's UniqueCoordinateArrayFilter)
  const points: Pt[] = [];
  const seen = new Set<string>();
  for (const line of target) {
    for (const q of line) {
      const k = `${q.x},${q.y}`; // String(-0) is "0", as equals2D treats -0 and 0
      if (seen.has(k)) continue;
      seen.add(k);
      points.push(q);
    }
  }
  const cell = 8;
  const buckets = new Map<string, number[]>();
  points.forEach((q, i) => {
    const k = `${Math.floor(q.x / cell)},${Math.floor(q.y / cell)}`;
    let b = buckets.get(k);
    if (b === undefined) buckets.set(k, (b = []));
    b.push(i);
  });

  const out: Pt[][] = [];
  for (const line of lines) {
    const [minx, miny, maxx, maxy] = boxOf(line);
    const x0 = minx - SNAP_REACH;
    const y0 = miny - SNAP_REACH;
    const x1 = maxx + SNAP_REACH;
    const y1 = maxy + SNAP_REACH;
    const near: number[] = [];
    for (let cx = Math.floor(x0 / cell); cx <= Math.floor(x1 / cell); cx++) {
      for (let cy = Math.floor(y0 / cell); cy <= Math.floor(y1 / cell); cy++) {
        for (const i of buckets.get(`${cx},${cy}`) ?? []) {
          const q = points[i]!;
          if (q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1) near.push(i);
        }
      }
    }
    if (near.length === 0) {
      out.push(line.map((q) => ({ x: q.x, y: q.y })));
      continue;
    }
    near.sort((a, b) => a - b);
    const snapPts = near.map((i) => points[i]!);
    if (snapPts.length === 1) snapPts.push(snapPts[0]!);
    const src = geom.lineString(line);
    let to: GeomHandle | undefined;
    let snapped: GeomHandle | undefined;
    try {
      to = geom.lineString(snapPts);
      snapped = geom.snap(src, to, tol);
      out.push(...linesOf(geom, snapped));
    } finally {
      if (snapped !== undefined) geom.dispose(snapped);
      if (to !== undefined) geom.dispose(to);
      geom.dispose(src);
    }
  }
  return out;
}

/**
 * `distance(line, outline)` for lines in `outline`'s neighbourhood. Not upstream (speed, same
 * result): a GEOS distance to a collection is the least distance to its parts, each the least over
 * segment pairs, so measuring only the parts whose boxes could hold the nearest point gives the
 * same number; upstream measures every ring, which is travel edges × holes work. Part handles are
 * pushed to `owned` for the caller to dispose.
 */
function partwiseDistance(
  geom: Geom,
  outline: GeomHandle,
  owned: GeomHandle[],
): (line: GeomHandle, box: Box) => number {
  const type = geom.typeOf(outline);
  const multi = type === 'MultiLineString' || type === 'GeometryCollection';
  const n = multi ? geom.numParts(outline) : 0;
  if (n < 2) return (line) => geom.distance(line, outline);
  const parts: GeomHandle[] = [];
  for (let i = 0; i < n; i++) {
    const part = geom.part(outline, i);
    owned.push(part);
    parts.push(part);
  }
  if (parts.some((h) => geom.isEmpty(h))) return (line) => geom.distance(line, outline);
  const index = new NearestParts(parts.map((h) => geom.bounds(h)));
  return (line, box) => index.nearest(box, (i) => geom.distance(line, parts[i]!))[1];
}

/**
 * Shewchuk's error bound for the floating orientation determinant (orient2d, ccwerrboundA). It is
 * a relative bound, so it holds only while no product underflows or overflows (#33, ruling R17):
 * fill coordinates are px, far from both (a product of two differences underflows only below
 * about 1e-154 px). An unsure sign is handed to GEOS, never guessed.
 */
const ORIENT_ERR = (3 + (16 * Number.EPSILON) / 2) * (Number.EPSILON / 2);

/** The sign of the orientation of c against a→b when floating arithmetic is sure of it, else 0. */
function orientSure(a: Pt, b: Pt, c: Pt): number {
  const l = (a.x - c.x) * (b.y - c.y);
  const r = (a.y - c.y) * (b.x - c.x);
  const det = l - r;
  const bound = ORIENT_ERR * (Math.abs(l) + Math.abs(r));
  if (det > bound) return 1;
  if (det < -bound) return -1;
  return 0;
}

/**
 * GEOS `crosses` for two 2-point lines when it can be decided without GEOS: true for a proper
 * crossing, false when they are apart; undefined (ask GEOS) for other lines or when any
 * orientation is too close to call. Exact-sign orientations, as GEOS's own, so the answer is the
 * same.
 */
export function segmentsCross(a: readonly Pt[], b: readonly Pt[]): boolean | undefined {
  if (a.length !== 2 || b.length !== 2) return undefined;
  const o1 = orientSure(a[0]!, a[1]!, b[0]!);
  const o2 = orientSure(a[0]!, a[1]!, b[1]!);
  const o3 = orientSure(b[0]!, b[1]!, a[0]!);
  const o4 = orientSure(b[0]!, b[1]!, a[1]!);
  if (o1 === 0 || o2 === 0 || o3 === 0 || o4 === 0) return undefined;
  return o1 !== o2 && o3 !== o4;
}

/** The fill segments by the grid cells they pass through (conservatively: a cell more, never less). */
class SegmentGrid {
  private readonly cells = new Map<number, number[]>();
  private readonly size: number;

  constructor(lines: readonly Pt[][], size = 8) {
    this.size = size;
    lines.forEach((line, i) => {
      const mine = new Set<number>();
      for (let k = 0; k + 1 < line.length; k++) this.rasterize(line[k]!, line[k + 1]!, mine);
      for (const c of mine) {
        let list = this.cells.get(c);
        if (list === undefined) this.cells.set(c, (list = []));
        list.push(i);
      }
    });
  }

  private key(cx: number, cy: number): number {
    return (cx + 2 ** 24) * 2 ** 26 + (cy + 2 ** 24);
  }

  private rasterize(a: Pt, b: Pt, into: Set<number>): void {
    const s = this.size;
    const eps = 1e-6 * s;
    const minx = Math.min(a.x, b.x);
    const maxx = Math.max(a.x, b.x);
    for (let cx = Math.floor((minx - eps) / s); cx <= Math.floor((maxx + eps) / s); cx++) {
      let ylo: number;
      let yhi: number;
      const dx = b.x - a.x;
      if (dx === 0) {
        ylo = Math.min(a.y, b.y);
        yhi = Math.max(a.y, b.y);
      } else {
        const xa = Math.max(minx, cx * s - eps);
        const xb = Math.min(maxx, (cx + 1) * s + eps);
        const ya = a.y + ((xa - a.x) / dx) * (b.y - a.y);
        const yb = a.y + ((xb - a.x) / dx) * (b.y - a.y);
        ylo = Math.min(ya, yb);
        yhi = Math.max(ya, yb);
      }
      for (let cy = Math.floor((ylo - eps) / s); cy <= Math.floor((yhi + eps) / s); cy++) {
        into.add(this.key(cx, cy));
      }
    }
  }

  /** Calls `visit` with every segment that may pass through `box` (a segment may come twice). */
  query(box: Box, visit: (i: number) => void): void {
    const s = this.size;
    const eps = 1e-6 * s;
    for (let cx = Math.floor((box[0] - eps) / s); cx <= Math.floor((box[2] + eps) / s); cx++) {
      for (let cy = Math.floor((box[1] - eps) / s); cy <= Math.floor((box[3] + eps) / s); cy++) {
        for (const i of this.cells.get(this.key(cx, cy)) ?? []) visit(i);
      }
    }
  }
}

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
  const segments: {
    line: Pt[];
    box: Box;
    handle?: GeomHandle;
    under?: [Node, Node, 'travel'][];
  }[] = [];
  for (const [, , key, data] of graph.edges()) {
    if (typeof key === 'string' && key.startsWith('segment')) {
      const line = data.geometry!;
      segments.push({ line, box: boxOf(line) });
    }
  }
  // Not upstream (speed, same result): upstream asks an STRtree for the segments near each travel
  // line; a grid of the cells each segment passes through does that job here.
  const grid = new SegmentGrid(segments.map((q) => q.line));
  const stamp = new Int32Array(segments.length).fill(-1);

  const boundary = geom.boundary(shape);
  const handles: GeomHandle[] = [boundary];
  try {
    const simplified = geom.simplify(boundary, 0.5 * PIXELS_PER_MM);
    handles.push(simplified);
    // TF:490: not high precision, just faster distance calculations
    const outline = geom.setPrecision(simplified, 0.000001);
    handles.push(outline);
    const outlineDistance = partwiseDistance(geom, outline, handles);

    edges.forEach((coords, e) => {
      const p1 = toNode(coords[0]!);
      const p2 = toNode(coords[coords.length - 1]!);
      const edge: [Node, Node, 'travel'] = [p1, p2, 'travel'];
      const ls = geom.lineString(coords);
      try {
        const box = boxOf(coords);
        // `graph.edgeData` order does not matter: the lists are only removed from later
        const crossed: number[] = [];
        grid.query(box, (i) => {
          if (stamp[i] === e) return;
          stamp[i] = e;
          crossed.push(i);
        });
        crossed.sort((a, b) => a - b);
        for (const i of crossed) {
          const seg = segments[i]!;
          // `crosses` needs the interiors to meet, so a pair whose boxes are apart cannot cross
          if (!boxesTouch(box, seg.box)) continue;
          const quick = segmentsCross(coords, seg.line);
          if (quick === false) continue;
          if (quick === undefined) {
            seg.handle ??= geom.lineString(seg.line);
            if (!geom.crosses(ls, seg.handle)) continue;
          }
          // the lookup is the same for every travel edge (only the lists change), so it is made once
          seg.under ??= graph.edgeData(
            toNode(seg.line[0]!),
            toNode(seg.line[seg.line.length - 1]!),
            'segment',
          ).underpathEdges!;
          seg.under.push(edge);
        }
        // TF:511-517: a bonus for edges far from the outline, so travel hugs the centre of the shape
        const weight = pointDistance(p1, p2) / (outlineDistance(ls, box) + 0.1);
        // upstream quirk: a repeated (u, v, 'travel') overwrites the earlier edge's data (F§5.7)
        travel.addEdge(p1, p2, 'travel', { weight });
      } finally {
        geom.dispose(ls);
      }
    });
  } finally {
    for (const s of segments) if (s.handle !== undefined) geom.dispose(s.handle);
    geom.dispose(...handles);
  }
}
