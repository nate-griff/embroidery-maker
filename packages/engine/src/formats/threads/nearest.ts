// Ported from pyembroidery 1.5.1 EmbThread.py find_nearest_color_index / color_distance_red_mean
// pyembroidery is under the MIT License; its notice ships in LICENSES/pyembroidery-MIT.txt.
import type { RGB } from '../../plan/types';

export interface BrandThread {
  rgb: RGB;
  name: string;
  catalog: string;
}

/** Python's round() on (a + b) / 2: halves round to the even integer. */
function halfSumRoundEven(a: number, b: number): number {
  const sum = a + b;
  const floor = sum >> 1;
  if ((sum & 1) === 0) return floor;
  return (floor & 1) === 0 ? floor : floor + 1;
}

/** compuphase "red mean" distance, integer math exactly as pyembroidery. */
function colorDistanceRedMean(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number,
): number {
  const redMean = halfSumRoundEven(r1, r2);
  const r = r1 - r2;
  const g = g1 - g2;
  const b = b1 - b2;
  return (((512 + redMean) * r * r) >> 8) + 4 * g * g + (((767 - redMean) * b * b) >> 8);
}

/**
 * Index of the nearest non-null thread in `table`; on equal distance the later index wins
 * (pyembroidery uses `<=`). Indices in `exclude` are skipped. Returns -1 when nothing is
 * selectable (pyembroidery returns None).
 */
export function nearestThreadIndex(
  rgb: RGB,
  table: ReadonlyArray<{ rgb: RGB } | null>,
  exclude?: ReadonlySet<number>,
): number {
  let closest = -1;
  let best = Infinity;
  for (let i = 0; i < table.length; i++) {
    const t = table[i];
    if (!t || exclude?.has(i)) continue;
    const d = colorDistanceRedMean(rgb[0], rgb[1], rgb[2], t.rgb[0], t.rgb[1], t.rgb[2]);
    if (d <= best) {
      best = d;
      closest = i;
    }
  }
  return closest;
}
