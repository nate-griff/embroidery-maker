import type { Command, StitchPlan } from './types';

/** Only stitch and jump records move the needle to a meaningful position. */
const isPositioned = (cmd: Command): boolean => cmd === 'stitch' || cmd === 'jump';

export function countCommands(plan: StitchPlan): Record<Command, number> {
  const counts: Record<Command, number> = {
    stitch: 0,
    jump: 0,
    trim: 0,
    color: 0,
    stop: 0,
    end: 0,
  };
  for (const r of plan.records) counts[r.cmd]++;
  return counts;
}

/** [minX, minY, maxX, maxY] over stitch and jump records, or null if there are none. */
export function planBounds(plan: StitchPlan): [number, number, number, number] | null {
  let bounds: [number, number, number, number] | null = null;
  for (const r of plan.records) {
    if (!isPositioned(r.cmd)) continue;
    if (!bounds) bounds = [r.x, r.y, r.x, r.y];
    else {
      if (r.x < bounds[0]) bounds[0] = r.x;
      if (r.y < bounds[1]) bounds[1] = r.y;
      if (r.x > bounds[2]) bounds[2] = r.x;
      if (r.y > bounds[3]) bounds[3] = r.y;
    }
  }
  return bounds;
}

/**
 * Calls `visit(length, block)` for every stitch that has a previous positioned
 * record. Length is measured from that record (stitch or jump); trims and color
 * changes don't move the needle, and jumps themselves are never reported.
 */
function eachStitchLength(plan: StitchPlan, visit: (length: number, block: number) => void): void {
  let prev: { x: number; y: number } | null = null;
  let block = 0;
  for (const r of plan.records) {
    if (r.cmd === 'color') block++;
    if (!isPositioned(r.cmd)) continue;
    if (r.cmd === 'stitch' && prev) visit(Math.hypot(r.x - prev.x, r.y - prev.y), block);
    prev = r;
  }
}

/** Longest single stitch, in plan units (0.1 mm). */
export function maxStitchLength(plan: StitchPlan): number {
  let max = 0;
  eachStitchLength(plan, (len) => {
    if (len > max) max = len;
  });
  return max;
}

/** 1 + color records, or 0 when the plan has no stitches. */
export function blockCount(plan: StitchPlan): number {
  const counts = countCommands(plan);
  return counts.stitch === 0 ? 0 : 1 + counts.color;
}

/** Stitched thread length per color block, in mm. */
export function threadLengthsMM(plan: StitchPlan): number[] {
  const lengths: number[] = new Array<number>(blockCount(plan)).fill(0);
  eachStitchLength(plan, (len, block) => {
    if (block < lengths.length) lengths[block]! += len / 10;
  });
  return lengths;
}
