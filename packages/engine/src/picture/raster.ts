// Ported from legacy/Embroidery-Maker.html blurR, boxH, boxV, blur3, dilate, erode, components, kuwahara, rgbToLab, mulberry32, kmeans, modeFilter, mergeSmall, smoothLabels, simplifyColors, simplifyPath (the original MVP, GPL-3.0-or-later); findStrokes, strokeKinds, the stroke keeping in simplifyColors and the closed-in paper in mergeSmall are original (#94, #102)
//
// Pure raster helpers for the picture pipeline. Images are RGBA/RGB `Uint8ClampedArray`, masks are
// `Uint8Array` 0/1, label maps are `Int32Array` with -1 meaning empty; all row-major `w * h`.
// The engine has no DOM typings, so everything here works on typed arrays only.

function boxH(
  src: Float32Array,
  dst: Float32Array,
  w: number,
  h: number,
  r: number,
  y0 = 0,
  y1 = h,
): void {
  const n = 2 * r + 1;
  for (let y = y0; y < y1; y++) {
    const row = y * w;
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += src[row + Math.min(w - 1, Math.max(0, i))] as number;
    for (let x = 0; x < w; x++) {
      dst[row + x] = sum / n;
      sum +=
        (src[row + Math.min(w - 1, x + r + 1)] as number) -
        (src[row + Math.max(0, x - r)] as number);
    }
  }
}

function boxV(
  src: Float32Array,
  dst: Float32Array,
  w: number,
  h: number,
  r: number,
  x0 = 0,
  x1 = w,
): void {
  const n = 2 * r + 1;
  for (let x = x0; x < x1; x++) {
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += src[Math.min(h - 1, Math.max(0, i)) * w + x] as number;
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / n;
      sum +=
        (src[Math.min(h - 1, y + r + 1) * w + x] as number) -
        (src[Math.max(0, y - r) * w + x] as number);
    }
  }
}

/** Three-pass box blur (approximates a Gaussian) of a single-channel float image. */
export function blurR(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const a = Float32Array.from(src);
  const b = new Float32Array(src.length);
  for (let pass = 0; pass < 3; pass++) {
    boxH(a, b, w, h, r);
    boxV(b, a, w, h, r);
  }
  return a;
}

/** How many rows (or columns) `across` pixels long make about `px` pixels: at least one. */
export function bandOf(px: number, across: number): number {
  return Math.max(1, Math.floor(px / Math.max(1, across)));
}

/**
 * `blurR` in bands of about `px` pixels, stopping (`yield`) after each band so a caller on the main
 * thread can let the page paint between them (#95). Returns exactly what `blurR` returns for
 * `Float32Array.from(src)`.
 */
export function* blurRSteps(
  src: ArrayLike<number>,
  w: number,
  h: number,
  r: number,
  px = 1 << 16,
): Generator<void, Float32Array, void> {
  const a = Float32Array.from(src);
  yield;
  const b = new Float32Array(a.length);
  const rows = bandOf(px, w);
  const cols = bandOf(px, h);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y += rows) {
      boxH(a, b, w, h, r, y, Math.min(h, y + rows));
      yield;
    }
    for (let x = 0; x < w; x += cols) {
      boxV(b, a, w, h, r, x, Math.min(w, x + cols));
      yield;
    }
  }
  return a;
}

/** Blur a 3-channel (RGB) image. */
export function blur3(rgb: Uint8ClampedArray, w: number, h: number, r: number): Uint8ClampedArray {
  const n = w * h;
  const out = new Uint8ClampedArray(3 * n);
  const ch = new Float32Array(n);
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < n; i++) ch[i] = rgb[3 * i + c] as number;
    const b = blurR(ch, w, h, r);
    for (let i = 0; i < n; i++) out[3 * i + c] = b[i] as number;
  }
  return out;
}

function dilateRows(
  mask: Uint8Array,
  tmp: Uint8Array,
  w: number,
  r: number,
  y0: number,
  y1: number,
): void {
  for (let y = y0; y < y1; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (!mask[row + x]) continue;
      const a = Math.max(0, x - r);
      const b = Math.min(w - 1, x + r);
      for (let i = a; i <= b; i++) tmp[row + i] = 1;
    }
  }
}

function dilateCols(
  tmp: Uint8Array,
  out: Uint8Array,
  w: number,
  h: number,
  r: number,
  x0: number,
  x1: number,
): void {
  for (let x = x0; x < x1; x++) {
    for (let y = 0; y < h; y++) {
      if (!tmp[y * w + x]) continue;
      const a = Math.max(0, y - r);
      const b = Math.min(h - 1, y + r);
      for (let i = a; i <= b; i++) out[i * w + x] = 1;
    }
  }
}

export function dilate(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return Uint8Array.from(mask);
  const tmp = new Uint8Array(mask.length);
  const out = new Uint8Array(mask.length);
  dilateRows(mask, tmp, w, r, 0, h);
  dilateCols(tmp, out, w, h, r, 0, w);
  return out;
}

/** `dilate` in bands of about `px` pixels, stopping (`yield`) after each band (#95). Same result. */
export function* dilateSteps(
  mask: Uint8Array,
  w: number,
  h: number,
  r: number,
  px = 1 << 16,
): Generator<void, Uint8Array, void> {
  if (r <= 0) return Uint8Array.from(mask);
  const tmp = new Uint8Array(mask.length);
  const out = new Uint8Array(mask.length);
  const rows = bandOf(px, w);
  const cols = bandOf(px, h);
  for (let y = 0; y < h; y += rows) {
    dilateRows(mask, tmp, w, r, y, Math.min(h, y + rows));
    yield;
  }
  for (let x = 0; x < w; x += cols) {
    dilateCols(tmp, out, w, h, r, x, Math.min(w, x + cols));
    yield;
  }
  return out;
}

export function erode(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const inv = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) inv[i] = mask[i] ? 0 : 1;
  const d = dilate(inv, w, h, r);
  for (let i = 0; i < d.length; i++) d[i] = d[i] ? 0 : 1;
  return d;
}

export interface ValueComponents {
  id: Int32Array;
  sizes: number[];
  vals: number[];
  n: number;
}

/** Connected regions of equal value (4-connected), as in legacy `components`. */
export function valueComponents(lab: ArrayLike<number>, w: number): ValueComponents {
  const N = lab.length;
  const id = new Int32Array(N).fill(-1);
  const stack = new Int32Array(N);
  const sizes: number[] = [];
  const vals: number[] = [];
  let n = 0;
  for (let s = 0; s < N; s++) {
    if ((id[s] as number) >= 0) continue;
    const v = lab[s] as number;
    let top = 0;
    let cnt = 0;
    stack[top++] = s;
    id[s] = n;
    while (top) {
      const p = stack[--top] as number;
      cnt++;
      const x = p % w;
      if (x > 0 && (id[p - 1] as number) < 0 && lab[p - 1] === v) {
        id[p - 1] = n;
        stack[top++] = p - 1;
      }
      if (x < w - 1 && (id[p + 1] as number) < 0 && lab[p + 1] === v) {
        id[p + 1] = n;
        stack[top++] = p + 1;
      }
      if (p >= w && (id[p - w] as number) < 0 && lab[p - w] === v) {
        id[p - w] = n;
        stack[top++] = p - w;
      }
      if (p < N - w && (id[p + w] as number) < 0 && lab[p + w] === v) {
        id[p + w] = n;
        stack[top++] = p + w;
      }
    }
    sizes.push(cnt);
    vals.push(v);
    n++;
  }
  return { id, sizes, vals, n };
}

/**
 * 4-connected components of the set pixels of a 0/1 mask. `lab` numbers them from 0 (-1 off-mask);
 * `sizes[i]` is the pixel count of component i.
 */
export function components(
  m: Uint8Array,
  w: number,
  h: number,
): { lab: Int32Array; sizes: number[] } {
  void h;
  const all = valueComponents(m, w);
  const remap = new Int32Array(all.n).fill(-1);
  const sizes: number[] = [];
  for (let c = 0; c < all.n; c++) {
    if (all.vals[c]) {
      remap[c] = sizes.length;
      sizes.push(all.sizes[c] as number);
    }
  }
  const lab = new Int32Array(m.length);
  for (let i = 0; i < m.length; i++) lab[i] = remap[all.id[i] as number] as number;
  return { lab, sizes };
}

/**
 * Kuwahara filter: flattens texture but keeps edges sharp. Uses summed-area tables. The result is
 * unrounded (Float32, as legacy's), so a second pass reads the first's exact means (#91).
 */
export function kuwahara(rgb: ArrayLike<number>, w: number, h: number, r: number): Float32Array {
  return runSteps(kuwaharaSteps(rgb, w, h, r));
}

/** Rows a picture pass does between pauses (#110): a few ms each on an 800 px photo. */
const ROWS_PER_STEP = 48;

/** `kuwahara` in steps (#110): it stops after each channel's sums and every `ROWS_PER_STEP` rows. */
export function* kuwaharaSteps(
  rgb: ArrayLike<number>,
  w: number,
  h: number,
  r: number,
): Generator<void, Float32Array, void> {
  const W1 = w + 1;
  const H1 = h + 1;
  const S: Float64Array[] = [];
  const Q: Float64Array[] = [];
  for (let c = 0; c < 3; c++) {
    const s = new Float64Array(W1 * H1);
    const q = new Float64Array(W1 * H1);
    for (let y = 0; y < h; y++) {
      let rs = 0;
      let rq = 0;
      for (let x = 0; x < w; x++) {
        const v = rgb[3 * (y * w + x) + c] as number;
        rs += v;
        rq += v * v;
        s[(y + 1) * W1 + x + 1] = (s[y * W1 + x + 1] as number) + rs;
        q[(y + 1) * W1 + x + 1] = (q[y * W1 + x + 1] as number) + rq;
      }
    }
    S.push(s);
    Q.push(q);
    yield;
  }
  const out = new Float32Array(rgb.length);
  const rect = (T: Float64Array, xa: number, ya: number, xb: number, yb: number): number =>
    (T[(yb + 1) * W1 + xb + 1] as number) -
    (T[ya * W1 + xb + 1] as number) -
    (T[(yb + 1) * W1 + xa] as number) +
    (T[ya * W1 + xa] as number);
  const S0 = S[0] as Float64Array;
  const S1 = S[1] as Float64Array;
  const S2 = S[2] as Float64Array;
  const Q0 = Q[0] as Float64Array;
  const Q1 = Q[1] as Float64Array;
  const Q2 = Q[2] as Float64Array;
  for (let y = 0; y < h; y++) {
    if (y && y % ROWS_PER_STEP === 0) yield;
    for (let x = 0; x < w; x++) {
      const xm = Math.max(0, x - r);
      const xp = Math.min(w - 1, x + r);
      const ym = Math.max(0, y - r);
      const yp = Math.min(h - 1, y + r);
      const quads: [number, number, number, number][] = [
        [xm, ym, x, y],
        [x, ym, xp, y],
        [xm, y, x, yp],
        [x, y, xp, yp],
      ];
      let bestV = Infinity;
      let m0 = 0;
      let m1 = 0;
      let m2 = 0;
      for (const [xa, ya, xb, yb] of quads) {
        const n = (xb - xa + 1) * (yb - ya + 1);
        const a0 = rect(S0, xa, ya, xb, yb) / n;
        const a1 = rect(S1, xa, ya, xb, yb) / n;
        const a2 = rect(S2, xa, ya, xb, yb) / n;
        const v =
          rect(Q0, xa, ya, xb, yb) / n -
          a0 * a0 +
          rect(Q1, xa, ya, xb, yb) / n -
          a1 * a1 +
          rect(Q2, xa, ya, xb, yb) / n -
          a2 * a2;
        if (v < bestV) {
          bestV = v;
          m0 = a0;
          m1 = a1;
          m2 = a2;
        }
      }
      const o = 3 * (y * w + x);
      out[o] = m0;
      out[o + 1] = m1;
      out[o + 2] = m2;
    }
  }
  return out;
}

const LIN = new Float32Array(256).map((_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

const clamp255 = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));

/** sRGB (0-255) to CIE Lab, D65. */
export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const R = LIN[clamp255(r)] as number;
  const G = LIN[clamp255(g)] as number;
  const B = LIN[clamp255(b)] as number;
  const f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const X = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047);
  const Y = f(0.2126 * R + 0.7152 * G + 0.0722 * B);
  const Z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
  return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
}

export function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** k-means++ seeding then Lloyd iterations over `pts` (n points of `dim` floats each). */
export function kmeans(
  pts: Float32Array,
  dim: number,
  k: number,
  seed: number,
  iters = 16,
): { centers: Float32Array; assign: Int32Array } {
  return runSteps(kmeansSteps(pts, dim, k, seed, iters));
}

/**
 * `kmeans` in steps (#135): it stops after each seed it picks and after each Lloyd iteration, the
 * passes over every point. The result is the same however it is driven.
 */
export function* kmeansSteps(
  pts: Float32Array,
  dim: number,
  k: number,
  seed: number,
  iters = 16,
): Generator<void, { centers: Float32Array; assign: Int32Array }, void> {
  const n = Math.floor(pts.length / dim);
  const rnd = mulberry32(seed);
  const C = new Float32Array(dim * k);
  const d2 = new Float32Array(n).fill(Infinity);
  const dist2 = (i: number, c: number): number => {
    let s = 0;
    for (let j = 0; j < dim; j++) {
      const d = (pts[dim * i + j] as number) - (C[dim * c + j] as number);
      s += d * d;
    }
    return s;
  };
  const asg = new Int32Array(n);
  if (n === 0 || k <= 0) return { centers: C, assign: asg };
  const first = Math.floor(rnd() * n);
  C.set(pts.subarray(dim * first, dim * first + dim), 0);
  for (let c = 1; c < k; c++) {
    let tot = 0;
    for (let i = 0; i < n; i++) {
      const d = dist2(i, c - 1);
      if (d < (d2[i] as number)) d2[i] = d;
      tot += d2[i] as number;
    }
    let t = rnd() * tot;
    let pick = n - 1;
    for (let i = 0; i < n; i++) {
      t -= d2[i] as number;
      if (t <= 0) {
        pick = i;
        break;
      }
    }
    C.set(pts.subarray(dim * pick, dim * pick + dim), dim * c);
    yield;
  }
  const assignAll = (): number[] => {
    const cnt = new Array<number>(k).fill(0);
    for (let i = 0; i < n; i++) {
      let best = 0;
      let bd = Infinity;
      for (let c = 0; c < k; c++) {
        const d = dist2(i, c);
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      asg[i] = best;
      cnt[best] = (cnt[best] as number) + 1;
    }
    return cnt;
  };
  for (let it = 0; it < iters; it++) {
    const cnt = assignAll();
    const sum = new Float64Array(dim * k);
    for (let i = 0; i < n; i++) {
      const b = asg[i] as number;
      for (let j = 0; j < dim; j++)
        sum[dim * b + j] = (sum[dim * b + j] as number) + (pts[dim * i + j] as number);
    }
    for (let c = 0; c < k; c++) {
      const cc = cnt[c] as number;
      if (cc) for (let j = 0; j < dim; j++) C[dim * c + j] = (sum[dim * c + j] as number) / cc;
    }
    yield;
  }
  assignAll();
  return { centers: C, assign: asg };
}

const maxLabel = (lab: Int32Array): number => {
  let m = -1;
  for (let i = 0; i < lab.length; i++) if ((lab[i] as number) > m) m = lab[i] as number;
  return m;
};

/** 3x3 mode filter on a label map (border pixels are left as they are). */
export function modeFilter(lab: Int32Array, w: number, h: number): Int32Array {
  return runSteps(modeFilterSteps(lab, w, h));
}

/** `modeFilter` in steps (#110): it stops every `ROWS_PER_STEP` rows. */
export function* modeFilterSteps(
  lab: Int32Array,
  w: number,
  h: number,
): Generator<void, Int32Array, void> {
  const out = Int32Array.from(lab);
  const counts = new Int32Array(maxLabel(lab) + 2);
  for (let y = 1; y < h - 1; y++) {
    if (y % ROWS_PER_STEP === 0) yield;
    for (let x = 1; x < w - 1; x++) {
      counts.fill(0);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const q = (lab[(y + dy) * w + x + dx] as number) + 1;
          counts[q] = (counts[q] as number) + 1;
        }
      }
      const i = y * w + x;
      let best = lab[i] as number;
      let bc = counts[best + 1] as number;
      for (let v = 0; v < counts.length; v++) {
        if ((counts[v] as number) > bc) {
          bc = counts[v] as number;
          best = v - 1;
        }
      }
      out[i] = best;
    }
  }
  return out;
}

/**
 * Merge regions smaller than `minArea` into their most common neighbour. Small shapes darker than
 * their surroundings (eyes, nostrils, mouths) are kept down to a fifth of the size. With `keepLone`
 * a small piece is never erased into empty (-1): it joins a colour it touches. With `lines` (a mask
 * of thin-line pixels, `findStrokes`), a piece down to a fifth of the size whose border is all line
 * pixels of other colours is kept too (#102): it is the paper closed in where two lines cross, and
 * merging it would fill the crossing in with ink.
 */
export function mergeSmall(
  lab: Int32Array,
  w: number,
  h: number,
  minArea: number,
  lightOf: (label: number) => number,
  keepLone: boolean,
  lines?: Uint8Array,
): Int32Array {
  return runSteps(mergeSmallSteps(lab, w, h, minArea, lightOf, keepLone, lines));
}

/** `mergeSmall` in steps (#110): it stops between its rounds. */
export function* mergeSmallSteps(
  lab: Int32Array,
  w: number,
  h: number,
  minArea: number,
  lightOf: (label: number) => number,
  keepLone: boolean,
  lines?: Uint8Array,
): Generator<void, Int32Array, void> {
  void h;
  const out = Int32Array.from(lab);
  const N = out.length;
  for (let iter = 0; iter < 5; iter++) {
    if (iter) yield;
    const { id, sizes, vals, n } = valueComponents(out, w);
    yield;
    const small = new Uint8Array(n);
    let any = false;
    for (let c = 0; c < n; c++) {
      if ((sizes[c] as number) < minArea) {
        small[c] = 1;
        any = true;
      }
    }
    if (!any) return out;
    const nb = new Map<number, Map<number, number>>();
    // border pixels of each small piece, and how many of them are thin-line pixels
    const edge = lines ? new Int32Array(n) : null;
    const onLine = lines ? new Int32Array(n) : null;
    for (let p = 0; p < N; p++) {
      const c = id[p] as number;
      if (!small[c]) continue;
      const x = p % w;
      const qs = [
        x > 0 ? p - 1 : -1,
        x < w - 1 ? p + 1 : -1,
        p >= w ? p - w : -1,
        p < N - w ? p + w : -1,
      ];
      for (const q of qs) {
        if (q < 0 || id[q] === c) continue;
        let m = nb.get(c);
        if (!m) {
          m = new Map();
          nb.set(c, m);
        }
        const l = out[q] as number;
        m.set(l, (m.get(l) ?? 0) + 1);
        if (edge && onLine && lines) {
          edge[c] = (edge[c] as number) + 1;
          if (lines[q] && l >= 0) onLine[c] = (onLine[c] as number) + 1;
        }
      }
    }
    const to = new Map<number, number>();
    for (const [c, m] of nb) {
      let best = -1;
      let bc = -1;
      for (const [v, kk] of m) {
        if (kk > bc) {
          bc = kk;
          best = v;
        }
      }
      const val = vals[c] as number;
      if (
        edge &&
        onLine &&
        val >= 0 &&
        (sizes[c] as number) >= minArea / 5 &&
        (onLine[c] as number) >= 0.9 * (edge[c] as number)
      )
        continue; // paper closed in by thin lines: keep it (#102)
      if (keepLone && val >= 0 && best < 0) {
        let b2: number | null = null;
        let c2 = -1;
        for (const [v, kk] of m) {
          if (v >= 0 && kk > c2) {
            c2 = kk;
            b2 = v;
          }
        }
        if (b2 === null) continue;
        best = b2;
      }
      if (val >= 0 && (sizes[c] as number) >= minArea / 5) {
        const own = lightOf(val);
        const around = best < 0 ? 100 : lightOf(best);
        if (own + 18 < around) continue; // dark detail: keep it
      }
      to.set(c, best);
    }
    for (let p = 0; p < N; p++) {
      const t = to.get(id[p] as number);
      if (t !== undefined) out[p] = t;
    }
  }
  return out;
}

/** Smooth region edges: each pixel takes the label whose blurred indicator is strongest. */
export function smoothLabels(
  lab: Int32Array,
  w: number,
  h: number,
  r = 1,
  k: number = maxLabel(lab) + 1,
): Int32Array {
  return runSteps(smoothLabelsSteps(lab, w, h, r, k));
}

/** `smoothLabels` in steps (#110): it stops after each label. */
export function* smoothLabelsSteps(
  lab: Int32Array,
  w: number,
  h: number,
  r = 1,
  k: number = maxLabel(lab) + 1,
): Generator<void, Int32Array, void> {
  const N = lab.length;
  const best = new Float32Array(N).fill(-1);
  const out = new Int32Array(N);
  for (let v = -1; v < k; v++) {
    if (v >= 0) yield;
    const oh = new Float32Array(N);
    let any = false;
    for (let i = 0; i < N; i++) {
      if (lab[i] === v) {
        oh[i] = 1;
        any = true;
      }
    }
    if (!any) continue;
    const b = blurR(oh, w, h, r);
    for (let i = 0; i < N; i++) {
      if ((b[i] as number) > (best[i] as number)) {
        best[i] = b[i] as number;
        out[i] = v;
      }
    }
  }
  return out;
}

/**
 * 1-D running max (or min) of radius `r` over `n` values read with stride `step` from `src` at
 * `off`, written the same way into `dst`; the window is clipped at the ends. Van Herk / Gil-Werman:
 * a constant number of comparisons per value, whatever `r`.
 */
function rank1d(
  src: Float32Array,
  dst: Float32Array,
  off: number,
  step: number,
  n: number,
  r: number,
  max: boolean,
  g: Float32Array,
  hb: Float32Array,
): void {
  const k = 2 * r + 1;
  const sgn = max ? 1 : -1;
  for (let i = 0; i < n; i++) {
    const v = sgn * (src[off + i * step] as number);
    g[i] = i % k === 0 ? v : Math.max(g[i - 1] as number, v);
  }
  for (let i = n - 1; i >= 0; i--) {
    const v = sgn * (src[off + i * step] as number);
    hb[i] = i === n - 1 || (i + 1) % k === 0 ? v : Math.max(hb[i + 1] as number, v);
  }
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - r);
    const b = Math.min(n - 1, i + r);
    // [a, b] spans at most two blocks: the suffix of a's block and the prefix of b's
    const m =
      Math.floor(a / k) === Math.floor(b / k)
        ? rangeMax(src, off, step, a, b, sgn)
        : Math.max(hb[a] as number, g[b] as number);
    dst[off + i * step] = sgn * m;
  }
}

function rangeMax(
  src: Float32Array,
  off: number,
  step: number,
  a: number,
  b: number,
  sgn: number,
): number {
  let m = -Infinity;
  for (let i = a; i <= b; i++) m = Math.max(m, sgn * (src[off + i * step] as number));
  return m;
}

/** Square max (or min) filter of radius `r`, separable, with the window clipped at the edges. */
export function rankFilter(
  src: Float32Array,
  w: number,
  h: number,
  r: number,
  max: boolean,
): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const g = new Float32Array(Math.max(w, h));
  const hb = new Float32Array(Math.max(w, h));
  for (let y = 0; y < h; y++) rank1d(src, tmp, y * w, 1, w, r, max, g, hb);
  for (let x = 0; x < w; x++) rank1d(tmp, out, x, w, h, r, max, g, hb);
  return out;
}

/** Lightness difference (Lab L) a thin line needs from what is around it to count as a stroke. */
export const STROKE_CONTRAST = 25;

/**
 * Thin strokes of the photo (#94, not in legacy): pixels of the mask that a grey-level closing (dark
 * lines) or opening (light lines) of radius `r` would wipe out by more than `STROKE_CONTRAST`, i.e.
 * lines about 2r px wide or thinner that stand out from their surroundings. The Kuwahara flattening
 * in `simplifyColors` uses the same radius and erases exactly these, so line art lost its lines.
 * Pieces smaller than `minSize` pixels (4-connected) are dropped as specks. Returns a 0/1 mask.
 */
export function findStrokes(
  rgb: Uint8ClampedArray,
  mask: Uint8Array,
  w: number,
  h: number,
  r: number,
  minSize = 6,
): Uint8Array {
  const s = runSteps(strokeKinds(rgb, mask, w, h, r, minSize));
  for (let i = 0; i < s.length; i++) if (s[i]) s[i] = 1;
  return s;
}

/**
 * `findStrokes` with the kind of each stroke pixel: 1 for a dark line (the closing lifts it), 2 for a
 * light one (the opening lowers it), whichever stands out more where both do. The paper between two
 * dark lines that cross at a shallow angle is a light line by this test (#102), and must keep the
 * paper's colour, not the ink's.
 */
function* strokeKinds(
  rgb: Uint8ClampedArray,
  mask: Uint8Array,
  w: number,
  h: number,
  r: number,
  minSize: number,
): Generator<void, Uint8Array, void> {
  const N = w * h;
  const L = new Float32Array(N);
  for (let i = 0; i < N; i++)
    L[i] = rgbToLab(rgb[3 * i] as number, rgb[3 * i + 1] as number, rgb[3 * i + 2] as number)[0];
  // a pause after each of the four passes (#110)
  yield;
  const dilated = rankFilter(L, w, h, r, true);
  yield;
  const closed = rankFilter(dilated, w, h, r, false);
  yield;
  const eroded = rankFilter(L, w, h, r, false);
  yield;
  const opened = rankFilter(eroded, w, h, r, true);
  yield;
  const s = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (!mask[i]) continue;
    const l = L[i] as number;
    const dark = (closed[i] as number) - l;
    const light = l - (opened[i] as number);
    if (dark > STROKE_CONTRAST || light > STROKE_CONTRAST) s[i] = dark >= light ? 1 : 2;
  }
  yield;
  const { lab, sizes } = components(s, w, h);
  for (let i = 0; i < N; i++) if (s[i] && (sizes[lab[i] as number] as number) < minSize) s[i] = 0;
  return s;
}

/**
 * Give each stroke pixel the colour of the most extreme pixel of its own kind next to it (darkest for
 * a dark line, lightest for a light one), so a line's anti-aliased edge takes its core colour, not a
 * grey. `kinds` is `strokeKinds`'s map. Taking the kind from the map, not from the pixels round it,
 * keeps the paper between two close dark lines paper (#102): with nothing but stroke pixels round
 * it, the old local test took it for ink.
 */
function strokeColors(
  rgb: Uint8ClampedArray,
  kinds: Uint8Array,
  w: number,
  h: number,
  into: Float32Array,
): void {
  const N = w * h;
  const L = new Float32Array(N);
  for (let i = 0; i < N; i++)
    if (kinds[i])
      L[i] = rgbToLab(rgb[3 * i] as number, rgb[3 * i + 1] as number, rgb[3 * i + 2] as number)[0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const kind = kinds[i] as number;
      if (!kind) continue;
      let src = i;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (kinds[q] !== kind) continue;
          if (
            kind === 1
              ? (L[q] as number) < (L[src] as number)
              : (L[q] as number) > (L[src] as number)
          )
            src = q;
        }
      }
      into[3 * i] = rgb[3 * src] as number;
      into[3 * i + 1] = rgb[3 * src + 1] as number;
      into[3 * i + 2] = rgb[3 * src + 2] as number;
    }
  }
}

/** Put the stroke pixels back to the labels they had when first coloured. */
function restoreStrokes(labels: Int32Array, strokes: Uint8Array, saved: Int32Array): void {
  for (let i = 0; i < labels.length; i++) if (strokes[i]) labels[i] = saved[i] as number;
}

/** Forget the stroke pixels a merge took away, so restoring never brings them back. */
function keepMergedStrokes(labels: Int32Array, strokes: Uint8Array, saved: Int32Array): void {
  for (let i = 0; i < labels.length; i++) if (strokes[i] && labels[i] !== saved[i]) strokes[i] = 0;
}

/** Run a step generator (one that stops between pieces of work) to the end in one go. */
export function runSteps<T>(steps: Generator<void, T, void>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/**
 * Turn the cut-out photo (RGB, 3 bytes per pixel) into a few flat colour shapes. Labels: -1 = off
 * the mask. `sm` is the Kuwahara-flattened image, `k` the number of colours in use.
 */
export function simplifyColors(
  rgb: Uint8ClampedArray,
  mask: Uint8Array,
  w: number,
  h: number,
  nColors: number,
  simp: number,
): { labels: Int32Array; sm: Float32Array; k: number } {
  return runSteps(simplifyColorsSteps(rgb, mask, w, h, nColors, simp));
}

/**
 * `simplifyColors` in steps: the generator stops between its passes (and every few thousand pixels
 * of its colour assignment), so the page can drive it between frames (#126, from #110). The result
 * is the same however it is driven.
 */
export function* simplifyColorsSteps(
  rgb: Uint8ClampedArray,
  mask: Uint8Array,
  w: number,
  h: number,
  nColors: number,
  simp: number,
): Generator<void, { labels: Int32Array; sm: Float32Array; k: number }, void> {
  const N = w * h;
  const r = 1 + Math.round(simp * 0.6);
  let sm = yield* kuwaharaSteps(rgb, w, h, r);
  yield;
  sm = yield* kuwaharaSteps(sm, w, h, Math.max(1, r - 1));
  yield;
  const idx: number[] = [];
  for (let i = 0; i < N; i++) if (mask[i]) idx.push(i);
  let labels: Int32Array = new Int32Array(N).fill(-1);
  if (idx.length < 50) return { labels, sm, k: 0 };
  const minArea = Math.max(6, Math.round(idx.length * 0.0004 * 1.5 ** (simp - 1)));
  // #94: Kuwahara wipes out lines thinner than its window; put them back with their own colour, and
  // keep them through the smoothing below (strokes as small as mergeSmall's dark-detail floor).
  const strokes = yield* strokeKinds(rgb, mask, w, h, r, Math.max(6, Math.round(minArea / 5)));
  yield;
  strokeColors(rgb, strokes, w, h, sm);
  yield;
  // Lab colour, with hue/saturation weighted up so white and pale tints stay apart.
  const CH = 1.6;
  const lab = new Float32Array(3 * N);
  let converted = 0;
  for (const i of idx) {
    // #135: the first colour conversion over the photo pauses too, as the assignment below does
    if (++converted % 4096 === 0) yield;
    const L = rgbToLab(sm[3 * i] as number, sm[3 * i + 1] as number, sm[3 * i + 2] as number);
    lab[3 * i] = L[0];
    lab[3 * i + 1] = L[1] * CH;
    lab[3 * i + 2] = L[2] * CH;
  }
  const stride = Math.max(1, Math.floor(idx.length / 30000));
  const samp: number[] = [];
  for (let j = 0; j < idx.length; j += stride) {
    const i = idx[j] as number;
    samp.push(lab[3 * i] as number, lab[3 * i + 1] as number, lab[3 * i + 2] as number);
  }
  let k = Math.min(nColors, Math.floor(samp.length / 3));
  yield;
  let C = (yield* kmeansSteps(new Float32Array(samp), 3, k, 12345)).centers;
  yield;
  // Make sure white gets its own thread if there's a fair amount of it.
  const isWhite = (L: number, a: number, b: number): boolean =>
    L > 86 && Math.hypot(a / CH, b / CH) < 8;
  let hasWhite = false;
  for (let c = 0; c < k; c++) {
    if (isWhite(C[3 * c] as number, C[3 * c + 1] as number, C[3 * c + 2] as number))
      hasWhite = true;
  }
  if (!hasWhite) {
    let n = 0;
    let sL = 0;
    let sa = 0;
    let sb = 0;
    for (const i of idx) {
      const L = lab[3 * i] as number;
      const a = lab[3 * i + 1] as number;
      const b = lab[3 * i + 2] as number;
      if (isWhite(L, a, b)) {
        n++;
        sL += L;
        sa += a;
        sb += b;
      }
    }
    if (n > idx.length * 0.005) {
      const C2 = new Float32Array(3 * (k + 1));
      C2.set(C);
      C2.set([sL / n, sa / n, sb / n], 3 * k);
      C = C2;
      k++;
    }
  }
  let done = 0;
  for (const i of idx) {
    if (++done % 4096 === 0) yield;
    let best = 0;
    let bd = Infinity;
    for (let c = 0; c < k; c++) {
      const a = (lab[3 * i] as number) - (C[3 * c] as number);
      const b = (lab[3 * i + 1] as number) - (C[3 * c + 1] as number);
      const d = (lab[3 * i + 2] as number) - (C[3 * c + 2] as number);
      const dd = a * a + b * b + d * d;
      if (dd < bd) {
        bd = dd;
        best = c;
      }
    }
    labels[i] = best;
  }
  const saved = Int32Array.from(labels);
  yield;
  labels = yield* modeFilterSteps(labels, w, h);
  yield;
  labels = yield* modeFilterSteps(labels, w, h);
  restoreStrokes(labels, strokes, saved);
  yield;
  const lightOf = (c: number): number => C[3 * c] as number;
  labels = yield* mergeSmallSteps(labels, w, h, minArea, lightOf, false, strokes);
  keepMergedStrokes(labels, strokes, saved);
  yield;
  labels = yield* smoothLabelsSteps(labels, w, h, 1 + Math.floor(simp / 4), k);
  restoreStrokes(labels, strokes, saved);
  yield;
  labels = yield* mergeSmallSteps(labels, w, h, Math.round(minArea / 2), lightOf, false, strokes);
  return { labels, sm, k };
}

/** Douglas-Peucker; a near-closed loop is split at its farthest point first. */
export function simplifyPath(pts: [number, number][], eps: number): [number, number][] {
  if (pts.length < 3) return pts;
  const [sx, sy] = pts[0] as [number, number];
  const [ex, ey] = pts[pts.length - 1] as [number, number];
  if (Math.hypot(ex - sx, ey - sy) < eps * 2 && pts.length > 4) {
    let far = 1;
    let fd = -1;
    for (let i = 1; i < pts.length - 1; i++) {
      const p = pts[i] as [number, number];
      const d = Math.hypot(p[0] - sx, p[1] - sy);
      if (d > fd) {
        fd = d;
        far = i;
      }
    }
    const a = simplifyPath(pts.slice(0, far + 1), eps);
    const b = simplifyPath(pts.slice(far), eps);
    return a.concat(b.slice(1));
  }
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop() as [number, number];
    const [ax, ay] = pts[a] as [number, number];
    const [bx, by] = pts[b] as [number, number];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1e-9;
    let best = -1;
    let bestD = eps;
    for (let i = a + 1; i < b; i++) {
      const p = pts[i] as [number, number];
      const d = Math.abs(dy * (p[0] - ax) - dx * (p[1] - ay)) / len;
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}
