// Ported from legacy/Embroidery-Maker.html knockersAbove, knockable, knockMask, drawBitmapKnocked (the original MVP, GPL-3.0-or-later)
// Words that clear the picture or traced shape behind them, on the board (#89: out of bitmap.ts,
// so neither bitmap.ts nor draw.ts imports the other).
import { knockMask, polygonMask } from '@em/engine';
import type { BitmapObject, DesignObject, TextObject } from '../doc/model';
import { decoded } from './bitmap';
import { inkFont } from './fonts';
import { aabb, objBox, toLocal, toWorld, type Rect } from './geometry';
import { drawKnocker } from './textDraw';
import { fontEpoch, type TextMeasurer } from './textLayout';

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

// The letter styles the last plan couldn't load (its `font-unavailable` warnings). The planner
// plans no stitches for words in them, so they clear nothing in the stitch file; the board, which
// loads its fonts on its own and draws a stand-in for one that failed, must not clear their box
// either (#90).
let unplanned: ReadonlySet<string> = new Set();

/**
 * Sets the letter styles the planner couldn't load, from its latest plan. Returns whether the set
 * changed (the board redraws only then).
 */
export function setUnplannedFonts(fonts: Iterable<string>): boolean {
  const next = new Set(fonts);
  if (next.size === unplanned.size && [...next].every((f) => unplanned.has(f))) return false;
  unplanned = next;
  return true;
}

// The words the last plan couldn't plan at all (their `object-not-planned` warnings, for example a
// legacy letter past the outline budget): the planner stitches nothing for them and so clears
// nothing under them, and the board must not either (#90).
let unplannedWords: ReadonlySet<number> = new Set();

/**
 * Sets the objects the planner couldn't plan, by id, from its latest plan. Returns whether the set
 * changed (the board redraws only then).
 */
export function setUnplannedWords(ids: Iterable<number>): boolean {
  const next = new Set(ids);
  if (next.size === unplannedWords.size && [...next].every((i) => unplannedWords.has(i)))
    return false;
  unplannedWords = next;
  return true;
}

/**
 * The visible words above object `i` that clear what is under them (legacy knockersAbove): their
 * `clearUnder` is `box` or `letters`; a missing one clears nothing, and so do words in a letter
 * style the planner couldn't load (`setUnplannedFonts`) and words it couldn't plan
 * (`setUnplannedWords`, #90).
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
      (t.text || '').trim() &&
      !unplanned.has(t.font) &&
      !unplannedWords.has(t.id)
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
function lettersHit(
  o: BitmapObject,
  ks: readonly TextObject[],
  m: TextMeasurer,
): Uint8Array | null {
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
  for (const t of ks) drawKnocker(x, t, m);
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
  m: TextMeasurer,
): Uint8Array | null {
  // words that miss the picture clear nothing, and cost nothing (M3)
  const A = aabb(o, m);
  const near = knockers.filter((t) => meets(A, reach(t, m)));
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
  const add = (k: Uint8Array) => {
    for (let i = 0; i < k.length; i++) if (k[i]) mask[i] = 1;
    any = true;
  };
  if (boxes.length) {
    const hit = new Uint8Array(w * h);
    let maxBoxMM2 = 0; // the largest padded box across the knockers, as legacy knockMask
    for (const t of boxes) {
      const b = objBox(t, m);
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
      const pm = polygonMask(pts, w, h);
      for (let i = 0; i < pm.length; i++) if (pm[i]) hit[i] = 1;
    }
    const pxPerMM2 = (w * h) / (o.mmW * mmH);
    add(knockMask(lab, w, h, hit, 'box', 3 * maxBoxMM2 * pxPerMM2));
  }
  if (letters.length) {
    const hit = lettersHit(o, letters, m);
    if (hit) add(knockMask(lab, w, h, hit, 'letters', 0));
  }
  const result = any ? mask : null;
  if (!cache) knocks.set(o.labels, (cache = new Map()));
  if (cache.size >= 8) cache.clear();
  cache.set(key, result);
  return result;
}
