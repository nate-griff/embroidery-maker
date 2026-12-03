// Ported from legacy/Embroidery-Maker.html bmpPixel, bmpCanvas, hit (the picture part), drawObject (the picture branch), usedColors (the original MVP, GPL-3.0-or-later)
import { decodeLabels } from '@em/engine';
import type { BitmapObject } from '../doc/model';
import type { DrawDeps } from './draw';
import { toLocal } from './geometry';

// Decoded pixels per labels array: a picture's `labels` is never edited in place and every copy of
// the doc shares it (doc/clone), so one decode serves the board, the hit test and the knockout.
const decodedLabels = new WeakMap<readonly number[], Int32Array>();

/** The label of every pixel, row by row (-1 = empty). Cached by the `labels` array. */
export function decoded(o: BitmapObject): Int32Array {
  let d = decodedLabels.get(o.labels);
  if (d === undefined) {
    d = Int32Array.from(decodeLabels(o.labels, o.w * o.h));
    decodedLabels.set(o.labels, d);
  }
  return d;
}

/** The palette indexes a picture uses, ascending (legacy usedColors). */
export function usedColors(o: BitmapObject): number[] {
  const seen = new Set<number>();
  for (const l of decoded(o)) if (l >= 0) seen.add(l);
  return [...seen].sort((a, b) => a - b);
}

// One canvas per labels array and palette: dropping the picture drops its canvases.
const canvases = new WeakMap<readonly number[], Map<string, CanvasImageSource>>();

/**
 * One RGBA pixel per label, -1 transparent (legacy bmpCanvas). `knocked` is a mask of pixels the
 * planner clears (1 = cleared, drawn transparent); a knocked canvas is never cached.
 */
export function labelCanvas(o: BitmapObject, knocked?: Uint8Array): CanvasImageSource {
  const pal = JSON.stringify(o.palette);
  const cache = knocked ? undefined : canvases.get(o.labels);
  const hit = cache?.get(pal);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = o.w;
  c.height = o.h;
  const x = c.getContext('2d')!;
  const img = x.createImageData(o.w, o.h);
  const d = img.data;
  const labels = decoded(o);
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i]!;
    if (l < 0 || knocked?.[i]) continue;
    const p = o.palette[l]!;
    d[4 * i] = p[0];
    d[4 * i + 1] = p[1];
    d[4 * i + 2] = p[2];
    d[4 * i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  if (!knocked) {
    let m = canvases.get(o.labels);
    if (!m) canvases.set(o.labels, (m = new Map()));
    m.clear(); // only the current palette is worth keeping
    m.set(pal, c);
  }
  return c;
}

/** Draw a picture in its own frame (the caller has placed and turned it): centred, mmW wide. */
export function drawBitmap(c: CanvasRenderingContext2D, o: BitmapObject, deps?: DrawDeps) {
  void deps; // kept for the same shape as the other draw functions
  const mmH = (o.mmW * o.h) / o.w;
  c.imageSmoothingEnabled = true;
  c.drawImage(labelCanvas(o), -o.mmW / 2, -mmH / 2, o.mmW, mmH);
}

/** The pixel (column, row) under a point in the picture's own frame; may be outside the picture. */
function pixelOfLocal(o: BitmapObject, lx: number, ly: number): [number, number] {
  const mmH = (o.mmW * o.h) / o.w;
  return [Math.floor((lx / o.mmW + 0.5) * o.w), Math.floor((ly / mmH + 0.5) * o.h)];
}

/** The label under a hoop-mm point (legacy bmpPixel), -1 when empty or outside the picture. */
export function bitmapPixel(o: BitmapObject, x: number, y: number): number {
  const [lx, ly] = toLocal(o, x, y);
  const [ix, iy] = pixelOfLocal(o, lx, ly);
  if (ix < 0 || iy < 0 || ix >= o.w || iy >= o.h) return -1;
  return decoded(o)[iy * o.w + ix]!;
}

/**
 * Is any painted pixel within the hit radius of the point (legacy hit)? (lx, ly) is the point in
 * the picture's own frame; `pad` is the hit margin in mm. Samples a grid over the radius.
 */
export function bitmapHit(o: BitmapObject, lx: number, ly: number, pad: number): boolean {
  const [ix, iy] = pixelOfLocal(o, lx, ly);
  const r = Math.max(2, Math.round((pad / o.mmW) * o.w));
  const step = Math.max(1, r >> 2);
  const labels = decoded(o);
  for (let dy = -r; dy <= r; dy += step)
    for (let dx = -r; dx <= r; dx += step) {
      const X = ix + dx;
      const Y = iy + dy;
      if (X >= 0 && Y >= 0 && X < o.w && Y < o.h && labels[Y * o.w + X]! >= 0) return true;
    }
  return false;
}
