// Ported from legacy/Embroidery-Maker.html bmpPixel, bmpCanvas, hit (the picture part), drawObject (the picture branch), usedColors, knockersAbove, knockable, knockDraw, knockMask, drawBitmapKnocked (the original MVP, GPL-3.0-or-later)
import { decodeLabels, knockMask, polygonMask } from '@em/engine';
import type { BitmapObject, DesignObject, TextObject } from '../doc/model';
import { drawKnocker, type DrawDeps } from './draw';
import { inkFont } from './fonts';
import { aabb, objBox, toLocal, toWorld, type Rect } from './geometry';
import { fontEpoch, type TextMeasurer } from './textLayout';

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

/**
 * Live pictures of what a brush or eraser stroke has painted so far, by object id. The stored
 * `labels` stay as they are until the pointer lifts (R8), so the board draws these instead.
 */
export const paintPreview = new Map<number, CanvasImageSource>();

/** The canvas of a knocked picture, kept per mask (the mask itself is cached) and palette. */
const knockedCanvases = new WeakMap<Uint8Array, { pal: string; canvas: CanvasImageSource }>();

/**
 * Draw a picture in its own frame (the caller has placed and turned it): centred, mmW wide.
 * `knockers` are the words above it; where they clear it, those pixels are left out.
 */
export function drawBitmap(
  c: CanvasRenderingContext2D,
  o: BitmapObject,
  deps?: DrawDeps,
  knockers: readonly TextObject[] = [],
) {
  const mmH = (o.mmW * o.h) / o.w;
  c.imageSmoothingEnabled = true;
  const live = paintPreview.get(o.id);
  const knocked = !live && deps && knockers.length ? knockedPixels(o, knockers, deps) : null;
  let img: CanvasImageSource;
  if (live) img = live;
  else if (knocked) {
    const pal = JSON.stringify(o.palette);
    let k = knockedCanvases.get(knocked);
    if (!k || k.pal !== pal) {
      k = { pal, canvas: labelCanvas(o, knocked) };
      knockedCanvases.set(knocked, k);
    }
    img = k.canvas;
  } else img = labelCanvas(o);
  c.drawImage(img, -o.mmW / 2, -mmH / 2, o.mmW, mmH);
}

// ---------- words that clear the picture behind them ----------

/** A picture or a traced shape: what words can clear (legacy knockable). */
export const knockable = (o: DesignObject): boolean =>
  o.type === 'bitmap' || (o.type === 'shape' && !!o.traced);

/** Is a picture or traced shape under object `i`, overlapping its box (legacy pictureUnder)? */
export function pictureUnder(
  objects: readonly DesignObject[],
  i: number,
  m: TextMeasurer,
): boolean {
  const o = objects[i];
  if (!o) return false;
  const A = aabb(o, m);
  return objects.slice(0, i).some((p) => {
    if (!knockable(p) || p.hidden) return false;
    return meets(A, aabb(p, m));
  });
}

/**
 * The visible words above object `i` that clear what is under them (legacy knockersAbove): their
 * `clearUnder` is `box` or `letters`; a missing one clears nothing.
 */
export function knockersAbove(
  objects: readonly DesignObject[],
  i: number,
  m?: TextMeasurer,
): TextObject[] {
  const ks: TextObject[] = [];
  const A = m && objects[i] ? aabb(objects[i]!, m) : null;
  for (let j = i + 1; j < objects.length; j++) {
    const t = objects[j]!;
    if (
      t.type === 'text' &&
      !t.hidden &&
      (t.clearUnder === 'box' || t.clearUnder === 'letters') &&
      (t.text || '').trim()
    ) {
      // words that miss the object's box clear nothing: skip their work (M3)
      if (A && m && !meets(A, reach(t, m))) continue;
      ks.push(t);
    }
  }
  return ks;
}

/** A knocker's box grown by what it clears beyond its ink: the box padding, or the 0.7 mm letters grow. */
function reach(t: TextObject, m: TextMeasurer): Rect {
  const pad = Math.max(0.8, objBox(t, m).h * 0.12);
  const [x0, y0, x1, y1] = aabb(t, m);
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
}

/** Do two boxes overlap? */
function meets(A: Rect, B: Rect): boolean {
  return A[0] < B[2] && B[0] < A[2] && A[1] < B[3] && B[1] < A[3];
}

// Knocked masks per labels array, keyed by what they depend on; a few per picture are enough.
const knocks = new WeakMap<readonly number[], Map<string, Uint8Array | null>>();

/** What the mask depends on: the picture's place and size, and each knocker's words and place. */
function knockKey(o: BitmapObject, ks: readonly TextObject[]): string {
  const p = [o.x, o.y, o.rot, o.mmW, !!o.flip, o.w, o.h].join();
  const t = ks.map((q) =>
    [
      q.clearUnder,
      q.x,
      q.y,
      q.rot,
      !!q.flip,
      q.text,
      q.font,
      q.size,
      q.spacing,
      q.arch,
      q.radius,
      q.filled,
      q.outline,
      q.outlineW,
      q.shadow,
      // an ink font loads late: its box is a stand-in until then
      inkFont(q.font) !== undefined,
      // a legacy face loads late too: the layout and so the box change when it does
      fontEpoch(),
    ].join(),
  );
  return [p, ...t].join('|');
}

/** The pixels of the picture under the words' ink, grown 0.7 mm, by drawing them (legacy knockDraw). */
function lettersHit(o: BitmapObject, ks: readonly TextObject[], deps: DrawDeps): Uint8Array | null {
  const cv = document.createElement('canvas');
  cv.width = o.w;
  cv.height = o.h;
  const x = cv.getContext('2d');
  if (!x) return null;
  const mmH = (o.mmW * o.h) / o.w;
  // hoop mm -> the picture's pixels: the inverse of its placement
  x.scale(o.w / o.mmW, o.h / mmH);
  x.translate(o.mmW / 2, mmH / 2);
  if (o.flip) x.scale(-1, 1);
  x.rotate((-o.rot * Math.PI) / 180);
  x.translate(-o.x, -o.y);
  for (const t of ks) drawKnocker(x, t, deps);
  const a = x.getImageData(0, 0, o.w, o.h).data;
  const hit = new Uint8Array(o.w * o.h);
  for (let i = 0; i < hit.length; i++) if (a[4 * i + 3]! > 0) hit[i] = 1;
  return hit;
}

/**
 * The pixels of a picture the words above it clear (1 = cleared), or null when none do. `box`
 * knockers clear their padded box, then whole specks mostly inside it and halos hugging it
 * (the engine's `knockMask`); `letters` knockers clear the grown letters only. The result is cached
 * on the picture's labels, so a redraw that changes none of it costs nothing.
 */
export function knockedPixels(
  o: BitmapObject,
  knockers: readonly TextObject[],
  deps: DrawDeps,
): Uint8Array | null {
  // words that miss the picture clear nothing, and cost nothing (M3)
  const A = aabb(o, deps.measure);
  const near = knockers.filter((t) => meets(A, reach(t, deps.measure)));
  const boxes = near.filter((t) => t.clearUnder === 'box');
  const letters = near.filter((t) => t.clearUnder === 'letters');
  if (!boxes.length && !letters.length) return null;
  const key = knockKey(o, [...boxes, ...letters]);
  let cache = knocks.get(o.labels);
  if (cache?.has(key)) return cache.get(key)!;
  const { w, h } = o;
  const mmH = (o.mmW * h) / w;
  const lab = decoded(o);
  const mask = new Uint8Array(w * h);
  let any = false;
  const add = (m: Uint8Array) => {
    for (let i = 0; i < m.length; i++) if (m[i]) mask[i] = 1;
    any = true;
  };
  if (boxes.length) {
    const hit = new Uint8Array(w * h);
    let maxBoxMM2 = 0; // the largest padded box across the knockers, as legacy knockMask
    for (const t of boxes) {
      const b = objBox(t, deps.measure);
      const pad = Math.max(0.8, b.h * 0.12);
      maxBoxMM2 = Math.max(maxBoxMM2, (b.w + 2 * pad) * (b.h + 2 * pad));
      const cx = b.cx || 0;
      const cy = b.cy || 0;
      const pts = (
        [
          [cx - b.w / 2 - pad, cy - b.h / 2 - pad],
          [cx + b.w / 2 + pad, cy - b.h / 2 - pad],
          [cx + b.w / 2 + pad, cy + b.h / 2 + pad],
          [cx - b.w / 2 - pad, cy + b.h / 2 + pad],
        ] as const
      ).map(([lx, ly]): [number, number] => {
        const [x, y] = toWorld(t, t.flip ? -lx : lx, ly); // toWorld leaves the mirror to us
        const [px, py] = toLocal(o, x, y);
        return [(px / o.mmW + 0.5) * w, (py / mmH + 0.5) * h];
      });
      const m = polygonMask(pts, w, h);
      for (let i = 0; i < m.length; i++) if (m[i]) hit[i] = 1;
    }
    const pxPerMM2 = (w * h) / (o.mmW * mmH);
    add(knockMask(lab, w, h, hit, 'box', 3 * maxBoxMM2 * pxPerMM2));
  }
  if (letters.length) {
    const hit = lettersHit(o, letters, deps);
    if (hit) add(knockMask(lab, w, h, hit, 'letters', 0));
  }
  const result = any ? mask : null;
  if (!cache) knocks.set(o.labels, (cache = new Map()));
  if (cache.size >= 8) cache.clear();
  cache.set(key, result);
  return result;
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
