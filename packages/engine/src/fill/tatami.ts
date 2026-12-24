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
import { memoFillPrep, type FillPassMemo } from './prepMemo';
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
import { FILL_STITCH_BUDGET, PIXELS_PER_MM, type PathEdge } from './types';

export { FILL_STITCH_BUDGET } from './types';

/**
 * Not upstream: the most work networkx's `eulerize` may do, estimated as one shortest path per
 * pair of odd nodes, each over every node and edge: `odd × (odd − 1) / 2 × (nodes + edges)`.
 * Measured (ruling R17) at 7.8e6 to 1.2e7 units a second in Node on the reference machine, so the
 * limit is about 25 to 40 s of eulerizing; the weight matching after the paths is under
 * 1 % of it near the limit.
 */
export const EULERIZE_WORK_BUDGET = 3e8;

/**
 * Not upstream: `FILL_WORK_BUDGET` units per unit of eulerize work (the slowest measured rate,
 * 7.8e6 a second). Eulerizing and the rest of the fill add up, so their sum is held to
 * `FILL_WORK_BUDGET` too.
 */
export const FILL_WORK_PER_EULERIZE_UNIT = 0.13;

/**
 * Not upstream (no input may hang): the most work a fill may cost, in units of about a
 * microsecond in Node on the reference machine (AGENTS.md has the measurements). Estimated by
 * `fillWorkEstimate` before each grating; above it `tatamiFill` throws
 * `InvalidPlanError('fill too large: …')`.
 */
export const FILL_WORK_BUDGET = 40_000_000;

/**
 * Work units per grating row per shape vertex, and per shape ring: each GEOS intersection walks
 * every vertex of every ring, with a cost per ring on top. Issue #37 round 1: before it a single
 * 1.8 a vertex, priced on square holes (5 vertices a ring), refused pull-compensated fills of
 * ~100 000 vertices on one ring, which take ~0.2 µs a row per vertex. 0.2 × 5 + 8 keeps a square
 * hole at its 9 (AGENTS.md has the measurements).
 */
const WORK_PER_ROW_VERTEX = 0.2;
const WORK_PER_ROW_RING = 8;
/**
 * Issue #41: the fill's per-vertex work outside the gratings (its outlines, travel graph and
 * clamps), as rows: each vertex costs at least this many rows' worth (15 units). Measured
 * 2026-12-19 on grids of many-vertex round holes in a 100 mm square: about 10-11 µs a vertex
 * (409 600 vertices 4.1 s, 921 600 10-13 s, 1 638 400 18.5 s). Every shape taller than about
 * 12 mm has more grating rows than this, so a single ring is priced as before.
 */
const MIN_ROWS_PER_VERTEX = 75;
/**
 * Work units per run of the fill grating per shape vertex (issue #37 round 1): each run is joined
 * to the next by a travel whose clamp takes a GEOS difference with the whole boundary. A ring's
 * cost per row already holds this for holes (a few vertices each), so the estimate takes the
 * larger of the two; a pull-compensated comb, many runs a row over one ring of 250 000
 * vertices, is priced by its runs.
 */
const WORK_PER_RUN_VERTEX = 0.03;
/** Work units per mm of row, when underpathing (each crossing of a travel edge is listed). */
const WORK_PER_ROW_MM = 1.4;
/** Work units per mm² of shape, when underpathing (the travel grid, its graph and its routing). */
const WORK_PER_MM2 = 25;
/**
 * Work units per boundary travel node, when the travel graph is the outline alone (no underpath,
 * or no travel gratings): `add_boundary_travel_nodes` (TF:312-333) puts a node at every outline
 * vertex and every whole px along it and projects each onto its outline, and the travel graph and
 * its routing grow with those nodes. Final review C2 priced it as a walk over the outline's
 * vertices per node (0.042 × nodes × vertices); issue #37 round 1 made the projection a tree
 * search, so the cost is close to linear. Issue #41 (measured 2026-12-19, underpath off less
 * underpath on, same shape): 29-45 µs a node (round holes in a 100 mm square, 0.2-0.4 M
 * vertices, 26-33 µs; a 100 mm circle of 50 000 to 800 000 vertices 29-45 µs), so 60 a node puts
 * the inputs near the budget at 1.5-2.5 times their run time, as the rest of the estimate.
 */
const WORK_PER_BOUNDARY_NODE = 60;

/**
 * Work units per run of the pull compensation grating (#33): `adjustShapeForPullCompensation`
 * buffers every run and unions the lot, so it grows with the runs, which the estimate before it
 * counts as one a row. Measured 2026-12-24 on combs of 50 to 800 teeth (9 600 to 314 000 runs,
 * 0.25 mm rows, 0.3 mm compensation): 121-129 µs a run, linear (an 800-tooth 200 mm comb took 40 s
 * where the estimate before it said 0.8e6). 200 a run, as the rest of the estimate, puts the
 * budget at about 200 000 runs, about 25 s.
 */
const WORK_PER_PULL_COMP_RUN = 200;

/**
 * Not upstream: `vertices + perimeter in px`, an upper bound on the boundary travel nodes (every
 * vertex and every whole px of outline).
 */
function boundaryTravelNodes(rings: Pt[][]): number {
  let vertices = 0;
  let perimeter = 0;
  for (const ring of rings) {
    vertices += ring.length;
    for (let i = 1; i < ring.length; i++) {
      perimeter += Math.hypot(ring[i]!.x - ring[i - 1]!.x, ring[i]!.y - ring[i - 1]!.y);
    }
  }
  return vertices + perimeter;
}

/** The work of building the outline-only travel graph of `shape` (see `fillWorkEstimate`). */
export function outlineTravelWork(geom: Geom, shape: GeomHandle): number {
  return WORK_PER_BOUNDARY_NODE * boundaryTravelNodes(geom.rings(shape));
}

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
 * outline edge. `shape` may be a `ClampPolygon` made once for many calls. `clampMemo`, when given,
 * holds clamped paths of this shape by their points (#112: a fill's check and its pass in context
 * share much of their travel); it only grows, up to `CLAMP_MEMO_SIZE`.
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
  clampMemo?: Map<string, Pt[]>,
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
    const from = path[0]!;
    path = clampedPath(geom, path, shape, clampMemo);
    // Not upstream (Task 9 I2): a path wholly outside the shape comes back from
    // clamp_fully_external_path as the border piece ending at the start (CP:89 adjusts it to end
    // near `start`). Upstream never stitches it (its LineString fails in even_running_stitch; see
    // AGENTS.md), but we carry on, and stitched that way it jumps from the row end to the far end
    // and back (fredoka `5` at 60 mm: 42 mm stitches). Run it from the start to the end.
    const first = path[0]!;
    const last = path[path.length - 1]!;
    if (
      Math.hypot(last.x - from.x, last.y - from.y) < Math.hypot(first.x - from.x, first.y - from.y)
    ) {
      path = [...path].reverse();
    }
  } else if (path.length === 0) {
    // This may happen on very small shapes (TF:904-907).
    return [];
  }

  // Not upstream (no input may hang; final review I3): a long travel at a tiny running stitch
  // length would make more stitches than a fill may have; refuse before making them.
  let length = 0;
  for (let i = 1; i < path.length; i++) {
    length += Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.y - path[i - 1]!.y);
  }
  if (length / runningStitchLength > FILL_STITCH_BUDGET) {
    throw new InvalidPlanError(
      `fill too large: about ${Math.round(length / runningStitchLength)} travel stitches (the limit is ${FILL_STITCH_BUDGET})`,
    );
  }
  const stitches = evenRunningStitch(path, [runningStitchLength], tolerance);

  // The first stitch is the end of a row: keep it only when skip_last left that row without its
  // last stitch and this is real travel, which may cut a corner (TF:915-926).
  if (skipLast && !edge.isOutline()) return stitches;
  return stitches.slice(1);
}

/** The most clamped paths one shape's clamp memo holds (`travel`). */
export const CLAMP_MEMO_SIZE = 4096;

/** `clampPathToPolygon(geom, path, shape)`, from `memo` when it has the same points (copies). */
function clampedPath(
  geom: Geom,
  path: Pt[],
  shape: GeomHandle | ClampPolygon,
  memo: Map<string, Pt[]> | undefined,
): Pt[] {
  if (memo === undefined) return clampPathToPolygon(geom, path, shape);
  const key = path.map((q) => `${q.x},${q.y}`).join(' ');
  let out = memo.get(key);
  if (out === undefined) {
    out = clampPathToPolygon(geom, path, shape);
    if (memo.size < CLAMP_MEMO_SIZE) memo.set(key, out);
  }
  return out.map((q) => ({ x: q.x, y: q.y }));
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
  // Not upstream (no input may hang; final review I3): the estimates before the grating do not
  // see gap fill rows or travel, so the stitches themselves are held to FILL_STITCH_BUDGET.
  const checkCount = (): void => {
    if (stitches.length > FILL_STITCH_BUDGET) {
      throw new InvalidPlanError(
        `fill too large: over ${FILL_STITCH_BUDGET} stitches (the limit is ${FILL_STITCH_BUDGET})`,
      );
    }
  };
  // Not upstream: `path[0]` raises IndexError on an empty path. find_stitch_path never returns one.
  if (collapsed.length === 0) return stitches;

  // If the very first stitch is travel, travel() omits it, so add it here.
  if (!collapsed[0]!.isSegment()) stitches.push(toPt(collapsed[0]!.nodes[0]));

  // Not upstream: the polygon side of clamp_path_to_polygon is worked out once, not per travel.
  const clampTarget = new ClampPolygon(geom, shape);
  // #112: the clamped travel of this shape, shared with every pass over it
  const clampMemo = memoFillPrep(geom, shape, 'clamp', () => new Map<string, Pt[]>());
  const removed = new Set<object>();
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
        checkCount();
        // gap fill segments are not in the graph; only the exact key `segment` is looked up (TF:946)
        if (graph.hasEdge(u, v, 'segment')) {
          // Not upstream (speed, same result): a travel edge sits in the list of every segment it
          // crosses, and once removed it stays removed (travel is never added back), so each edge
          // object is looked up once rather than once per segment.
          const fresh = (graph.edgeData(u, v, 'segment').underpathEdges ?? []).filter(
            (e) => !removed.has(e),
          );
          for (const e of fresh) removed.add(e);
          travelGraph.removeEdgesFrom(fresh);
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
          true,
          clampMemo,
        )) {
          stitches.push(s);
        }
        checkCount();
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

/** The rows a grating at `angle` and `spacing` crosses `shape` in, measured as the grating measures it. */
function gratingRows(rings: Pt[][], angle: number, spacing: number): number {
  const [, miny, , maxy] = shapelyRotateBounds(rings, angle);
  return (maxy - miny) / spacing;
}

/**
 * Not upstream (issue #41): the rows of a grating at `angle` and `spacing` and, summed over the
 * rings, each ring's vertices times the rows that cross it (its own height in rows plus one, at
 * most the whole shape's rows). A row's GEOS intersection skips a ring whose envelope it misses
 * (the per-ring cost is `WORK_PER_ROW_RING`), so a ring's vertices cost only on the rows that
 * cross it. One ring, or a shell with small holes, is crossed by every row, as before #41.
 */
function crossedRows(
  rings: Pt[][],
  angle: number,
  spacing: number,
): { rows: number; vertexRows: number } {
  const rows = gratingRows(rings, angle, spacing);
  let vertexRows = 0;
  for (const ring of rings) {
    if (ring.length === 0) continue;
    vertexRows += ring.length * Math.min(rows, gratingRows([ring], angle, spacing) + 1);
  }
  return { rows, vertexRows };
}

/**
 * Not upstream (no input may hang): the stitches a fill of `shape` is estimated to make, checked
 * against `FILL_STITCH_BUDGET`: the area over one stitch's cell plus the two stitches at the ends
 * of every run. Before the grating
 * the runs are counted as rows (the shape's height across the rows over the smallest spacing);
 * after it, `runs` is the grating's actual run count, which holes make larger.
 */
export function fillStitchEstimate(
  geom: Geom,
  shape: GeomHandle,
  a: TatamiArgs,
  runs?: number,
): number {
  const spacing = minSpacing(a);
  const ends = runs ?? gratingRows(geom.rings(shape), a.angle, spacing);
  return geom.area(shape) / (spacing * a.maxStitchLength) + ends * 2;
}

/** Throws above `FILL_STITCH_BUDGET` (see `fillStitchEstimate`). */
function checkStitchBudget(geom: Geom, shape: GeomHandle, a: TatamiArgs, runs?: number): void {
  const estimate = fillStitchEstimate(geom, shape, a, runs);
  if (estimate > FILL_STITCH_BUDGET) {
    throw new InvalidPlanError(
      `fill too large: about ${Math.round(estimate)} stitches (the limit is ${FILL_STITCH_BUDGET})`,
    );
  }
}

/**
 * Not upstream: the work units (see `FILL_WORK_BUDGET`) a fill of `shape` is estimated to cost,
 * for the parts that grow faster than its stitches: grating rows (the fill's and, when
 * underpathing, the three travel gratings') times the vertices of the rings each row crosses
 * (`crossedRows`), plus the larger of those rows times its rings and the fill grating's runs times
 * the vertices a fill row crosses on average (`runs`, once the grating has made them; one a row
 * before); when underpathing the travel grid over the shape's area and the crossings of the rows
 * with it; and without underpath the outline travel graph (`outlineTravelWork`; `tatamiFill` adds
 * it later when underpathing finds no travel gratings). For one ring, or a shell with holes no row
 * misses, every row crosses every vertex, as before issue #41; a dense grid of many-vertex holes
 * pays only for the holes each row crosses.
 */
export function fillWorkEstimate(
  geom: Geom,
  shape: GeomHandle,
  a: TatamiArgs,
  runs?: number,
): number {
  const rings = geom.rings(shape);
  const vertices = rings.reduce((n, r) => n + r.length, 0);
  const spacing = minSpacing(a);
  const area = geom.area(shape);
  const fill = crossedRows(rings, a.angle, spacing);
  let rows = fill.rows;
  let vertexRows = fill.vertexRows;
  const fillRuns = runs ?? rows;
  let work = 0;
  if (a.underpath) {
    // TF:556-559 and buildTravelEdges: the travel gratings' angles and spacings
    const scale = area < 10000 ? 0.5 : 1.0;
    for (const [angle, step] of [
      [a.angle + Math.PI / 4, scale * 2 * PIXELS_PER_MM],
      [a.angle - Math.PI / 4, scale * 2 * PIXELS_PER_MM],
      [a.angle - Math.PI / 2, scale * Math.SQRT2 * PIXELS_PER_MM],
    ] as const) {
      const travel = crossedRows(rings, angle, step);
      rows += travel.rows;
      vertexRows += travel.vertexRows;
    }
    const mm2 = area / (PIXELS_PER_MM * PIXELS_PER_MM);
    work += WORK_PER_MM2 * mm2 + WORK_PER_ROW_MM * (mm2 / (spacing / PIXELS_PER_MM));
  } else {
    work += WORK_PER_BOUNDARY_NODE * boundaryTravelNodes(rings);
  }
  // a run's travel clamps against the rings near its row: the vertices a fill row crosses
  const runVertices = fill.rows > 0 ? fill.vertexRows / fill.rows : vertices;
  const ringPart = WORK_PER_ROW_RING * rows * rings.length;
  const runPart = WORK_PER_RUN_VERTEX * fillRuns * runVertices;
  const vertexPart = WORK_PER_ROW_VERTEX * Math.max(vertexRows, MIN_ROWS_PER_VERTEX * vertices);
  return work + vertexPart + Math.max(ringPart, runPart);
}

/**
 * Throws above `FILL_WORK_BUDGET`; returns the estimate (`runs` as in `fillWorkEstimate`) plus
 * `base`, the pass's work before it (its pull compensation's, #33).
 */
function checkWorkBudget(
  geom: Geom,
  shape: GeomHandle,
  a: TatamiArgs,
  runs?: number,
  base = 0,
): number {
  const work = base + fillWorkEstimate(geom, shape, a, runs);
  if (work > FILL_WORK_BUDGET) {
    throw new InvalidPlanError(
      `fill too large: work ${work.toExponential(2)} (the limit is ${FILL_WORK_BUDGET.toExponential(0)})`,
    );
  }
  return work;
}

/**
 * Not upstream (no input may hang): throw `InvalidPlanError('fill too large: …')` when
 * eulerizing `graph` would cost more than `EULERIZE_WORK_BUDGET`, or when it would take the rest
 * of the fill's work (`fillWork`, from `fillWorkEstimate`) over `FILL_WORK_BUDGET`. `tatamiFill`
 * calls it just before `graphMakeValid`, so stitchGraph.ts and euler.ts stay literal ports.
 * `fillWork` is required (#33: a default of 0 let a caller skip the combined check by leaving it
 * out); pass 0 only to check the eulerizing alone.
 * Returns the work so far, eulerizing included.
 */
export function checkEulerizeBudget(graph: FillGraph, fillWork: number): number {
  let odd = 0;
  for (const n of graph.nodes()) if (graph.degree(n) % 2 === 1) odd++;
  const work = ((odd * (odd - 1)) / 2) * (graph.numberOfNodes() + graph.numberOfEdges());
  if (work > EULERIZE_WORK_BUDGET) {
    throw new InvalidPlanError(
      `fill too large: ${odd} odd nodes to pair up (work ${work.toExponential(2)}, the limit is ${EULERIZE_WORK_BUDGET.toExponential(0)})`,
    );
  }
  const total = fillWork + work * FILL_WORK_PER_EULERIZE_UNIT;
  if (total > FILL_WORK_BUDGET) {
    throw new InvalidPlanError(
      `fill too large: ${odd} odd nodes to pair up on top of the rest of the fill (work ${total.toExponential(2)}, the limit is ${FILL_WORK_BUDGET.toExponential(0)})`,
    );
  }
  return total;
}

/**
 * Not upstream (no input may hang; issue #37): the work of a whole fill element, held to
 * `FILL_WORK_BUDGET` across all its tatami passes. `stitchFill` opens it with every pass's
 * estimate (`tatamiEstimates`, after pull compensation) and throws if that is over the budget;
 * `tatamiFill` charges it with what only a pass's run finds out (its eulerizing, and the outline
 * travel when underpathing finds no travel gratings) and throws once the total crosses the budget.
 */
export class FillWorkLedger {
  constructor(
    /** The element's work so far, in `FILL_WORK_BUDGET` units. */
    public work: number,
    /** The element's tatami passes (for the message). */
    readonly passes: number,
    /**
     * Not upstream (#97, #148): called, without waiting, between the steps of each pass, so a
     * watcher can tell one long fill from a hung planner. It must not throw.
     */
    private readonly heartbeat?: () => void,
  ) {}

  /** Calls the heartbeat, if any. */
  beat(): void {
    this.heartbeat?.();
  }

  /** Adds `work` units for `what`; throws `fill too large:` when the total passes the budget. */
  charge(work: number, what: string): void {
    this.work += work;
    if (this.work > FILL_WORK_BUDGET) {
      throw new InvalidPlanError(
        `fill too large: work ${this.work.toExponential(2)} over ${this.passes} pass${this.passes === 1 ? '' : 'es'}, ${what} included (the limit is ${FILL_WORK_BUDGET.toExponential(0)})`,
      );
    }
  }
}

const hasPullCompensation = (a: TatamiArgs): boolean =>
  a.pullCompPx.some((v) => v !== 0) || a.pullCompPercent.some((v) => v !== 0);

/**
 * Not upstream (issue #41): each pass's shape after pull compensation, kept for one fill element.
 * `stitchFill` estimates every pass before it stitches any (`tatamiEstimates`), and both need the
 * compensated shape, which runs a grating of its own; with the cache it is made once. Keyed by the
 * shape's coordinates and the arguments pull compensation reads, so a pass's polygon made again
 * (same coordinates) finds it. The cache owns its shapes: `dispose` frees them.
 */
export class PullCompCache {
  private readonly shapes = new Map<string, Compensated>();
  constructor(private readonly geom: Geom) {}

  /** `shape` after pull compensation with `args` (owned by the cache). */
  get(shape: GeomHandle, args: TatamiArgs): GeomHandle {
    return this.entry(shape, args).shape;
  }

  /** `shape` after pull compensation with `args` (owned by the cache) and its work (#33). */
  entry(shape: GeomHandle, args: TatamiArgs): Compensated {
    const spacing = minSpacing(args);
    const key = [
      args.angle,
      spacing,
      ...args.pullCompPx,
      ...args.pullCompPercent,
      ringsKey(this.geom.rings(shape)),
    ].join(' ');
    let adjusted = this.shapes.get(key);
    if (adjusted === undefined) {
      adjusted = compensate(this.geom, shape, args);
      this.shapes.set(key, adjusted);
    }
    return adjusted;
  }

  dispose(): void {
    this.geom.dispose(...[...this.shapes.values()].map((c) => c.shape));
    this.shapes.clear();
  }
}

/** A shape after pull compensation (the owner disposes it) and the work it took (#33). */
interface Compensated {
  shape: GeomHandle;
  work: number;
}

/**
 * `adjustShapeForPullCompensation` of `shape` with `args`, held to the budgets with the runs its
 * grating actually made (#33: the checks before it count one a row, and a comb or a field of
 * holes makes many): the stitch estimate with those runs, and the buffering and union at
 * `WORK_PER_PULL_COMP_RUN` a run, before any run is buffered. Returns that work with the shape, so
 * the pass and the element count it.
 */
function compensate(geom: Geom, shape: GeomHandle, args: TatamiArgs): Compensated {
  let work = 0;
  const adjusted = adjustShapeForPullCompensation(
    geom,
    shape,
    args.angle,
    minSpacing(args),
    args.pullCompPx,
    args.pullCompPercent,
    (runs) => {
      checkStitchBudget(geom, shape, args, runs);
      work = WORK_PER_PULL_COMP_RUN * runs;
      if (work > FILL_WORK_BUDGET) {
        throw new InvalidPlanError(
          `fill too large: work ${work.toExponential(2)} for pull compensation's ${runs} runs (the limit is ${FILL_WORK_BUDGET.toExponential(0)})`,
        );
      }
    },
  );
  return { shape: adjusted, work };
}

const keyBits = new Float64Array(1);
const keyWords = new Uint32Array(keyBits.buffer);

/** Two 32-bit FNV-1a hashes of every coordinate's bits and the ring lengths, as hex. */
function ringsKey(rings: Pt[][]): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ rings.length;
  const mix = (w: number): void => {
    h1 = Math.imul(h1 ^ w, 0x01000193);
    h2 = Math.imul(h2 ^ w, 0x5bd1e995) ^ (h2 >>> 15);
  };
  for (const ring of rings) {
    mix(ring.length);
    for (const q of ring) {
      for (const v of [q.x, q.y]) {
        keyBits[0] = v;
        mix(keyWords[0]!);
        mix(keyWords[1]!);
      }
    }
  }
  return `${rings.length}:${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}`;
}

/**
 * Not upstream (issue #37): `fillStitchEstimate` and `fillWorkEstimate` of the shape `tatamiFill`
 * grates, which is `shape` after pull compensation when `args` has any (pull compensation can
 * multiply its vertices a hundredfold). Runs pull compensation, after the checks `tatamiFill`
 * makes before it, and disposes of its result, or keeps it in `pullComp` for `tatamiFill`
 * (issue #41); an empty shape costs nothing.
 */
export function tatamiEstimates(
  geom: Geom,
  shape: GeomHandle,
  args: TatamiArgs,
  pullComp?: PullCompCache,
): { stitches: number; work: number } {
  if (geom.isEmpty(shape)) return { stitches: 0, work: 0 };
  const estimate = (s: GeomHandle): { stitches: number; work: number } => ({
    stitches: fillStitchEstimate(geom, s, args),
    work: fillWorkEstimate(geom, s, args),
  });
  if (!hasPullCompensation(args)) return estimate(shape);
  checkStitchBudget(geom, shape, args);
  checkWorkBudget(geom, shape, args);
  // #33: the compensation's own work, from its real run count, is the pass's too
  const withPullComp = (c: Compensated): { stitches: number; work: number } => {
    const e = estimate(c.shape);
    return { stitches: e.stitches, work: e.work + c.work };
  };
  if (pullComp) return withPullComp(pullComp.entry(shape, args));
  const adjusted = compensate(geom, shape, args);
  try {
    return withPullComp(adjusted);
  } finally {
    geom.dispose(adjusted.shape);
  }
}

/** What a pass charges a ledger with (`FillWorkLedger.charge`), and its heartbeat (`beat`). */
type Charger = Pick<FillWorkLedger, 'charge' | 'beat'>;

/** A pass kept in a `FillPassMemo`: its stitches and, in order, what it charged its ledger. */
interface KeptPass {
  stitches: Pt[];
  charges: [number, string][];
}

/** Every argument a pass reads, as text (numbers in JS's round-trip form, so exact). */
function passKey(a: TatamiArgs): string {
  const pt = (q: Pt | undefined): string => (q === undefined ? '-' : `${q.x},${q.y}`);
  return [
    'pass',
    a.angle,
    a.rowSpacing,
    a.endRowSpacing,
    a.maxStitchLength,
    a.runningStitchLength,
    a.runningStitchTolerance,
    a.staggers,
    a.skipLast,
    a.underpath,
    a.gapFillRows,
    ...a.pullCompPx,
    ...a.pullCompPercent,
    pt(a.start),
    pt(a.end),
  ].join(' ');
}

/**
 * TF:74-125 `tatami_fill`: the stitches of one polygon (px). The caller keeps ownership of
 * `shape`. Returns `[]` for an empty shape (Ruling R15); a shape the grating misses, or whose fill
 * graph has no edges, gets the fallback running stitch around its outline. `ledger`, when given,
 * is the fill element's (see `FillWorkLedger`), and `pullComp` its compensated shapes, which
 * `tatamiEstimates` may have made already (see `PullCompCache`).
 *
 * Not upstream (#112): with `passes`, a pass over the same shape with the same arguments, start
 * and end included (a replan stitches every element again, and most keep their context), is handed
 * back from it with its charges made again on `ledger` in the same order, so it throws where the
 * pass would; a pass that throws is not kept. The stitches are copies, the same numbers.
 */
export function tatamiFill(
  geom: Geom,
  shape: GeomHandle,
  args: TatamiArgs,
  ledger?: FillWorkLedger,
  pullComp?: PullCompCache,
  passes?: FillPassMemo,
): Pt[] {
  checkArgs(args);
  // Ruling R15: nothing to stitch (upstream's fallback raises IndexError on an empty boundary).
  if (geom.isEmpty(shape)) return [];
  if (passes === undefined) return tatamiPass(geom, shape, args, ledger, pullComp);
  let fresh = false;
  const kept = passes.get(geom, shape, passKey(args), (): KeptPass => {
    fresh = true;
    const charges: [number, string][] = [];
    const recorder: Charger = {
      charge(work, what) {
        charges.push([work, what]);
        ledger?.charge(work, what);
      },
      beat() {
        ledger?.beat();
      },
    };
    return { stitches: tatamiPass(geom, shape, args, recorder, pullComp), charges };
  });
  if (!fresh && ledger) for (const [work, what] of kept.charges) ledger.charge(work, what);
  return kept.stitches.map((q) => ({ x: q.x, y: q.y }));
}

/** `tatamiFill`'s pass itself, unkept. */
function tatamiPass(
  geom: Geom,
  shape: GeomHandle,
  args: TatamiArgs,
  ledger: Charger | undefined,
  pullComp?: PullCompCache,
): Pt[] {
  let adjusted: GeomHandle | undefined;
  let outlines: ShapeOutlines | undefined;
  try {
    ledger?.beat();
    let work = shape;
    // #33: the pull compensation's work, counted in this pass's checks below
    let pullCompWork = 0;
    if (hasPullCompensation(args)) {
      // pull compensation runs a grating of its own (TF:136-140)
      checkStitchBudget(geom, shape, args);
      checkWorkBudget(geom, shape, args);
      const compensated = pullComp ? pullComp.entry(shape, args) : compensate(geom, shape, args);
      if (!pullComp) adjusted = compensated.shape;
      work = compensated.shape;
      pullCompWork = compensated.work;
    }

    outlines = new ShapeOutlines(geom, work);
    if (outlines.lines.length === 0) return []; // Ruling R15: an empty boundary

    ledger?.beat();
    checkStitchBudget(geom, work, args);
    const rowWork = checkWorkBudget(geom, work, args, undefined, pullCompWork);
    // #112: the rows depend on the shape, the angle and the spacings alone (see prepMemo.ts)
    const rows = memoFillPrep(
      geom,
      work,
      `rows ${args.angle} ${args.rowSpacing} ${args.endRowSpacing}`,
      () => intersectRegionWithGrating(geom, work, args.angle, args.rowSpacing, args.endRowSpacing),
    );
    if (rows.length === 0) {
      // Small shapes may not intersect with the grating at all.
      return fallback(geom, outlines, args.runningStitchLength, args.runningStitchTolerance);
    }
    const segments = rows.flat();
    checkStitchBudget(geom, work, args, segments.length);
    // Not upstream (issue #37 round 1): the estimate again with the runs the grating made, which
    // holes and teeth make more than one a row; the element's ledger is charged with the rest
    const fillWork = checkWorkBudget(geom, work, args, segments.length, pullCompWork);
    if (fillWork > rowWork) ledger?.charge(fillWork - rowWork, "the grating's runs");
    ledger?.beat();
    const fillStitchGraph = buildFillStitchGraph(geom, outlines, segments, args.start, args.end);

    // networkx.is_empty: no edges (Ruling R15). The graph may be empty if the shape is so small
    // that it fits between the rows of stitching.
    if (fillStitchGraph.isEmpty()) {
      return fallback(geom, outlines, args.runningStitchLength, args.runningStitchTolerance);
    }

    const workSoFar = checkEulerizeBudget(fillStitchGraph, fillWork);
    // Not upstream (issue #37): the element's ledger holds this pass's estimate already; add the
    // eulerizing it leaves out
    ledger?.charge(workSoFar - fillWork, 'eulerizing');
    ledger?.beat();
    graphMakeValid(fillStitchGraph);
    ledger?.beat();

    const travelGraph = buildTravelGraph(
      geom,
      fillStitchGraph,
      work,
      outlines,
      args.angle,
      args.underpath,
      // Not upstream (final review C2): underpathing found no travel gratings, so the travel
      // graph is the outline alone after all; fillWorkEstimate left that out
      () => {
        const outline = outlineTravelWork(geom, work);
        const total = workSoFar + outline;
        if (total > FILL_WORK_BUDGET) {
          throw new InvalidPlanError(
            `fill too large: work ${total.toExponential(2)} with no travel grid (the limit is ${FILL_WORK_BUDGET.toExponential(0)})`,
          );
        }
        ledger?.charge(outline, 'outline travel');
      },
    );
    // `if not travel_graph`: no nodes
    if (travelGraph.numberOfNodes() === 0) {
      return fallback(geom, outlines, args.runningStitchLength, args.runningStitchTolerance);
    }

    ledger?.beat();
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

    ledger?.beat();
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
