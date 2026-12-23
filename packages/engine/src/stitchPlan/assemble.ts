// Ported from Ink/Stitch v3.3.0 lib/stitch_plan/stitch_plan.py (GPL-3)
//
// Plan assembly: `stitch_groups_to_stitch_plan` plus `ColorBlock.filter_duplicate_stitches`.
// Turns stitch groups (mm) into a StitchPlan (0.1 mm records): adds tie-ins and tie-offs, jumps
// between groups, trims, stops and colour changes, then drops near-duplicate stitches.
//
// Deviations from upstream:
// - Trim policy (spec 6.2.6): when a same-colour gap needs a tie-off and jump, a 'trim' record
//   is emitted before the jump (unless `trimLongJumps` is false). No trim is emitted at a colour
//   change; machines trim there themselves (the encoder adds none either).
// - The duplicate filter never drops a near-zero jump: it only drops 'stitch' records, and only
//   when the previous kept record is not a jump. Upstream's filter is the same.
// - No groups (or only empty groups) returns an empty plan; upstream prints a message and exits.
// - The final tie-off uses the last non-empty group; upstream uses the loop variable, which is
//   a trailing empty group if there is one.
// - No 'end' record is emitted: the encoder adds END (and the final trim) itself.
// - Per-stitch `min_stitch_length` is a group's `minStitchLengthMM` (upstream sets it on every
//   stitch of an element's groups); lock stitches carry none, as upstream's new lock Stitches.
// - `collapseLenMM` and `minStitchLenMM` are mm; upstream converts them to px.
// - A group's `jumpAfter` (not upstream) ties it off and starts the next group with a jump, with
//   no trim: an imported stitch file's own jumps.
// - An `asIs` group (not upstream) is an imported stitch file's own stitches: none is dropped as a
//   duplicate, and when it is entered by a jump with no tie-in its first stitch is the jump itself
//   (upstream repeats it as a stitch). `assemblePlanDetailed` marks its records in `asIs`.

import { InvalidPlanError } from '../errors';
import type { Command, StitchPlan, StitchRecord, Thread } from '../plan/types';
import { lockStitches } from './lockStitch';
import type { LockSpec, Stitch, StitchGroup } from './types';

export interface AssembleOptions {
  /** Same-colour gaps longer than this get a tie-off and a jump. Default 3.0 mm. */
  collapseLenMM?: number;
  /** A stitch no further than this from the previous kept stitch is dropped. Default 0.1 mm. */
  minStitchLenMM?: number;
  /** No lock stitches at all. */
  disableTies?: boolean;
  /** Emit a 'trim' before the jump after a tie-off. Default true. */
  trimLongJumps?: boolean;
}

/** Plan units per mm (records are in 0.1 mm). */
const UNITS_PER_MM = 10;

interface Rec {
  x: number; // mm
  y: number; // mm
  cmd: Command;
  lock: boolean;
  /** From an `asIs` group. */
  asIs?: boolean;
  /** The group's own minimum stitch length (upstream `Stitch.min_stitch_length`), mm. */
  minLen?: number;
}

interface Block {
  color: Thread;
  recs: Rec[];
}

/** Upstream `ThreadColor.__eq__` (lib/threads/color.py) compares rgb only; names and brands don't matter. */
const sameThread = (a: Thread, b: Thread): boolean =>
  a === b || (a.rgb[0] === b.rgb[0] && a.rgb[1] === b.rgb[1] && a.rgb[2] === b.rgb[2]);

function checkOption(name: string, v: number): void {
  if (!Number.isFinite(v) || v < 0) throw new InvalidPlanError(`invalid ${name} ${v}`);
}

/** Lock stitches for one end of a group; none when ties are disabled or the spec is null. */
function locks(
  g: StitchGroup,
  pos: 'start' | 'end',
  spec: LockSpec | null,
  disableTies: boolean,
): Stitch[] {
  if (disableTies || !spec) return [];
  return lockStitches(g.stitches, pos, spec);
}

/**
 * Drop a non-lock stitch within its own minimum length (or, when it has none or 0, `minLen`) of
 * the previous kept record (upstream filter: `stitch.min_stitch_length or min_stitch_len`).
 */
function filterDuplicates(recs: Rec[], minLen: number): Rec[] {
  if (recs.length === 0) return recs;
  const out: Rec[] = [recs[0]!];
  for (let i = 1; i < recs.length; i++) {
    const r = recs[i]!;
    const prev = out[out.length - 1]!;
    if (prev.cmd !== 'jump' && r.cmd === 'stitch' && !r.lock && !r.asIs) {
      if (Math.hypot(r.x - prev.x, r.y - prev.y) <= (r.minLen || minLen)) continue;
    }
    out.push(r);
  }
  return out;
}

export function assemblePlan(groups: StitchGroup[], opts: AssembleOptions = {}): StitchPlan {
  return assemblePlanDetailed(groups, opts).plan;
}

/**
 * `assemblePlan` plus masks: `ties[i]` is true when `plan.records[i]` is a lock stitch (tie-in or
 * tie-off), and `asIs[i]` when it is a stitch of an `asIs` group (an imported stitch file's own).
 * The safety checks use them to protect real lock stitches instead of guessing (#43) and to leave
 * stitch files as they are (ruling R9).
 */
export function assemblePlanDetailed(
  groups: StitchGroup[],
  opts: AssembleOptions = {},
): { plan: StitchPlan; ties: boolean[]; asIs: boolean[] } {
  const collapseLen = opts.collapseLenMM ?? 3.0;
  const minStitchLen = opts.minStitchLenMM ?? 0.1;
  const disableTies = opts.disableTies ?? false;
  const trimLongJumps = opts.trimLongJumps ?? true;
  checkOption('collapseLenMM', collapseLen);
  checkOption('minStitchLenMM', minStitchLen);
  for (const g of groups) {
    // upstream: a negative per-stitch minimum filters nothing (`length <= min` never holds)
    const m = g.minStitchLengthMM;
    if (m !== undefined && !Number.isFinite(m))
      throw new InvalidPlanError(`invalid minStitchLengthMM ${m}`);
    // reject a bad coordinate here, where the group is known, not later in validatePlan (#15)
    for (const p of g.stitches) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y))
        throw new InvalidPlanError(`non-finite stitch (${p.x}, ${p.y})`);
    }
  }

  const blocks: Block[] = [];
  let block: Block | null = null;
  let prev: StitchGroup | null = null;
  let needTieIn = true;

  const last = (b: Block): Rec => b.recs[b.recs.length - 1]!;
  const addStitches = (b: Block, pts: readonly Stitch[], asIs = false, minLen?: number): void => {
    for (const p of pts) {
      const r: Rec = { x: p.x, y: p.y, cmd: 'stitch', lock: p.lock === true };
      if (asIs) r.asIs = true;
      if (minLen && !r.lock) r.minLen = minLen;
      b.recs.push(r);
    }
  };
  /** A command record at the position of the last record. */
  const addCommand = (b: Block, cmd: Command): void => {
    const l = last(b);
    b.recs.push({ x: l.x, y: l.y, cmd, lock: false });
  };

  for (const g of groups) {
    if (g.stitches.length === 0) continue;

    if (!block) {
      block = { color: g.color, recs: [] };
      blocks.push(block);
    } else if (!sameThread(block.color, g.color)) {
      // Tie off the previous group, then end the block with a colour change.
      if (!needTieIn) {
        addStitches(block, locks(prev!, 'end', prev!.lockEnd, disableTies));
        needTieIn = true;
      }
      addCommand(block, 'color');
      block = { color: g.color, recs: [] };
      blocks.push(block);
    } else if (block.recs.length > 0 && !needTieIn) {
      const l = last(block);
      const distance = Math.hypot(g.stitches[0]!.x - l.x, g.stitches[0]!.y - l.y);
      let addLock: boolean;
      if (prev!.forceLock) addLock = true;
      else if (prev!.minJumpLengthMM) {
        // An object-based minimum jump length overrides the global collapse length.
        addLock = distance > prev!.minJumpLengthMM;
      } else addLock = distance > collapseLen;

      if (addLock) {
        addStitches(block, locks(prev!, 'end', prev!.lockEnd, disableTies));
        needTieIn = true;
        if (trimLongJumps) addCommand(block, 'trim');
      }
    }

    let from = 0;
    if (needTieIn) {
      const tie = locks(g, 'start', g.lockStart, disableTies);
      const first = tie[0] ?? g.stitches[0]!;
      block.recs.push({ x: first.x, y: first.y, cmd: 'jump', lock: false });
      addStitches(block, tie);
      needTieIn = false;
      // an asIs group's landing point is the jump itself
      if (g.asIs && tie.length === 0) from = 1;
    }

    addStitches(
      block,
      from ? g.stitches.slice(from) : g.stitches,
      g.asIs === true,
      g.minStitchLengthMM,
    );

    if (g.trimAfter || g.stopAfter || g.jumpAfter) {
      addStitches(block, locks(g, 'end', g.lockEnd, disableTies));
      needTieIn = true;
    }
    if (g.trimAfter) addCommand(block, 'trim');
    if (g.stopAfter) addCommand(block, 'stop');

    prev = g;
  }

  if (!block || !prev) return { plan: { records: [], threads: [] }, ties: [], asIs: [] };

  if (!needTieIn) addStitches(block, locks(prev, 'end', prev.lockEnd, disableTies));
  if (block.recs.length === 0) blocks.pop();

  const records: StitchRecord[] = [];
  const ties: boolean[] = [];
  const asIs: boolean[] = [];
  const threads: Thread[] = [];
  for (const b of blocks) {
    threads.push(b.color);
    for (const r of filterDuplicates(b.recs, minStitchLen)) {
      records.push({ x: r.x * UNITS_PER_MM, y: r.y * UNITS_PER_MM, cmd: r.cmd });
      ties.push(r.lock);
      asIs.push(r.asIs === true);
    }
  }
  return { plan: { records, threads }, ties, asIs };
}
