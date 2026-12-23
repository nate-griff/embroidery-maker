// Safety checks on a finished stitch plan (spec section 6.3 and 8.3), ported from
// legacy/Embroidery-Maker.html safetyPass and the small-letter warning (FABRICS.minLetter) (the legacy app's
// MVP, GPL-3.0-or-later). The outside-hoop check follows legacy's rule (half the hoop plus 0.5 mm,
// rasterizeDesign) but tests needle positions, not object boxes: a lock stitch reaching past the
// edge is outside too. Plans are 0.1 mm, hoop-centred, y down.
//
// Differences from legacy, on purpose:
// - Lock stitches (tie-in and tie-off, spec section 8.3) are kept. With a `ties` mask from
//   `assemblePlanDetailed` exactly the masked records are kept; without one, tiny stitches inside the
//   first and last TIE_GUARD stitches of a run are kept instead. Legacy's raster engine made no
//   lock stitches.
// - Dense spots are reported with their cell centres, so the UI can point at them.
import { InvalidPlanError } from '../errors';
import { LETTER_HEIGHT_RATIO, type FabricPreset } from '../design/fabrics';
import type { Hoop } from '../design/hoops';
import type { DesignDoc } from '../design/types';
import { legacyMinSizeMM, legacyStrokeMinSizeMM } from '../legacyfonts/minSize';
import type { StitchPlan, StitchRecord } from '../plan/types';

/** A stitch closer than this (0.1 mm units) to the last needle position is removed (legacy: 3). */
export const MIN_STITCH_UNITS = 3;
/**
 * Stitches at each end of a run that are never removed. No built-in lock adds more than 6 points at
 * a run end (half_stitch 5 at the start and 4 at the end, arrow and cross 6). Only used when no
 * `ties` mask is given; a mask from `assemblePlanDetailed` frees short runs completely.
 */
export const TIE_GUARD = 6;
/** Dense-spot grid cell, 0.1 mm units (1 mm), and the most needle holes a cell may take. */
export const DENSE_CELL_UNITS = 10;
export const DENSE_LIMIT = 45;
/** How far past the hoop's edge, in mm, a needle position may go before it counts as outside. */
export const HOOP_SLACK_MM = 0.5;
// Defined beside FABRICS (legacyfonts/minSize uses it too); re-exported here, where it always lived.
export { LETTER_HEIGHT_RATIO };

export type SafetyWarning =
  | { code: 'tiny-stitches-removed'; count: number }
  | { code: 'dense-spots'; count: number; worst: number; spots: DenseSpot[] }
  | { code: 'outside-hoop'; count: number; boundsMM: [number, number, number, number] }
  | { code: 'small-letters'; objectId: number; letterMM: number; minLetterMM: number }
  | { code: 'thin-strokes'; objectId: number; sizeMM: number; minSizeMM: number; fontId: string };

/** A 1 mm cell with too many needle holes: its centre in mm and its hole count. */
export interface DenseSpot {
  x: number;
  y: number;
  count: number;
}

/**
 * Remove stitches under 0.3 mm from the previous stitch or jump (legacy safetyPass), except lock
 * stitches. With `ties` (one flag per record, from `assemblePlanDetailed`) only the flagged records
 * are protected; without it the first and last TIE_GUARD stitches of each run are. A mask of
 * another length is InvalidPlanError (#64: it was read as unprotected). Returns a new plan;
 * threads are shared. `kept[j]` is the index in `plan.records` of the cleaned plan's record `j`,
 * so `ties` and any other per-record mask can follow it (`kept.map((i) => ties[i])`).
 */
export function cleanTinyStitches(
  plan: StitchPlan,
  ties?: readonly boolean[],
  minUnits = MIN_STITCH_UNITS,
): { plan: StitchPlan; removed: number; kept: number[] } {
  const recs = plan.records;
  if (ties && ties.length !== recs.length) {
    throw new InvalidPlanError(`lock mask has ${ties.length} flags for ${recs.length} records`);
  }
  // Position of each stitch within its run, from the start and from the end (guard mode only).
  const fromStart = new Int32Array(recs.length);
  const fromEnd = new Int32Array(recs.length);
  if (!ties) {
    for (let i = 0, k = 0; i < recs.length; i++)
      k = recs[i]!.cmd === 'stitch' ? (fromStart[i] = k) + 1 : 0;
    for (let i = recs.length - 1, k = 0; i >= 0; i--)
      k = recs[i]!.cmd === 'stitch' ? (fromEnd[i] = k) + 1 : 0;
  }

  const out: StitchRecord[] = [];
  const kept: number[] = [];
  let last: StitchRecord | null = null;
  let removed = 0;
  recs.forEach((rec, i) => {
    const protectedRec = ties
      ? ties[i] === true
      : fromStart[i]! < TIE_GUARD || fromEnd[i]! < TIE_GUARD;
    if (
      rec.cmd === 'stitch' &&
      last &&
      !protectedRec &&
      Math.hypot(rec.x - last.x, rec.y - last.y) < minUnits
    ) {
      removed++;
      return;
    }
    out.push(rec);
    kept.push(i);
    if (rec.cmd === 'stitch' || rec.cmd === 'jump') last = rec;
  });
  return { plan: removed ? { ...plan, records: out } : plan, removed, kept };
}

/** 1 mm cells with more than 45 needle holes (legacy safetyPass). Spot centres are in mm. */
export function findDenseSpots(
  plan: StitchPlan,
  limit = DENSE_LIMIT,
): { hot: number; worst: number; spots: DenseSpot[] } {
  const cells = new Map<string, { cx: number; cy: number; count: number }>();
  for (const r of plan.records) {
    if (r.cmd !== 'stitch') continue;
    const cx = Math.floor(r.x / DENSE_CELL_UNITS);
    const cy = Math.floor(r.y / DENSE_CELL_UNITS);
    const key = `${cx},${cy}`;
    const c = cells.get(key);
    if (c) c.count++;
    else cells.set(key, { cx, cy, count: 1 });
  }
  let worst = 0;
  const spots: DenseSpot[] = [];
  const mm = DENSE_CELL_UNITS / 10;
  for (const c of cells.values()) {
    worst = Math.max(worst, c.count);
    if (c.count > limit) spots.push({ x: (c.cx + 0.5) * mm, y: (c.cy + 0.5) * mm, count: c.count });
  }
  spots.sort((a, b) => b.count - a.count || a.y - b.y || a.x - b.x);
  return { hot: spots.length, worst, spots };
}

/** Stitches and jumps beyond the hoop's half width or height plus 0.5 mm (legacy runPlan). */
export function findOutsideHoop(
  plan: StitchPlan,
  hoop: Pick<Hoop, 'w' | 'h'>,
): { outside: boolean; count: number; boundsMM: [number, number, number, number] } {
  const hx = (hoop.w / 2 + HOOP_SLACK_MM) * 10;
  const hy = (hoop.h / 2 + HOOP_SLACK_MM) * 10;
  let count = 0;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of plan.records)
    if ((r.cmd === 'stitch' || r.cmd === 'jump') && (Math.abs(r.x) > hx || Math.abs(r.y) > hy)) {
      count++;
      [x0, y0, x1, y1] = [
        Math.min(x0, r.x),
        Math.min(y0, r.y),
        Math.max(x1, r.x),
        Math.max(y1, r.y),
      ];
    }
  const mm = (v: number) => (v === 0 ? 0 : v / 10);
  return {
    outside: count > 0,
    count,
    boundsMM: count ? [mm(x0), mm(y0), mm(x1), mm(y1)] : [0, 0, 0, 0],
  };
}

/** Visible text whose letters are shorter than the fabric's minimum (legacy pSizeWarn). */
export function findSmallText(
  doc: Pick<DesignDoc, 'objects'>,
  fabric: Pick<FabricPreset, 'minLetter'>,
): Extract<SafetyWarning, { code: 'small-letters' }>[] {
  const out: Extract<SafetyWarning, { code: 'small-letters' }>[] = [];
  for (const o of doc.objects) {
    if (o.type !== 'text' || o.hidden || !o.text.trim()) continue;
    // Rounded to 1e-6 mm, where legacy compares `size * 0.7` directly: the size the warning
    // suggests, minLetter / 0.7, gives 5.999999999999999 for a 6 mm minimum, and legacy warned
    // again at it. No difference for any other size a person types (#43).
    const letterMM = Math.round(o.size * LETTER_HEIGHT_RATIO * 1e6) / 1e6;
    if (letterMM < fabric.minLetter)
      out.push({ code: 'small-letters', objectId: o.id, letterMM, minLetterMM: fabric.minLetter });
  }
  return out;
}

/**
 * Visible text in one of legacy fonts set smaller than its thin strokes allow (K§4.3): the strokes
 * would be narrower than the fabric's `minStrokeMM`. `minSizeMM` is the font's whole minimum
 * (`legacyMinSizeMM`, the letter rule included), in font-size mm like `sizeMM`. Fonts that are not
 * the legacy app's, or have no metrics, are skipped.
 */
export function findThinText(
  doc: Pick<DesignDoc, 'objects'>,
  fabric: Pick<FabricPreset, 'minLetter'>,
): Extract<SafetyWarning, { code: 'thin-strokes' }>[] {
  const out: Extract<SafetyWarning, { code: 'thin-strokes' }>[] = [];
  for (const o of doc.objects) {
    if (o.type !== 'text' || o.hidden || !o.text.trim()) continue;
    const stroke = legacyStrokeMinSizeMM(o.font, fabric);
    const minSizeMM = legacyMinSizeMM(o.font, fabric);
    if (stroke === null || minSizeMM === null || !(o.size < stroke)) continue;
    out.push({ code: 'thin-strokes', objectId: o.id, sizeMM: o.size, minSizeMM, fontId: o.font });
  }
  return out;
}

/**
 * Both size warnings, at most one per object: when an object gets both, only the one with the
 * larger minimum stays, compared in font-size mm (small-letters' minimum is minLetter / 0.7). On a
 * tie small-letters stays, since the thin strokes then ask for nothing more than the letter rule.
 */
function sizeWarnings(
  doc: Pick<DesignDoc, 'objects'>,
  fabric: Pick<FabricPreset, 'minLetter'>,
): SafetyWarning[] {
  const small = findSmallText(doc, fabric);
  const thin = findThinText(doc, fabric);
  const thinMin = new Map(thin.map((w) => [w.objectId, w.minSizeMM]));
  const smallMin = new Map(
    small.map((w) => [w.objectId, w.minLetterMM / LETTER_HEIGHT_RATIO] as const),
  );
  return [
    ...small.filter((w) => !(thinMin.get(w.objectId)! > smallMin.get(w.objectId)!)),
    ...thin.filter((w) => !smallMin.has(w.objectId) || w.minSizeMM > smallMin.get(w.objectId)!),
  ];
}

export interface SafetyOptions {
  hoop?: Pick<Hoop, 'w' | 'h'>;
  fabric?: Pick<FabricPreset, 'minLetter'>;
  /** The design, for the small-letter and thin-stroke checks (needs `fabric`). */
  doc?: Pick<DesignDoc, 'objects'>;
  /** Lock-stitch mask from `assemblePlanDetailed`, one flag per record; replaces the TIE_GUARD guess. */
  ties?: boolean[];
}

export interface SafetyResult {
  /** The plan with tiny stitches removed. */
  plan: StitchPlan;
  /** For each record of `plan`, its index in the plan that was checked (see `cleanTinyStitches`). */
  kept: number[];
  warnings: SafetyWarning[];
  /** The numbers legacy's export screen shows. */
  summary: { removed: number; hot: number; worst: number; outside: boolean };
}

/**
 * Every check, in legacy's order: clean up, then look for dense spots, the hoop and small text
 * (small letters and thin strokes, one size warning per object).
 */
export function checkPlanSafety(plan: StitchPlan, opts: SafetyOptions = {}): SafetyResult {
  const { plan: cleaned, removed, kept } = cleanTinyStitches(plan, opts.ties);
  const dense = findDenseSpots(cleaned);
  const hoop = opts.hoop ? findOutsideHoop(cleaned, opts.hoop) : null;
  const warnings: SafetyWarning[] = [];
  if (removed) warnings.push({ code: 'tiny-stitches-removed', count: removed });
  if (dense.hot)
    warnings.push({
      code: 'dense-spots',
      count: dense.hot,
      worst: dense.worst,
      spots: dense.spots,
    });
  if (hoop?.outside)
    warnings.push({ code: 'outside-hoop', count: hoop.count, boundsMM: hoop.boundsMM });
  if (opts.doc && opts.fabric) warnings.push(...sizeWarnings(opts.doc, opts.fabric));
  return {
    plan: cleaned,
    kept,
    warnings,
    summary: { removed, hot: dense.hot, worst: dense.worst, outside: hoop?.outside ?? false },
  };
}
