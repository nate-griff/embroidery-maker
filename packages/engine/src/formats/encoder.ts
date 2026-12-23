// Ported from pyembroidery 1.5.1 EmbEncoder.py (MIT)
import { InvalidPlanError } from '../errors';
import type { StitchPlan, StitchRecord } from '../plan/types';
import { validatePlan } from '../plan/validate';
import { roundHalfEven } from './util';

export interface EncodeOptions {
  /** Longest allowed stitch (per axis, 0.1 mm); longer stitches are split into equal parts. */
  maxStitch: number;
  /** Longest allowed jump (per axis, 0.1 mm); longer jumps are split into equal parts. */
  maxJump: number;
  /** 'command' keeps trim records, 'jumps' turns each into zero-sum jumps, 'none' drops them. */
  trimMode: 'command' | 'jumps' | 'none';
  /** Jumps per trim in 'jumps' mode (pyembroidery DST `trim_at`, default 3, minimum 2). */
  jumpsPerTrim?: number;
  /**
   * pyembroidery `full_jump` (true for PEC/PES/EXP/JEF, false for DST): after a trim, color change
   * or at the start, jump onto the target so the first stitch of the run starts there.
   */
  fullJump: boolean;
  /** 'command' keeps color records, 'stop' turns them into stop records. */
  colorMode: 'command' | 'stop';
}

/**
 * Not pyembroidery (#18, like the engine's stitch budgets): the most stitches and jumps the encoder
 * may add in all by splitting long moves. A move between finite but absurd coordinates (a
 * kilometre at 12 mm per split) would otherwise loop for minutes and run out of memory;
 * `encodePlan` throws `InvalidPlanError('plan too large: …')` before adding them. A whole 400 mm
 * hoop crossed at the smallest split (DST, 12.1 mm) is 34 records, so no real plan comes near it.
 */
export const MAX_SPLIT_RECORDS = 5_000_000;

/**
 * Subset of EmbEncoder.Transcoder.transcode: normalizes command order and splits long moves.
 * Differences from pyembroidery: long stitches are split into stitches (its default splits into
 * jumps), the final trim before END is always added, stops that would leave an empty block are
 * dropped, and tie-on/off, sequins and matrices are not ported. The result always ends with exactly one 'end' record.
 */
export function encode(plan: StitchPlan, opts: EncodeOptions): StitchRecord[] {
  return encodePlan(plan, opts).records;
}

/**
 * Like `encode`, but also returns the thread list kept in step with the blocks. Thread i belongs to
 * the i-th color block of the raw plan (records split at 'color'); blocks with no stitches are
 * dropped together with their thread, so `threads.length === blockCount(result)` (or the number of
 * stops + 1 in stop mode). Threads beyond the raw block count are discarded.
 *
 * Every writer goes through here, so this is the engine's input boundary: the plan is checked by
 * `validatePlan` first (InvalidPlanError for non-finite positions or colors and unknown commands;
 * thread colors are rounded half to even and clamped to 0..255).
 */
export function encodePlan(plan: StitchPlan, opts: EncodeOptions): StitchPlan {
  const planThreads = validatePlan(plan);
  // Which raw blocks contain a stitch (pyembroidery color_break lookahead_stitch).
  const hasStitch: boolean[] = [false];
  for (const r of plan.records) {
    if (r.cmd === 'end') break;
    if (r.cmd === 'color') hasStitch.push(false);
    else if (r.cmd === 'stitch') hasStitch[hasStitch.length - 1] = true;
  }
  // Whether a stitch follows record i before the next color change or END. A stop is only kept
  // when it does: a trailing stop, or one right before a color change, would leave an empty block.
  const stitchAhead: boolean[] = new Array<boolean>(plan.records.length).fill(false);
  for (let i = plan.records.length - 2, ahead = false; i >= 0; i--) {
    const next = plan.records[i + 1]!.cmd;
    if (next === 'stitch') ahead = true;
    else if (next === 'color' || next === 'end') ahead = false;
    stitchAhead[i] = ahead;
  }
  let block = 0;
  let sewn = false;
  let changed = false; // a color change or stop was emitted since the last stitch

  const out: StitchRecord[] = [];
  let nx = 0;
  let ny = 0;
  let trimmed = true; // pyembroidery state_trimmed: nothing sewn since the last trim/color/stop

  const add = (cmd: StitchRecord['cmd'], x = nx, y = ny): void => {
    out.push({ x, y, cmd });
    nx = x;
    ny = y;
  };

  let splits = 0; // records added by gap(), against MAX_SPLIT_RECORDS

  // interpolate_gap_stitches: only the points strictly between the needle and (x1, y1).
  const gap = (x1: number, y1: number, max: number, cmd: 'stitch' | 'jump'): void => {
    const dx = x1 - nx;
    const dy = y1 - ny;
    if (Math.abs(dx) <= max && Math.abs(dy) <= max) return;
    const steps = Math.max(Math.ceil(Math.abs(dx) / max), Math.ceil(Math.abs(dy) / max));
    splits += steps - 1;
    if (!(splits <= MAX_SPLIT_RECORDS)) {
      throw new InvalidPlanError(
        `plan too large: splitting its long moves needs over ${MAX_SPLIT_RECORDS} records`,
      );
    }
    const x0 = nx;
    const y0 = ny;
    for (let q = 1; q < steps; q++) {
      add(cmd, roundHalfEven(x0 + (dx * q) / steps), roundHalfEven(y0 + (dy * q) / steps));
    }
  };

  const trim = (): void => {
    if (trimmed) return;
    trimmed = true;
    if (opts.trimMode === 'none') return;
    if (opts.trimMode === 'command') {
      add('trim');
      return;
    }
    // DstWriter: +2, then alternating -4/+4 steps, then half the last delta; sums to zero.
    const n = Math.max(2, opts.jumpsPerTrim ?? 3);
    const x0 = nx;
    const y0 = ny;
    let delta = -4;
    let cx = x0;
    let cy = y0;
    const step = (d: number): void => {
      cx += d;
      cy += d;
      add('jump', cx, cy);
    };
    step(-delta / 2);
    for (let p = 1; p < n - 1; p++) {
      step(delta);
      delta = -delta;
    }
    step(delta / 2);
  };

  for (let i = 0; i < plan.records.length; i++) {
    const raw = plan.records[i]!;
    // pyembroidery ROUND = True: coordinates are rounded (half to even) before any splitting, so
    // every delta the writers see is an integer within the format limits.
    const r = { ...raw, x: roundHalfEven(raw.x), y: roundHalfEven(raw.y) };
    if (r.cmd === 'stitch') {
      changed = false;
      if (trimmed) {
        trimmed = false;
        sewn = true;
        gap(r.x, r.y, opts.maxJump, 'jump');
        if (opts.fullJump && (nx !== r.x || ny !== r.y)) add('jump', r.x, r.y);
        add('stitch', r.x, r.y);
      } else {
        gap(r.x, r.y, opts.maxStitch, 'stitch');
        add('stitch', r.x, r.y);
      }
    } else if (r.cmd === 'jump') {
      gap(r.x, r.y, opts.maxJump, 'jump');
      add('jump', r.x, r.y);
    } else if (r.cmd === 'trim') {
      trim();
    } else if (r.cmd === 'color') {
      // Only a change between two sewn blocks is emitted; leading, trailing and empty-block
      // colors are dropped (color_break).
      block++;
      if (sewn && hasStitch[block]) {
        add(opts.colorMode === 'stop' ? 'stop' : 'color');
        changed = true;
      }
      trimmed = true;
    } else if (r.cmd === 'stop') {
      // Deviation: pyembroidery always emits STOP. Here a stop is dropped before sewing, when no
      // stitch follows before the next color change or END, and right after another stop or color
      // change, so it never leaves an empty block (PES would also gain a duplicate thread).
      if (sewn && stitchAhead[i] && !changed) {
        add('stop');
        changed = true;
      }
      trimmed = true;
    } else {
      break; // 'end'
    }
  }
  trim();
  add('end');
  const threads = planThreads.filter((_, i) => hasStitch[i]);
  return plan.name === undefined
    ? { records: out, threads }
    : { records: out, threads, name: plan.name };
}
