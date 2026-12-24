// Ported from Ink/Stitch v3.3.0 lib/elements/fill_stitch.py (GPL-3)
//
// The fill element (F§1), tatami only: to_stitch_groups with do_underlay and do_tatami_fill
// (FS:1052-1218), plus next_stitch (EL:784) of lib/elements/element.py. The params are in
// ./fillParams and the shape in ./fillShape (#34); the param getters, locks and min jump are in
// ./attributes. Cited as FS below.
//
// `fillParamsFromAttributes` takes a plain record of SVG attributes (no DOM), so Stage 6's SVG
// import can reuse it. `stitchFill` takes flattened rings in mm, moves them into the fill's px
// frame (F§0), builds the shape, and stitches it island by island with `tatamiFill`; the groups
// come back in mm.
//
// Deviations (AGENTS.md; the params' and the shape's own are in their files): a pass that makes no
// stitches gives no group (F§6: upstream raises on `stitches[-1]` after an empty underlay); a
// non-tatami fill_method stitches as tatami with a diagnostic; the clip path, the starting/ending
// point commands, gradients and randomness are not ported.

import { InvalidPlanError } from '../errors';
import type { FillPassMemo } from '../fill/prepMemo';
import {
  FILL_STITCH_BUDGET,
  FILL_WORK_BUDGET,
  FillWorkLedger,
  PullCompCache,
  tatamiEstimates,
  tatamiFill,
  type TatamiArgs,
} from '../fill/tatami';
import { DEFAULT_FRAME, type FillDiagnostic, type FillFrame, type FillParams } from '../fill/types';
import type { Geom, GeomHandle } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import type { Thread } from '../plan/types';
import type { StitchGroup } from '../stitchPlan/types';
import {
  checkPoint,
  checkRings,
  normalizeParams,
  toPx,
  topArgs,
  underlayArgs,
  type PxParams,
} from './fillParams';
import { buildFillShape, eachPolygon, polygons } from './fillShape';
import { paramValidators } from './validate';

export { fillParamsFromAttributes } from './fillParams';
export { buildFillShape } from './fillShape';

const { fail } = paramValidators('fill');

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
   * Not upstream (#97, #148): called, without waiting, between the steps of every tatami pass, so
   * a watcher can tell one long fill from a hung planner. It must not throw.
   */
  heartbeat?: () => void;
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

// ---------------------------------------------------------------------------------------------
// Element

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
    const ledger = openElementBudget(geom, shape, grid, p, px, pullComp, ctx?.heartbeat);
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
  heartbeat: (() => void) | undefined,
): FillWorkLedger {
  let stitches = 0;
  let work = 0;
  let passes = 0;
  const add = (part: GeomHandle, args: TatamiArgs): void => {
    if (geom.isEmpty(part)) return; // tatamiFill stitches nothing there
    heartbeat?.();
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
  return new FillWorkLedger(work, passes, heartbeat);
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
