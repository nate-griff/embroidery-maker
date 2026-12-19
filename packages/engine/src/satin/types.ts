// Ported from Ink/Stitch v3.3.0 lib/elements/satin_column.py (GPL-3)
//
// Satin parameter set, defaults (research R§2) and shared types. Lengths are float mm, percents
// are plain numbers (15 means 15 %), and "split" params are [first, second] tuples.
// Not ported: every random_* param, random_split_phase. `minStitchLengthMM` (upstream's per-stitch
// min_stitch_length) goes on the satin's group and the duplicate filter applies it (assemblePlan).
// The starting_point/ending_point commands are ported as `SatinContext` command points (mm,
// SC:1946-1967, in src/elements/satin.ts); trim and stop are element flags that
// `stitchElements` (src/elements/sequence.ts) puts on the satin's last group (EL:770-773).

import type { Pt } from '../geometry/point';
import { PX } from '../geometry/units';
import { DEFAULT_LOCK, type LockSpec } from '../stitchPlan/types';

// re-exported so the satin modules keep importing PX from here
export { PX };

/** Satin rails are flattened at 0.1 px, as upstream's `cspsubdiv(path, 0.1)` (EL:602-609). */
export const SATIN_FLATTEN_TOL_MM = 0.1 * PX;

/** A pair of points, one on each rail. */
export type Pair = readonly [Pt, Pt];

export interface SatinParams {
  satinMethod: 'satin_column' | 'e_stitch' | 's_stitch' | 'zigzag';
  zigzagSpacingMM: number;
  pullCompMM: [number, number];
  pullCompPercent: [number, number];
  pushCompMM: [number, number];
  /** Percent values; each is applied as min(v / 100, 0.5). Empty disables. */
  shortStitchInset: number[];
  shortStitchDistanceMM: number;
  splitMethod: 'default' | 'simple' | 'staggered';
  /** null or 0 disables splitting. */
  maxStitchLengthMM: number | null;
  splitStaggers: number;
  reverseRails: 'automatic' | 'none' | 'first' | 'second' | 'both';
  swapRails: boolean;
  runningStitchLengthMM: number;
  /** Code fallback 0.2 (the declared default 0.1 is never used upstream). */
  runningStitchToleranceMM: number;
  /** Percent, clamped to 0..100. */
  runningStitchPosition: number;
  startAtNearestPoint: boolean;
  endAtNearestPoint: boolean;
  contourUnderlay: boolean;
  contourStitchLengthMM: number;
  contourStitchToleranceMM: number;
  contourInsetMM: [number, number];
  contourInsetPercent: [number, number];
  centerWalk: boolean;
  centerWalkStitchLengthMM: number;
  centerWalkRepeats: number;
  /** Percent, clamped to 0..100. */
  centerWalkPosition: number;
  zigzagUnderlay: boolean;
  zigzagUnderlaySpacingMM: number;
  /** null means "derive half of the contour inset" (R§2). */
  zigzagUnderlayInsetMM: [number, number] | null;
  /** null means "derive half of the contour inset percent" (R§2). */
  zigzagUnderlayInsetPercent: [number, number] | null;
  zigzagUnderlayMaxStitchLengthMM: number | null;
  /** undefined defers to the plan default (upstream metadata 0.1 mm). */
  minStitchLengthMM?: number;
  /** undefined defers to the plan default, as StrokeParams.minJumpLengthMM does. */
  minJumpLengthMM?: number;
  lockStart: LockSpec | null;
  lockEnd: LockSpec | null;
  forceLock: boolean;
}

/** Freeze `o` and every object and array inside it. */
function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

/** The defaults, deeply frozen so no consumer can change them; spread them into a new object. */
export const DEFAULT_SATIN: SatinParams = deepFreeze({
  satinMethod: 'satin_column',
  zigzagSpacingMM: 0.4,
  pullCompMM: [0, 0],
  pullCompPercent: [0, 0],
  pushCompMM: [0, 0],
  shortStitchInset: [15],
  shortStitchDistanceMM: 0.25,
  splitMethod: 'default',
  maxStitchLengthMM: null,
  splitStaggers: 4,
  reverseRails: 'automatic',
  swapRails: false,
  runningStitchLengthMM: 2.5,
  runningStitchToleranceMM: 0.2,
  runningStitchPosition: 50,
  startAtNearestPoint: true,
  endAtNearestPoint: true,
  contourUnderlay: false,
  contourStitchLengthMM: 3,
  contourStitchToleranceMM: 0.2,
  contourInsetMM: [0.4, 0.4],
  contourInsetPercent: [0, 0],
  centerWalk: false,
  centerWalkStitchLengthMM: 3,
  centerWalkRepeats: 2,
  centerWalkPosition: 50,
  zigzagUnderlay: false,
  zigzagUnderlaySpacingMM: 3,
  zigzagUnderlayInsetMM: null,
  zigzagUnderlayInsetPercent: null,
  zigzagUnderlayMaxStitchLengthMM: null,
  // own copies, so freezing them leaves the shared DEFAULT_LOCK (used by strokes) alone
  lockStart: { ...DEFAULT_LOCK },
  lockEnd: { ...DEFAULT_LOCK },
  forceLock: false,
});

export interface SatinDiagnostic {
  code:
    | 'not-stitchable'
    | 'closed-path'
    | 'no-rung'
    | 'unequal-points'
    | 'two-rungs'
    | 'dangling-rung'
    | 'too-many-intersections';
  point?: Pt;
}
