// The numbers the export screen shows for a finished plan: counts, threads, size and legacy's time
// estimate (legacy/Embroidery-Maker.html estMinutes, the original MVP, GPL-3.0-or-later).
import { countCommands, planBounds, threadLengthsMM } from '../plan/stats';
import type { StitchPlan } from '../plan/types';
import type { SafetyResult } from '../safety/checks';
import type { PlanStats } from './types';

/** Legacy estMinutes: max(1, round(stitches / 650 + trims × 6 / 60 + colors × 0.5)). */
export function estimateMinutes(stitches: number, trims: number, colors: number): number {
  return Math.max(1, Math.round(stitches / 650 + (trims * 6) / 60 + colors * 0.5));
}

/** Stats of `plan` (0.1 mm records); `colors` counts its threads, one per colour block. */
export function planStats(plan: StitchPlan, safety: SafetyResult['summary']): PlanStats {
  const c = countCommands(plan);
  const lengths = threadLengthsMM(plan);
  const perBlock = new Array<number>(plan.threads.length).fill(0);
  let block = 0;
  for (const r of plan.records) {
    if (r.cmd === 'color') block++;
    else if (r.cmd === 'stitch' && block < perBlock.length) perBlock[block]!++;
  }
  const b = planBounds(plan);
  return {
    stitches: c.stitch,
    trims: c.trim,
    jumps: c.jump,
    colors: plan.threads.length,
    stops: c.stop,
    threads: plan.threads.map((t, i) => ({
      rgb: t.rgb,
      stitches: perBlock[i]!,
      lengthMM: lengths[i] ?? 0,
    })),
    boundsMM: b && [b[0] / 10, b[1] / 10, b[2] / 10, b[3] / 10],
    minutes: estimateMinutes(c.stitch, c.trim, plan.threads.length),
    safety,
  };
}
