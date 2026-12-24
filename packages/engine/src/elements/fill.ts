// Ported from Ink/Stitch v3.3.0 lib/elements/fill_stitch.py (GPL-3)
//
// The fill element (F§1), tatami only: the param properties (FS:150-800), paths, original_shape
// and shape (FS:924-956), shrink_or_grow_shape (FS:995-1012) and to_stitch_groups with do_underlay
// and do_tatami_fill (FS:1052-1218); plus next_stitch (EL:784) of lib/elements/element.py. The
// param getters, locks and min jump are in ./attributes. Cited as FS below.
//
// `fillParamsFromAttributes` takes a plain record of SVG attributes (no DOM), so Stage 6's SVG
// import can reuse it. `stitchFill` takes flattened rings in mm, moves them into the fill's px
// frame (F§0), builds the shape, and stitches it island by island with `tatamiFill`; the groups
// come back in mm.
//
// Deviations (AGENTS.md): a number that parses as nan or inf counts as invalid; a negative
// underlay row spacing or max stitch length reads as unset (upstream loops forever); an empty
// ring is dropped and a ring that closes to fewer than 4 coordinates gets the triangle upstream
// gives a subpath under 3 points (shapely raises there); a pass that makes no stitches gives no
// group (F§6: upstream raises on `stitches[-1]` after an empty underlay); a non-tatami
// fill_method stitches as tatami with a diagnostic; the clip path, the starting/ending point
// commands, gradients and randomness are not ported. Our islands are rebuilt from coordinates, so
// they lose the fixed precision model upstream's keep from set_precision; `shrinkOrGrow` restores
// it for the inset and expand buffer, the one place it changes this file's output.

import { InvalidPlanError } from '../errors';
import {
  FILL_STITCH_BUDGET,
  FILL_WORK_BUDGET,
  FillWorkLedger,
  PullCompCache,
  tatamiEstimates,
  tatamiFill,
  type TatamiArgs,
} from '../fill/tatami';
import type { FillPassMemo } from '../fill/prepMemo';
import {
  DEFAULT_FILL,
  DEFAULT_FRAME,
  PIXELS_PER_MM,
  type FillDiagnostic,
  type FillFrame,
  type FillParams,
} from '../fill/types';
import type { Geom, GeomHandle } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import { ensureMultiPolygon } from '../geometry/shapes';
import type { Thread } from '../plan/types';
import type { StitchGroup } from '../stitchPlan/types';
import { AttributeReader, pyFloat } from './attributes';
import { paramValidators } from './validate';

/** Where the needle is before this fill and what comes after it. */
export interface FillContext {
  /** The previous element's last stitch (upstream `previous_stitch_group.stitches[-1]`), mm. */
  previousStitch?: Pt;
  /**
   * The next element, for the ending point (next_stitch, EL:784): a fill (which uses the previous
   * stitch) by its flattened rings, anything else by its first stitch; mm.
   */
  next?: { kind: 'point'; point: Pt } | { kind: 'fill'; rings: Pt[][] };
  /** The px frame the fill is computed in (F§0); DEFAULT_FRAME when missing. */
  frame?: FillFrame;
  /**
   * Not upstream (#112): tatami passes kept between plans (`FillPassMemo`); a pass whose shape and
   * arguments, start and end included, are as before is not stitched again.
   */
  passes?: FillPassMemo;
}

export interface FillResult {
  groups: StitchGroup[];
  diagnostics: FillDiagnostic[];
}

/** FS:361, FS:379: row spacing and max stitch length floor at 0.1 mm (applied in px upstream). */
const MIN_SPACING_MM = 0.1;
/** FS:514, FS:533: running stitch length and tolerance floor at 0.01 px. */
const RUNNING_FLOOR_PX = 0.01;
/** FS:950-955: islands of this area (px²) or less are dropped. */
const MIN_ISLAND_PX2 = 3;
/** FS:950: a valid shape is snapped to this grid (px). */
const VALID_GRID = 1e-10;
/** FS:954: a shape repaired by make_valid is snapped to this finer grid (px). */
const REPAIRED_GRID = 1e-11;

/** Python's math.radians: `x * (pi / 180)`. */
const radians = (deg: number): number => deg * (Math.PI / 180);

// ---------------------------------------------------------------------------------------------
// Attribute parsing

/**
 * fill_underlay_angle (FS:694-711): space-separated degrees, a trailing comma stripped from each;
 * any parse error gives upstream's default `[angle + 90]`, spelled null here.
 */
function underlayAngles(raw: string | undefined): number[] | null {
  if (raw === undefined) return null;
  const out: number[] = [];
  for (const token of raw.split(' ')) {
    const v = pyFloat(token.endsWith(',') ? token.slice(0, -1) : token);
    // Python's float('') raises too, so a doubled space is a parse error
    if (v === null) return null;
    out.push(v);
  }
  return out;
}

/**
 * `get_float_param(...) or default` (FS:722, FS:732): no floor; 0 or unset means the default
 * (null here). Deviation: a negative value also reads as unset, where upstream loops forever.
 */
function orDefault(v: number | null): number | null {
  return v !== null && v > 0 ? v : null;
}

/**
 * FillParams from an element's SVG attributes, keyed by attribute name with the `inkstitch:`
 * prefix. Every row of the F§1 table is read; anything missing or invalid gives the default, and
 * the floors and clamps upstream applies at param read are applied here (in mm; `stitchFill`
 * re-applies the px floors so the px values are upstream's exactly).
 */
export function fillParamsFromAttributes(attrs: Record<string, string>): FillParams {
  const r = new AttributeReader(attrs);
  const d = DEFAULT_FILL;
  const endRowSpacing = r.float('end_row_spacing_mm', null);
  const clamp0 = ([a, b]: [number, number]): [number, number] => [Math.max(a, 0), Math.max(b, 0)];

  const p: FillParams = {
    fill: r.bool('fill', d.fill),
    // FS:184: get_param, so any string; only tatami is ported
    fillMethod: r.raw('fill_method') ?? d.fillMethod,
    angleDeg: r.float('angle', d.angleDeg),
    rowSpacingMM: Math.max(r.float('row_spacing_mm', d.rowSpacingMM), MIN_SPACING_MM),
    // FS:393: `max(v, 0) if v else None`
    endRowSpacingMM: endRowSpacing ? Math.max(endRowSpacing, 0) : null,
    maxStitchLengthMM: Math.max(
      r.float('max_stitch_length_mm', d.maxStitchLengthMM),
      MIN_SPACING_MM,
    ),
    staggers: r.float('staggers', d.staggers),
    skipLast: r.bool('skip_last', d.skipLast),
    underpath: r.bool('underpath', d.underpath),
    runningStitchLengthMM: Math.max(
      r.float('running_stitch_length_mm', d.runningStitchLengthMM),
      RUNNING_FLOOR_PX / PIXELS_PER_MM,
    ),
    // upstream quirk: the code falls back to 0.2 though the UI says 0.1 (FS:533)
    runningStitchToleranceMM: Math.max(
      r.float('running_stitch_tolerance_mm', d.runningStitchToleranceMM),
      RUNNING_FLOOR_PX / PIXELS_PER_MM,
    ),
    // FS:297: get_int_param; fill_gaps treats a count <= 0 as none (TF:741), as 0 does
    gapFillRows: Math.max(r.int('gap_fill_rows', d.gapFillRows), 0),
    // FS:664, FS:679: np.maximum(..., 0)
    pullCompMM: clamp0(r.split('pull_compensation_mm', d.pullCompMM)),
    pullCompPercent: clamp0(r.split('pull_compensation_percent', d.pullCompPercent)),
    expandMM: r.float('expand_mm', d.expandMM),
    fillUnderlay: r.bool('fill_underlay', d.fillUnderlay),
    underlayAnglesDeg: underlayAngles(r.raw('fill_underlay_angle')),
    underlayRowSpacingMM: orDefault(r.float('fill_underlay_row_spacing_mm', null)),
    underlayMaxStitchLengthMM: orDefault(r.float('fill_underlay_max_stitch_length_mm', null)),
    underlayInsetMM: r.float('fill_underlay_inset_mm', d.underlayInsetMM),
    underlaySkipLast: r.bool('fill_underlay_skip_last', d.underlaySkipLast),
    underlayUnderpath: r.bool('underlay_underpath', d.underlayUnderpath),
    ...r.locks(),
  };
  const minJump = r.minJumpLengthMM();
  if (minJump !== undefined) p.minJumpLengthMM = minJump;
  const minStitch = r.minStitchLengthMM();
  if (minStitch !== undefined) p.minStitchLengthMM = minStitch;
  return p;
}

// ---------------------------------------------------------------------------------------------
// Validation

const { fail, finiteNum, lock, pair: finitePair } = paramValidators('fill');

/** A spacing or length: positive and finite. */
function positive(v: number, name: string): number {
  if (finiteNum(v, name) <= 0) fail(`${name} must be positive, got ${v}`);
  return v;
}

/** null, or a finite value >= 0. */
function optionalNonNegative(v: number | null, name: string): number | null {
  if (v === null) return null;
  if (finiteNum(v, name) < 0) fail(`${name} must be null or >= 0, got ${v}`);
  return v;
}

/** A pair of finite numbers, each clamped at 0. */
function pair(v: readonly [number, number], name: string): [number, number] {
  const [a, b] = finitePair(v, name);
  return [Math.max(a, 0), Math.max(b, 0)];
}

/**
 * A validated copy of `p` sharing no arrays with it, with the mm floors applied and the
 * compensation clamped at 0. Throws InvalidPlanError for anything that could produce non-finite
 * stitches or hang.
 */
function normalizeParams(p: FillParams): FillParams {
  const gapRows = finiteNum(p.gapFillRows, 'gapFillRows');
  if (!Number.isInteger(gapRows) || gapRows < 0) {
    fail(`gapFillRows must be a whole number >= 0, got ${gapRows}`);
  }
  if (p.underlayAnglesDeg !== null && !Array.isArray(p.underlayAnglesDeg)) {
    fail('underlayAnglesDeg must be null or a list of numbers');
  }
  const out: FillParams = {
    fill: Boolean(p.fill),
    fillMethod: String(p.fillMethod),
    angleDeg: finiteNum(p.angleDeg, 'angleDeg'),
    rowSpacingMM: Math.max(positive(p.rowSpacingMM, 'rowSpacingMM'), MIN_SPACING_MM),
    endRowSpacingMM: optionalNonNegative(p.endRowSpacingMM, 'endRowSpacingMM'),
    maxStitchLengthMM: Math.max(positive(p.maxStitchLengthMM, 'maxStitchLengthMM'), MIN_SPACING_MM),
    staggers: finiteNum(p.staggers, 'staggers'),
    skipLast: Boolean(p.skipLast),
    underpath: Boolean(p.underpath),
    runningStitchLengthMM: positive(p.runningStitchLengthMM, 'runningStitchLengthMM'),
    runningStitchToleranceMM: positive(p.runningStitchToleranceMM, 'runningStitchToleranceMM'),
    gapFillRows: gapRows,
    pullCompMM: pair(p.pullCompMM, 'pullCompMM'),
    pullCompPercent: pair(p.pullCompPercent, 'pullCompPercent'),
    expandMM: finiteNum(p.expandMM, 'expandMM'),
    fillUnderlay: Boolean(p.fillUnderlay),
    underlayAnglesDeg:
      p.underlayAnglesDeg === null
        ? null
        : p.underlayAnglesDeg.map((v) => finiteNum(v, 'underlayAnglesDeg')),
    underlayRowSpacingMM: optionalNonNegative(p.underlayRowSpacingMM, 'underlayRowSpacingMM'),
    underlayMaxStitchLengthMM: optionalNonNegative(
      p.underlayMaxStitchLengthMM,
      'underlayMaxStitchLengthMM',
    ),
    underlayInsetMM: finiteNum(p.underlayInsetMM, 'underlayInsetMM'),
    underlaySkipLast: Boolean(p.underlaySkipLast),
    underlayUnderpath: Boolean(p.underlayUnderpath),
    lockStart: lock(p.lockStart, 'lockStart'),
    lockEnd: lock(p.lockEnd, 'lockEnd'),
    forceLock: Boolean(p.forceLock),
  };
  if (p.minJumpLengthMM !== undefined) {
    out.minJumpLengthMM = finiteNum(p.minJumpLengthMM, 'minJumpLengthMM');
  }
  if (p.minStitchLengthMM !== undefined) {
    out.minStitchLengthMM = finiteNum(p.minStitchLengthMM, 'minStitchLengthMM');
  }
  return out;
}

function checkPoint(q: Pt, what: string): void {
  // an untyped caller's missing point is InvalidPlanError too, not a TypeError (#34)
  if (typeof q !== 'object' || q === null) fail(`missing ${what}`);
  if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) fail(`non-finite ${what}`);
}

function checkRings(rings: readonly Pt[][], what: string): void {
  if (!Array.isArray(rings)) fail(`${what} must be a list of rings`);
  for (const ring of rings) {
    if (!Array.isArray(ring)) fail(`${what} must be a list of rings`);
    for (const q of ring) checkPoint(q, `coordinate in ${what}`);
  }
}

function checkContext(ctx: FillContext | undefined): FillFrame {
  if (ctx?.previousStitch !== undefined) checkPoint(ctx.previousStitch, 'context previousStitch');
  const next = ctx?.next;
  if (next?.kind === 'point') checkPoint(next.point, 'context next point');
  else if (next?.kind === 'fill') checkRings(next.rings, 'context next rings');
  const frame = ctx?.frame ?? DEFAULT_FRAME;
  checkPoint(frame.originMM, 'frame origin');
  if (!(frame.pxPerMM > 0) || !Number.isFinite(frame.pxPerMM)) {
    fail(`frame pxPerMM must be positive and finite, got ${frame.pxPerMM}`);
  }
  return frame;
}

// ---------------------------------------------------------------------------------------------
// Shape

/** The triangle FS:928-930 puts in place of a subpath under 3 points (px). */
const triangleAt = (p: Pt): Pt[] => [
  { x: p.x, y: p.y },
  { x: p.x + 1.0, y: p.y },
  { x: p.x, y: p.y + 1.0 },
];

/**
 * FS:924-956 `paths`, `original_shape` and `shape`, from flattened rings in px: a ring under 3
 * points becomes a 1 px triangle; the largest ring by area is the shell and every other ring a
 * hole; a valid result is snapped to a 1e-10 grid, an invalid one is repaired with make_valid and
 * snapped to 1e-11; islands of 3 px² or less are dropped. The caller disposes `shape`, always a
 * MultiPolygon (empty when nothing is left). `repaired` says make_valid ran; `grid` is the
 * precision grid the islands were snapped to (upstream's islands keep it as their precision model,
 * see `shrinkOrGrow`).
 */
export function buildFillShape(
  geom: Geom,
  rings: Pt[][],
): { shape: GeomHandle; repaired: boolean; grid: number } {
  const paths: Pt[][] = [];
  for (const ring of rings) {
    // Not upstream: flattening never gives an empty subpath, and `path[0]` would raise on one.
    if (ring.length === 0) continue;
    const first = ring[0]!;
    const lastPt = ring[ring.length - 1]!;
    const closedLength = ring.length + (first.x === lastPt.x && first.y === lastPt.y ? 0 : 1);
    // deviation: a ring that closes to fewer than 4 coordinates ([a, b, a]) gets the same
    // triangle, where shapely raises "A linearring requires at least 4 coordinates"
    paths.push(ring.length < 3 || closedLength < 4 ? triangleAt(first) : ring);
  }
  if (paths.length === 0) {
    return { shape: geom.multiPolygon([]), repaired: false, grid: VALID_GRID };
  }

  // FS:937-941: sort by Polygon(ring).area, largest first (stable)
  const areas = paths.map((ring) => {
    const h = geom.polygon(ring);
    try {
      return geom.area(h);
    } finally {
      geom.dispose(h);
    }
  });
  const order = paths.map((_, i) => i).sort((a, b) => areas[b]! - areas[a]!);
  const sorted = order.map((i) => paths[i]!);
  // upstream quirk: the largest ring is the shell and every other ring a hole, whatever their
  // real nesting (F§5.4)
  const original = geom.multiPolygon([{ shell: sorted[0]!, holes: sorted.slice(1) }]);
  try {
    if (geom.isValid(original)) {
      const snapped = geom.setPrecision(original, VALID_GRID);
      try {
        return {
          shape: ensureMultiPolygon(geom, snapped, MIN_ISLAND_PX2),
          repaired: false,
          grid: VALID_GRID,
        };
      } finally {
        geom.dispose(snapped);
      }
    }
    const valid = geom.makeValid(original);
    try {
      // upstream quirk: the repaired shape is snapped to a finer grid than a valid one (F§5.3)
      const snapped = geom.setPrecision(valid, REPAIRED_GRID);
      try {
        return {
          shape: ensureMultiPolygon(geom, snapped, MIN_ISLAND_PX2),
          repaired: true,
          grid: REPAIRED_GRID,
        };
      } finally {
        geom.dispose(snapped);
      }
    } finally {
      geom.dispose(valid);
    }
  } finally {
    geom.dispose(original);
  }
}

/**
 * FS:995-1006 `shrink_or_grow_shape`: `shape` buffered by `amount` px, or `shape` itself when the
 * amount is 0 or the buffer empties it, as a new MultiPolygon the caller disposes. `grid` is the
 * shape's precision grid (`buildFillShape`).
 */
function shrinkOrGrow(geom: Geom, shape: GeomHandle, amount: number, grid: number): GeomHandle {
  if (!amount) return ensureMultiPolygon(geom, shape);
  // Upstream's island is a part of set_precision's result and keeps its fixed precision model,
  // so GEOS rounds the buffer's coordinates to that grid. Our islands are rebuilt from
  // coordinates (floating); a pointwise set_precision (the coordinates are on the grid already,
  // so it only restores the model) makes GEOS buffer exactly as upstream does.
  const fixed = geom.setPrecision(shape, grid, 'pointwise');
  let buffered: GeomHandle | undefined;
  try {
    buffered = geom.buffer(fixed, amount);
    // changing the size can empty the shape; then the original shape is used
    return ensureMultiPolygon(geom, geom.isEmpty(buffered) ? shape : buffered);
  } finally {
    geom.dispose(fixed);
    if (buffered !== undefined) geom.dispose(buffered);
  }
}

/** The polygons of a MultiPolygon, each a new handle; the caller disposes them. */
function polygons(geom: Geom, multi: GeomHandle): GeomHandle[] {
  const out: GeomHandle[] = [];
  const n = geom.isEmpty(multi) ? 0 : geom.numParts(multi);
  try {
    for (let i = 0; i < n; i++) out.push(geom.part(multi, i));
  } catch (e) {
    geom.dispose(...out);
    throw e;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Element

/** The fill's params in upstream's px and radians. */
interface PxParams {
  angle: number;
  rowSpacing: number;
  endRowSpacing: number | null;
  maxStitchLength: number;
  runningStitchLength: number;
  runningStitchTolerance: number;
  pullCompPx: [number, number];
  pullCompPercent: [number, number];
  expand: number;
  underlayAngles: number[];
  underlayRowSpacing: number;
  underlayMaxStitchLength: number;
  underlayInset: number;
}

/** get_float_param's mm → px (`value * PIXELS_PER_MM`, Ruling R9) with the floors in px. */
function toPx(p: FillParams): PxParams {
  const px = (mm: number): number => mm * PIXELS_PER_MM;
  const angle = radians(p.angleDeg);
  const rowSpacing = Math.max(px(p.rowSpacingMM), MIN_SPACING_MM * PIXELS_PER_MM);
  const maxStitchLength = Math.max(px(p.maxStitchLengthMM), MIN_SPACING_MM * PIXELS_PER_MM);
  return {
    angle,
    rowSpacing,
    endRowSpacing: p.endRowSpacingMM ? px(p.endRowSpacingMM) : null,
    maxStitchLength,
    runningStitchLength: Math.max(px(p.runningStitchLengthMM), RUNNING_FLOOR_PX),
    runningStitchTolerance: Math.max(px(p.runningStitchToleranceMM), RUNNING_FLOOR_PX),
    pullCompPx: [px(p.pullCompMM[0]), px(p.pullCompMM[1])],
    // FS:1215: tatami gets the percentage / 100
    pullCompPercent: [p.pullCompPercent[0] / 100, p.pullCompPercent[1] / 100],
    expand: px(p.expandMM),
    // FS:696: the default is [angle + pi / 2]
    underlayAngles:
      p.underlayAnglesDeg === null ? [angle + Math.PI / 2.0] : p.underlayAnglesDeg.map(radians),
    // FS:722, FS:732: `or`, so 0 or None means the default, with no floor
    underlayRowSpacing: p.underlayRowSpacingMM ? px(p.underlayRowSpacingMM) : rowSpacing * 3,
    underlayMaxStitchLength: p.underlayMaxStitchLengthMM
      ? px(p.underlayMaxStitchLengthMM)
      : maxStitchLength,
    underlayInset: px(p.underlayInsetMM),
  };
}

/**
 * Stitch a fill (flattened rings in mm; F§1) with tatami, as upstream's `to_stitch_groups`
 * (FS:1052) does: islands nearest the previous stitch first (else leftmost first), each with one
 * underlay group per underlay angle on its inset shape and one top group per polygon of its
 * expanded shape, every group starting from the last stitch so far; an island ends at its
 * nearest point to the next island, the last one at the next element (`ctx.next`). Locks are
 * applied later, at plan assembly; only the top groups carry `forceLock`.
 *
 * Bad params or non-finite coordinates (context included) throw InvalidPlanError, even when
 * there is nothing to stitch; a fill over the tatami budgets throws InvalidPlanError
 * (`fill too large: …`). A shape with nothing to stitch gives no groups and a `not-stitchable`
 * diagnostic; malformed rings never throw. `fill: false` gives nothing at all.
 */
export function stitchFill(
  rings: Pt[][],
  params: FillParams,
  color: Thread,
  geom: Geom,
  ctx?: FillContext,
): FillResult {
  const p = normalizeParams(params);
  checkRings(rings, 'fill rings');
  const frame = checkContext(ctx);
  // FS:1056: they disabled fill stitching
  if (!p.fill) return { groups: [], diagnostics: [] };

  const diagnostics: FillDiagnostic[] = [];
  // FS:1110: any other fill method falls through to tatami (here, its underlay too)
  if (p.fillMethod !== 'tatami_fill') diagnostics.push({ code: 'unsupported-fill-method' });

  const toPxPt = (q: Pt): Pt => ({
    x: (q.x - frame.originMM.x) * frame.pxPerMM,
    y: (q.y - frame.originMM.y) * frame.pxPerMM,
  });
  const toMM = (q: Pt): Pt => ({
    x: q.x / frame.pxPerMM + frame.originMM.x,
    y: q.y / frame.pxPerMM + frame.originMM.y,
  });
  const firstPoint = rings.find((r) => r.length > 0)?.[0];
  const notStitchable = (): FillResult => ({
    groups: [],
    diagnostics: [
      ...diagnostics,
      firstPoint
        ? { code: 'not-stitchable', point: { ...firstPoint } }
        : { code: 'not-stitchable' },
    ],
  });

  const { shape, repaired, grid } = buildFillShape(
    geom,
    rings.map((r) => r.map(toPxPt)),
  );
  // issue #41: each pass's pull-compensated shape, made once for its estimate and its stitches
  const pullComp = new PullCompCache(geom);
  try {
    if (repaired) diagnostics.push({ code: 'repaired-shape', point: { ...firstPoint! } });
    if (geom.isEmpty(shape)) return notStitchable();

    const px = toPx(p);
    const start = ctx?.previousStitch ? toPxPt(ctx.previousStitch) : undefined;
    const ledger = openElementBudget(geom, shape, grid, p, px, pullComp);
    const finalEnd = endingPoint(geom, shape, ctx?.next, toPxPt);
    const groups = stitchIslands(
      geom,
      shape,
      grid,
      p,
      px,
      start,
      finalEnd,
      ledger,
      pullComp,
      ctx?.passes,
    ).map((g) => ({ ...g, color, stitches: g.stitches.map(toMM) }));
    if (p.minJumpLengthMM !== undefined) {
      for (const g of groups) g.minJumpLengthMM = p.minJumpLengthMM;
    }
    if (p.minStitchLengthMM !== undefined) {
      for (const g of groups) g.minStitchLengthMM = p.minStitchLengthMM;
    }
    // R15: every tatami pass came back empty
    if (groups.length === 0) return notStitchable();
    return { groups, diagnostics };
  } finally {
    pullComp.dispose();
    geom.dispose(shape);
  }
}

/**
 * next_stitch (EL:784) then get_ending_point (FS:1032): for a next fill
 * `nearest_points(next.shape, self.shape)[1]`, for a next point `nearest_points(point,
 * self.shape)[1]`; undefined without a next element, or when the next fill's shape is empty
 * (upstream catches the ValueError).
 */
function endingPoint(
  geom: Geom,
  shape: GeomHandle,
  next: FillContext['next'],
  toPxPt: (q: Pt) => Pt,
): Pt | undefined {
  if (next === undefined) return undefined;
  const other =
    next.kind === 'fill'
      ? buildFillShape(
          geom,
          next.rings.map((r) => r.map(toPxPt)),
        ).shape
      : geom.point(toPxPt(next.point));
  try {
    if (geom.isEmpty(other)) return undefined;
    return geom.nearestPoints(other, shape)[1];
  } finally {
    geom.dispose(other);
  }
}

/**
 * Not upstream (no input may hang; final review I1, issue #37): `tatamiFill` holds each pass to the
 * fill budgets, but an element makes a pass per island, underlay angle and polygon. Sum every
 * pass's stitch and work estimates (`tatamiEstimates`: on the shape each pass grates, after pull
 * compensation) and throw `InvalidPlanError('fill too large: …')` above the same budgets, before
 * any pass is stitched. Returns the element's work ledger, which the passes then charge with their
 * eulerizing and any outline-only travel (`FillWorkLedger`).
 */
function openElementBudget(
  geom: Geom,
  shape: GeomHandle,
  grid: number,
  p: FillParams,
  px: PxParams,
  pullComp: PullCompCache,
): FillWorkLedger {
  let stitches = 0;
  let work = 0;
  let passes = 0;
  const add = (part: GeomHandle, args: TatamiArgs): void => {
    if (geom.isEmpty(part)) return; // tatamiFill stitches nothing there
    const estimate = tatamiEstimates(geom, part, args, pullComp);
    stitches += estimate.stitches;
    work += estimate.work;
    passes++;
  };
  const islands = polygons(geom, shape);
  try {
    for (const island of islands) {
      if (p.fillUnderlay) {
        for (const under of eachPolygon(geom, island, -px.underlayInset, grid)) {
          for (const angle of px.underlayAngles) add(under, underlayArgs(p, px, angle, undefined));
        }
      }
      for (const top of eachPolygon(geom, island, px.expand, grid)) {
        add(top, topArgs(p, px, undefined, undefined));
      }
    }
  } finally {
    geom.dispose(...islands);
  }
  if (stitches > FILL_STITCH_BUDGET) {
    throw new InvalidPlanError(
      `fill too large: about ${Math.round(stitches)} stitches over ${passes} passes (the limit is ${FILL_STITCH_BUDGET})`,
    );
  }
  if (work > FILL_WORK_BUDGET) {
    throw new InvalidPlanError(
      `fill too large: work ${work.toExponential(2)} over ${passes} passes (the limit is ${FILL_WORK_BUDGET.toExponential(0)})`,
    );
  }
  return new FillWorkLedger(work, passes);
}

/** A stitch group in px, before the colour and the mm conversion. */
type PxGroup = Omit<StitchGroup, 'color'>;

/**
 * FS:1060-1113, the tatami path of to_stitch_groups. `shape` is a non-empty MultiPolygon snapped to
 * `grid`.
 */
function stitchIslands(
  geom: Geom,
  shape: GeomHandle,
  grid: number,
  p: FillParams,
  px: PxParams,
  previousStitch: Pt | undefined,
  finalEnd: Pt | undefined,
  ledger: FillWorkLedger,
  pullComp: PullCompCache,
  passes: FillPassMemo | undefined,
): PxGroup[] {
  const groups: PxGroup[] = [];
  const islands = polygons(geom, shape);
  try {
    // FS:1070-1074: sort shapes to get a nicer routing (stable)
    let keys: number[];
    if (previousStitch) {
      const point = geom.point(previousStitch);
      try {
        keys = islands.map((s) => geom.distance(s, point));
      } finally {
        geom.dispose(point);
      }
    } else {
      keys = islands.map((s) => geom.bounds(s)[0]);
    }
    const order = islands.map((_, i) => i).sort((a, b) => keys[a]! - keys[b]!);
    const sorted = order.map((i) => islands[i]!);

    // the last stitch of the last group so far (FS:1021 get_starting_point)
    let lastStitch = previousStitch;
    for (let i = 0; i < sorted.length; i++) {
      const island = sorted[i]!;
      // upstream quirk: each island starts from the last group produced, not from the previous
      // island's planned end (F§5.5)
      let start = lastStitch;
      const end = i < sorted.length - 1 ? geom.nearestPoints(island, sorted[i + 1]!)[0] : finalEnd;

      if (p.fillUnderlay) {
        for (const under of eachPolygon(geom, island, -px.underlayInset, grid)) {
          // FS:1159-1189 do_underlay: one group per angle, each starting where the last ended
          for (const angle of px.underlayAngles) {
            const stitches = tatamiFill(
              geom,
              under,
              underlayArgs(p, px, angle, start),
              ledger,
              pullComp,
              passes,
            );
            // F§6: a pass with no stitches is skipped and the start carried on
            if (stitches.length === 0) continue;
            groups.push({
              stitches,
              lockStart: p.lockStart,
              lockEnd: p.lockEnd,
              forceLock: false,
            });
            start = stitches[stitches.length - 1];
          }
        }
      }

      for (const top of eachPolygon(geom, island, px.expand, grid)) {
        // upstream quirk: `start` is not advanced between the polygons of one expanded island
        // (F§5.6)
        const stitches = tatamiFill(
          geom,
          top,
          topArgs(p, px, start, end),
          ledger,
          pullComp,
          passes,
        );
        if (stitches.length === 0) continue;
        groups.push({
          stitches,
          lockStart: p.lockStart,
          lockEnd: p.lockEnd,
          forceLock: p.forceLock,
        });
      }
      // FS:1113: previous_stitch_group = stitch_groups[-1]
      const lastGroup = groups[groups.length - 1];
      if (lastGroup) lastStitch = lastGroup.stitches[lastGroup.stitches.length - 1];
    }
  } finally {
    geom.dispose(...islands);
  }
  return groups;
}

/**
 * The polygons of `island` shrunk or grown by `amount` px (an empty result keeps the island),
 * yielded one at a time and disposed after each step and on early exit.
 */
function* eachPolygon(
  geom: Geom,
  island: GeomHandle,
  amount: number,
  grid: number,
): Generator<GeomHandle> {
  const multi = shrinkOrGrow(geom, island, amount, grid);
  let parts: GeomHandle[] = [];
  try {
    parts = polygons(geom, multi);
    for (const part of parts) yield part;
  } finally {
    geom.dispose(...parts, multi);
  }
}

/** FS:1171-1185: the underlay's tatami_fill arguments (no ending point, gap fill or compensation). */
function underlayArgs(
  p: FillParams,
  px: PxParams,
  angle: number,
  start: Pt | undefined,
): TatamiArgs {
  const args: TatamiArgs = {
    angle,
    rowSpacing: px.underlayRowSpacing,
    // FS:1177: the underlay row spacing is passed as end_row_spacing too
    endRowSpacing: px.underlayRowSpacing,
    maxStitchLength: px.underlayMaxStitchLength,
    runningStitchLength: px.runningStitchLength,
    runningStitchTolerance: px.runningStitchTolerance,
    staggers: p.staggers,
    skipLast: p.underlaySkipLast,
    underpath: p.underlayUnderpath,
    gapFillRows: 0,
    pullCompPx: [0, 0],
    pullCompPercent: [0, 0],
  };
  if (start) args.start = start;
  return args;
}

/** FS:1197-1218: the top layer's tatami_fill arguments. */
function topArgs(
  p: FillParams,
  px: PxParams,
  start: Pt | undefined,
  end: Pt | undefined,
): TatamiArgs {
  const args: TatamiArgs = {
    angle: px.angle,
    rowSpacing: px.rowSpacing,
    endRowSpacing: px.endRowSpacing,
    maxStitchLength: px.maxStitchLength,
    runningStitchLength: px.runningStitchLength,
    runningStitchTolerance: px.runningStitchTolerance,
    staggers: p.staggers,
    skipLast: p.skipLast,
    underpath: p.underpath,
    gapFillRows: p.gapFillRows,
    pullCompPx: px.pullCompPx,
    pullCompPercent: px.pullCompPercent,
  };
  if (start) args.start = start;
  if (end) args.end = end;
  return args;
}
