// Ported from legacy/Embroidery-Maker.html COLORS (the original MVP, GPL-3.0-or-later)
// The editor's thread palette, here so the planner can match a colour to the threads the editor
// offers (#68: a multicolour font's other colours). The app re-exports it as `COLORS`.
import { rgbToLab } from '../picture/raster';
import type { RGB } from '../plan/types';

/** The legacy app's pen palette (legacy COLORS): the colours the editor offers. */
export const PEN_COLORS: readonly RGB[] = [
  [20, 20, 20],
  [95, 95, 95],
  [165, 165, 165],
  [250, 250, 250],
  [245, 232, 205],
  [205, 170, 125],
  [140, 90, 50],
  [200, 30, 40],
  [130, 20, 30],
  [240, 110, 95],
  [240, 150, 180],
  [175, 50, 120],
  [245, 130, 30],
  [250, 205, 60],
  [205, 160, 40],
  [150, 205, 90],
  [45, 140, 60],
  [25, 80, 45],
  [40, 150, 150],
  [150, 200, 240],
  [50, 100, 200],
  [25, 35, 95],
  [120, 65, 165],
  [195, 165, 225],
  [85, 50, 25],
  [250, 205, 215],
  [255, 235, 150],
  [180, 225, 215],
];

/** CIE76 ΔE between two sRGB colours. */
export function deltaE(a: RGB, b: RGB): number {
  const p = rgbToLab(a[0], a[1], a[2]);
  const q = rgbToLab(b[0], b[1], b[2]);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** The palette colour nearest `c` in Lab (CIE76); the first of equals. A copy, never shared. */
export function nearestPenColor(c: RGB): RGB {
  let best = PEN_COLORS[0]!;
  let bestD = Infinity;
  for (const p of PEN_COLORS) {
    const d = deltaE(c, p);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return [best[0], best[1], best[2]];
}
