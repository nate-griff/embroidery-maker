// Ported from legacy/Embroidery-Maker.html rgbCSS, sameRGB, hex, unhex, inch (the original MVP, GPL-3.0-or-later)
import type { RGB } from '../doc/model';

export const rgbCSS = (c: RGB): string => `rgb(${c[0]},${c[1]},${c[2]})`;
export const sameRGB = (a: RGB | undefined, b: RGB | undefined): boolean =>
  !!a && !!b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
export const hex = (c: RGB): string => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
export const unhex = (s: string): RGB =>
  [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)) as RGB;
export const inch = (mm: number): string => (mm / 25.4).toFixed(1);
