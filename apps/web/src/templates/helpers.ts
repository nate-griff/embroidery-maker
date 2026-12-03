// Ported from legacy/Embroidery-Maker.html LUM, tplColors, tT, tS, fitT, arcT, inner, placeIn, stackV, rowH, monoLetters, TPL_CATS, mkText, mkShape (the original MVP, GPL-3.0-or-later)
// Ready-made layouts that measure their words and fit them to the space they have. Words are
// measured on the letters themselves (`objBox`): an Ink/Stitch font from its engine letters, a
// legacy font through the measurer, so both families fit the same way.
import { LETTER_HEIGHT_RATIO } from '@em/engine';
import { inkFont } from '../canvas/fonts';
import { objBox, type ObjBox } from '../canvas/geometry';
import { libBox, SH } from '../canvas/shapes';
import type { TextMeasurer } from '../canvas/textLayout';
import type { DesignObject, RGB, ShapeObject, TextObject } from '../doc/model';

export type DraftText = Omit<TextObject, 'id'>;
export type DraftShape = Omit<ShapeObject, 'id'>;
/** An object a template makes, before the design gives it an id. */
export type DraftObject = DraftText | DraftShape;

export interface TplColors {
  main: RGB;
  /** A colour that shows up on top of `main` (light on dark, dark on light). */
  con: RGB;
  /** An accent: navy on a warm light main, gold otherwise. */
  acc: RGB;
}

export type TplCat = 'test' | 'mono' | 'names' | 'badges' | 'family' | 'holiday' | 'work';

/** Every category, in legacy order; the names are `strings.tpl.cats`. */
export const TPL_CATS: readonly TplCat[] = [
  'test',
  'mono',
  'names',
  'badges',
  'family',
  'holiday',
  'work',
];

export interface TplField {
  k: string;
  label: string;
  def: string;
  max?: number;
}

export interface Template {
  id: string;
  cat: TplCat;
  name: string;
  fields: TplField[];
  /** Every font the template sets words in, loaded before it builds. */
  fonts: string[];
  build(v: Record<string, string>, m: number, C: TplColors, meas: TextMeasurer): DraftObject[];
}

const LUM = (c: RGB) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];

export function tplColors(main: RGB): TplColors {
  return {
    main: [...main],
    con: LUM(main) < 165 ? [250, 250, 250] : [35, 35, 35],
    acc: main[0] > 180 && main[1] > 140 ? [25, 35, 95] : [205, 160, 40],
  };
}

export function mkText(
  text: string,
  font: string,
  size: number,
  color: RGB,
  extra?: Partial<DraftText>,
): DraftText {
  return {
    type: 'text',
    clearUnder: 'box',
    text,
    font,
    size,
    color: [...color],
    arch: 0,
    filled: true,
    outline: false,
    outlineColor: [20, 20, 20],
    outlineW: 1.5,
    shadow: false,
    shadowColor: [20, 20, 20],
    x: 0,
    y: 0,
    rot: 0,
    flip: false,
    ...extra,
  };
}

export function mkShape(
  kind: string,
  w: number,
  h: number,
  color: RGB,
  extra?: Partial<DraftShape>,
): DraftShape {
  return {
    type: 'shape',
    kind,
    w,
    h,
    color: [...color],
    filled: true,
    outline: false,
    outlineColor: [20, 20, 20],
    outlineW: 2,
    x: 0,
    y: 0,
    rot: 0,
    flip: false,
    ...extra,
  };
}

/** The object's box (letters measured on themselves). */
export const boxOf = (o: DraftObject, m: TextMeasurer): ObjBox => objBox(o as DesignObject, m);

/** Size words to fit a box (mm). The box is measured on the letters themselves, so caps fill it exactly. */
export function fitT(o: DraftText, maxW: number, maxH: number, m: TextMeasurer): DraftText {
  o.size = 100;
  const L = boxOf(o, m);
  // legacy divides by the box; an empty text has none, so it keeps size 100 (then the font's range)
  const k = Math.min(L.w > 0 ? maxW / L.w : Infinity, L.h > 0 ? maxH / L.h : Infinity);
  o.size = Math.max(3, Number.isFinite(k) ? k * 100 : 100);
  return o;
}

/**
 * Put words on a circle of radius R (mm) around the object's position, fitting within maxDeg of
 * arc, with letters no taller than maxCap (mm). Legacy measured each character with the canvas;
 * here the straight words' own box at size 100 gives the width and the letter height.
 */
export function arcT(
  o: DraftText,
  R: number,
  side: 'top' | 'bottom',
  maxDeg: number,
  maxCap: number,
  m: TextMeasurer,
): DraftText {
  o.radius = R;
  o.arch = side === 'top' ? 1 : -1;
  const flat = (text: string) => boxOf({ ...o, text, size: 100, arch: 0, radius: undefined }, m);
  const W = flat(o.text).w;
  const capH = Math.max(20, flat(o.text || 'H').h);
  o.size = Math.max(
    3,
    Math.min((maxCap * 100) / capH, (((R * maxDeg * Math.PI) / 180) * 100) / Math.max(1, W)),
  );
  return o;
}

/**
 * R5: an Ink/Stitch font is digitized for a size range, so a template letter never goes above its
 * font's `maxScale` (letters are 0.7 x size tall, `sizeMM` at scale 1). Below `minScale` it keeps
 * its size; the planner warns. Legacy fonts and a font that hasn't loaded are left alone.
 */
export function clampToFont<T extends DraftText>(o: T): T {
  const max = maxSize(o.font);
  if (o.size > max) o.size = max;
  return o;
}

/** The largest size a font sews well at (Infinity for a font with no range). */
function maxSize(font: string): number {
  const f = inkFont(font);
  return f ? (f.meta.maxScale * f.meta.sizeMM) / LETTER_HEIGHT_RATIO : Infinity;
}

export interface Area {
  cx: number;
  cy: number;
  w: number;
  h: number;
}

/** Usable area inside a library shape: give the area in the shape's own 0..100 drawing, get mm relative to its center. */
export function inner(o: DraftShape, x0: number, y0: number, x1: number, y1: number): Area {
  const [b0, b1, b2, b3] = SH[o.kind] ? libBox(o.kind) : [0, 0, 100, 100];
  const fx = (v: number) => ((v - b0) / (b2 - b0) - 0.5) * o.w;
  const fy = (v: number) => ((v - b1) / (b3 - b1) - 0.5) * o.h;
  return {
    cx: o.x + (fx(x0) + fx(x1)) / 2,
    cy: o.y + (fy(y0) + fy(y1)) / 2,
    w: fx(x1) - fx(x0),
    h: fy(y1) - fy(y0),
  };
}

export function placeIn(
  t: DraftText,
  a: Area,
  m: TextMeasurer,
  fillW = 0.88,
  fillH = 0.7,
): DraftText {
  fitT(t, a.w * fillW, a.h * fillH, m);
  t.x = a.cx;
  t.y = a.cy;
  return t;
}

/** Stack things top to bottom with even gaps, centered on y0. Returns the total height. */
export function stackV(items: DraftObject[], gap: number, m: TextMeasurer, y0 = 0): number {
  const hs = items.map((o) => boxOf(o, m).h);
  const total = hs.reduce((a, b) => a + b, 0) + gap * (items.length - 1);
  let y = y0 - total / 2;
  items.forEach((o, i) => {
    o.y = y + hs[i]! / 2 - (boxOf(o, m).cy || 0);
    y += hs[i]! + gap;
  });
  return total;
}

/** Line things up left to right with even gaps, centered on x0. Returns the total width. */
export function rowH(items: DraftObject[], gap: number, m: TextMeasurer, x0 = 0): number {
  const ws = items.map((o) => boxOf(o, m).w);
  const total = ws.reduce((a, b) => a + b, 0) + gap * (items.length - 1);
  let x = x0 - total / 2;
  items.forEach((o, i) => {
    o.x = x + ws[i]! / 2 - (boxOf(o, m).cx || 0);
    x += ws[i]! + gap;
  });
  return total;
}

/**
 * Three monogram letters: small, big, small, fitted to a width. R5: when the big letter is above
 * its font's max size, all three shrink by the same factor, so the middle letter stays the tallest.
 */
export function monoLetters(
  L: string,
  font: string,
  color: RGB,
  maxW: number,
  bigH: number,
  smallH: number,
  m: TextMeasurer,
): DraftText[] {
  const up =
    (L || 'ABC')
      .toUpperCase()
      .replace(/[^A-Z0-9&]/g, '')
      .slice(0, 3) || 'A';
  if (up.length < 3) return [clampToFont(fitT(mkText(up, font, 20, color), maxW, bigH, m))];
  const a = fitT(mkText(up[0]!, font, 20, color), maxW, smallH, m);
  const b = fitT(mkText(up[1]!, font, 20, color), maxW, bigH, m);
  const c = fitT(mkText(up[2]!, font, 20, color), maxW, smallH, m);
  const k = Math.min(1, ...[a, b, c].map((t) => maxSize(t.font) / t.size));
  for (const t of [a, b, c]) clampToFont(Object.assign(t, { size: t.size * k }));
  const gap = bigH * 0.06 * k;
  const total = boxOf(a, m).w + boxOf(b, m).w + boxOf(c, m).w + 2 * gap;
  if (total > maxW) {
    const f = maxW / total;
    for (const t of [a, b, c]) t.size *= f;
  }
  rowH([a, b, c], gap * Math.min(1, maxW / total), m);
  return [a, b, c];
}
