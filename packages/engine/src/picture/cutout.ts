// Ported from legacy/Embroidery-Maker.html polygonMask, tightenMask, detectBackground, backgroundMask, labDist, applyRemovals, finalizePalette, labelBounds, boundaryMask, wDone crop (the original MVP, GPL-3.0-or-later)
//
// Cut-out, background and palette helpers for the picture pipeline. Images are RGB
// `Uint8ClampedArray` (3 bytes per pixel), masks `Uint8Array` 0/1, label maps `Int32Array`
// with -1 meaning empty; all row-major `w * h`.

import { bandOf, blurR, components, erode, rgbToLab } from './raster';

export type Box = { x: number; y: number; w: number; h: number };

/** Even-odd scanline fill of a polygon (pixel centres), as a 0/1 mask. */
export function polygonMask(pts: [number, number][], w: number, h: number): Uint8Array {
  const m = new Uint8Array(w * h);
  const n = pts.length;
  if (n < 3) return m;
  const xs: number[] = [];
  for (let y = 0; y < h; y++) {
    const yc = y + 0.5;
    xs.length = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [xi, yi] = pts[i] as [number, number];
      const [xj, yj] = pts[j] as [number, number];
      if (yi > yc !== yj > yc) xs.push(xi + ((yc - yi) * (xj - xi)) / (yj - yi));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const a = Math.max(0, Math.ceil((xs[k] as number) - 0.5));
      const b = Math.min(w - 1, Math.floor((xs[k + 1] as number) - 0.5));
      for (let x = a; x <= b; x++) m[y * w + x] = 1;
    }
  }
  return m;
}

/**
 * Remove background-coloured areas that touch the edge of the loop. `mask` is the loop's mask
 * (`polygonMask(loop)`); it is returned unchanged when the loop is degenerate, too small or
 * outside-less, or when trimming would remove over 80%.
 */
export function tightenMask(
  rgb: Uint8ClampedArray,
  mask: Uint8Array,
  loop: [number, number][],
  w: number,
  h: number,
): Uint8Array {
  if (loop.length < 3) return mask;
  const N = w * h;
  let outside = 0;
  let inside = 0;
  let x0 = w;
  let y0 = h;
  let x1 = 0;
  let y1 = 0;
  for (let i = 0; i < N; i++) {
    if (!mask[i]) {
      outside++;
      continue;
    }
    inside++;
    const x = i % w;
    const y = (i / w) | 0;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (outside < N * 0.03 || inside < 200) return mask;
  let core = erode(mask, w, h, Math.max(4, Math.round(Math.min(x1 - x0, y1 - y0) * 0.12)));
  let coreN = 0;
  for (let i = 0; i < N; i++) coreN += core[i] as number;
  if (coreN < 100) core = mask;
  const bin = (i: number): number =>
    ((((rgb[3 * i] as number) | 0) >> 4) << 8) |
    ((((rgb[3 * i + 1] as number) | 0) >> 4) << 4) |
    (((rgb[3 * i + 2] as number) | 0) >> 4);
  const bg = new Float32Array(4096);
  const fg = new Float32Array(4096);
  let bgT = 0;
  let fgT = 0;
  for (let i = 0; i < N; i++) {
    if (!mask[i]) {
      bg[bin(i)] = (bg[bin(i)] as number) + 1;
      bgT++;
    } else if (core[i]) {
      fg[bin(i)] = (fg[bin(i)] as number) + 1;
      fgT++;
    }
  }
  // Smooth the histograms a little across neighbouring bins.
  const smooth = (hst: Float32Array): Float32Array => {
    const o = new Float32Array(4096);
    for (let r = 0; r < 16; r++)
      for (let g = 0; g < 16; g++)
        for (let b = 0; b < 16; b++) {
          let s = 0;
          for (let dr = -1; dr <= 1; dr++)
            for (let dg = -1; dg <= 1; dg++)
              for (let db = -1; db <= 1; db++) {
                const R = r + dr;
                const G = g + dg;
                const B = b + db;
                if (R < 0 || G < 0 || B < 0 || R > 15 || G > 15 || B > 15) continue;
                s += (hst[(R << 8) | (G << 4) | B] as number) * (dr || dg || db ? 0.35 : 1);
              }
          o[(r << 8) | (g << 4) | b] = s;
        }
    return o;
  };
  const bgS = smooth(bg);
  const fgS = smooth(fg);
  const bgLike = (i: number): boolean => {
    const b = bin(i);
    return ((bgS[b] as number) + 0.1) / bgT > (1.6 * ((fgS[b] as number) + 0.1)) / fgT;
  };
  const removed = new Uint8Array(N);
  const stack = new Int32Array(N);
  let top = 0;
  for (let i = 0; i < N; i++) {
    if (!mask[i]) continue;
    const x = i % w;
    const edge =
      x === 0 ||
      x === w - 1 ||
      i < w ||
      i >= N - w ||
      !mask[i - 1] ||
      !mask[i + 1] ||
      !mask[i - w] ||
      !mask[i + w];
    if (edge && bgLike(i)) {
      removed[i] = 1;
      stack[top++] = i;
    }
  }
  while (top) {
    const p = stack[--top] as number;
    const x = p % w;
    const nb = [
      x > 0 ? p - 1 : -1,
      x < w - 1 ? p + 1 : -1,
      p >= w ? p - w : -1,
      p < N - w ? p + w : -1,
    ];
    for (const q of nb)
      if (q >= 0 && mask[q] && !removed[q] && bgLike(q)) {
        removed[q] = 1;
        stack[top++] = q;
      }
  }
  const res = new Uint8Array(N);
  let resN = 0;
  for (let i = 0; i < N; i++)
    if (mask[i] && !removed[i]) {
      res[i] = 1;
      resN++;
    }
  if (resN < inside * 0.2) return mask; // trimmed too much: keep the loop as drawn
  // Smooth the edge, keep the main pieces, fill small holes.
  const b = blurR(Float32Array.from(res), w, h, 2);
  for (let i = 0; i < N; i++) res[i] = (b[i] as number) > 0.5 ? 1 : 0;
  const ones = components(res, w, h);
  let big = 0;
  for (const s of ones.sizes) big = Math.max(big, s);
  const inv = new Uint8Array(N);
  for (let i = 0; i < N; i++) inv[i] = res[i] ? 0 : 1;
  const zeros = components(inv, w, h);
  const keepOne = ones.sizes.map((s) => s >= big * 0.05);
  const keepZero = zeros.sizes.map((s) => s < big * 0.01); // small hole: fill
  // Holes that touch the image border are real background.
  for (let i = 0; i < N; i++) {
    const c = zeros.lab[i] as number;
    if (c >= 0 && keepZero[c]) {
      const x = i % w;
      if (x === 0 || x === w - 1 || i < w || i >= N - w) keepZero[c] = false;
    }
  }
  for (let i = 0; i < N; i++) {
    const o = ones.lab[i] as number;
    const z = zeros.lab[i] as number;
    res[i] = o >= 0 ? (keepOne[o] ? 1 : 0) : keepZero[z] ? 1 : 0;
  }
  return res;
}

/** Perceptual distance between two Lab colours. */
export function labDist(a: number[], b: number[]): number {
  return Math.sqrt(
    ((a[0] as number) - (b[0] as number)) ** 2 +
      ((a[1] as number) - (b[1] as number)) ** 2 +
      ((a[2] as number) - (b[2] as number)) ** 2,
  );
}

/** A plain background: one colour filling most of the picture's edge. Returns its RGB or null. */
export function detectBackground(
  rgb: Uint8ClampedArray,
  w: number,
  h: number,
): [number, number, number] | null {
  return detectBackdrop(rgb, w, h)?.rgb ?? null;
}

/** A detected backdrop: its mean RGB (rounded) and its mean Lab, as legacy's `detectBackground` gives. */
export interface Backdrop {
  rgb: [number, number, number];
  lab: [number, number, number];
}

/**
 * `detectBackground` with the backdrop's mean Lab too (legacy keeps both; #91): `backgroundMask`
 * and the dark-backdrop test measure from the mean Lab, not from the Lab of the mean RGB.
 */
export function detectBackdrop(rgb: Uint8ClampedArray, w: number, h: number): Backdrop | null {
  const idx: number[] = [];
  for (let x = 0; x < w; x++) idx.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) idx.push(y * w, y * w + w - 1);
  const labs = idx.map((i) =>
    rgbToLab(rgb[3 * i] as number, rgb[3 * i + 1] as number, rgb[3 * i + 2] as number),
  );
  const bins = new Map<string, number>();
  for (const L of labs) {
    const k = `${Math.round(L[0] / 8)},${Math.round(L[1] / 8)},${Math.round(L[2] / 8)}`;
    bins.set(k, (bins.get(k) || 0) + 1);
  }
  let bk: string | null = null;
  let bc = 0;
  for (const [k, c] of bins)
    if (c > bc) {
      bc = c;
      bk = k;
    }
  if (bk === null) return null;
  const [kL, ka, kb] = bk.split(',').map((v) => +v * 8) as [number, number, number];
  let n = 0;
  let sL = 0;
  let sa = 0;
  let sb = 0;
  let r = 0;
  let g = 0;
  let b = 0;
  labs.forEach((L, j) => {
    if ((L[0] - kL) ** 2 + (L[1] - ka) ** 2 + (L[2] - kb) ** 2 < 14 * 14) {
      n++;
      sL += L[0];
      sa += L[1];
      sb += L[2];
      const i = idx[j] as number;
      r += rgb[3 * i] as number;
      g += rgb[3 * i + 1] as number;
      b += rgb[3 * i + 2] as number;
    }
  });
  if (n < labs.length * 0.6) return null;
  return {
    rgb: [Math.round(r / n), Math.round(g / n), Math.round(b / n)],
    lab: [sL / n, sa / n, sb / n],
  };
}

/**
 * Mask of background pixels. 'outside' = only the part connected to the edge; 'everywhere' =
 * every pixel of that colour. Pixels within 16 of `bgLab` in Lab count (legacy measures from the
 * backdrop's mean Lab, `Backdrop.lab`, #91); without it, from the Lab of `bg`.
 */
export function backgroundMask(
  rgb: Uint8ClampedArray,
  w: number,
  h: number,
  bg: [number, number, number],
  mode: 'outside' | 'everywhere',
  bgLab: readonly number[] = rgbToLab(bg[0], bg[1], bg[2]),
): Uint8Array {
  const N = w * h;
  const near = new Uint8Array(N);
  const T = 16 * 16;
  const bl = bgLab as [number, number, number];
  for (let i = 0; i < N; i++) {
    const L = rgbToLab(rgb[3 * i] as number, rgb[3 * i + 1] as number, rgb[3 * i + 2] as number);
    if ((L[0] - bl[0]) ** 2 + (L[1] - bl[1]) ** 2 + (L[2] - bl[2]) ** 2 < T) near[i] = 1;
  }
  if (mode === 'everywhere') return near;
  const m = new Uint8Array(N);
  const stack = new Int32Array(N);
  let top = 0;
  const seed = (i: number): void => {
    if (near[i] && !m[i]) {
      m[i] = 1;
      stack[top++] = i;
    }
  };
  for (let x = 0; x < w; x++) {
    seed(x);
    seed((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    seed(y * w);
    seed(y * w + w - 1);
  }
  while (top) {
    const p = stack[--top] as number;
    const x = p % w;
    if (x > 0) seed(p - 1);
    if (x < w - 1) seed(p + 1);
    if (p >= w) seed(p - w);
    if (p < N - w) seed(p + w);
  }
  return m;
}

/**
 * Copy of `labels` with the connected shape (4-neighbour, same label) under each tapped pixel set
 * to -1, in order (legacy `applyRemovals`). A tap on an already-empty pixel does nothing.
 */
export function applyRemovals(
  labels: Int32Array,
  w: number,
  h: number,
  pts: [number, number][],
): Int32Array {
  void h;
  const lab = Int32Array.from(labels);
  const N = lab.length;
  const stack = new Int32Array(N);
  for (const [px, py] of pts) {
    if (px < 0 || px >= w || py < 0 || py * w + px >= N) continue;
    const s = py * w + px;
    const v = lab[s] as number;
    if (v < 0) continue;
    let top = 0;
    stack[top++] = s;
    lab[s] = -1;
    // the four neighbours in the same order as before, with no array per pixel (#86, #110)
    const visit = (q: number): void => {
      if (lab[q] === v) {
        lab[q] = -1;
        stack[top++] = q;
      }
    };
    while (top) {
      const p = stack[--top] as number;
      const x = p % w;
      if (x > 0) visit(p - 1);
      if (x < w - 1) visit(p + 1);
      if (p >= w) visit(p - w);
      if (p < N - w) visit(p + w);
    }
  }
  return lab;
}

/** Average colour per label, drop unused labels, renumber dark -> light. `k` is the label count. */
export function finalizePalette(
  labels: Int32Array,
  sm: ArrayLike<number>,
  k: number,
): { labels: Int32Array; palette: [number, number, number][] } {
  const sums = new Float64Array(4 * Math.max(k, 0));
  for (let i = 0; i < labels.length; i++) {
    const v = labels[i] as number;
    if (v < 0 || v >= k) continue;
    sums[4 * v] = (sums[4 * v] as number) + (sm[3 * i] as number);
    sums[4 * v + 1] = (sums[4 * v + 1] as number) + (sm[3 * i + 1] as number);
    sums[4 * v + 2] = (sums[4 * v + 2] as number) + (sm[3 * i + 2] as number);
    sums[4 * v + 3] = (sums[4 * v + 3] as number) + 1;
  }
  const cols: { v: number; rgb: [number, number, number] }[] = [];
  for (let v = 0; v < k; v++) {
    const n = sums[4 * v + 3] as number;
    if (!n) continue;
    cols.push({
      v,
      rgb: [
        Math.round((sums[4 * v] as number) / n),
        Math.round((sums[4 * v + 1] as number) / n),
        Math.round((sums[4 * v + 2] as number) / n),
      ],
    });
  }
  const lum = (c: [number, number, number]): number => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  cols.sort((a, b) => lum(a.rgb) - lum(b.rgb));
  const map = new Int32Array(Math.max(k, 0)).fill(-1);
  cols.forEach((c, i) => {
    map[c.v] = i;
  });
  const out = new Int32Array(labels.length);
  for (let i = 0; i < labels.length; i++) {
    const v = labels[i] as number;
    out[i] = v < 0 || v >= k ? -1 : (map[v] as number);
  }
  return { labels: out, palette: cols.map((c) => c.rgb) };
}

/** Bounding box of the labelled pixels, or null when every pixel is -1. */
export function labelBounds(labels: Int32Array, w: number, h: number): Box | null {
  void h;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let i = 0; i < labels.length; i++)
    if ((labels[i] as number) >= 0) {
      const x = i % w;
      const y = (i / w) | 0;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Pixels on the edge between two different regions (the labelled side of each pair). */
export function boundaryMask(labels: Int32Array, w: number, h: number): Uint8Array {
  const m = new Uint8Array(labels.length);
  boundaryRows(labels, m, w, h, 0, h);
  return m;
}

function boundaryRows(
  labels: Int32Array,
  m: Uint8Array,
  w: number,
  h: number,
  y0: number,
  y1: number,
): void {
  for (let y = y0; y < y1; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const v = labels[i] as number;
      if (x < w - 1 && labels[i + 1] !== v) m[v >= 0 ? i : i + 1] = 1;
      if (y < h - 1 && labels[i + w] !== v) m[v >= 0 ? i : i + w] = 1;
    }
}

/** `boundaryMask` in bands of about `px` pixels, stopping (`yield`) after each band (#95). Same result. */
export function* boundaryMaskSteps(
  labels: Int32Array,
  w: number,
  h: number,
  px = 1 << 16,
): Generator<void, Uint8Array, void> {
  const m = new Uint8Array(labels.length);
  const rows = bandOf(px, w);
  for (let y = 0; y < h; y += rows) {
    boundaryRows(labels, m, w, h, y, Math.min(h, y + rows));
    yield;
  }
  return m;
}

/** The crop step of legacy `wDone`: the `box` window of a w-wide label map. */
export function cropLabels(labels: Int32Array, w: number, h: number, box: Box): Int32Array {
  void h;
  const out = new Int32Array(box.w * box.h);
  for (let y = 0; y < box.h; y++)
    out.set(labels.subarray((box.y + y) * w + box.x, (box.y + y) * w + box.x + box.w), y * box.w);
  return out;
}
