// Ported from legacy/Embroidery-Maker.html blurR, boxH, boxV, blur3, dilate, erode, components, kuwahara, rgbToLab, mulberry32, kmeans, modeFilter, mergeSmall, smoothLabels, simplifyColors, simplifyPath (the original MVP, GPL-3.0-or-later)
//
// Pure raster helpers for the picture pipeline. Images are RGBA/RGB `Uint8ClampedArray`, masks are
// `Uint8Array` 0/1, label maps are `Int32Array` with -1 meaning empty; all row-major `w * h`.
// The engine has no DOM typings, so everything here works on typed arrays only.

function boxH(src: Float32Array, dst: Float32Array, w: number, h: number, r: number): void {
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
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

function boxV(src: Float32Array, dst: Float32Array, w: number, h: number, r: number): void {
  const n = 2 * r + 1;
  for (let x = 0; x < w; x++) {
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

export function dilate(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return Uint8Array.from(mask);
  const tmp = new Uint8Array(mask.length);
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (!mask[row + x]) continue;
      const a = Math.max(0, x - r);
      const b = Math.min(w - 1, x + r);
      for (let i = a; i <= b; i++) tmp[row + i] = 1;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      if (!tmp[y * w + x]) continue;
      const a = Math.max(0, y - r);
      const b = Math.min(h - 1, y + r);
      for (let i = a; i <= b; i++) out[i * w + x] = 1;
    }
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

/** Kuwahara filter: flattens texture but keeps edges sharp. Uses summed-area tables. */
export function kuwahara(
  rgb: Uint8ClampedArray,
  w: number,
  h: number,
  r: number,
): Uint8ClampedArray {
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
  }
  const out = new Uint8ClampedArray(rgb.length);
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
  const out = Int32Array.from(lab);
  const counts = new Int32Array(maxLabel(lab) + 2);
  for (let y = 1; y < h - 1; y++) {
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
 * a small piece is never erased into empty (-1): it joins a colour it touches.
 */
export function mergeSmall(
  lab: Int32Array,
  w: number,
  h: number,
  minArea: number,
  lightOf: (label: number) => number,
  keepLone: boolean,
): Int32Array {
  void h;
  const out = Int32Array.from(lab);
  const N = out.length;
  for (let iter = 0; iter < 5; iter++) {
    const { id, sizes, vals, n } = valueComponents(out, w);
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
  const N = lab.length;
  const best = new Float32Array(N).fill(-1);
  const out = new Int32Array(N);
  for (let v = -1; v < k; v++) {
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
): { labels: Int32Array; sm: Uint8ClampedArray; k: number } {
  const N = w * h;
  const r = 1 + Math.round(simp * 0.6);
  let sm = kuwahara(rgb, w, h, r);
  sm = kuwahara(sm, w, h, Math.max(1, r - 1));
  const idx: number[] = [];
  for (let i = 0; i < N; i++) if (mask[i]) idx.push(i);
  let labels: Int32Array = new Int32Array(N).fill(-1);
  if (idx.length < 50) return { labels, sm, k: 0 };
  // Lab colour, with hue/saturation weighted up so white and pale tints stay apart.
  const CH = 1.6;
  const lab = new Float32Array(3 * N);
  for (const i of idx) {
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
  let C = kmeans(new Float32Array(samp), 3, k, 12345).centers;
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
  for (const i of idx) {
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
  labels = modeFilter(labels, w, h);
  labels = modeFilter(labels, w, h);
  const minArea = Math.max(6, Math.round(idx.length * 0.0004 * 1.5 ** (simp - 1)));
  const lightOf = (c: number): number => C[3 * c] as number;
  labels = mergeSmall(labels, w, h, minArea, lightOf, false);
  labels = smoothLabels(labels, w, h, 1 + Math.floor(simp / 4), k);
  labels = mergeSmall(labels, w, h, Math.round(minArea / 2), lightOf, false);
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
