// Readers for the Ink/Stitch v3.3.0 tatami traces in ./fixtures, written by
// tools/inkstitch/trace/trace_fill.py (see AGENTS.md, "Fill trace oracle"). Everything is px in
// the corpus frame (CORPUS_FRAME). Every stage after `shape` is optional: a case lists the stages
// it records, and a fallback ends the trace early.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Geom, GeomHandle } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';

/** A coordinate pair as Python writes a tuple. */
export type TPt = [number, number];

/** tatami_fill's own arguments (tatami_fill.py:74-93): px, radians, percent / 100. */
export interface TraceParams {
  angle: number;
  row_spacing: number;
  end_row_spacing: number | null;
  max_stitch_length: number;
  running_stitch_length: number;
  running_stitch_tolerance: number;
  staggers: number;
  skip_last: boolean;
  underpath: boolean;
  gap_fill_rows: number;
  pull_compensation_px: [number, number];
  pull_compensation_percent: [number, number];
}

/** [x, y, outline, projection]; a travel node with no data (an interior node) is [x, y]. */
export type TraceNode = [number, number, number, number] | [number, number];

/**
 * Fill-graph edge data: [outline, index] for outline/extra edges; for segment edges null when the
 * geometry is just [u, v], else the geometry's coordinates (underpath_edges are not recorded).
 */
export type FillEdgeData = [number, number] | TPt[] | null;

export interface TraceFillGraph {
  nodes: TraceNode[];
  /** `graph.edges(keys=True, data=True)` order. */
  edges: [TPt, TPt, string, FillEdgeData][];
}

/** [key, nodes[0], nodes[1]] of a PathEdge. */
export type TracePathEdge = [string, TPt, TPt];

export interface FillTrace {
  inkstitch: string;
  shapely: string;
  networkx: string;
  input: { params: TraceParams; start: TPt | null; end: TPt | null };
  /** The prepared polygon (FillStitch.shape): exterior then holes, each closed. */
  shape: TPt[][];
  /** intersect_region_with_grating(shape, angle, row_spacing, end_row_spacing): rows of runs. */
  rows?: TPt[][][];
  /** The pull-compensated shape the later stages run on, when pull compensation applies. */
  adjustedShape?: TPt[][];
  fallback?: 'no-rows' | 'empty-graph' | 'no-travel-graph';
  /** `valid` is present only when graph_make_valid changed the graph (`make-valid`, `edge-on-row`). */
  fillGraph?: {
    built: TraceFillGraph;
    valid?: TraceFillGraph;
    /** Each segment edge's underpath_edges after build_travel_graph: [u, v, key, [[p1, p2, 'travel'], ...]]; only non-empty lists. */
    underpathEdges?: [TPt, TPt, string, [TPt, TPt, string][]][];
  };
  travelGraph?: { nodes: TraceNode[]; edges: [TPt, TPt, string, number | null][] };
  path?: { found: TracePathEdge[]; filled: TracePathEdge[] };
  /** Ruling R2: upstream stitch_row on the endpoints of path.filled[edge]. */
  rowStitches?: { edge: number; stitches: TPt[] }[];
  stitches?: TPt[];
  /** Task 5: smooth_path, clamp_path_to_polygon and adjust_shape_for_pull_compensation on the case's inputs. */
  helpers?: {
    smooth?: { path: TPt[]; smoothness: number; iterations: number; out: TPt[] }[];
    clamp?: {
      path: TPt[];
      maxStitchLength: number;
      checkDistance: boolean;
      out: TPt[];
      /**
       * Upstream on the shape rebuilt without set_precision's fixed precision model, as our fill
       * islands are; only where it takes another way than `out` (#31).
       */
      outFloating?: TPt[];
    }[];
    adjust?: {
      polygon: TPt[][];
      angle: number;
      rowSpacing: number;
      px: [number, number];
      percent: [number, number];
      rings: TPt[][];
    };
  };
}

export const TRACE_CASES = [
  'rect-grid',
  'heart',
  'concave',
  'holes',
  'sliver',
  'tiny',
  'pullcomp',
  'gaps',
  'no-underpath',
  'end-row',
  'edge-on-row',
  'make-valid',
  'segment-copy',
  'gaps-odd',
] as const;
export type TraceCase = (typeof TRACE_CASES)[number];

const cache = new Map<string, FillTrace>();

export function loadTrace(name: TraceCase): FillTrace {
  let t = cache.get(name);
  if (t === undefined) {
    const url = new URL(`./fixtures/${name}.json`, import.meta.url);
    t = JSON.parse(readFileSync(fileURLToPath(url), 'utf8')) as FillTrace;
    cache.set(name, t);
  }
  return t;
}

export const toPt = ([x, y]: readonly [number, number]): Pt => ({ x, y });

/** The trace's prepared polygon as a GEOS handle (the caller disposes it). */
export function polygonFromTrace(geom: Geom, trace: FillTrace): GeomHandle {
  const [shell, ...holes] = trace.shape;
  return geom.polygon(
    shell!.map(toPt),
    holes.map((h) => h.map(toPt)),
  );
}
