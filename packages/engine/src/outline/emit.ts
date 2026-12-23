// Engine elements from an outline (algorithm 7, part 3: K§3.4 steps 9-12, K§3.8): each connected
// part is analysed and planned on its own, its pieces become satin, fill and running-stitch
// elements, the stitched result is checked for coverage, and a part (or a piece) that fails falls
// back to fill or a run. The elements are then ordered: fills first, then satins (unpaired before
// through), then runs, each group greedy nearest-end. Original code (no upstream source). It works
// on any polygon in mm and knows nothing of fonts.

import {
  FILL_UNDERLAY_MIN_AREA_MM2,
  fillParamsFor,
  runningParamsFor,
  satinParamsFor,
} from '../design/fabric-map';
import type { FabricPreset } from '../design/fabrics';
import { DENSITIES, type Density } from '../design/types';
import { stitchFill } from '../elements/fill';
import { stitchSatin, type SatinContext } from '../elements/satin';
import { fillFrameOf, type EngineElement } from '../elements/sequence';
import { DEFAULT_FRAME } from '../fill/types';
import { stitchStroke } from '../elements/stroke';
import { InvalidPlanError } from '../errors';
import type { Geom, GeomHandle, PolygonRings } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import type { Subpath } from '../geometry/svgPath';
import type { Thread } from '../plan/types';
import type { StitchGroup } from '../stitchPlan/types';
import { PIECE_CONSTANTS as K, resolveOutlineParams, type OutlineParams } from './params';
import { arcLengths, distance, pointAt, simplify, unit } from './pieceGeometry';
import { fillAngleAcross, ringArea, type OutlineMode, type Piece } from './pieceRails';
import { planPieces } from './pieces';
import { analyseOutline, prepareOutline, type Limb, type Skeleton } from './skeleton';
import { assertOutlineLibsLoaded } from './triangulate';

export interface OutlineToStitchOptions {
  fabric: FabricPreset;
  density?: Density;
  color: Thread;
  mode?: OutlineMode;
  params?: Partial<OutlineParams>;
}

export type OutlineDiagnostic =
  | {
      code: 'outline-fallback';
      part: number;
      reason: 'threw' | 'satin-rejected' | 'low-coverage' | 'too-small-to-fill' | 'empty-fill';
      iou?: number;
    }
  | { code: 'outline-dropped'; reason: 'tiny-part' | 'hole-too-small'; areaMM2: number };

/** Why a part, or a piece of it, fell back (see `OutlineDiagnostic`). */
type FallbackReason = Extract<OutlineDiagnostic, { code: 'outline-fallback' }>['reason'];

export interface OutlineStats {
  /** Connected parts stitched (dropped ones not counted). */
  parts: number;
  /** Elements of each kind in the result. */
  satin: number;
  fill: number;
  run: number;
  /** `outline-fallback` diagnostics. */
  fallbacks: number;
  /** Running-stitch length over the total length of the real (non-spur) limbs; 0 without limbs. */
  runLengthShare: number;
  /** Length-weighted p10 of the real limbs' median widths, mm; 0 without limbs. */
  thinMM: number;
}

export interface OutlineResult {
  /** In stitch order. */
  elements: EngineElement[];
  diagnostics: OutlineDiagnostic[];
  stats: OutlineStats;
}

/** K§3.8 step 3: each stitch segment is buffered by half the thread width. */
export const COVERAGE_BUFFER_MM = 0.2;
/** Run pieces stitch at this length, shorter than the 2.5 mm default, to follow small curves (K§3.4 step 9). */
export const OUTLINE_RUN_STITCH_MM = 1.5;
/** satinParamsFor adds this to the fabric's pull (fabric-map.ts). */
const SATIN_PULL_EXTRA_MM = 0.05;
/**
 * K§5.1 item 6's slack on a satin stitch: Auto keeps a satin only when no stitch of it is longer
 * than satMax + both pulls + this (plan ruling R11, Task 9 ruling I1).
 */
export const SATIN_STITCH_SLACK_MM = 0.1;
/** Coverage band slack for rounding and the buffer's polygonal arcs. Chosen here. */
const COVERAGE_SLACK_MM = 0.1;
/**
 * #63, #111: every planner satin's short-stitch inset, a sawtooth of 15% then 30% (Ink/Stitch's
 * `short_stitch_inset` sequence; its default is 15 alone). Where rungs fan round a sharp inner
 * corner nearly every inner-rail point is a short stitch, and with 15% alone they all land on one
 * arc round the corner: a split satin (the user's Satin on a stretch wider than satMax, typically
 * a junction where two limbs meet) piled 55 needle holes into a 1 mm cell (legacy-sample "Ava" in
 * fredoka, dense; 37 with the sawtooth), and two satins narrower than satMax meeting at a junction
 * piled 48 (knewave "um", 24 mm, forced Satin, dense; 30 with it). Alternating 15% and 30% spreads
 * them over two arcs, under DENSE_LIMIT 45. Only short stitches move; stitch counts are unchanged.
 */
export const PLANNER_SATIN_SHORT_INSET = [15, 30];
/** Arc segments per quarter circle in the coverage buffers (speed over a smoother outline). */
const COVERAGE_QUAD_SEGS = 4;
/** Errors that are the work budget (or a stitcher's own budget): they propagate, never fall back. */
const BUDGET_ERROR =
  /^(outline too complex:|fill too large:|satin: too much work:|running stitch: too much work:)/;

// ---------------------------------------------------------------------------------------------
// Test hook.

/**
 * @internal Test-only hooks, not exported from the package index. `pieces` sees each part's
 * planned pieces (part index as in the diagnostics) and may change them or throw, standing in for a
 * failing satin stage.
 */
export interface OutlineEmitHooks {
  pieces?: (pieces: Piece[], part: number) => Piece[];
  /** Runs before a part's coverage check and may throw, standing in for a failing check. */
  coverage?: (part: number) => void;
  /** Runs before a whole-part fill and may throw, standing in for a failing fill. */
  partFill?: (part: number) => void;
}

let hooks: OutlineEmitHooks | undefined;

/** @internal Sets (or, with `undefined`, clears) the test hooks. Tests clear them after each test. */
export function setOutlineEmitHooks(h: OutlineEmitHooks | undefined): void {
  hooks = h;
}

// ---------------------------------------------------------------------------------------------
// Entry point.

interface Resolved {
  fabric: FabricPreset;
  density: Density;
  color: Thread;
  mode: OutlineMode;
  params: Partial<OutlineParams>;
  p: OutlineParams;
}

/** One element with what ordering needs: its group and where it can start and end. */
interface Item {
  el: EngineElement;
  /** 0 fill, 1 unpaired satin, 2 through satin, 3 run. */
  group: 0 | 1 | 2 | 3;
}

interface PartOut {
  items: Item[];
  /** Real limbs of the part's skeleton (none when its analysis threw). */
  limbs: Limb[];
}

/**
 * Satin, fill and running-stitch elements for the nonzero union of `rings` (mm, any orientation),
 * in stitch order. Throws `InvalidPlanError` for non-finite input or bad options, and
 * `InvalidPlanError('outline too complex: …')` past the work budget. Anything else that goes wrong
 * in one part turns that part into a fill (K§3.8). Call `await loadOutlineLibs()` once first.
 */
export function outlineToElements(
  rings: Pt[][],
  opts: OutlineToStitchOptions,
  geom: Geom,
): OutlineResult {
  return outlineToElementsDetailed(rings, opts, geom).result;
}

/**
 * @internal What a caller merging several `outlineToElements` calls needs beyond the result (Task
 * 7, renderLegacyText): the triangles the call used, for a budget across calls, and the stats'
 * ingredients, so merged stats are computed as one call would compute them.
 */
export interface OutlineDetail {
  /** Triangles analysed, counted against `maxTrianglesPerCall`. */
  triangles: number;
  /** The real (non-spur) limbs: median width and length, mm. */
  limbs: LimbWidth[];
  /** Total running-stitch length of the result, mm. */
  runLengthMM: number;
}

/** @internal A limb's median width and its length, mm (the inputs of `OutlineStats.thinMM`). */
export interface LimbWidth {
  widthMM: number;
  lengthMM: number;
}

/** @internal `outlineToElements` plus its `OutlineDetail`. Not exported from the package index. */
export function outlineToElementsDetailed(
  rings: Pt[][],
  opts: OutlineToStitchOptions,
  geom: Geom,
): { result: OutlineResult; detail: OutlineDetail } {
  assertOutlineLibsLoaded();
  const o = resolveOptions(opts);
  checkFinite(rings);
  const diagnostics: OutlineDiagnostic[] = [];
  const parts: PartOut[] = [];
  const budget = { triangles: o.p.maxTrianglesPerCall };
  for (const poly of prepareOutline(rings, geom)) {
    const kept = keepPart(poly, o.p, diagnostics);
    if (kept !== null) parts.push(emitPart(kept, parts.length, o, geom, diagnostics, budget));
  }
  const elements = order(parts.flatMap((q) => q.items));
  const limbs = parts
    .flatMap((q) => q.limbs)
    .map((l) => ({ widthMM: l.medianWidthMM, lengthMM: l.lengthMM }));
  const runLengthMM = runLengthOf(elements);
  return {
    result: {
      elements,
      diagnostics,
      stats: outlineStatsOf(parts.length, elements, diagnostics, limbs, runLengthMM),
    },
    detail: { triangles: o.p.maxTrianglesPerCall - budget.triangles, limbs, runLengthMM },
  };
}

function resolveOptions(opts: OutlineToStitchOptions): Resolved {
  const density = opts.density ?? 'normal';
  if (!DENSITIES.includes(density)) {
    throw new InvalidPlanError(`outline: bad density (${String(density)})`);
  }
  const mode = opts.mode ?? 'auto';
  if (mode !== 'auto' && mode !== 'satin' && mode !== 'fill') {
    throw new InvalidPlanError(`outline: bad mode (${String(mode)})`);
  }
  const satMax = opts.fabric?.satMax;
  if (typeof satMax !== 'number' || !Number.isFinite(satMax) || satMax <= 0) {
    throw new InvalidPlanError(`outline: bad satMax (${String(satMax)})`);
  }
  const params = opts.params ?? {};
  return {
    fabric: opts.fabric,
    density,
    color: opts.color,
    mode,
    params,
    p: resolveOutlineParams(params),
  };
}

function checkFinite(rings: Pt[][]): void {
  for (const r of rings) {
    for (const q of r) {
      if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) {
        throw new InvalidPlanError(`outline: non-finite coordinate (${q.x}, ${q.y})`);
      }
    }
  }
}

/**
 * K§3.4 step 1's drops (as analyseOutline makes them): holes, then parts, under minPartAreaMM2.
 * Returns the part with its shell counter-clockwise in the maths sense and its holes the other
 * way, so a nonzero union of it gives it back; or null when it is dropped.
 */
function keepPart(
  poly: PolygonRings,
  p: OutlineParams,
  diagnostics: OutlineDiagnostic[],
): PolygonRings | null {
  const holes: Pt[][] = [];
  for (const h of poly.holes) {
    const a = Math.abs(ringArea(h));
    if (a < p.minPartAreaMM2) {
      diagnostics.push({ code: 'outline-dropped', reason: 'hole-too-small', areaMM2: a });
    } else {
      holes.push(ringArea(h) > 0 ? [...h].reverse() : h);
    }
  }
  const area =
    Math.abs(ringArea(poly.shell)) - holes.reduce((s, h) => s + Math.abs(ringArea(h)), 0);
  if (area < p.minPartAreaMM2) {
    diagnostics.push({ code: 'outline-dropped', reason: 'tiny-part', areaMM2: area });
    return null;
  }
  const shell = ringArea(poly.shell) < 0 ? [...poly.shell].reverse() : poly.shell;
  return { shell, holes };
}

// ---------------------------------------------------------------------------------------------
// One part, in K§3.8's order.

function emitPart(
  poly: PolygonRings,
  index: number,
  o: Resolved,
  geom: Geom,
  diagnostics: OutlineDiagnostic[],
  budget: { triangles: number },
): PartOut {
  const fallback = (reason: FallbackReason, iou?: number): void => {
    if (
      diagnostics.some(
        (x) => x.code === 'outline-fallback' && x.part === index && x.reason === reason,
      )
    )
      return;
    diagnostics.push(
      iou === undefined
        ? { code: 'outline-fallback', part: index, reason }
        : { code: 'outline-fallback', part: index, reason, iou },
    );
  };
  let sk: Skeleton | undefined;
  let stitched: Stitched[];
  try {
    // Step 1: analysis and planning; any throw but the budget's makes the whole part a fill.
    sk = analysePart(poly, o, geom, budget);
    diagnostics.push(
      ...sk.dropped.map((x): OutlineDiagnostic => ({ code: 'outline-dropped', ...x })),
    );
    let pieces = planPieces(
      sk,
      { satMaxMM: o.fabric.satMax, mode: o.mode, params: o.params },
      geom,
    );
    if (hooks?.pieces !== undefined) pieces = hooks.pieces(pieces, index);
    // Step 2: satins the satin stitcher rejects become fill or a run.
    stitched = pieces.flatMap((q) => stitchPiece(q, poly, o, geom, fallback));
  } catch (e) {
    if (isBudgetError(e)) throw e;
    fallback('threw');
    return { items: partFillItems(poly, index, sk, o, geom, fallback), limbs: realLimbs(sk) };
  }
  // Step 3: coverage of the part by every stitch segment, and no more than a little beyond it.
  // A throw here but the budget's makes this part a fill, as in step 1, not the whole call (#58).
  let cov: Coverage;
  try {
    hooks?.coverage?.(index);
    cov = measureCoverage(
      stitched.flatMap((s) => linesOf(s.groups)),
      [poly],
      coverageBandMM(o.fabric),
      geom,
    );
  } catch (e) {
    if (isBudgetError(e)) throw e;
    fallback('threw');
    return { items: partFillItems(poly, index, sk, o, geom, fallback), limbs: realLimbs(sk) };
  }
  if (cov.iou < o.p.coverageIouMin || cov.strayMM2 > strayCapMM2(o.p, cov.areaMM2)) {
    fallback('low-coverage', cov.iou);
    return { items: partFillItems(poly, index, sk, o, geom, fallback), limbs: realLimbs(sk) };
  }
  // Step 4: a fill that stitches to nothing becomes a run round its outline.
  return { items: tooSmall(stitched, o, geom, fallback), limbs: realLimbs(sk) };
}

/**
 * The whole-part fill (steps 1 and 3), step 4 applied. When even that throws (anything but the
 * budget), the part is a run round its outline, so one bad part never aborts the call (#58).
 */
function partFillItems(
  poly: PolygonRings,
  index: number,
  sk: Skeleton | undefined,
  o: Resolved,
  geom: Geom,
  fallback: (reason: FallbackReason) => void,
): Item[] {
  let filled: Stitched[];
  try {
    hooks?.partFill?.(index);
    filled = wholePartFill(poly, sk, o, geom);
  } catch (e) {
    if (isBudgetError(e)) throw e;
    fallback('threw');
    return [outlineRun(poly.shell, o)];
  }
  return tooSmall(filled, o, geom, fallback);
}

function isBudgetError(e: unknown): boolean {
  return e instanceof InvalidPlanError && BUDGET_ERROR.test(e.message);
}

/** The part's skeleton, keeping the triangle budget across the parts of one call. */
function analysePart(
  poly: PolygonRings,
  o: Resolved,
  geom: Geom,
  budget: { triangles: number },
): Skeleton {
  if (budget.triangles < 1) {
    throw new InvalidPlanError(
      `outline too complex: more than ${o.p.maxTrianglesPerCall} triangles in one call`,
    );
  }
  const sk = analyseOutline([poly.shell, ...poly.holes], geom, {
    ...o.params,
    maxTrianglesPerCall: budget.triangles,
  });
  budget.triangles -= sk.parts.reduce((s, q) => s + q.triangles.length, 0);
  return sk;
}

function realLimbs(sk: Skeleton | undefined): Limb[] {
  return sk === undefined ? [] : sk.parts.flatMap((q) => q.limbs.filter((l) => !l.spur));
}

// ---------------------------------------------------------------------------------------------
// Pieces to elements, each stitched on its own (for the satin check and the coverage check).

interface Stitched extends Item {
  groups: StitchGroup[];
}

function stitchPiece(
  q: Piece,
  poly: PolygonRings,
  o: Resolved,
  geom: Geom,
  fallback: (reason: FallbackReason) => void,
): Stitched[] {
  if (q.kind === 'fill') {
    return stitchedFill(fillItem(q.rings, q.angleDeg, o, underlayFor(poly)), o, geom);
  }
  if (q.kind === 'run') {
    // A fill span whose area came back empty (#55) is a run now; say so.
    if (q.emptyFill === true) fallback('empty-fill');
    return [stitched(runItem(q.polyline, o), geom)];
  }
  const item = satinItem(q, o);
  if (item.el.kind !== 'satin') throw new Error('outline: not a satin');
  const res = stitchSatinEl(item.el);
  const bad = res.diagnostics.some(
    (x) =>
      x.code === 'not-stitchable' ||
      x.code === 'dangling-rung' ||
      x.code === 'too-many-intersections',
  );
  if (!bad && res.groups.length > 0) {
    // R11: Auto stitches nothing wider than satMax as satin. The width split (pieces.ts) works on
    // chord widths; a flared end, an end rung across a corner or rails out of step round a bowl
    // can still stitch longer, so the stitches themselves decide. Not a fallback: the planned
    // fill of a stretch too wide for satin.
    const max = o.fabric.satMax + item.el.params.pullCompMM[0] + item.el.params.pullCompMM[1];
    if (longestStitchMM(res.groups) <= max + SATIN_STITCH_SLACK_MM) {
      return [{ ...item, groups: res.groups }];
    }
    // The user's Satin keeps the satin and splits its long stitches at satMax (split satin, as
    // the Ink/Stitch SVG export writes a satin wider than satMax), so its crossings are split at
    // satMax; the split satin is not measured again. Fill keeps none of this; it never makes a
    // satin.
    if (o.mode === 'satin') return [splitSatin(item, o.fabric.satMax)];
  } else {
    fallback('satin-rejected');
  }
  return satinFallback(q, poly, o, geom).flatMap((it) =>
    it.el.kind === 'fill' ? stitchedFill(it, o, geom) : [stitched(it, geom)],
  );
}

function longestStitchMM(groups: StitchGroup[]): number {
  let best = 0;
  for (const g of groups) {
    for (let i = 1; i < g.stitches.length; i++) {
      best = Math.max(best, distance(g.stitches[i - 1]!, g.stitches[i]!));
    }
  }
  return best;
}

function stitched(item: Item, geom: Geom): Stitched {
  const e = item.el;
  let groups: StitchGroup[];
  if (e.kind === 'fill') {
    const frame = fillFrameOf(e, DEFAULT_FRAME);
    groups = stitchFill(e.rings, e.params, e.color, geom, { frame }).groups;
  } else if (e.kind === 'stroke') groups = stitchStroke(e.polylines, e.params, e.color);
  else groups = stitchSatinEl(e).groups;
  return { ...item, groups };
}

/** The most times a fill over the fill budget is halved into bands (2^6 = 64 bands). */
const MAX_BAND_DEPTH = 6;
/** A stage 4 fill budget error (FILL_WORK_BUDGET, FILL_STITCH_BUDGET). */
const FILL_BUDGET_ERROR = /^fill too large:/;

/**
 * A fill item stitched; one over stage 4's fill budget is cut into two bands between its rows,
 * each stitched on its own and cut again while it is still over (issue #54: a very large letter
 * is one big fill, and the budget counts rows × outline vertices, which halving both quarters).
 * Not in K§. The cuts run along the rows, half a row spacing from the nearest ones on the row grid
 * the fill is anchored to (gridOriginMM), and the stagger is measured on that grid too, so every
 * top-layer row and its needle holes are the ones the single fill would make; what changes is the
 * travel between rows (each band is filled on its own) and the underlay, inset from each band.
 * A band that stitches nothing (a sliver of a tip with no row) is dropped. Past MAX_BAND_DEPTH
 * halvings the budget error propagates, as before.
 */
function stitchedFill(item: Item, o: Resolved, geom: Geom, depth = 0): Stitched[] {
  try {
    return [stitched(item, geom)];
  } catch (e) {
    if (
      depth >= MAX_BAND_DEPTH ||
      item.el.kind !== 'fill' ||
      !(e instanceof InvalidPlanError) ||
      !FILL_BUDGET_ERROR.test(e.message)
    ) {
      throw e;
    }
    const { angleDeg: angle, fillUnderlay: underlay } = item.el.params;
    const bands = fillBands(item.el, geom);
    if (bands.length < 2) throw e;
    const out = bands.flatMap((rings) =>
      stitchedFill(fillItem(rings, angle, o, underlay), o, geom, depth + 1),
    );
    const kept = out.filter((s) => s.groups.length > 0);
    return kept.length > 0 ? kept : out.slice(0, 1);
  }
}

/**
 * A fill's area cut in two along its rows (see stitchedFill), as polygons' rings; fewer than two
 * when it has no row-grid line to cut on. The grating (fill/grating.ts) puts rows where
 * normal · (p − origin) is a multiple of the row spacing, normal = (sin a, cos a) in the frame's
 * y-down coordinates (a the row angle), so the cut sits at an odd multiple of half the spacing.
 * @internal Exported for the tests.
 */
export function fillBands(el: Extract<EngineElement, { kind: 'fill' }>, geom: Geom): Pt[][][] {
  const a = (el.params.angleDeg * Math.PI) / 180;
  const n: Pt = { x: Math.sin(a), y: Math.cos(a) };
  const along: Pt = { x: n.y, y: -n.x };
  const origin = el.gridOriginMM ?? DEFAULT_FRAME.originMM;
  const spacing = el.params.rowSpacingMM;
  const pts = el.rings.flat();
  if (pts.length < 3 || !(spacing > 0)) return [];
  const t = (q: Pt): number => n.x * (q.x - origin.x) + n.y * (q.y - origin.y);
  const u = (q: Pt): number => along.x * (q.x - origin.x) + along.y * (q.y - origin.y);
  let t0 = Infinity;
  let t1 = -Infinity;
  let u0 = Infinity;
  let u1 = -Infinity;
  for (const q of pts) {
    t0 = Math.min(t0, t(q));
    t1 = Math.max(t1, t(q));
    u0 = Math.min(u0, u(q));
    u1 = Math.max(u1, u(q));
  }
  const cut = (Math.round((t0 + t1) / 2 / spacing - 0.5) + 0.5) * spacing;
  if (!(cut > t0 && cut < t1)) return [];
  const margin = spacing + 1;
  const at = (tt: number, uu: number): Pt => ({
    x: origin.x + n.x * tt + along.x * uu,
    y: origin.y + n.y * tt + along.y * uu,
  });
  const strip = (lo: number, hi: number): Pt[] => [
    at(lo, u0 - margin),
    at(lo, u1 + margin),
    at(hi, u1 + margin),
    at(hi, u0 - margin),
  ];
  const out: Pt[][][] = [];
  const owned: GeomHandle[] = [];
  try {
    const raw = geom.polygon(el.rings[0]!, el.rings.slice(1));
    owned.push(raw);
    const area = geom.makeValid(raw);
    owned.push(area);
    for (const [lo, hi] of [
      [t0 - margin, cut],
      [cut, t1 + margin],
    ] as const) {
      const box = geom.polygon(strip(lo, hi));
      owned.push(box);
      const clip = geom.intersection(area, box);
      owned.push(clip);
      for (const q of polygonsOf(geom, clip)) {
        if (Math.abs(ringArea(q.shell)) > 1e-6) out.push([q.shell, ...q.holes]);
      }
    }
  } finally {
    geom.dispose(...owned);
  }
  return out;
}

const lineSubpath = (pts: Pt[]): Subpath => ({
  start: pts[0]!,
  segments: pts.slice(1).map((to) => ({ kind: 'line' as const, to })),
  closed: false,
});

const midpoint = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function satinItem(q: Extract<Piece, { kind: 'satin' }>, o: Resolved): Item {
  const [r0, r1] = q.rails;
  // Command points at its own two ends: with both set, stitchSatin ignores where the previous
  // element ended (satin.ts satinEnds), so the stitches emit checks are the ones that ship
  // (Task 9 ruling I5). The satin is never reversed (see order).
  const el: EngineElement = {
    kind: 'satin',
    subpaths: [lineSubpath(r0), lineSubpath(r1), ...q.rungs.map(lineSubpath)],
    params: {
      ...satinParamsFor(o.fabric, o.density, q.widthMM),
      shortStitchInset: [...PLANNER_SATIN_SHORT_INSET],
    },
    color: o.color,
    startCommandPoint: midpoint(r0[0]!, r1[0]!),
    endCommandPoint: midpoint(r0[r0.length - 1]!, r1[r1.length - 1]!),
  };
  return { el, group: q.through ? 2 : 1 };
}

/**
 * The satin with every stitch longer than `maxMM`, top layer and zigzag underlay, split (its short
 * stitches keep the sawtooth inset every planner satin has, PLANNER_SATIN_SHORT_INSET).
 */
function splitSatin(item: Item, maxMM: number): Stitched {
  if (item.el.kind !== 'satin') throw new Error('outline: not a satin');
  const el: EngineElement = {
    ...item.el,
    params: {
      ...item.el.params,
      maxStitchLengthMM: maxMM,
      zigzagUnderlayMaxStitchLengthMM: maxMM,
    },
  };
  return { ...item, el, groups: stitchSatinEl(el).groups };
}

/** stitchSatin with the element's command points, as stitchElements passes them. */
function stitchSatinEl(
  e: Extract<EngineElement, { kind: 'satin' }>,
): ReturnType<typeof stitchSatin> {
  const ctx: SatinContext = {};
  if (e.startCommandPoint !== undefined) ctx.startCommandPoint = e.startCommandPoint;
  if (e.endCommandPoint !== undefined) ctx.endCommandPoint = e.endCommandPoint;
  return stitchSatin(e.subpaths, e.params, e.color, ctx);
}

/**
 * Issue #50: whether a part's fills get underlay. Legacy (planEmbroidery) underlays a letter's
 * fill only when its region, a connected part of the ink, is at least FILL_UNDERLAY_MIN_AREA_MM2.
 */
function underlayFor(poly: PolygonRings): boolean {
  return fillAreaMM2([poly.shell, ...poly.holes]) >= FILL_UNDERLAY_MIN_AREA_MM2;
}

/**
 * A fill element for `rings`, with underlay when `underlay` (underlayFor its part). Issue #50: a
 * piece under K.smallFillAreaMM2 has its rows a little further apart (not in legacy), so small
 * fill pieces stay within the corpus density ceiling.
 */
function fillItem(rings: Pt[][], angleDeg: number, o: Resolved, underlay: boolean): Item {
  const params = fillParamsFor(o.fabric, o.density, { angleDeg });
  if (!underlay) params.fillUnderlay = false;
  if (fillAreaMM2(rings) < K.smallFillAreaMM2) params.rowSpacingMM *= K.smallFillRowSpacingFactor;
  const el: EngineElement = {
    kind: 'fill',
    rings,
    params,
    color: o.color,
    // Its rows on a grid of its own, at this call's origin: whoever moves the elements moves the
    // grid with them (renderLegacyText), so the stitches checked here are the ones that ship.
    gridOriginMM: { x: 0, y: 0 },
  };
  return { el, group: 0 };
}

/** A fill's area in mm²: its shell less its holes. */
function fillAreaMM2(rings: readonly Pt[][]): number {
  return rings.reduce((s, r, k) => s + (k === 0 ? 1 : -1) * Math.abs(ringArea(r)), 0);
}

function runItem(polyline: Pt[], o: Resolved): Item {
  const el: EngineElement = {
    kind: 'stroke',
    polylines: [polyline],
    params: { ...runningParamsFor(), stitchLengthMM: [OUTLINE_RUN_STITCH_MM] },
    color: o.color,
  };
  return { el, group: 3 };
}

/**
 * K§3.8 step 2: a rejected satin becomes a fill of its rails' area (clipped to the part) when it is
 * wider than two fill rows, else a run along its centre line.
 */
function satinFallback(
  q: Extract<Piece, { kind: 'satin' }>,
  poly: PolygonRings,
  o: Resolved,
  geom: Geom,
): Item[] {
  const [r0, r1] = q.rails;
  const center = centreLine(r0, r1);
  const rows = fillParamsFor(o.fabric, o.density).rowSpacingMM;
  if (q.widthMM > 2 * rows) {
    const axis = unit({
      x: center[center.length - 1]!.x - center[0]!.x,
      y: center[center.length - 1]!.y - center[0]!.y,
    });
    const angle = fillAngleAcross(axis);
    const areas = clipToPart([...r0, ...[...r1].reverse()], poly, geom);
    if (areas.length > 0) return areas.map((rings) => fillItem(rings, angle, o, underlayFor(poly)));
  }
  return [runItem(simplify(center, K.runSimplifyMM), o)];
}

/** Midpoints of the two rails sampled at the same fractions of their lengths. */
function centreLine(r0: Pt[], r1: Pt[]): Pt[] {
  const s0 = arcLengths(r0);
  const s1 = arcLengths(r1);
  const l0 = s0[s0.length - 1]!;
  const l1 = s1[s1.length - 1]!;
  const n = Math.max(2, Math.ceil(Math.max(l0, l1) / 0.25) + 1);
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1);
    const a = pointAt(r0, s0, f * l0);
    const b = pointAt(r1, s1, f * l1);
    out.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  }
  return out;
}

/** `ring` made valid and clipped to the part, as polygons' rings. */
function clipToPart(ring: Pt[], poly: PolygonRings, geom: Geom): Pt[][][] {
  const owned: GeomHandle[] = [];
  try {
    const raw = geom.polygon(ring);
    owned.push(raw);
    const valid = geom.makeValid(raw);
    owned.push(valid);
    const part = geom.polygon(poly.shell, poly.holes);
    owned.push(part);
    const clip = geom.intersection(valid, part);
    owned.push(clip);
    return polygonsOf(geom, clip)
      .filter((q) => Math.abs(ringArea(q.shell)) > 1e-6)
      .map((q) => [q.shell, ...q.holes]);
  } finally {
    geom.dispose(...owned);
  }
}

function polygonsOf(geom: Geom, h: GeomHandle): PolygonRings[] {
  if (geom.isEmpty(h)) return [];
  const t = geom.typeOf(h);
  if (t === 'Polygon' || t === 'MultiPolygon') return geom.polygonRings(h);
  if (t !== 'GeometryCollection') return [];
  const out: PolygonRings[] = [];
  for (let i = 0; i < geom.numParts(h); i++) {
    const part = geom.part(h, i);
    try {
      out.push(...polygonsOf(geom, part));
    } finally {
      geom.dispose(part);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Whole-part fill (steps 1 and 3) and too small to fill (step 4).

/**
 * One fill of the whole part. Its angle is the one mode `fill` would give (across the part's mean
 * limb axis) when the skeleton is there, else across the part's principal axis.
 */
function wholePartFill(
  poly: PolygonRings,
  sk: Skeleton | undefined,
  o: Resolved,
  geom: Geom,
): Stitched[] {
  let angle: number | undefined;
  if (sk !== undefined) {
    try {
      const p = planPieces(sk, { satMaxMM: o.fabric.satMax, mode: 'fill', params: o.params }, geom);
      angle = p.find((q) => q.kind === 'fill')?.angleDeg;
    } catch (e) {
      if (isBudgetError(e)) throw e;
    }
  }
  angle ??= principalFillAngle(poly);
  return stitchedFill(fillItem([poly.shell, ...poly.holes], angle, o, underlayFor(poly)), o, geom);
}

/** Fill angle across the principal axis of the part's area (0 for a part with none). */
function principalFillAngle(poly: PolygonRings): number {
  // Second moments of area by a triangle fan per ring (signed, so holes subtract).
  let a = 0;
  let cx = 0;
  let cy = 0;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (const r of [poly.shell, ...poly.holes]) {
    const sign = r === poly.shell ? 1 : -1;
    const k = Math.sign(ringArea(r)) * sign;
    for (let i = 0; i < r.length; i++) {
      const p = r[i]!;
      const q = r[(i + 1) % r.length]!;
      const c = (p.x * q.y - q.x * p.y) * k;
      a += c / 2;
      cx += ((p.x + q.x) * c) / 6;
      cy += ((p.y + q.y) * c) / 6;
      xx += ((p.x * p.x + p.x * q.x + q.x * q.x) * c) / 12;
      yy += ((p.y * p.y + p.y * q.y + q.y * q.y) * c) / 12;
      xy += ((p.x * q.y + 2 * p.x * p.y + 2 * q.x * q.y + q.x * p.y) * c) / 24;
    }
  }
  if (a <= 0) return 0;
  const mx = cx / a;
  const my = cy / a;
  const ixx = xx - a * mx * mx;
  const iyy = yy - a * my * my;
  const ixy = xy - a * mx * my;
  const t = Math.atan2(2 * ixy, ixx - iyy) / 2;
  return fillAngleAcross({ x: Math.cos(t), y: Math.sin(t) });
}

function tooSmall(
  items: Stitched[],
  o: Resolved,
  geom: Geom,
  fallback: (reason: 'too-small-to-fill') => void,
): Item[] {
  return items.map((it): Item => {
    if (it.el.kind !== 'fill' || it.groups.length > 0) return { el: it.el, group: it.group };
    fallback('too-small-to-fill');
    return outlineRun(it.el.rings[0]!, o);
  });
}

/** A run once round a shell, closed. */
function outlineRun(shell: Pt[], o: Resolved): Item {
  const ring = sameEnds(shell) ? shell : [...shell, shell[0]!];
  return runItem(simplify(ring, K.runSimplifyMM), o);
}

const sameEnds = (r: Pt[]): boolean =>
  r.length > 1 && r[0]!.x === r[r.length - 1]!.x && r[0]!.y === r[r.length - 1]!.y;

// ---------------------------------------------------------------------------------------------
// Coverage (K§3.8 step 3).

/**
 * The band round the part where stitches may land by design: the widest pull compensation the
 * fabric gives (satin: pull + 0.05 mm), plus the coverage buffer and a small slack.
 */
export function coverageBandMM(fabric: FabricPreset): number {
  return fabric.pull + SATIN_PULL_EXTRA_MM + COVERAGE_BUFFER_MM + COVERAGE_SLACK_MM;
}

/** Each group's stitches as a polyline. */
function linesOf(groups: StitchGroup[]): Pt[][] {
  return groups.map((g) => g.stitches.map((s) => ({ x: s.x, y: s.y })));
}

/** The most stray coverage a part may have: max(coverageStrayMaxMM2, coverageStrayMaxShare × area). */
export function strayCapMM2(p: OutlineParams, areaMM2: number): number {
  return Math.max(p.coverageStrayMaxMM2, p.coverageStrayMaxShare * areaMM2);
}

/** What `measureCoverage` finds. */
export interface Coverage {
  /** |C ∩ P| / (|P| + strayMM2), in [0, 1]. */
  iou: number;
  /** |C − (P ⊕ band)|: coverage beyond the band, holes and counters included. */
  strayMM2: number;
  /** |P|. */
  areaMM2: number;
}

/**
 * The stitched coverage C (every segment of `lines` buffered by COVERAGE_BUFFER_MM) against the
 * part polygons P. Coverage inside the `bandMM` band round P (pull compensation, by design)
 * counts neither way: iou = |C ∩ P| / (|P| + |C − (P ⊕ band)|). A missing stretch lowers the top;
 * stitches beyond the band (a satin across a gap, a fill over a hole) are `strayMM2`, which the
 * caller also caps on its own (strayCapMM2), so they cannot hide in the IoU's slack. An empty P
 * gives iou 1; no lines give iou 0.
 * @internal Exported for the tests.
 */
export function measureCoverage(
  lines: Pt[][],
  polys: PolygonRings[],
  bandMM: number,
  geom: Geom,
): Coverage {
  const pts = lines.filter((l) => l.some((q) => q.x !== l[0]!.x || q.y !== l[0]!.y));
  const owned: GeomHandle[] = [];
  try {
    const part = geom.multiPolygon(polys);
    owned.push(part);
    const areaP = geom.area(part);
    if (!(areaP > 0)) return { iou: 1, strayMM2: 0, areaMM2: 0 };
    if (pts.length === 0) return { iou: 0, strayMM2: 0, areaMM2: areaP };
    const mls = geom.multiLineString(pts);
    owned.push(mls);
    const cover = geom.buffer(mls, COVERAGE_BUFFER_MM, COVERAGE_QUAD_SEGS);
    owned.push(cover);
    const inside = geom.intersection(cover, part);
    owned.push(inside);
    const grown = geom.buffer(part, bandMM, COVERAGE_QUAD_SEGS);
    owned.push(grown);
    const outside = geom.difference(cover, grown);
    owned.push(outside);
    const stray = geom.area(outside);
    const iou = Math.min(1, Math.max(0, geom.area(inside) / (areaP + stray)));
    return { iou, strayMM2: stray, areaMM2: areaP };
  } finally {
    geom.dispose(...owned);
  }
}

/** `measureCoverage(...).iou`. @internal Exported for the tests. */
export function coverageIou(
  lines: Pt[][],
  polys: PolygonRings[],
  bandMM: number,
  geom: Geom,
): number {
  return measureCoverage(lines, polys, bandMM, geom).iou;
}

// ---------------------------------------------------------------------------------------------
// Order (K§3.4 step 10).

/** Where an item starts and ends when stitched forwards; a fill's start is any shell vertex. */
function endsOf(e: EngineElement): { starts: Pt[]; end: Pt | null } {
  if (e.kind === 'fill') return { starts: e.rings[0] ?? [], end: null };
  if (e.kind === 'stroke') {
    const pl = e.polylines[0]!;
    return { starts: [pl[0]!], end: pl[pl.length - 1]! };
  }
  const [r0, r1] = e.subpaths as [Subpath, Subpath];
  const last = (sp: Subpath): Pt => sp.segments[sp.segments.length - 1]?.to ?? sp.start;
  const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  return { starts: [mid(r0.start, r1.start)], end: mid(last(r0), last(r1)) };
}

/**
 * Groups in order (fills, unpaired satins, through satins, runs), each greedy nearest-end from
 * where the last element ended. A run may start from either end (reversed when it starts from its
 * end). A satin starts at its own start: its command points were set when it was stitched for the
 * checks, and turning it round would ship stitches the checks never saw (Task 9 ruling I5).
 */
function order(items: Item[]): EngineElement[] {
  const out: EngineElement[] = [];
  let cursor: Pt | undefined;
  for (const group of [0, 1, 2, 3] as const) {
    const left = items.filter((it) => it.group === group);
    while (left.length > 0) {
      const pick = nearest(left, cursor);
      const [it] = left.splice(pick.index, 1);
      const placed = place(it!.el, pick.reversed);
      out.push(placed.el);
      cursor = placed.exit;
    }
  }
  return out;
}

function nearest(items: Item[], cursor: Pt | undefined): { index: number; reversed: boolean } {
  if (cursor === undefined) return { index: 0, reversed: false };
  let best = { index: 0, reversed: false, d: Infinity };
  items.forEach((it, index) => {
    const { starts, end } = endsOf(it.el);
    for (const s of starts) {
      const d = distance(cursor, s);
      if (d < best.d) best = { index, reversed: false, d };
    }
    if (end !== null && it.el.kind === 'stroke' && distance(cursor, end) < best.d) {
      best = { index, reversed: true, d: distance(cursor, end) };
    }
  });
  return best;
}

function place(e: EngineElement, reversed: boolean): { el: EngineElement; exit: Pt | undefined } {
  const { starts, end } = endsOf(e);
  if (e.kind === 'fill') return { el: e, exit: starts[0] };
  if (e.kind === 'satin') return { el: e, exit: end! };
  if (!reversed) return { el: e, exit: end! };
  return { el: { ...e, polylines: [[...e.polylines[0]!].reverse()] }, exit: starts[0] };
}

// ---------------------------------------------------------------------------------------------
// Stats.

function runLengthOf(elements: EngineElement[]): number {
  let runLength = 0;
  for (const e of elements) {
    if (e.kind !== 'stroke') continue;
    for (const pl of e.polylines) runLength += arcLengths(pl)[pl.length - 1] ?? 0;
  }
  return runLength;
}

/**
 * @internal The stats of a result from its parts count, elements, diagnostics, real limbs and
 * running-stitch length (renderLegacyText merges calls with it).
 */
export function outlineStatsOf(
  parts: number,
  elements: EngineElement[],
  diagnostics: OutlineDiagnostic[],
  limbs: LimbWidth[],
  runLengthMM: number,
): OutlineStats {
  const limbLength = limbs.reduce((s, l) => s + l.lengthMM, 0);
  return {
    parts,
    satin: elements.filter((e) => e.kind === 'satin').length,
    fill: elements.filter((e) => e.kind === 'fill').length,
    run: elements.filter((e) => e.kind === 'stroke').length,
    fallbacks: diagnostics.filter((x) => x.code === 'outline-fallback').length,
    runLengthShare: limbLength > 0 ? runLengthMM / limbLength : 0,
    thinMM: weightedP10(limbs),
  };
}

/** Length-weighted p10 of the limbs' median widths. */
function weightedP10(limbs: LimbWidth[]): number {
  if (limbs.length === 0) return 0;
  const items = limbs
    .map((l) => ({ w: l.widthMM, weight: l.lengthMM || 1e-9 }))
    .sort((a, b) => a.w - b.w);
  const total = items.reduce((s, x) => s + x.weight, 0);
  let acc = 0;
  for (const x of items) {
    acc += x.weight;
    if (acc >= 0.1 * total) return x.w;
  }
  return items[items.length - 1]!.w;
}
