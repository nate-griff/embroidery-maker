// Ported from legacy/Embroidery-Maker.html printColoring (L4710-4720) (the original MVP, GPL-3.0-or-later)
// The coloring page: the design's colour regions as soft grey outlines on white.
import { blurRSteps, boundaryMaskSteps, dilateSteps, type RGB } from '@em/engine';
import { hoopById, isBitmap, isShape, isStitches, isText, type LocalDesignDoc } from '../doc/model';
import { pause, runSliced } from '../pause';
import { strings } from '../strings';
import {
  drawDeps,
  fontsReady,
  MAX_PICTURE_PX,
  newCanvas,
  pictureScale,
  renderDesignSteps,
} from './pictures';
import { abandonPrintWindow, openPrintWindow, writePrintPage } from './print';

/** Pixels per mm the design is drawn at before the lines are found (R12). */
const PX_PER_MM = 4;

/** Pixels of work between two chances to pause (a few milliseconds on a phone). */
const CHUNK_PX = 1 << 16;

/** Pixels read from the canvas, or written to it, at a time. */
const IO_PX = 1 << 18;

/** The nearest of `pal` to an RGB colour (the first on a tie). */
function nearest(pal: RGB[], r: number, g: number, b: number): number {
  let best = 0;
  let bd = Infinity;
  for (let k = 0; k < pal.length; k++) {
    const p = pal[k] as RGB;
    const d = (r - p[0]) ** 2 + (g - p[1]) ** 2 + (b - p[2]) ** 2;
    if (d < bd) {
      bd = d;
      best = k;
    }
  }
  return best;
}

/**
 * `coloringLines` as steps: the generator stops (`yield`) after every `CHUNK_PX` pixels of every
 * pass (quantising, blowing up, finding, thickening and blurring the edges, writing the page), so a
 * caller can pause there (#95, #126). The page is the same however it is paused.
 */
export function* coloringSteps(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  colors: RGB[],
  k = 1,
): Generator<void, Uint8ClampedArray<ArrayBuffer>, void> {
  const n = w * h;
  const pal: RGB[] = [...colors, [255, 255, 255]];
  // Each pixel's nearest colour; a drawn design repeats a few colours, so remember each answer.
  const small = new Int32Array(n);
  const seen = new Map<number, number>();
  for (let from = 0; from < n; from += CHUNK_PX) {
    const to = Math.min(n, from + CHUNK_PX);
    for (let i = from; i < to; i++) {
      const r = rgba[4 * i] as number;
      const g = rgba[4 * i + 1] as number;
      const b = rgba[4 * i + 2] as number;
      const key = (r << 16) | (g << 8) | b;
      let l = seen.get(key);
      if (l === undefined) {
        l = nearest(pal, r, g, b);
        seen.set(key, l);
      }
      small[i] = l;
    }
    yield;
  }
  const W = w * k;
  const H = h * k;
  let labels = small;
  if (k !== 1) {
    labels = new Int32Array(W * H);
    const rows = Math.max(1, Math.floor(CHUNK_PX / W));
    for (let y0 = 0; y0 < H; y0 += rows) {
      for (let y = y0; y < Math.min(H, y0 + rows); y++) {
        const src = Math.floor(y / k) * w;
        const row = y * W;
        for (let x = 0; x < W; x++) labels[row + x] = small[src + Math.floor(x / k)] as number;
      }
      yield;
    }
  }
  const mask = yield* boundaryMaskSteps(labels, W, H, CHUNK_PX);
  const edge = yield* dilateSteps(mask, W, H, 1, CHUNK_PX);
  const soft = yield* blurRSteps(edge, W, H, 1, CHUNK_PX);
  const N = W * H;
  const out = new Uint8ClampedArray(4 * N);
  for (let from = 0; from < N; from += CHUNK_PX) {
    const to = Math.min(N, from + CHUNK_PX);
    for (let i = from; i < to; i++) {
      const v = 255 * (1 - Math.min(1, (soft[i] as number) * 1.8));
      out[4 * i] = out[4 * i + 1] = out[4 * i + 2] = v;
      out[4 * i + 3] = 255;
    }
    yield;
  }
  return out;
}

/**
 * Grey lines on white between the colour regions of an RGBA picture. Each pixel takes the nearest
 * of `colors` (white is its own region), the picture is blown up `k` times (nearest neighbour,
 * legacy's Sx), the region edges are thickened by 1 and blurred by 1. Every pass runs in slices
 * of `sliceMs` with a `wait` between them, so a big hoop's page never freezes the screen (#95);
 * the lines are the same whatever `wait` does.
 */
export async function coloringLines(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  colors: RGB[],
  k = 1,
  wait: () => Promise<void> = pause,
  sliceMs = 12,
): Promise<Uint8ClampedArray<ArrayBuffer>> {
  const out = await runSliced(coloringSteps(rgba, w, h, colors, k), () => true, sliceMs, wait);
  return out as Uint8ClampedArray<ArrayBuffer>;
}

/** A canvas's pixels, read in bands of rows with a pause between them (#126, from #95): one read of
 * the biggest hoop's page held the screen for a moment. The pixels are the same as one read. */
export async function readPixels(
  c: Pick<CanvasRenderingContext2D, 'getImageData'>,
  w: number,
  h: number,
  wait: () => Promise<void> = pause,
): Promise<Uint8ClampedArray> {
  const rows = Math.max(1, Math.floor(IO_PX / Math.max(1, w)));
  if (rows >= h) return c.getImageData(0, 0, w, h).data;
  const out = new Uint8ClampedArray(4 * w * h);
  for (let y = 0; y < h; y += rows) {
    if (y) await wait();
    const n = Math.min(rows, h - y);
    out.set(c.getImageData(0, y, w, n).data, 4 * w * y);
  }
  return out;
}

/** Put a picture on a canvas in bands of rows with a pause between them (#95), as readPixels reads. */
export async function writePixels(
  c: Pick<CanvasRenderingContext2D, 'putImageData'>,
  img: ImageData,
  wait: () => Promise<void> = pause,
): Promise<void> {
  const { width: w, height: h } = img;
  const rows = Math.max(1, Math.floor(IO_PX / Math.max(1, w)));
  if (rows >= h) {
    c.putImageData(img, 0, 0);
    return;
  }
  for (let y = 0; y < h; y += rows) {
    if (y) await wait();
    c.putImageData(img, 0, 0, 0, y, w, Math.min(rows, h - y));
  }
}

/** The canvas as a PNG data URL, encoded off the main thread where the browser can (toBlob, then a
 * FileReader) instead of in one go with toDataURL (#126, from #95). Falls back to toDataURL. */
export function pngDataUrl(cv: HTMLCanvasElement): Promise<string> {
  if (typeof cv.toBlob !== 'function' || typeof FileReader === 'undefined') {
    return Promise.resolve(cv.toDataURL());
  }
  return new Promise((resolve, reject) => {
    cv.toBlob((blob) => {
      if (!blob) {
        try {
          resolve(cv.toDataURL());
        } catch (e) {
          reject(e instanceof Error ? e : new Error('no picture'));
        }
        return;
      }
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(r.error ?? new Error('picture unreadable'));
      r.readAsDataURL(blob);
    }, 'image/png');
  });
}

/** Every colour the design is drawn in, without repeats. */
export function designColors(doc: LocalDesignDoc): RGB[] {
  const seen = new Map<string, RGB>();
  const add = (c: RGB) => seen.set(c.join(','), c);
  for (const o of doc.objects) {
    if (o.hidden) continue;
    if (isText(o)) {
      // Letters are filled unless filled is false, as the board and the engine read it.
      if (o.filled !== false) add(o.color);
      if (o.outline) add(o.outlineColor);
      if (o.shadow) add(o.shadowColor);
    } else if (isShape(o)) {
      if (o.filled) add(o.color);
      if (o.outline) add(o.outlineColor);
    } else if (isBitmap(o)) o.palette.forEach(add);
    else if (isStitches(o)) o.colors.forEach(add);
  }
  return [...seen.values()];
}

/**
 * Print the design as a coloring page (legacy printColoring). The window opens first, while the
 * tap still counts as a gesture on iPhone, then the slow drawing and line finding fill it (#84).
 * False when the pop-up is blocked or the page could not be made (with a toast either way).
 */
export async function printColoring(doc: LocalDesignDoc): Promise<boolean> {
  const w = openPrintWindow();
  if (!w) return false;
  try {
    const src = await coloringImage(doc);
    if (src === null) {
      abandonPrintWindow(w);
      return false;
    }
    writePrintPage(
      w,
      strings.print.coloringTitle,
      `<img src="${src}" style="width:100%;max-height:95vh;object-fit:contain">`,
    );
    return true;
  } catch {
    abandonPrintWindow(w);
    return false;
  }
}

/** The coloring page as a PNG data URL, or null when a canvas could not be made. */
async function coloringImage(doc: LocalDesignDoc): Promise<string | null> {
  await fontsReady(doc);
  const hoop = hoopById(doc.hoop);
  const R = pictureScale(hoop, PX_PER_MM);
  const made = newCanvas(hoop, R);
  if (!made) return null;
  // drawn object by object between frames (#135), as the passes below run
  await runSliced(renderDesignSteps(made.c, doc, R, drawDeps(), 1, true));
  const { width: w, height: h } = made.cv;
  const src = await readPixels(made.c, w, h);
  // Double it (legacy Sx = 2), staying under the picture pixel cap.
  const k = w * h * 4 <= MAX_PICTURE_PX ? 2 : 1;
  const lines = await coloringLines(src, w, h, designColors(doc), k);
  const W = w * k;
  const H = h * k;
  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const oc = out.getContext('2d');
  if (!oc) return null;
  await writePixels(oc, new ImageData(lines, W, H));
  return pngDataUrl(out);
}
