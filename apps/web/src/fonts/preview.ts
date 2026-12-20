// Preview pictures of the Sews best fonts: each font's name, drawn from the engine's letters
// (the same elements the canvas shows) and written as a small SVG file in public/fonts/previews.
import {
  elementsPreview,
  inkstitchTextLetters,
  type LoadedFont,
  type PreviewPart,
} from '@em/engine';
import { mkText } from '../templates/helpers';
import { assetUrl } from './load';

/**
 * Fonts whose preview is simplified (Douglas-Peucker, tolerance in mm) before it is written. Only
 * Decadent Flowers Monogram, whose ABC is a dense flower pattern and made a 205 KB picture (#74);
 * 0.1 mm is well under a pixel at the picker's size. Every other preview keeps every point.
 */
const SIMPLIFY: Readonly<Record<string, number>> = { decadent_flowers_monogram: 0.1 };

type Pt = { x: number; y: number };

/** Douglas-Peucker on a polyline, both ends kept (a closed ring keeps its first point). */
function simplify(pts: readonly Pt[], tol: number): Pt[] {
  if (pts.length < 3) return [...pts];
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const p = pts[a]!;
    const q = pts[b]!;
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const len2 = dx * dx + dy * dy;
    let far = -1;
    let best = tol * tol;
    for (let i = a + 1; i < b; i++) {
      const m = pts[i]!;
      const t =
        len2 === 0 ? 0 : Math.max(0, Math.min(1, ((m.x - p.x) * dx + (m.y - p.y) * dy) / len2));
      const ex = p.x + t * dx - m.x;
      const ey = p.y + t * dy - m.y;
      const e = ex * ex + ey * ey;
      if (e > best) {
        best = e;
        far = i;
      }
    }
    if (far !== -1) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

const r1 = (n: number): string => String(Math.round(n * 10) / 10);
const hex = (c: readonly number[]): string =>
  '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const d = (rings: Pt[][], close: boolean, tol = 0): string =>
  rings
    .filter((r) => r.length > 0)
    .map((r) => (tol > 0 ? simplify(close ? [...r, r[0]!] : r, tol) : r))
    .map((r) => {
      // Points that round to the same 0.1 mm are written once.
      const pts = r.map((p) => `${r1(p.x)} ${r1(p.y)}`).filter((s, i, a) => s !== a[i - 1]);
      return 'M' + pts.join('L') + (close ? 'Z' : '');
    })
    .join('');

function box(parts: PreviewPart[]): [number, number, number, number] {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of parts)
    for (const ring of p.kind === 'area' ? p.rings : p.lines)
      for (const q of ring) {
        x0 = Math.min(x0, q.x);
        y0 = Math.min(y0, q.y);
        x1 = Math.max(x1, q.x);
        y1 = Math.max(y1, q.y);
      }
  return x0 > x1 ? [0, 0, 0, 0] : [x0, y0, x1, y1];
}

/** `text` in `font` as one SVG: viewBox is the letters' box plus 1 mm, no width or height. */
export function previewSvg(font: LoadedFont, text: string): string {
  const parts = elementsPreview(
    inkstitchTextLetters(font, { ...mkText(text, font.meta.id, 30, [35, 35, 35]), id: 0 }).elements,
  );
  const [x0, y0, x1, y1] = box(parts);
  const vb = [x0 - 1, y0 - 1, x1 - x0 + 2, y1 - y0 + 2].map(r1).join(' ');
  const tol = SIMPLIFY[font.meta.id] ?? 0;
  const paths = parts
    .map((p) =>
      p.kind === 'area'
        ? `<path fill="${hex(p.rgb)}" fill-rule="${p.fillRule}" d="${d(p.rings, true, tol)}"/>`
        : `<path fill="none" stroke="${hex(p.rgb)}" stroke-width="0.4" stroke-linecap="round" stroke-linejoin="round" d="${d(p.lines, false, tol)}"/>`,
    )
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}">${paths}</svg>\n`;
}

export const previewUrl = (id: string): string => assetUrl('fonts/previews/' + id + '.svg');
