// Safety checks on a finished stitch plan (spec section 6.3 and 8.3), ported from
// legacy/Embroidery-Maker.html safetyPass, the outside-hoop test in runPlan and the small-letter
// warning (FABRICS.minLetter) (Ken's MVP, GPL-3.0-or-later). Plans are 0.1 mm, hoop-centred, y down.
//
// Differences from legacy, on purpose:
// - Tiny stitches inside the first and last TIE_GUARD stitches of a run are kept: they are the
//   tie-in and tie-off (lock stitches), which spec section 8.3 requires on every colour block.
//   Legacy's raster engine made no lock stitches.
// - Dense spots are reported with their cell centres, so the UI can point at them.
import type { FabricPreset } from '../design/fabrics';
import type { Hoop } from '../design/hoops';
import type { DesignDoc } from '../design/types';
import type { StitchPlan, StitchRecord } from '../plan/types';

/** A stitch closer than this (0.1 mm units) to the last needle position is removed (legacy: 3). */
export const MIN_STITCH_UNITS = 3;
/** Stitches at each end of a run that are never removed (the longest lock pattern has 9 points). */
export const TIE_GUARD = 10;
/** Dense-spot grid cell, 0.1 mm units (1 mm), and the most needle holes a cell may take. */
export const DENSE_CELL_UNITS = 10;
export const DENSE_LIMIT = 45;
/** How far past the hoop's edge, in mm, a needle position may go before it counts as outside. */
export const HOOP_SLACK_MM = 0.5;
/** Legacy measures a letter's height as 0.7 of the font size. */
export const LETTER_HEIGHT_RATIO = 0.7;

export type SafetyWarning =
  | { code: 'tiny-stitches-removed'; count: number }
  | { code: 'dense-spots'; count: number; worst: number }
  | { code: 'outside-hoop'; count: number }
  | { code: 'small-letters'; objectId: number; letterMM: number; minLetterMM: number };

/**
 * Remove stitches under 0.3 mm from the previous stitch or jump (legacy safetyPass), except the
 * tie stitches at the ends of each run of stitches. Returns a new plan; threads are shared.
 */
export function cleanTinyStitches(
  plan: StitchPlan,
  minUnits = MIN_STITCH_UNITS,
): { plan: StitchPlan; removed: number } {
  const recs = plan.records;
  // Position of each stitch within its run, from the start and from the end.
  const fromStart = new Int32Array(recs.length);
  const fromEnd = new Int32Array(recs.length);
  for (let i = 0, k = 0; i < recs.length; i++)
    k = recs[i]!.cmd === 'stitch' ? (fromStart[i] = k) + 1 : 0;
  for (let i = recs.length - 1, k = 0; i >= 0; i--)
    k = recs[i]!.cmd === 'stitch' ? (fromEnd[i] = k) + 1 : 0;

  const out: StitchRecord[] = [];
  let last: StitchRecord | null = null;
  let removed = 0;
  recs.forEach((rec, i) => {
    if (
      rec.cmd === 'stitch' &&
      last &&
      fromStart[i]! >= TIE_GUARD &&
      fromEnd[i]! >= TIE_GUARD &&
      Math.hypot(rec.x - last.x, rec.y - last.y) < minUnits
    ) {
      removed++;
      return;
    }
    out.push(rec);
    if (rec.cmd === 'stitch' || rec.cmd === 'jump') last = rec;
  });
  return { plan: removed ? { ...plan, records: out } : plan, removed };
}

/** 1 mm cells with more than 45 needle holes (legacy safetyPass). Spot centres are in mm. */
export function findDenseSpots(
  plan: StitchPlan,
  limit = DENSE_LIMIT,
): { hot: number; worst: number; spots: { x: number; y: number; count: number }[] } {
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
  const spots: { x: number; y: number; count: number }[] = [];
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
): { outside: boolean; count: number } {
  const hx = (hoop.w / 2 + HOOP_SLACK_MM) * 10;
  const hy = (hoop.h / 2 + HOOP_SLACK_MM) * 10;
  let count = 0;
  for (const r of plan.records)
    if ((r.cmd === 'stitch' || r.cmd === 'jump') && (Math.abs(r.x) > hx || Math.abs(r.y) > hy))
      count++;
  return { outside: count > 0, count };
}

/** Visible text whose letters are shorter than the fabric's minimum (legacy pSizeWarn). */
export function findSmallText(
  doc: Pick<DesignDoc, 'objects'>,
  fabric: Pick<FabricPreset, 'minLetter'>,
): Extract<SafetyWarning, { code: 'small-letters' }>[] {
  const out: Extract<SafetyWarning, { code: 'small-letters' }>[] = [];
  for (const o of doc.objects) {
    if (o.type !== 'text' || o.hidden || !o.text.trim()) continue;
    const letterMM = Math.round(o.size * LETTER_HEIGHT_RATIO * 1e6) / 1e6;
    if (letterMM < fabric.minLetter)
      out.push({ code: 'small-letters', objectId: o.id, letterMM, minLetterMM: fabric.minLetter });
  }
  return out;
}

export interface SafetyOptions {
  hoop?: Pick<Hoop, 'w' | 'h'>;
  fabric?: Pick<FabricPreset, 'minLetter'>;
  /** The design, for the small-letter check (needs `fabric`). */
  doc?: Pick<DesignDoc, 'objects'>;
}

export interface SafetyResult {
  /** The plan with tiny stitches removed. */
  plan: StitchPlan;
  warnings: SafetyWarning[];
  /** The numbers legacy's export screen shows. */
  summary: { removed: number; hot: number; worst: number; outside: boolean };
}

/** Every check, in legacy's order: clean up, then look for dense spots, the hoop and small text. */
export function checkPlanSafety(plan: StitchPlan, opts: SafetyOptions = {}): SafetyResult {
  const { plan: cleaned, removed } = cleanTinyStitches(plan);
  const dense = findDenseSpots(cleaned);
  const hoop = opts.hoop ? findOutsideHoop(cleaned, opts.hoop) : { outside: false, count: 0 };
  const warnings: SafetyWarning[] = [];
  if (removed) warnings.push({ code: 'tiny-stitches-removed', count: removed });
  if (dense.hot) warnings.push({ code: 'dense-spots', count: dense.hot, worst: dense.worst });
  if (hoop.outside) warnings.push({ code: 'outside-hoop', count: hoop.count });
  if (opts.doc && opts.fabric) warnings.push(...findSmallText(opts.doc, opts.fabric));
  return {
    plan: cleaned,
    warnings,
    summary: { removed, hot: dense.hot, worst: dense.worst, outside: hoop.outside },
  };
}
