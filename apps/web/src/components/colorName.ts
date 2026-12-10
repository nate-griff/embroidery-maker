// Ported from legacy/Embroidery-Maker.html rgbToLab, NAMED, colorName (the original MVP, GPL-3.0-or-later)
import type { RGB } from '../doc/model';
import { strings } from '../strings';

const LIN = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
});

function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const lin = (v: number) => LIN[Math.max(0, Math.min(255, Math.round(v)))]!;
  const R = lin(r),
    G = lin(g),
    B = lin(b);
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const X = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047);
  const Y = f(0.2126 * R + 0.7152 * G + 0.0722 * B);
  const Z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
  return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
}

const NAMED = strings.colorNames.map(([n, r, g, b]) => [n, rgbToLab(r, g, b)] as const);

/** The everyday name of the nearest named colour, for swatch tooltips. */
export function colorName(rgb: RGB): string {
  const L = rgbToLab(rgb[0], rgb[1], rgb[2]);
  let best = '',
    bd = Infinity;
  for (const [n, c] of NAMED) {
    const d = (L[0] - c[0]) ** 2 + (L[1] - c[1]) ** 2 + (L[2] - c[2]) ** 2;
    if (d < bd) {
      bd = d;
      best = n;
    }
  }
  return best;
}
