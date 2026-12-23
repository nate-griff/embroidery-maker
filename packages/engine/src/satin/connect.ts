// Ported from Ink/Stitch v3.3.0 lib/elements/satin_column.py (add_running_stitches and
// connect_and_add, lines 1925-1938) (GPL-3)

import { InvalidPlanError } from '../errors';
import { dist, type Pt } from '../geometry/point';
import { splitSegmentEvenDist } from './split';

/**
 * Travel from `from` to `to` with even running stitches no longer than `runLenMM`, appending them
 * and `to` to `out`. A gap no longer than the running length adds nothing (the caller's next
 * stitch joins it directly).
 */
export function addRunningStitches(from: Pt, to: Pt, out: Pt[], runLenMM: number): void {
  if (!Number.isFinite(runLenMM) || runLenMM <= 0) {
    throw new InvalidPlanError('running stitch length must be a finite number > 0');
  }
  if (dist(from, to) > runLenMM) {
    for (const q of splitSegmentEvenDist(from, to, runLenMM)) out.push(q);
    out.push(to);
  }
}

/**
 * A new array: `group`, connecting running stitches, then `next`. Neither input is changed. Over a
 * long gap the junction point appears twice, as upstream; the plan's duplicate filter removes it.
 */
export function connectAndAdd(group: readonly Pt[], next: readonly Pt[], runLenMM: number): Pt[] {
  const out = [...group];
  if (next.length === 0) return out;
  if (out.length > 0) addRunningStitches(out[out.length - 1]!, next[0]!, out, runLenMM);
  for (const q of next) out.push(q);
  return out;
}
