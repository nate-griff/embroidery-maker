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

/** A byte read as a signed 8 bit integer. */
export const signed8 = (b: number): number => (b << 24) >> 24;

/** Deterministic gray stand-in for a missing thread (pyembroidery uses a random color). */
export const filler = (i: number): Thread => ({ rgb: [128, 128, 128], name: `Color ${i + 1}` });

/**
 * The encoder always adds a trim before the end record; pyembroidery does not (its writers that
 * store a trim for END, like VP3 and XXX, would then store it twice). Drops that automatic trim,
 * but keeps one the plan asked for after its last stitch.
 */
export function withoutImplicitEndTrim(raw: StitchPlan, records: StitchRecord[]): StitchRecord[] {
  const end = records.length - 1;
  if (end < 1 || records[end - 1]!.cmd !== 'trim') return records;
  let afterLastStitch = false;
  for (let i = raw.records.length - 1; i >= 0; i--) {
    const cmd = raw.records[i]!.cmd;
    if (cmd === 'stitch') break;
    if (cmd === 'trim') afterLastStitch = true;
  }
  return afterLastStitch ? records : [...records.slice(0, end - 1), records[end]!];
}
