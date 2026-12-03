// Ported from legacy/Embroidery-Maker.html knockersAbove, knockDraw, knockMask (the original MVP, GPL-3.0-or-later)
//
// Clear-under: words that clear the picture or traced shape behind them. `box` clears the padded box of
// the words and, on a picture, the whole specks sitting mostly under it (old blurry letters), plus the
// halos hugging what went; `letters` clears just the grown letters. The thresholds are in `KNOCK`
// (Stage 9 R6). The web draws the same pixels by calling `knockMask` on a hit mask it rasterizes.
import type { BitmapObject, TextObject } from '../design/types';
import { decodeLabels } from '../design/rle';
import { combine, inkRegion, objectMatrix, polygonRings } from '../designPlan/geometry';
import type { PlannedObject } from '../designPlan/types';
import type { Geom } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import { applyMatrix, type Matrix } from '../geometry/transform';
import { polygonMask } from './cutout';
import { dilate, valueComponents } from './raster';

export const KNOCK = {
  /** `letters` grows the stitched ink by this many mm. */
  lettersGrowMM: 0.7,
  /** `box` pads the ink's box by max(boxPadMinMM, boxPadFrac × its height) mm. */
  boxPadMinMM: 0.8,
  boxPadFrac: 0.12,
  /** A speck goes when this fraction of it is under the box ... */
  specInside: 0.3,
  /** ... and it is no bigger than this many times the box. */
  specMaxBox: 3,
  /** A speck goes as a halo when this fraction of it lies within `haloPx` of what was cleared. */
  haloInside: 0.5,
  haloPx: 2,
} as const;

/** The region one text clears, in hoop mm. */
export interface Knock {
  mode: 'box' | 'letters';
  /** Shells and holes, read evenodd. `box` is one 4-point ring. */
  region: Pt[][];
  /** The padded box's area (mm²), the size the specks and traced shapes are measured against. */
  boxAreaMM2: number;
}

function invert(m: Matrix): Matrix {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

/** The area of a ring (shoelace, unsigned). */
function ringArea(r: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!;
    const q = r[(i + 1) % r.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

/** Is `p` inside ring `r` (even-odd ray cast)? */
function inRing(p: Pt, r: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!;
    const b = r[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x)
      inside = !inside;
  }
  return inside;
}

/** `ring` clipped to the convex polygon `clip` (Sutherland-Hodgman); `clip` is wound either way. */
function clipRing(ring: readonly Pt[], clip: readonly Pt[]): Pt[] {
  let sgn = 0;
  for (let i = 0; i < clip.length; i++) {
    const a = clip[i]!;
    const b = clip[(i + 1) % clip.length]!;
    sgn += a.x * b.y - b.x * a.y;
  }
  const dir = sgn >= 0 ? 1 : -1;
  let out: Pt[] = [...ring];
  for (let i = 0; i < clip.length && out.length > 0; i++) {
    const a = clip[i]!;
    const b = clip[(i + 1) % clip.length]!;
    const side = (p: Pt) => dir * ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
    const inp = out;
    out = [];
    for (let j = 0; j < inp.length; j++) {
      const p = inp[j]!;
      const q = inp[(j + 1) % inp.length]!;
      const sp = side(p);
      const sq = side(q);
      if (sp >= 0) out.push(p);
      if (sp >= 0 !== sq >= 0) {
        const t = sp / (sp - sq);
        out.push({ x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y) });
      }
    }
  }
  return out;
}

/**
 * Does a `box` knock remove a traced shape (R6, legacy knockMask's shape rule)? Yes when the padded
 * convex `box` covers at least 30% of the shape and the shape is no bigger than 3 times the box's
 * area `boxAreaMM2`. Both areas are true areas, shoelace sums over `rings` read evenodd (a ring
 * inside an odd number of others is a hole), the covered one after clipping each ring to the box.
 * One pure rule, no GEOS, for the planner and the board.
 */
export function tracedDropped(rings: Pt[][], box: Pt[], boxAreaMM2: number): boolean {
  let area = 0;
  let covered = 0;
  for (const [i, r] of rings.entries()) {
    if (r.length < 3) continue;
    let depth = 0;
    for (const [j, o] of rings.entries()) if (j !== i && inRing(r[0]!, o)) depth++;
    const sign = depth % 2 === 0 ? 1 : -1;
    area += sign * ringArea(r);
    covered += sign * ringArea(clipRing(r, box));
  }
  return covered >= KNOCK.specInside * area && area <= KNOCK.specMaxBox * boxAreaMM2;
}

/**
 * What `t` clears (`t.clearUnder` `box` or `letters`), from its own plan `planned` (hoop mm): the
 * ink grown by 0.7 mm, or the ink's box in the text's own frame padded by max(0.8, 0.12 × its
 * height) mm. Null when the text planned no ink or `clearUnder` is not a clearing mode.
 */
export function knockRegion(t: TextObject, planned: PlannedObject, geom: Geom): Knock | null {
  if (t.clearUnder !== 'box' && t.clearUnder !== 'letters') return null;
  if (planned.elements.length === 0) return null;
  const ink = inkRegion(planned.elements, geom);
  if (ink.length === 0) return null;
  const m = objectMatrix(t);
  const inv = invert(m);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const ring of ink)
    for (const p of ring) {
      const q = applyMatrix(inv, p);
      x0 = Math.min(x0, q.x);
      x1 = Math.max(x1, q.x);
      y0 = Math.min(y0, q.y);
      y1 = Math.max(y1, q.y);
    }
  const pad = Math.max(KNOCK.boxPadMinMM, KNOCK.boxPadFrac * (y1 - y0));
  const boxAreaMM2 = (x1 - x0 + 2 * pad) * (y1 - y0 + 2 * pad);
  if (t.clearUnder === 'box') {
    const corners: Pt[] = [
      { x: x0 - pad, y: y0 - pad },
      { x: x1 + pad, y: y0 - pad },
      { x: x1 + pad, y: y1 + pad },
      { x: x0 - pad, y: y1 + pad },
    ];
    return { mode: 'box', region: [corners.map((p) => applyMatrix(m, p))], boxAreaMM2 };
  }
  const h = combine(geom, ink, 'evenodd');
  try {
    const grown = geom.buffer(h, KNOCK.lettersGrowMM);
    try {
      return { mode: 'letters', region: polygonRings(geom, grown), boxAreaMM2 };
    } finally {
      geom.dispose(grown);
    }
  } finally {
    geom.dispose(h);
  }
}

/**
 * The pixels of the `w` × `h` label map `lab` (-1 empty) to clear, given `hit`, the 0/1 mask of
 * pixels under the knock region. `letters` clears the hit and nothing else. `box` also clears every
 * whole speck (a same-label 4-connected region) that is at least 30% inside the hit and no bigger
 * than `maxSpeckPx`, then every speck of at most `maxSpeckPx` that has at least 50% of its pixels
 * within 2 px of what has been cleared (halos and thin rings).
 */
export function knockMask(
  lab: Int32Array,
  w: number,
  h: number,
  hit: Uint8Array,
  mode: 'box' | 'letters',
  maxSpeckPx: number,
): Uint8Array {
  const mask = Uint8Array.from(hit);
  if (mode === 'letters') return mask;
  const n = w * h;
  const cc = valueComponents(lab, w);
  const inside = new Uint32Array(cc.n);
  for (let i = 0; i < n; i++) if (hit[i] && (lab[i] as number) >= 0) inside[cc.id[i] as number]!++;
  const clear = new Uint8Array(cc.n);
  for (let k = 0; k < cc.n; k++) {
    const size = cc.sizes[k] as number;
    if (
      (cc.vals[k] as number) >= 0 &&
      (inside[k] as number) > 0 &&
      (inside[k] as number) >= KNOCK.specInside * size &&
      size <= maxSpeckPx
    )
      clear[k] = 1;
  }
  for (let i = 0; i < n; i++) if ((lab[i] as number) >= 0 && clear[cc.id[i] as number]) mask[i] = 1;
  // thin edge rings and halos hugging what was cleared go too
  const near = dilate(mask, w, h, KNOCK.haloPx);
  const nearCnt = new Uint32Array(cc.n);
  for (let i = 0; i < n; i++)
    if (near[i] && (lab[i] as number) >= 0) nearCnt[cc.id[i] as number]!++;
  for (let k = 0; k < cc.n; k++) {
    const size = cc.sizes[k] as number;
    if (
      !clear[k] &&
      (cc.vals[k] as number) >= 0 &&
      (nearCnt[k] as number) >= KNOCK.haloInside * size &&
      size <= maxSpeckPx
    )
      clear[k] = 2;
  }
  for (let i = 0; i < n; i++)
    if ((lab[i] as number) >= 0 && clear[cc.id[i] as number] === 2) mask[i] = 1;
  return mask;
}

/** The pixels of a `w` × `h` picture under `region` (hoop mm), by pixel centres, evenodd. */
function rasterize(region: Pt[][], o: BitmapObject): Uint8Array {
  const { w, h, mmW } = o;
  const mmH = (mmW * h) / w;
  const inv = invert(objectMatrix(o));
  const out = new Uint8Array(w * h);
  for (const ring of region) {
    const pts = ring.map((p): [number, number] => {
      const q = applyMatrix(inv, p);
      return [(q.x / mmW + 0.5) * w, (q.y / mmH + 0.5) * h];
    });
    const m = polygonMask(pts, w, h);
    for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) ^ (m[i] as number);
  }
  return out;
}

/**
 * `o`'s labels with the pixels `knocks` clear set to -1: each region rasterized into the picture's
 * pixels, the `box` ones through `knockMask` (specks measured against 3 × the biggest box), the
 * `letters` ones just their pixels.
 */
export function knockLabels(o: BitmapObject, knocks: Knock[]): Int32Array {
  const { w, h, mmW } = o;
  const lab = Int32Array.from(decodeLabels(o.labels, w * h));
  const pxMM2 = (mmW / w) * ((mmW * h) / w / h);
  const boxHit = new Uint8Array(w * h);
  let maxBox = 0;
  let anyBox = false;
  const clear = new Uint8Array(w * h);
  for (const k of knocks) {
    const hit = rasterize(k.region, o);
    if (k.mode === 'box') {
      anyBox = true;
      maxBox = Math.max(maxBox, k.boxAreaMM2);
      for (let i = 0; i < hit.length; i++) if (hit[i]) boxHit[i] = 1;
    } else for (let i = 0; i < hit.length; i++) if (hit[i]) clear[i] = 1;
  }
  if (anyBox) {
    const m = knockMask(lab, w, h, boxHit, 'box', (KNOCK.specMaxBox * maxBox) / pxMM2);
    for (let i = 0; i < m.length; i++) if (m[i]) clear[i] = 1;
  }
  for (let i = 0; i < clear.length; i++) if (clear[i]) lab[i] = -1;
  return lab;
}
