// Stitch density maps (spec section 8, #35): needle holes per grid cell of a finished stitch plan,
// for the quality check's dense spots (`findDenseSpots`, checks.ts) and for comparing a plan's
// density with another's (Ink/Stitch's, in the corpus tests). Original code. Plans are 0.1 mm.

import type { StitchPlan } from '../plan/types';

/** One grid cell of a `DensityMap`: cell `ix` covers [ix, ix + 1) × the cell size. */
export interface DensityCell {
  ix: number;
  iy: number;
  /** Needle holes (stitch records) in the cell. */
  holes: number;
}

export interface DensityMap {
  /** The cell size, mm. */
  cellMM: number;
  /** The cells with at least one hole, keyed `"ix,iy"`. */
  cells: Map<string, DensityCell>;
  /** Holes in all, and in the fullest cell. */
  holes: number;
  peak: number;
}

/**
 * The needle holes of `plan` (its `stitch` records; jumps, trims and the rest make none) per
 * `cellMM` cell, in the plan's own coordinates (cell `ix` covers [ix, ix + 1) × `cellMM`).
 */
export function densityMap(plan: StitchPlan, cellMM = 1): DensityMap {
  const unit = cellMM * 10;
  if (!(unit > 0) || !Number.isFinite(unit)) throw new RangeError(`bad density cell ${cellMM} mm`);
  const cells = new Map<string, DensityCell>();
  let holes = 0;
  let peak = 0;
  for (const r of plan.records) {
    if (r.cmd !== 'stitch') continue;
    const ix = Math.floor(r.x / unit);
    const iy = Math.floor(r.y / unit);
    const key = `${ix},${iy}`;
    let c = cells.get(key);
    if (c === undefined) {
      c = { ix, iy, holes: 0 };
      cells.set(key, c);
    }
    c.holes++;
    holes++;
    if (c.holes > peak) peak = c.holes;
  }
  return { cellMM, cells, holes, peak };
}

/** The fullest cell's holes per mm². */
export function densityPeakPerMM2(map: DensityMap): number {
  return map.peak / (map.cellMM * map.cellMM);
}

/**
 * How far apart two maps of the same cell size are: the holes that differ cell by cell over all the
 * holes of both, `Σ|a − b| / Σ(a + b)`. 0 for the same density everywhere (or two empty maps), 1
 * when no cell holds holes of both.
 */
export function densityDifference(a: DensityMap, b: DensityMap): number {
  if (a.cellMM !== b.cellMM) {
    throw new RangeError(`density maps of ${a.cellMM} and ${b.cellMM} mm cells`);
  }
  const total = a.holes + b.holes;
  if (total === 0) return 0;
  let differ = 0;
  for (const [key, c] of a.cells) differ += Math.abs(c.holes - (b.cells.get(key)?.holes ?? 0));
  for (const [key, c] of b.cells) if (!a.cells.has(key)) differ += c.holes;
  return differ / total;
}
