import { InvalidPlanError } from '../errors';
import type { Pt } from '../geometry/point';

const DEFAULT_MIN_LEN_MM = 0.5;

/**
 * Largest direction change, in degrees ([0, 180]), between consecutive rung stitches of a satin
 * top layer.
 *
 * The top layer alternates rail0 -> rail1 (rung) and rail1 -> rail0 (return), so the rungs are the
 * stitch segments at even indices (stitches[i] -> stitches[i + 1], i = 0, 2, 4, ...). Rungs shorter
 * than `minLenMM` have no meaningful direction and are skipped. Directions are oriented (not taken
 * modulo 180) because every rung runs rail0 -> rail1. Fewer than two usable rungs gives 0.
 *
 * A smooth curve gives about spacing / radius radians; quantized legacy rungs jump by 45 degrees.
 */
export function maxZigzagAngleChange(stitches: Pt[], opts: { minLenMM?: number } = {}): number {
  const minLen = opts.minLenMM ?? DEFAULT_MIN_LEN_MM;
  if (!Number.isFinite(minLen) || minLen < 0) {
    throw new InvalidPlanError(`minLenMM must be a finite number >= 0 (got ${minLen})`);
  }
  for (const p of stitches) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
      throw new InvalidPlanError('stitch coordinates must be finite');
    }
  }

  let prev: number | null = null;
  let max = 0;
  for (let i = 0; i + 1 < stitches.length; i += 2) {
    const a = stitches[i]!;
    const b = stitches[i + 1]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (Math.hypot(dx, dy) < minLen) continue;
    const dir = Math.atan2(dy, dx);
    if (prev !== null) {
      let d = Math.abs(dir - prev);
      if (d > Math.PI) d = 2 * Math.PI - d;
      if (d > max) max = d;
    }
    prev = dir;
  }
  return (max * 180) / Math.PI;
}
