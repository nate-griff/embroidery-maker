import type { StitchPlan, StitchRecord, Thread } from '../plan/types';

/** Python's round(): halves go to the even neighbor (pyembroidery rounds coordinates with it). */
export function roundHalfEven(v: number): number {
  const r = Math.round(v);
  return (Math.abs(v % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r) + 0; // + 0 turns -0 into 0
}

/**
 * Formats that store no colors (EXP, DST) are read back with one neutral gray placeholder thread
 * per color block ("Color 1", "Color 2", ...), so `threads.length` matches the block count.
 */
export function placeholderThreads(records: StitchRecord[]): Thread[] {
  if (!records.some((r) => r.cmd === 'stitch')) return [];
  const blocks = 1 + records.filter((r) => r.cmd === 'color').length;
  return Array.from({ length: blocks }, (_, i) => ({
    rgb: [128, 128, 128],
    name: `Color ${i + 1}`,
  }));
}

export function planFromRecords(records: StitchRecord[], name?: string): StitchPlan {
  const plan: StitchPlan = { records, threads: placeholderThreads(records) };
  if (name !== undefined) plan.name = name;
  return plan;
}

/** Per-record deltas of positions that the encoder has already rounded to integers. */
export function deltasOf(
  records: StitchRecord[],
): { x: number; y: number; dx: number; dy: number }[] {
  let px = 0;
  let py = 0;
  return records.map((r) => {
    const out = { x: r.x, y: r.y, dx: r.x - px, dy: r.y - py };
    px = r.x;
    py = r.y;
    return out;
  });
}
