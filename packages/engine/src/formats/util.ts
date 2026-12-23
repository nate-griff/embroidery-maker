import { blockCount } from '../plan/stats';
import type { StitchPlan, StitchRecord, Thread } from '../plan/types';

/** Python's round(): halves go to the even neighbor (pyembroidery rounds coordinates with it). */
export function roundHalfEven(v: number): number {
  const r = Math.round(v);
  return (Math.abs(v % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r) + 0; // + 0 turns -0 into 0
}

/**
 * Formats that store no colors (EXP, DST) are read back with one neutral gray placeholder thread
 * per color block ("Color 1", "Color 2", ...), so `threads.length` matches the block count.
 * A trailing color change counts as a block here, as in `blockCount`; the encoder never writes one.
 */
export function placeholderThreads(records: StitchRecord[]): Thread[] {
  return paddedThreads(records, []);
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

/** A 16 bit value read as a signed 16 bit integer. */
export const signed16 = (v: number): number => (v << 16) >> 16;

/** Python's int() on a float: truncates toward zero (pyembroidery writers use it for sizes). */
export const toInt = Math.trunc;

/** Deterministic gray stand-in for a missing thread (pyembroidery uses a random color). */
export const filler = (i: number): Thread => ({ rgb: [128, 128, 128], name: `Color ${i + 1}` });

/**
 * `threads`, padded with `filler` placeholders up to the block count of `records` (one thread per
 * color block; 0 blocks when there are no stitches). Never truncates.
 */
export function paddedThreads(records: StitchRecord[], threads: readonly Thread[]): Thread[] {
  const out = [...threads];
  const blocks = blockCount({ records, threads: [] });
  while (out.length < blocks) out.push(filler(out.length));
  return out;
}

/**
 * EmbPattern.interpolate_stop_as_duplicate_color: each stop becomes a color change to a copy of
 * the thread it stops in, so the machine pauses there and carries on in the same thread. `threads`
 * must hold one thread per color block of `records` (see `paddedThreads`). Returns new arrays and
 * leaves the inputs alone. Like pyembroidery, it stops converting when a stop has no thread to
 * copy (its IndexError).
 */
export function stopsAsDuplicateColors(
  records: readonly StitchRecord[],
  threads: readonly Thread[],
): { records: StitchRecord[]; threads: Thread[] } {
  const outRecords = records.map((r) => ({ ...r }));
  const outThreads = [...threads];
  let threadIndex = 0;
  for (const r of outRecords) {
    if (r.cmd === 'color') threadIndex++;
    else if (r.cmd === 'stop') {
      const t = outThreads[threadIndex];
      if (t === undefined) break; // pyembroidery: IndexError, no colors to duplicate
      outThreads.splice(threadIndex, 0, t);
      r.cmd = 'color';
      threadIndex++;
    }
  }
  return { records: outRecords, threads: outThreads };
}

/**
 * The encoder always adds a trim before the end record; pyembroidery does not (its writers that
 * store a trim for END, like VP3 and XXX, would then store it twice). Drops that automatic trim,
 * but keeps one the plan asked for after its last stitch, unless `dropExplicit` is set (JEF: its
 * end code 80 10 implies a trim, so a final trim is dropped whether or not the plan asked for it;
 * ruled deviation, see AGENTS.md "Deliberate deviations from pyembroidery").
 */
export function withoutImplicitEndTrim(
  raw: StitchPlan,
  records: StitchRecord[],
  { dropExplicit = false }: { dropExplicit?: boolean } = {},
): StitchRecord[] {
  const end = records.length - 1;
  if (end < 1 || records[end - 1]!.cmd !== 'trim') return records;
  if (dropExplicit) return [...records.slice(0, end - 1), records[end]!];
  let afterLastStitch = false;
  for (let i = raw.records.length - 1; i >= 0; i--) {
    const cmd = raw.records[i]!.cmd;
    if (cmd === 'stitch') break;
    if (cmd === 'trim') afterLastStitch = true;
  }
  return afterLastStitch ? records : [...records.slice(0, end - 1), records[end]!];
}

/**
 * EmbPattern.interpolate_trims(jumps, distance, clipping=True), in one pass. Formats without a trim
 * command (DST) or that store a trim as jumps (JEF) mark a trim with a run of jumps after sewing:
 * a trim is inserted before a run once it has `jumpsToRequireTrim` jumps (or, with a distance,
 * moves more than `distanceToRequireTrim` on either axis), and a run that returns to where it
 * started is removed (its jumps only encoded the trim).
 *
 * pyembroidery inserts and deletes inside the list (O(n^2) on files with many trims); here the
 * current run is held in a buffer and committed or dropped, which gives the same records. As in
 * pyembroidery, a stop or end inside a run belongs to it, and after a run is dropped the next jumps
 * continue the same run (its count is not reset). Returns new records; the input is not modified.
 */
export function interpolateTrims(
  records: readonly StitchRecord[],
  jumpsToRequireTrim: number,
  distanceToRequireTrim?: number,
): StitchRecord[] {
  const out: StitchRecord[] = [];
  let run: StitchRecord[] = []; // records from the current run's first jump (jump_start) on
  let x = 0;
  let y = 0;
  let jumpCount = 0;
  let jumpDx = 0;
  let jumpDy = 0;
  let jumping = false;
  let trimmed = true;
  const commit = (): void => {
    for (const r of run) out.push(r);
    run = [];
  };
  for (const src of records) {
    const r = { ...src };
    const dx = r.x - x;
    const dy = r.y - y;
    x = r.x;
    y = r.y;
    if (r.cmd === 'stitch' || r.cmd === 'color' || r.cmd === 'trim') {
      trimmed = r.cmd !== 'stitch';
      jumping = false;
      commit();
      out.push(r);
      continue;
    }
    if (r.cmd !== 'jump') {
      (jumping ? run : out).push(r); // stop/end: part of a run in progress, as in pyembroidery
      continue;
    }
    if (!jumping) {
      jumpDx = 0;
      jumpDy = 0;
      jumpCount = 0;
      jumping = true;
    }
    jumpCount++;
    jumpDx += dx;
    jumpDy += dy;
    run.push(r);
    if (
      !trimmed &&
      (jumpCount === jumpsToRequireTrim ||
        (distanceToRequireTrim !== undefined &&
          (Math.abs(jumpDy) > distanceToRequireTrim || Math.abs(jumpDx) > distanceToRequireTrim)))
    ) {
      // insert_stitch_relative(jump_start, TRIM): at the position of the record before the run.
      const before = out[out.length - 1];
      out.push({ x: before?.x ?? 0, y: before?.y ?? 0, cmd: 'trim' });
      trimmed = true;
    }
    if (jumpDx === 0 && jumpDy === 0) run = []; // clipping: the run only encoded a trim
  }
  commit();
  return out;
}
