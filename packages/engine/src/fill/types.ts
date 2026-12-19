// Ported from Ink/Stitch v3.3.0 lib/elements/fill_stitch.py and lib/stitches/tatami_fill.py (GPL-3)
//
// Auto-fill (tatami) frames, parameters, diagnostics and the PathEdge of the stitch path.
// Inside src/fill everything is px in a FillFrame (F§0): px = (mm − originMM) × pxPerMM. Params
// are mm and degrees here; they become px with PIXELS_PER_MM, never with the frame's pxPerMM.
// Not ported (F§1): every random_* param and enable_random_stitch_length,
// stitch_position_method, flip/reverse (legacy fill), clip, stop_at_ending_point, gradients, the
// other fill methods and the starting_point/ending_point commands.

import type { Pt } from '../geometry/point';
import type { Node } from '../graph/multigraph';
import { nodeKey } from '../graph/multigraph';
import { DEFAULT_LOCK, type LockSpec } from '../stitchPlan/types';

/** Upstream's `PIXELS_PER_MM = 96 / 25.4` (lib/svg/units.py:12), for upstream expressions written in it. Not equal to `1 / PX` (they differ by an ulp). */
export const PIXELS_PER_MM = 96 / 25.4;

/**
 * Not upstream (no input may hang): the most stitches a fill may plan. `tatamiFill` checks it
 * against an estimate before each grating and against the gap-filled path, and above it throws
 * `InvalidPlanError('fill too large: …')`. Here so the grating can use it too.
 */
export const FILL_STITCH_BUDGET = 2_000_000;

/** Where the fill's px frame sits: mm = px / pxPerMM + originMM. */
export interface FillFrame {
  originMM: Pt;
  /**
   * The frame's scale, for coordinates only: rings go mm → px and stitches px → mm with it.
   * Never convert params with it: lengths and spacings in mm become px by multiplying by
   * `PIXELS_PER_MM`, as upstream does (Ruling R9), whatever the frame's scale (the corpus frame's
   * 3.779528 is not `PIXELS_PER_MM`).
   */
  pxPerMM: number;
}

/** A plain document at 96 px per inch. */
export const DEFAULT_FRAME: FillFrame = Object.freeze({
  originMM: Object.freeze({ x: 0, y: 0 }),
  pxPerMM: 96 / 25.4,
});

/** The corpus page: 100 mm centred by the loader; Ink/Stitch's "%f" viewBox scale gives 3.779528 px per mm (F§0). */
export const CORPUS_FRAME: FillFrame = Object.freeze({
  originMM: Object.freeze({ x: -50, y: -50 }),
  pxPerMM: 3.779528,
});

/** One field per F§1 param row; lengths in mm, angles in degrees. */
export interface FillParams {
  /** false: no groups. */
  fill: boolean;
  /** Only `tatami_fill` is ported; anything else stitches as tatami with a diagnostic. */
  fillMethod: string;
  angleDeg: number;
  /** Floored at 0.1 mm. */
  rowSpacingMM: number;
  /** null or 0: none. */
  endRowSpacingMM: number | null;
  /** Floored at 0.1 mm. */
  maxStitchLengthMM: number;
  /** 0 behaves as 1. */
  staggers: number;
  skipLast: boolean;
  underpath: boolean;
  runningStitchLengthMM: number;
  /** Code fallback 0.2 (the UI says 0.1, FS:533). */
  runningStitchToleranceMM: number;
  /** Rounded up to even. */
  gapFillRows: number;
  /** Clamped at 0. */
  pullCompMM: [number, number];
  /** Percent (10 means 10 %), clamped at 0. */
  pullCompPercent: [number, number];
  expandMM: number;
  fillUnderlay: boolean;
  /** null means [angle + 90]. */
  underlayAnglesDeg: number[] | null;
  /** null or 0 means rowSpacing × 3. */
  underlayRowSpacingMM: number | null;
  /** null or 0 means maxStitchLength. */
  underlayMaxStitchLengthMM: number | null;
  underlayInsetMM: number;
  underlaySkipLast: boolean;
  underlayUnderpath: boolean;
  lockStart: LockSpec | null;
  lockEnd: LockSpec | null;
  forceLock: boolean;
  /** undefined defers to the plan default, as for strokes and satins. */
  minJumpLengthMM?: number;
  /** Per-element minimum stitch length (upstream `min_stitch_length_mm`); undefined: plan default. */
  minStitchLengthMM?: number;
}

/** Freeze `o` and every object and array inside it. */
function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

/** F§1's defaults, deeply frozen; spread them into a new object. */
export const DEFAULT_FILL: FillParams = deepFreeze({
  fill: true,
  fillMethod: 'tatami_fill',
  angleDeg: 0,
  rowSpacingMM: 0.25,
  endRowSpacingMM: null,
  maxStitchLengthMM: 4,
  staggers: 4,
  skipLast: false,
  underpath: true,
  runningStitchLengthMM: 2.5,
  // upstream quirk: the code falls back to 0.2 though the UI says 0.1 (FS:533)
  runningStitchToleranceMM: 0.2,
  gapFillRows: 0,
  pullCompMM: [0, 0],
  pullCompPercent: [0, 0],
  expandMM: 0,
  fillUnderlay: true,
  underlayAnglesDeg: null,
  underlayRowSpacingMM: null,
  underlayMaxStitchLengthMM: null,
  underlayInsetMM: 0,
  underlaySkipLast: false,
  underlayUnderpath: true,
  // own copies, so freezing them leaves the shared DEFAULT_LOCK alone
  lockStart: { ...DEFAULT_LOCK },
  lockEnd: { ...DEFAULT_LOCK },
  forceLock: false,
});

export type FillDiagnostic = {
  code: 'not-stitchable' | 'unsupported-fill-method' | 'repaired-shape';
  point?: Pt;
};

/** One step of the stitch path (TF:38-70): an edge between two graph nodes and its key. */
export class PathEdge {
  static readonly OUTLINE_KEYS = ['outline', 'extra', 'initial'] as const;
  static readonly SEGMENT_KEY = 'segment';

  constructor(
    readonly nodes: [Node, Node],
    readonly key: string,
  ) {}

  /** Keys starting with outline, extra or initial. */
  isOutline(): boolean {
    return PathEdge.OUTLINE_KEYS.some((k) => this.key.startsWith(k));
  }

  /** Keys starting with segment (segment-3, segment-start0, ...). */
  isSegment(): boolean {
    return this.key.startsWith(PathEdge.SEGMENT_KEY);
  }

  isOriginalSegment(): boolean {
    return this.key === PathEdge.SEGMENT_KEY;
  }

  /** Python's `__eq__`: the same key and the same nodes in either order (`-0` equals `0`). */
  equals(o: PathEdge): boolean {
    if (this.key !== o.key) return false;
    const [a0, a1] = this.nodes.map(nodeKey);
    const [b0, b1] = o.nodes.map(nodeKey);
    return (a0 === b0 && a1 === b1) || (a0 === b1 && a1 === b0);
  }
}
