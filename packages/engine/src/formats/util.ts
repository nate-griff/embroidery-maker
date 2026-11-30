import type { StitchPlan, StitchRecord, Thread } from '../plan/types';

/** Python's round(): halves go to the even neighbor (pyembroidery rounds stitch deltas with it). */
export function roundHalfEven(v: number): number {
  const r = Math.round(v);
  return Math.abs(v % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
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

/**
 * Integer needle positions and deltas of every record. Absolute positions are rounded first (half
 * to even), as pyembroidery does with ROUND = True, so a fractional coordinate rounds the same way
 * wherever it appears and rounding error never builds up across a design.
 */
export function roundedDeltas(
  records: StitchRecord[],
): { x: number; y: number; dx: number; dy: number }[] {
  let px = 0;
  let py = 0;
  return records.map((r) => {
    const x = roundHalfEven(r.x);
    const y = roundHalfEven(r.y);
    const out = { x, y, dx: x - px, dy: y - py };
    px = x;
    py = y;
    return out;
  });
}
