// Parameters of algorithm 7 (satin from outlines), K§3.5. Every value is in mm, degrees or a plain
// ratio, so the review page can tune them. Original code (no upstream source).

import { InvalidPlanError } from '../errors';

export interface OutlineParams {
  /** Ear-hug rule (K§3.4 step 4): an internal edge whose ends lie on one ring with arc ≤ this × its length counts as boundary. 0 turns the rule off. */
  hugRatio: number;
  /** A limb with a terminal end shorter than max(spurRatio × its widest chord, spurMinMM) is a spur (K§3.4 step 6). */
  spurRatio: number;
  spurMinMM: number;
  /** Task 5: largest turn between two limb ends that still pair through a junction. */
  pairTurnDeg: number;
  /** Task 5: largest width ratio of two limbs that still pair through a junction. */
  pairWidthRatio: number;
  /** Task 5: how far an unpaired limb's last rung reaches into its junction. */
  junctionOverlapMM: number;
  /** Task 5: a junction larger than this × w² becomes a fill blob. */
  junctionFillAreaFactor: number;
  /** Task 5: below this width a stroke is a running stitch, not satin. */
  satinFloorMM: number;
  /** Task 5: rung spacing along a satin. */
  rungSpacingMM: number;
  /** Task 5: keep a rung wherever the chord direction turns more than this since the last rung. */
  rungTurnDeg: number;
  /** Task 5: each rung reaches this far past both rails. */
  rungExtendMM: number;
  /** Task 6: a serif reaching further than this past its stem becomes its own satin. */
  serifSatinLenMM: number;
  /** Parts and holes smaller than this are dropped (K§3.4 step 1). */
  minPartAreaMM2: number;
  /** Task 6: stitched coverage below this IoU falls back to fill (K§3.8). */
  coverageIouMin: number;
  /**
   * Task 6, fix round 1: stray coverage, the stitched area beyond the pull-compensation band round
   * the part (holes and counters count as outside), may be at most max(coverageStrayMaxMM2,
   * coverageStrayMaxShare × part area); more falls back to fill (K§3.8: "a satin across a gap").
   * The band forgives pull compensation; this cap stops stray stitches hiding in the IoU's slack.
   */
  coverageStrayMaxMM2: number;
  coverageStrayMaxShare: number;
  /** Densify step d = clamp(w̃ / 6, densifyMinMM, densifyMaxMM), w̃ = 2·area / perimeter (K§3.4 step 2). */
  densifyMinMM: number;
  densifyMaxMM: number;
  /** Work budget (K§6.3): densified points in one part. */
  maxPointsPerPart: number;
  /** Work budget (K§6.3): triangles in one `analyseOutline` call. */
  maxTrianglesPerCall: number;
}

// Marked pure so an app that never plans outlines tree-shakes it away.
export const OUTLINE_DEFAULTS: Readonly<OutlineParams> = /* @__PURE__ */ Object.freeze({
  hugRatio: 1.1,
  spurRatio: 2.0,
  spurMinMM: 0.8,
  pairTurnDeg: 45,
  pairWidthRatio: 1.5,
  junctionOverlapMM: 0.3,
  junctionFillAreaFactor: 1.5,
  satinFloorMM: 0.6,
  rungSpacingMM: 1.5,
  rungTurnDeg: 15,
  rungExtendMM: 0.1,
  serifSatinLenMM: 1.2,
  minPartAreaMM2: 0.09,
  coverageIouMin: 0.9,
  coverageStrayMaxMM2: 1,
  coverageStrayMaxShare: 0.02,
  densifyMinMM: 0.08,
  densifyMaxMM: 0.25,
  maxPointsPerPart: 20_000,
  maxTrianglesPerCall: 2_000_000,
});

/**
 * Snap grid for the prepared outline (K§3.4 step 1: "setPrecision(0.001 mm)"). Not a tunable: it
 * only merges near-duplicate vertices.
 */
export const OUTLINE_PRECISION_MM = 0.001;

/**
 * Junction clusters (K§3.4 step 7, first bullet: "limbs shorter than ~1 × width"): two junctions
 * joined by a limb shorter than this × that limb's widest chord merge into one node. Chosen here
 * (K§ gives "~1"), so it is a constant rather than an `OutlineParams` field.
 */
export const JUNCTION_CLUSTER_RATIO = 1;

// Controller ruling (Task 5): a part with no real limb (all spurs, such as a full stop or a round
// dot) is a fill blob, or a run when it is too small. Neither the brief nor K§ gives the size rule,
// so it is: a run when the part's area is under that of a satinFloorMM-wide stroke along its
// centreline (taken as half its perimeter), that is when 2·area / perimeter < satinFloorMM.

/**
 * Constants of planPieces (K§3.4 steps 7-9) that K§3.5 gives no tunable for. Each states where its
 * value comes from.
 */
export const PIECE_CONSTANTS = /* @__PURE__ */ Object.freeze({
  /** Step 8: chord widths are smoothed by a running median of this many chords. */
  widthMedianChords: 5,
  /** Step 8: hysteresis, ±10% round satinFloorMM and satMax. */
  hysteresis: 0.1,
  /** Step 8: a segment shorter than max(minSegmentRatio × its width, minSegmentMM) merges away. */
  minSegmentRatio: 1.5,
  minSegmentMM: 1.5,
  /** Brief / K§3.6: a bend tighter than this (the angle between the two arms) splits the satin... */
  tightBendDeg: 30,
  /** ...when the arms turn that far within this × the stroke width of arc. Chosen here. */
  tightBendWindowRatio: 2,
  /** Brief: the two satins either side of a tight bend overlap by this much. */
  bendOverlapMM: 0.3,
  /** Step 9 / brief: a loop is cut at its thinnest chord and its rails overlap this much past it. */
  loopOverlapMM: 0.3,
  /**
   * Step 9, "at least every 3 chords": read as the smallest gap between two kept rungs, counted in
   * chords (a gap of at most 3 chords would make rungSpacingMM pointless at d ≤ 0.25 mm).
   */
  rungMinChords: 3,
  /** Rung turn test: the stroke direction at a chord is taken over ± this much arc (mm)... */
  tangentReachMM: 0.5,
  /** ...and at a stroke end, over max(this × width, 1 mm) inward. */
  endTangentRatio: 2,
  /** Step 7: a junction blob is its triangles buffered by this much, clipped to the outline. */
  junctionBufferMM: 0.2,
  /** Step 9: run pieces are simplified at this tolerance. */
  runSimplifyMM: 0.05,
  /**
   * Issue #50, chosen here: a fill piece smaller than this (mm²) has its rows spaced
   * `smallFillRowSpacingFactor` × the fabric's apart. Such pieces (a thin stroke the satin rejected,
   * a low-coverage fallback of a small glyph) are short rows past pull compensation, each with its
   * turn, so at the fabric's spacing they stitch denser per mm² than any glyph of the 5a corpus.
   */
  smallFillAreaMM2: 4,
  smallFillRowSpacingFactor: 1.1,
  /**
   * #161, chosen here: a fill piece whose mean width (area over half its perimeter) is under this
   * (mm) is dropped from a part that has other pieces. Such a sliver is left where a span's rails
   * ring meets the part's outline; its fill stitches an underlay across it in long stitches
   * (frijole's towel 2 × min `O`: a 9.4 × 0.2 mm sliver with a 9.07 mm underlay stitch, as Ink/Stitch
   * v3.3.0 makes), and its neighbours' pull compensation covers it.
   */
  sliverFillWidthMM: 0.1,
});

/** Defaults overridden by `params`, each value checked: finite, ≥ 0, and the budgets whole numbers ≥ 1. */
export function resolveOutlineParams(params?: Partial<OutlineParams>): OutlineParams {
  const out: OutlineParams = { ...OUTLINE_DEFAULTS };
  for (const key of Object.keys(OUTLINE_DEFAULTS) as (keyof OutlineParams)[]) {
    const v = params?.[key];
    if (v === undefined) continue;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
      throw new InvalidPlanError(`outline: bad parameter ${key} (${String(v)})`);
    }
    out[key] = v;
  }
  if (out.densifyMinMM <= 0 || out.densifyMaxMM < out.densifyMinMM) {
    throw new InvalidPlanError(
      `outline: bad densify range ${out.densifyMinMM}..${out.densifyMaxMM} mm`,
    );
  }
  for (const key of ['maxPointsPerPart', 'maxTrianglesPerCall'] as const) {
    if (!Number.isInteger(out[key]) || out[key] < 1) {
      throw new InvalidPlanError(`outline: bad parameter ${key} (${out[key]})`);
    }
  }
  return out;
}
