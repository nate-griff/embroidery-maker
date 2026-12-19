// Ported from Ink/Stitch v3.3.0 lib/stitch_plan/lock_stitch.py (GPL-3), types only.
// Lock-stitch and stitch-group types shared by the stitch generators and plan assembly.

import type { Pt } from '../geometry/point';
import type { Thread } from '../plan/types';

/** A stitch position in mm. `lock: true` replaces Ink/Stitch's `'lock_stitch'` tag. */
export type Stitch = Pt & { lock?: true };

/** Every lock type the port supports (upstream's built-in locks; custom is not ported). */
export const LOCK_TYPES = [
  'half_stitch',
  'arrow',
  'back_forth',
  'bowtie',
  'cross',
  'star',
  'simple',
  'triangle',
  'zigzag',
] as const;

export type LockType = (typeof LOCK_TYPES)[number];

export interface LockSpec {
  type: LockType;
  /** Scale of the SVG-path locks, in percent (100 = as drawn). Not used by half_stitch or back_forth. */
  scalePercent: number;
  /** Unit length in mm of the back-and-forth lock (a "1" in its path). Used by back_forth only. */
  scaleMM: number;
}

export const DEFAULT_LOCK: LockSpec = { type: 'half_stitch', scalePercent: 100, scaleMM: 0.7 };

/** One run of stitches in a single thread, with its tie-in/tie-off settings. Units: mm. */
export interface StitchGroup {
  color: Thread;
  stitches: Stitch[];
  lockStart: LockSpec | null;
  lockEnd: LockSpec | null;
  trimAfter?: boolean;
  stopAfter?: boolean;
  /**
   * Not upstream: the next group starts with a jump (and its tie-in, if any), with no trim. An
   * imported stitch file's own jumps (Stage 6b ruling R9).
   */
  jumpAfter?: boolean;
  /**
   * Not upstream: an imported stitch file's own stitches, assembled as they are (R9): no duplicate
   * filter, no repeated landing stitch, and marked so the safety cleanup leaves them alone.
   */
  asIs?: boolean;
  forceLock?: boolean;
  minJumpLengthMM?: number;
  /**
   * Upstream's per-stitch `min_stitch_length` (an element's `min_stitch_length_mm`): this group's
   * stitches are dropped by the duplicate filter when within this distance of the previous kept
   * record. undefined or 0 defers to the plan-wide `minStitchLenMM` (upstream's `or`).
   */
  minStitchLengthMM?: number;
}
