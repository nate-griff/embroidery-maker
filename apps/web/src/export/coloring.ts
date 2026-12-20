// Ported from legacy/Embroidery-Maker.html printColoring (L4710-4720) (the original MVP, GPL-3.0-or-later)
// The coloring page: the design's colour regions as soft grey outlines on white.
import { blurR, boundaryMask, dilate, type RGB } from '@em/engine';
import { hoopById, isBitmap, isShape, isStitches, isText, type LocalDesignDoc } from '../doc/model';
import { strings } from '../strings';
import {
  drawDeps,
  fontsReady,
  MAX_PICTURE_PX,
  newCanvas,
  pictureScale,
  renderDesign,
} from './pictures';
import { abandonPrintWindow, openPrintWindow, writePrintPage } from './print';

/** Pixels per mm the design is drawn at before the lines are found (R12). */
const PX_PER_MM = 4;

/** Pixels quantised between two pauses: a few tens of milliseconds of work on a phone. */
const CHUNK_PX = 1 << 18;

/** Let the page paint and take taps before the next chunk of pixel work (#95). */
export function pause(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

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
 * Grey lines on white between the colour regions of an RGBA picture. Each pixel takes the nearest
 * of `colors` (white is its own region), the picture is blown up `k` times (nearest neighbour,
 * legacy's Sx), the region edges are thickened by 1 and blurred by 1. The work stops for `wait`
 * every `CHUNK_PX` pixels and between steps, so a big hoop's page never freezes the screen (#95);
 * the lines are the same whatever `wait` does.
 */
export async function coloringLines(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  colors: RGB[],
  k = 1,
  wait: () => Promise<void> = pause,
): Promise<Uint8ClampedArray<ArrayBuffer>> {
  const n = w * h;
  const pal: RGB[] = [...colors, [255, 255, 255]];
  // Each pixel's nearest colour; a drawn design repeats a few colours, so remember each answer.
  const small = new Int32Array(n);
  const seen = new Map<number, number>();
  for (let from = 0; from < n; from += CHUNK_PX) {
    if (from) await wait();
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
  }
  await wait();
  const W = w * k;
  const H = h * k;
  let labels = small;
  if (k !== 1) {
    labels = new Int32Array(W * H);
    for (let y = 0; y < H; y++) {
      const src = Math.floor(y / k) * w;
      const row = y * W;
      for (let x = 0; x < W; x++) labels[row + x] = small[src + Math.floor(x / k)] as number;
    }
    await wait();
  }
  const edge = dilate(boundaryMask(labels, W, H), W, H, 1);
  await wait();
  const soft = blurR(Float32Array.from(edge), W, H, 1);
  await wait();
  const N = W * H;
  const out = new Uint8ClampedArray(4 * N);
  for (let i = 0; i < N; i++) {
    const v = 255 * (1 - Math.min(1, (soft[i] as number) * 1.8));
    out[4 * i] = out[4 * i + 1] = out[4 * i + 2] = v;
    out[4 * i + 3] = 255;
  }
  return out;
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
  renderDesign(made.c, doc, R, drawDeps(), 1, true);
  const { width: w, height: h } = made.cv;
  const src = made.c.getImageData(0, 0, w, h).data;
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
  oc.putImageData(new ImageData(lines, W, H), 0, 0);
  return out.toDataURL();
}
