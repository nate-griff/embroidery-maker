// Ported from legacy/Embroidery-Maker.html traceRings, simplifyRing (the original MVP, GPL-3.0-or-later)
//
// Tracing a picture into colour regions: each 4-connected region of one label becomes closed rings
// (outer edge plus holes) in picture-frame mm (centred, y down). Plan rulings R3 (cache), R4 (how a
// picture is traced) and R5 (order).
import { decodeLabels } from '../design/rle';
import type { BitmapObject } from '../design/types';
import type { Pt } from '../geometry/point';
import type { RGB } from '../plan/types';
import { components, mergeSmall, rgbToLab, simplifyPath } from './raster';

export const MIN_REGION_MM2 = 1;
export const MAX_REGIONS = 500;
export const TRACE_SIMPLIFY_PX = 1;
export const TRACE_CACHE_SIZE = 16;

export interface TracedRegion {
  /** Palette index. */
  label: number;
  color: RGB;
  /** Closed rings (outer edge and holes, no repeated end point) in picture-frame mm. */
  rings: Pt[][];
  areaMM2: number;
  /** First pixel of the region in row-major order. */
  top: number;
  left: number;
}

type P2 = [number, number];

/**
 * Outline of one region (the set pixels of a 0/1 mask) as closed rings along the pixel edges, corners
 * in pixel units. Edge directions are legacy's: top edges run left to right, right edges downward. In
 * y-down pixel coordinates that gives the outer ring a positive shoelace area (x*y' - x'*y) and holes
 * a negative one (clockwise on screen for the outer ring; the brief's "counter-clockwise" is the same
 * thing seen with y up).
 */
export function traceRings(regionMask: Uint8Array, w: number, h: number): P2[][] {
  let bx0 = w;
  let by0 = h;
  let bx1 = -1;
  let by1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!regionMask[y * w + x]) continue;
      if (x < bx0) bx0 = x;
      if (x > bx1) bx1 = x;
      if (y < by0) by0 = y;
      if (y > by1) by1 = y;
    }
  }
  if (bx1 < 0) return [];
  const W2 = bx1 - bx0 + 3;
  const H2 = by1 - by0 + 3;
  const V = W2 + 1;
  const m = new Uint8Array(W2 * H2);
  for (let y = by0; y <= by1; y++) {
    for (let x = bx0; x <= bx1; x++) {
      if (regionMask[y * w + x]) m[(y - by0 + 1) * W2 + (x - bx0 + 1)] = 1;
    }
  }
  const next = new Map<number, number[]>();
  const add = (ax: number, ay: number, bx: number, by: number): void => {
    const k = ay * V + ax;
    let l = next.get(k);
    if (!l) {
      l = [];
      next.set(k, l);
    }
    l.push(by * V + bx);
  };
  for (let y = 1; y < H2 - 1; y++) {
    for (let x = 1; x < W2 - 1; x++) {
      if (!m[y * W2 + x]) continue;
      if (!m[(y - 1) * W2 + x]) add(x, y, x + 1, y);
      if (!m[y * W2 + x + 1]) add(x + 1, y, x + 1, y + 1);
      if (!m[(y + 1) * W2 + x]) add(x + 1, y + 1, x, y + 1);
      if (!m[y * W2 + x - 1]) add(x, y + 1, x, y);
    }
  }
  const rings: P2[][] = [];
  for (const [start] of next) {
    const l0 = next.get(start);
    if (!l0 || !l0.length) continue;
    const ring: P2[] = [];
    let cur = start;
    let guard = 0;
    do {
      ring.push([(cur % V) - 1 + bx0, Math.floor(cur / V) - 1 + by0]);
      const lst = next.get(cur);
      if (!lst || !lst.length) break;
      const nx = lst.pop() as number;
      if (!lst.length) next.delete(cur);
      cur = nx;
    } while (cur !== start && ++guard < 1e6);
    if (ring.length >= 4) rings.push(ring);
  }
  return rings;
}

/** Chaikin corner cutting on a closed ring; points that turn by more than `cornerDeg` stay put. */
export function smoothRing(ring: P2[], rounds = 2, cornerDeg = 60): P2[] {
  let r = ring;
  for (let k = 0; k < rounds; k++) {
    const n = r.length;
    if (n < 3) return r;
    const out: P2[] = [];
    for (let i = 0; i < n; i++) {
      const p = r[i] as P2;
      const a = r[(i + n - 1) % n] as P2;
      const b = r[(i + 1) % n] as P2;
      const u = Math.atan2(p[1] - a[1], p[0] - a[0]);
      const v = Math.atan2(b[1] - p[1], b[0] - p[0]);
      let d = Math.abs(v - u);
      if (d > Math.PI) d = 2 * Math.PI - d;
      if ((d * 180) / Math.PI > cornerDeg) {
        out.push(p);
      } else {
        out.push([0.25 * a[0] + 0.75 * p[0], 0.25 * a[1] + 0.75 * p[1]]);
        out.push([0.75 * p[0] + 0.25 * b[0], 0.75 * p[1] + 0.25 * b[1]]);
      }
    }
    r = out;
  }
  return r;
}

// --- cache (R3): module-level LRU keyed by a content hash -------------------------------------

const cache = new Map<string, TracedRegion[]>();
let hits = 0;
let misses = 0;

/** Hit and miss counts of the trace cache (tests only). */
export function traceCacheStats(): { hits: number; misses: number } {
  return { hits, misses };
}

/** Empties the trace cache and zeroes its counters (tests only). */
export function traceCacheClear(): void {
  cache.clear();
  hits = 0;
  misses = 0;
}

class Hasher {
  private a = 0x811c9dc5;
  private b = 0x01000193 ^ 0x5bd1e995;
  num(v: number): void {
    // Hash the 32-bit view of the number twice with different seeds; non-integers (mmW) go via text.
    let x = v | 0;
    if (x !== v) {
      const s = String(v);
      for (let i = 0; i < s.length; i++) this.num(s.charCodeAt(i));
      x = s.length;
    }
    for (let i = 0; i < 4; i++) {
      const byte = (x >>> (8 * i)) & 255;
      this.a = Math.imul(this.a ^ byte, 0x01000193) >>> 0;
      this.b = Math.imul(this.b ^ byte ^ 0xa5, 0x01000193) >>> 0;
    }
  }
  key(): string {
    return `${this.a.toString(16)}-${this.b.toString(16)}`;
  }
}

function cacheKey(
  o: Pick<BitmapObject, 'w' | 'h' | 'palette' | 'labels' | 'mmW'>,
  labels: Int32Array | undefined,
): string {
  const h = new Hasher();
  h.num(o.w);
  h.num(o.h);
  h.num(o.mmW);
  h.num(o.palette.length);
  for (const c of o.palette) for (const v of c) h.num(v);
  if (labels) {
    h.num(1);
    for (let i = 0; i < labels.length; i++) h.num(labels[i] as number);
  } else {
    h.num(0);
    h.num(o.labels.length);
    for (const v of o.labels) h.num(v);
  }
  h.num(MIN_REGION_MM2);
  h.num(MAX_REGIONS);
  h.num(TRACE_SIMPLIFY_PX);
  return h.key();
}

// --- tracing -----------------------------------------------------------------------------------

function regionCount(lab: Int32Array, w: number, h: number, nColors: number): number {
  let n = 0;
  const m = new Uint8Array(w * h);
  for (let c = 0; c < nColors; c++) {
    let any = false;
    for (let i = 0; i < m.length; i++) {
      const on = lab[i] === c ? 1 : 0;
      m[i] = on;
      if (on) any = true;
    }
    if (any) n += components(m, w, h).sizes.length;
  }
  return n;
}

/**
 * Traces a picture into colour regions, ordered light to dark by the palette colour's Lab L, then by
 * palette index, then top, then left (R5). `labels` overrides the object's own (knockout passes them). The result is
 * cached (R3) and shared: callers must not mutate it or anything in it.
 */
export function traceBitmap(
  o: Pick<BitmapObject, 'w' | 'h' | 'palette' | 'labels' | 'mmW'>,
  labels?: Int32Array,
): TracedRegion[] {
  const key = cacheKey(o, labels);
  const hit = cache.get(key);
  if (hit) {
    hits++;
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  misses++;
  const res = traceUncached(o, labels);
  cache.set(key, res);
  while (cache.size > TRACE_CACHE_SIZE) cache.delete(cache.keys().next().value as string);
  return res;
}

function traceUncached(
  o: Pick<BitmapObject, 'w' | 'h' | 'palette' | 'labels' | 'mmW'>,
  override: Int32Array | undefined,
): TracedRegion[] {
  const { w, h, palette, mmW } = o;
  const n = w * h;
  const nc = palette.length;
  const src = override ?? decodeLabels(o.labels, n);
  const base = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const v = src[i] as number;
    base[i] = v >= 0 && v < nc ? v : -1;
  }
  const mmH = (mmW * h) / w;
  const mm2px = (mmW / w) * (mmH / h);
  const L = palette.map((c) => rgbToLab(c[0], c[1], c[2])[0]);
  const lightOf = (l: number): number => L[l] ?? 0;

  let minArea = Math.max(1, Math.ceil(MIN_REGION_MM2 / mm2px));
  let lab = mergeSmall(base, w, h, minArea, lightOf, false);
  while (regionCount(lab, w, h, nc) > MAX_REGIONS && minArea <= n) {
    minArea *= 2;
    lab = mergeSmall(lab, w, h, minArea, lightOf, false);
  }

  const out: TracedRegion[] = [];
  const mask = new Uint8Array(n);
  const px = (x: number, y: number): Pt => ({ x: (x / w - 0.5) * mmW, y: (y / h - 0.5) * mmH });
  for (let c = 0; c < nc; c++) {
    let any = false;
    for (let i = 0; i < n; i++) {
      const on = lab[i] === c ? 1 : 0;
      mask[i] = on;
      if (on) any = true;
    }
    if (!any) continue;
    const { lab: cl, sizes } = components(mask, w, h);
    const K = sizes.length;
    const first = new Int32Array(K).fill(-1);
    const bx0 = new Int32Array(K).fill(w);
    const by0 = new Int32Array(K).fill(h);
    const bx1 = new Int32Array(K).fill(-1);
    const by1 = new Int32Array(K).fill(-1);
    for (let i = 0; i < n; i++) {
      const k = cl[i] as number;
      if (k < 0) continue;
      const x = i % w;
      const y = (i - x) / w;
      if (first[k] === -1) first[k] = i;
      if (x < (bx0[k] as number)) bx0[k] = x;
      if (x > (bx1[k] as number)) bx1[k] = x;
      if (y < (by0[k] as number)) by0[k] = y;
      if (y > (by1[k] as number)) by1[k] = y;
    }
    for (let k = 0; k < K; k++) {
      const x0 = bx0[k] as number;
      const y0 = by0[k] as number;
      const cw = (bx1[k] as number) - x0 + 1;
      const ch = (by1[k] as number) - y0 + 1;
      const cm = new Uint8Array(cw * ch);
      for (let y = 0; y < ch; y++) {
        for (let x = 0; x < cw; x++) cm[y * cw + x] = cl[(y0 + y) * w + x0 + x] === k ? 1 : 0;
      }
      const rings: Pt[][] = [];
      for (const ring0 of traceRings(cm, cw, ch)) {
        const ring = ring0.map((p): P2 => [p[0] + x0, p[1] + y0]);
        const closed: P2[] = [...ring, ring[0] as P2];
        let s = simplifyPath(closed, TRACE_SIMPLIFY_PX);
        if (s.length > 1) s = s.slice(0, -1);
        // A speck can collapse under the simplify; keep its raw pixel-edge corners then.
        if (s.length < 3) s = ring;
        const sm = smoothRing(s);
        if (sm.length < 3) continue;
        rings.push(sm.map((p) => px(p[0], p[1])));
      }
      if (!rings.length) continue;
      const f = first[k] as number;
      out.push({
        label: c,
        color: palette[c] as RGB,
        rings,
        areaMM2: (sizes[k] as number) * mm2px,
        top: Math.floor(f / w),
        left: f % w,
      });
    }
  }
  // Equal lightness falls back to the label, so two colours with the same L don't interleave and
  // add colour changes (#91).
  out.sort(
    (a, b) =>
      (L[b.label] as number) - (L[a.label] as number) ||
      a.label - b.label ||
      a.top - b.top ||
      a.left - b.left,
  );
  return out;
}
