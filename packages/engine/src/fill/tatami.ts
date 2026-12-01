// Ported from Ink/Stitch v3.3.0 lib/stitches/tatami_fill.py (GPL-3)
//
// The tatami fill entry point (F§3): pull compensation, grating, fill and travel graphs, the
// stitch path, gap filling, and the stitches with underpathing travel between rows. Cited as TF
// below. px and radians throughout. Not ported: random stitch length (enable_random_stitch_length,
// random_sigma, random_seed).

import { InvalidPlanError } from '../errors';
import type { Geom, GeomHandle } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import type { Node } from '../graph/multigraph';
import { NoPathError, shortestPath } from '../graph/paths';
import { evenRunningStitch } from '../stitches/runningStitch';
import { ClampPolygon, clampPathToPolygon } from './clamp';
import { intersectRegionWithGrating } from './grating';
import {
  collapseSequentialOutlineEdges,
  fillGaps,
  findStitchPath,
  roundToMultipleOf2,
} from './path';
import { adjustShapeForPullCompensation } from './pullComp';
import { shapelyRotateBounds } from './pymath';
import { stitchRow } from './row';
import { smoothPath } from './smooth';
import {
  buildFillStitchGraph,
  fallback,
  graphMakeValid,
  ShapeOutlines,
  type FillGraph,
} from './stitchGraph';
import { buildTravelGraph, type TravelGraph } from './travelGraph';
import type { PathEdge } from './types';

/**
 * Not upstream (no input may hang): the most stitches a fill may plan. Checked against an estimate
 * before each grating and against the gap-filled path; above it `tatamiFill` throws
 * `InvalidPlanError('fill too large: …')`.
 */
export const FILL_STITCH_BUDGET = 2_000_000;

/**
 * Not upstream: the most work networkx's `eulerize` may do, estimated as one shortest path per
 * pair of odd nodes, each over every node and edge: `odd × (odd − 1) / 2 × (nodes + edges)`.
 */
export const EULERIZE_WORK_BUDGET = 2e9;

/** `tatami_fill`'s arguments (TF:74-93): px and radians; `pullCompPercent` is percent / 100. */
export interface TatamiArgs {
  angle: number;
  rowSpacing: number;
  /** null or 0: none (upstream's `end_row_spacing or row_spacing`). */
  endRowSpacing: number | null;
  maxStitchLength: number;
  runningStitchLength: number;
  runningStitchTolerance: number;
  staggers: number;
  skipLast: boolean;
  start?: Pt;
  end?: Pt;
  underpath: boolean;
  /** A non-negative integer; odd counts are rounded up to even (TF:128). */
  gapFillRows: number;
  pullCompPx: [number, number];
  /** Fractions: 0.1 is 10 %. */
  pullCompPercent: [number, number];
}

const toPt = (n: Node): Pt => ({ x: n[0], y: n[1] });

/**
 * TF:886-926 `travel`: running stitch from one point on an outline of the shape to another, along
 * the travel graph's shortest path (smoothed when underpathing, clamped to the shape). The first
 * stitch (the end of the previous row) is dropped unless `skipLast` and the edge is not an
 * outline edge. `shape` may be a `ClampPolygon` made once for many calls.
 */
export function travel(
  geom: Geom,
  shape: GeomHandle | ClampPolygon,
  travelGraph: TravelGraph,
  edge: PathEdge,
  runningStitchLength: number,
  tolerance: number,
  skipLast: boolean,
  underpath: boolean,
  clamp = true,
): Pt[] {
  const [start, end] = edge.nodes;
  let nodes: readonly Node[];
  try {
    nodes = shortestPath(travelGraph, start, end, 'weight');
  } catch (e) {
    if (!(e instanceof NoPathError)) throw e;
    // This may not look good, but it prevents the fill from failing (TF:893-895).
    nodes = [start, end];
  }

  let path: Pt[];
  // upstream quirk: `path != (start, end)` compares a list with a tuple, so it is always true and
  // smoothing always runs when underpathing (TF:897, F§5.1).
  if (underpath) {
    path = smoothPath(nodes.map(toPt), 2);
  } else {
    path = nodes.map(toPt);
  }
  if (path.length > 1 && clamp) {
    path = clampPathToPolygon(geom, path, shape);
  } else if (path.length === 0) {
    // This may happen on very small shapes (TF:904-907).
    return [];
  }

  const stitches = evenRunningStitch(path, [runningStitchLength], tolerance);

  // The first stitch is the end of a row: keep it only when skip_last left that row without its
  // last stitch and this is real travel, which may cut a corner (TF:915-926).
  if (skipLast && !edge.isOutline()) return stitches;
  return stitches.slice(1);
}

/**
 * TF:930-953 `path_to_stitches`: the stitches of a stitch path. Segments become staggered rows
 * (and give up the travel edges that cross them, so later travel does not run under finished
 * rows); every other edge becomes travel. Mutates `travelGraph`.
 */
export function pathToStitches(
  geom: Geom,
  shape: GeomHandle,
  path: readonly PathEdge[],
  travelGraph: TravelGraph,
  graph: FillGraph,
  angle: number,
  rowSpacing: number,
  maxStitchLength: number,
  runningStitchLength: number,
  tolerance: number,
  staggers: number,
  skipLast: boolean,
  underpath: boolean,
): Pt[] {
  const collapsed = collapseSequentialOutlineEdges(path, graph);
  const stitches: Pt[] = [];
  // Not upstream: `path[0]` raises IndexError on an empty path. find_stitch_path never returns one.
  if (collapsed.length === 0) return stitches;

  // If the very first stitch is travel, travel() omits it, so add it here.
  if (!collapsed[0]!.isSegment()) stitches.push(toPt(collapsed[0]!.nodes[0]));

  // Not upstream: the polygon side of clamp_path_to_polygon is worked out once, not per travel.
  const clampTarget = new ClampPolygon(geom, shape);
  try {
    for (const edge of collapsed) {
      if (edge.isSegment()) {
        const [u, v] = edge.nodes;
        stitchRow(
          stitches,
          toPt(u),
          toPt(v),
          angle,
          rowSpacing,
          maxStitchLength,
          staggers,
          skipLast,
        );
        // gap fill segments are not in the graph; only the exact key `segment` is looked up (TF:946)
        if (graph.hasEdge(u, v, 'segment')) {
          travelGraph.removeEdgesFrom(graph.edgeData(u, v, 'segment').underpathEdges ?? []);
        }
      } else {
        for (const s of travel(
          geom,
          clampTarget,
          travelGraph,
          edge,
          runningStitchLength,
          tolerance,
          skipLast,
          underpath,
        )) {
          stitches.push(s);
        }
      }
    }
  } finally {
    clampTarget.dispose();
  }
  return stitches;
}

const finite = (v: number): boolean => Number.isFinite(v);

function checkArgs(a: TatamiArgs): void {
  const bad = (what: string, v: unknown): never => {
    throw new InvalidPlanError(`tatamiFill: ${what} is invalid: ${String(v)}`);
  };
  if (!finite(a.angle)) bad('angle', a.angle);
  if (!(a.rowSpacing > 0) || !finite(a.rowSpacing)) bad('row spacing', a.rowSpacing);
  if (a.endRowSpacing !== null && (!(a.endRowSpacing >= 0) || !finite(a.endRowSpacing)))
    bad('end row spacing', a.endRowSpacing);
  if (!(a.maxStitchLength > 0) || !finite(a.maxStitchLength))
    bad('max stitch length', a.maxStitchLength);
  if (!(a.runningStitchLength > 0) || !finite(a.runningStitchLength))
    bad('running stitch length', a.runningStitchLength);
  if (!(a.runningStitchTolerance > 0) || !finite(a.runningStitchTolerance))
    bad('running stitch tolerance', a.runningStitchTolerance);
  if (!finite(a.staggers)) bad('staggers', a.staggers);
  // Ruling R13: upstream takes any number and loops `gap_fill_rows` times per gap.
  if (!Number.isInteger(a.gapFillRows) || a.gapFillRows < 0) bad('gap fill rows', a.gapFillRows);
  for (const p of [a.start, a.end]) {
    if (p !== undefined && !(finite(p.x) && finite(p.y)))
      bad('start or end point', `${p.x},${p.y}`);
  }
  for (const v of [...a.pullCompPx, ...a.pullCompPercent]) {
    if (!finite(v)) bad('pull compensation', v);
  }
}

/** `min(row_spacing, end_row_spacing or row_spacing)` (TF:97). */
const minSpacing = (a: TatamiArgs): number =>
  Math.min(a.rowSpacing, a.endRowSpacing || a.rowSpacing);

/**
 * Not upstream (no input may hang): before a grating, estimate the stitches it will make (the
 * area over one stitch's cell, plus the two stitches at the ends of every row) and throw above
 * `FILL_STITCH_BUDGET`. The row count is the shape's height across the rows over the smallest
 * spacing, measured as the grating measures it.
 */
function checkStitchBudget(geom: Geom, shape: GeomHandle, a: TatamiArgs): void {
  const spacing = minSpacing(a);
  const [, miny, , maxy] = shapelyRotateBounds(geom.rings(shape), a.angle);
  const rows = (maxy - miny) / spacing;
  const estimate = geom.area(shape) / (spacing * a.maxStitchLength) + rows * 2;
  if (estimate > FILL_STITCH_BUDGET) {
    throw new InvalidPlanError(
      `fill too large: about ${Math.round(estimate)} stitches (the limit is ${FILL_STITCH_BUDGET})`,
    );
  }
}

/**
 * Not upstream (no input may hang): throw `InvalidPlanError('fill too large: …')` when
 * eulerizing `graph` would cost more than `EULERIZE_WORK_BUDGET`. `tatamiFill` calls it just
 * before `graphMakeValid`, so stitchGraph.ts and euler.ts stay literal ports.
 */
export function checkEulerizeBudget(graph: FillGraph): void {
  let odd = 0;
  for (const n of graph.nodes()) if (graph.degree(n) % 2 === 1) odd++;
  const work = ((odd * (odd - 1)) / 2) * (graph.numberOfNodes() + graph.numberOfEdges());
  if (work > EULERIZE_WORK_BUDGET) {
    throw new InvalidPlanError(
      `fill too large: ${odd} odd nodes to pair up (work ${work.toExponential(2)}, the limit is ${EULERIZE_WORK_BUDGET.toExponential(0)})`,
    );
  }
}

/**
 * TF:74-125 `tatami_fill`: the stitches of one polygon (px). The caller keeps ownership of
 * `shape`. Returns `[]` for an empty shape (Ruling R15); a shape the grating misses, or whose fill
 * graph has no edges, gets the fallback running stitch around its outline.
 */
export function tatamiFill(geom: Geom, shape: GeomHandle, args: TatamiArgs): Pt[] {
  checkArgs(args);
  // Ruling R15: nothing to stitch (upstream's fallback raises IndexError on an empty boundary).
  if (geom.isEmpty(shape)) return [];

  let adjusted: GeomHandle | undefined;
  let outlines: ShapeOutlines | undefined;
  try {
    let work = shape;
    const hasPullCompensation =
      args.pullCompPx.some((v) => v !== 0) || args.pullCompPercent.some((v) => v !== 0);
    if (hasPullCompensation) {
      // pull compensation runs a grating of its own (TF:136-140)
      checkStitchBudget(geom, shape, args);
      adjusted = adjustShapeForPullCompensation(
        geom,
        shape,
        args.angle,
        minSpacing(args),
        args.pullCompPx,
        args.pullCompPercent,
      );
      work = adjusted;
    }

    outlines = new ShapeOutlines(geom, work);
    if (outlines.lines.length === 0) return []; // Ruling R15: an empty boundary

    checkStitchBudget(geom, work, args);
    const rows = intersectRegionWithGrating(
      geom,
      work,
      args.angle,
      args.rowSpacing,
      args.endRowSpacing,
    );
    if (rows.length === 0) {
      // Small shapes may not intersect with the grating at all.
      return fallback(geom, outlines, args.runningStitchLength, args.runningStitchTolerance);
    }
    const segments = rows.flat();
    const fillStitchGraph = buildFillStitchGraph(geom, outlines, segments, args.start, args.end);

    // networkx.is_empty: no edges (Ruling R15). The graph may be empty if the shape is so small
    // that it fits between the rows of stitching.
    if (fillStitchGraph.isEmpty()) {
      return fallback(geom, outlines, args.runningStitchLength, args.runningStitchTolerance);
    }

    checkEulerizeBudget(fillStitchGraph);
    graphMakeValid(fillStitchGraph);

    const travelGraph = buildTravelGraph(
      geom,
      fillStitchGraph,
      work,
      outlines,
      args.angle,
      args.underpath,
    );
    // `if not travel_graph`: no nodes
    if (travelGraph.numberOfNodes() === 0) {
      return fallback(geom, outlines, args.runningStitchLength, args.runningStitchTolerance);
    }

    let path: PathEdge[];
    try {
      path = findStitchPath(fillStitchGraph, travelGraph, args.start, args.end, args.underpath);
    } catch (e) {
      // Ruling R14: upstream crashes when the no-underpath branch finds no route between start
      // and end; take the outline run instead.
      if (!(e instanceof NoPathError)) throw e;
      return fallback(geom, outlines, args.runningStitchLength, args.runningStitchTolerance);
    }

    const gapRows = roundToMultipleOf2(args.gapFillRows);
    // Ruling R13: fill_gap adds two segments per gap row, at most one gap per path edge.
    if (path.length * gapRows > FILL_STITCH_BUDGET) {
      throw new InvalidPlanError(
        `fill too large: ${gapRows} gap fill rows over a path of ${path.length} edges (the limit is ${FILL_STITCH_BUDGET})`,
      );
    }
    path = fillGaps(path, gapRows);

    return pathToStitches(
      geom,
      work,
      path,
      travelGraph,
      fillStitchGraph,
      args.angle,
      args.rowSpacing,
      args.maxStitchLength,
      args.runningStitchLength,
      args.runningStitchTolerance,
      args.staggers,
      args.skipLast,
      args.underpath,
    );
  } finally {
    outlines?.dispose();
    if (adjusted !== undefined) geom.dispose(adjusted);
  }
}
