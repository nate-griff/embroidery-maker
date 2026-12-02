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
  /** Task 6: rung spacing along a satin. */
  rungSpacingMM: number;
  /** Task 6: keep a rung wherever the chord direction turns more than this since the last rung. */
  rungTurnDeg: number;
  /** Task 6: each rung reaches this far past both rails. */
  rungExtendMM: number;
  /** Task 6: a serif reaching further than this past its stem becomes its own satin. */
  serifSatinLenMM: number;
  /** Parts and holes smaller than this are dropped (K§3.4 step 1). */
  minPartAreaMM2: number;
  /** Task 6: stitched coverage below this IoU falls back to fill (K§3.8). */
  coverageIouMin: number;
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
