// Ported from legacy/Embroidery-Maker.html bmpPixel, bmpCanvas, hit (the picture part), drawObject (the picture branch), usedColors (the original MVP, GPL-3.0-or-later)
// A picture's pixels on the board. What words clear from it is in knock.ts.
import { decodeLabels } from '@em/engine';
import type { BitmapObject } from '../doc/model';
import { toLocal } from './frame';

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

const usedByLabels = new WeakMap<readonly number[], readonly number[]>();

/**
 * The palette indexes a picture uses, ascending (legacy usedColors). Cached by the `labels` array
 * (a recolour changes the palette, not which indexes are used), so the panels that list a
 * picture's colours don't scan every pixel on each render (#89).
 */
export function usedColors(o: BitmapObject): readonly number[] {
  let u = usedByLabels.get(o.labels);
  if (u === undefined) {
    const seen = new Set<number>();
    for (const l of decoded(o)) if (l >= 0) seen.add(l);
    u = Object.freeze([...seen].sort((a, b) => a - b));
    usedByLabels.set(o.labels, u);
  }
  return u;
}

// A palette's cache key, made once per palette array (#89: not a JSON.stringify on every draw).
// The store copies the palette on each edit, so a new array is a new key only when it is new.
const paletteKeys = new WeakMap<readonly (readonly number[])[], string>();
function paletteKey(p: readonly (readonly number[])[]): string {
  let k = paletteKeys.get(p);
  if (k === undefined) paletteKeys.set(p, (k = p.map((c) => c.join(',')).join(';')));
  return k;
}

// One canvas per labels array and palette: dropping the picture drops its canvases.
const canvases = new WeakMap<readonly number[], Map<string, CanvasImageSource>>();

/**
 * One RGBA pixel per label, -1 transparent (legacy bmpCanvas). `knocked` is a mask of pixels the
 * planner clears (1 = cleared, drawn transparent); a knocked canvas is never cached.
 */
export function labelCanvas(o: BitmapObject, knocked?: Uint8Array): CanvasImageSource {
  const pal = paletteKey(o.palette);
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

/**
 * Live pictures of what a brush or eraser stroke has painted so far, by object id. The stored
 * `labels` stay as they are until the pointer lifts (R8), so the board draws these instead.
 */
export const paintPreview = new Map<number, CanvasImageSource>();

/** The canvas of a knocked picture, kept per mask (the mask itself is cached) and palette. */
const knockedCanvases = new WeakMap<Uint8Array, { pal: string; canvas: CanvasImageSource }>();

/**
 * Draw a picture in its own frame (the caller has placed and turned it): centred, mmW wide.
 * `knocked` is the mask of pixels the words above it clear (`knockedPixels`), left out; a stroke
 * being painted shows its live picture instead.
 */
export function drawBitmap(
  c: CanvasRenderingContext2D,
  o: BitmapObject,
  knocked: Uint8Array | null = null,
) {
  const mmH = (o.mmW * o.h) / o.w;
  c.imageSmoothingEnabled = true;
  const live = paintPreview.get(o.id);
  let img: CanvasImageSource;
  if (live) img = live;
  else if (knocked) {
    const pal = paletteKey(o.palette);
    let k = knockedCanvases.get(knocked);
    if (!k || k.pal !== pal) {
      k = { pal, canvas: labelCanvas(o, knocked) };
      knockedCanvases.set(knocked, k);
    }
    img = k.canvas;
  } else img = labelCanvas(o);
  c.drawImage(img, -o.mmW / 2, -mmH / 2, o.mmW, mmH);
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
