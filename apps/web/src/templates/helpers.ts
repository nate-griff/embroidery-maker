// Ported from legacy/Embroidery-Maker.html LUM, tplColors, tT, tS, fitT, arcT, inner, placeIn, stackV, rowH, monoLetters, TPL_CATS, mkText, mkShape (the original MVP, GPL-3.0-or-later)
// Ready-made layouts that measure their words and fit them to the space they have. Words are
// measured on the letters themselves (`objBox`): an Ink/Stitch font from its engine letters, a
// legacy font through the measurer, so both families fit the same way.
import { INKSTITCH_CATALOG, LETTER_HEIGHT_RATIO, type FabricId } from '@em/engine';
import { inkFont } from '../canvas/fonts';
import { objBox, type ObjBox } from '../canvas/geometry';
import { libBox, SH } from '../canvas/shapes';
import type { TextMeasurer } from '../canvas/textLayout';
import type { DesignObject, RGB, ShapeObject, TextObject } from '../doc/model';
import { strings } from '../strings';

export type DraftText = Omit<TextObject, 'id'> & {
  /** Runtime only (R12): the size the layout asked for before `clampToFont` lowered it. `buildTemplate` drops it. */
  _asked?: number;
};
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
  /** `select` shows a drop-down of `options` (value, label); the default is a text box. */
  type?: 'select';
  options?: readonly (readonly [string, string])[];
  /** A second line left out on hoops smaller than Medium, where its letters would sew below their
   * font's range (#125). The box stays, and its words come back on a bigger hoop. */
  bigHoopsOnly?: boolean;
}

/** Icons a template can ask for (legacy ICONS); the labels are `strings.tpl.icons`. */
export const ICONS: readonly string[] = [
  'heart',
  'star',
  'paw',
  'flower',
  'apple',
  'sun',
  'butterfly',
  'roundtree',
  'crown',
  'medcross',
  'note',
  'house',
];

/** The picture drop-down: every icon, with its plain name. */
export const ICON_OPTIONS: readonly (readonly [string, string])[] = ICONS.map(
  (k) => [k, strings.tpl.icons[k as keyof typeof strings.tpl.icons]] as const,
);

/** Make a picture shape keep its drawing's proportions inside an `s` x `s` square (legacy's icon fit). */
export function fitIcon(ic: DraftShape, s: number): DraftShape {
  if (SH[ic.kind]) {
    const [b0, b1, b2, b3] = libBox(ic.kind);
    const a = (b2 - b0) / (b3 - b1);
    if (a > 1) ic.h = s / a;
    else ic.w = s * a;
  }
  return ic;
}

export interface Template {
  id: string;
  cat: TplCat;
  name: string;
  fields: TplField[];
  /** Real sizes: `buildTemplate` centres it but never scales it (the test sew-outs). */
  fixed?: boolean;
  /** The fabric setting the template wants; adding it switches the design to this. */
  fabric?: FabricId;
  /** A note shown under the fields (HTML-free text). */
  note?: string;
  /** A note shown under the fields on hoops smaller than Medium only. */
  smallNote?: string;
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

/** R8: a "Sews best" font and the small sibling that is digitized for tiny letters. */
export const SMALL_SIBLING: Record<string, string> = {
  caffeine_KOR: 'caffeine_tiny',
  pacificlo: 'pacificlo_tiny',
  magnolia_KOR: 'magnolia_small',
  excalibur_KOR: 'excalibur_small',
  chicken_little: 'chicken_little_small',
  apex_simple_AGS: 'apex_simple_small_AGS',
};

const entry = (font: string) => INKSTITCH_CATALOG.fonts.find((f) => f.id === font);

/** How far a letter height (mm) is outside a catalog font's size range (0 inside it). */
function rangeDistance(font: string, letterH: number): number {
  const e = entry(font);
  if (!e) return Infinity;
  const lo = e.minScale * e.sizeMM;
  const hi = e.maxScale * e.sizeMM;
  return letterH < lo ? lo - letterH : letterH > hi ? letterH - hi : 0;
}

/**
 * R8: the font, or its small sibling when the sibling's size range is nearer the letter height
 * (0.7 x size). Reads the catalog, so no font needs to be loaded; a tie keeps `font`.
 */
export function fontForSize(font: string, size: number): string {
  const sib = SMALL_SIBLING[font];
  if (!sib) return font;
  const h = LETTER_HEIGHT_RATIO * size;
  return rangeDistance(sib, h) < rangeDistance(font, h) ? sib : font;
}

/**
 * #73: a font and the smaller-range fonts it steps down to, biggest range first. A template word
 * set in a chain that would sew below its font's smallest size moves to a font digitized for that
 * size instead (`pickFromChain`).
 */
export type FontChain = readonly string[];

/**
 * #73: the plain serifs a serif word steps down to, by size: Dejavu Serif (12.8 to 24 mm letters),
 * then Apex Simple Small AGS (6.7 to 11.8 mm).
 */
export const SERIF_STEPS = ['dejavufont', 'apex_simple_small_AGS'] as const;

/**
 * #109: the bold script a script word steps down to, by size: Pacificlo (13.6 to 23.8 mm letters),
 * then Pacificlo tiny (4.3 to 9.4 mm).
 */
export const SCRIPT_STEPS = ['pacificlo', 'pacificlo_tiny'] as const;

/**
 * #125: the rounded sans a Caffeine word steps down to, by size: Geneva Rounded (10.5 to 21 mm
 * letters, which bridges Caffeine KOR's 13 mm floor and Caffeine tiny's 8.9 mm ceiling), then
 * Caffeine tiny (4 to 8.9 mm).
 */
export const ROUNDED_STEPS = ['geneva_rounded', 'caffeine_tiny'] as const;

/**
 * #125: the block capitals a capitals word steps down to, by size: Emilio 20 Simple Small (athletic
 * capitals, 6.3 to 16.8 mm letters), then Excalibur small (bold capitals, 4.5 to 9 mm).
 */
export const BLOCK_STEPS = ['emilio_20_simple_small', 'excalibur_small'] as const;

/**
 * #125: the bold sans a bold display word (Manga Impact) steps down to: Excalibur small (4.5 to
 * 9 mm letters).
 */
export const BOLD_STEPS = ['excalibur_small'] as const;

/**
 * #125: true unless `font` is a loaded catalog font with no glyph for one of the characters of
 * `text` (spaces aside). A font that hasn't loaded counts as covering it.
 */
export function fontCovers(font: string, text: string): boolean {
  const f = inkFont(font);
  if (!f) return true;
  return [...text].every((ch) => /\s/.test(ch) || f.ltr.glyphs.has(ch));
}

/**
 * #125: the chain without the step-down fonts that lack a letter of `texts` (Emilio 20 Simple
 * Small has capitals and digits only), so a word never steps down into missing letters. The
 * first font always stays.
 */
export function covering(chain: FontChain, ...texts: string[]): FontChain {
  return chain.filter((f, i) => i === 0 || texts.every((t) => fontCovers(f, t)));
}

/**
 * #73: which font of `chain` a word (or a monogram's letters) goes in, from the sizes each font's
 * layout gives it. The first font whose letters all reach its smallest size wins (a word above its
 * font's largest size is held to it, which sews fine), so a word keeps its R5 font whenever that
 * font suits it; when none does, the font whose letters come nearest their smallest size.
 */
export function pickFromChain(chain: FontChain, sizesIn: (font: string) => number[]): string {
  let best = chain[0]!;
  let bestR = -Infinity;
  for (const f of chain) {
    const r = rangeRatio(f, sizesIn(f));
    if (r >= 1 - 1e-9) return f;
    if (r > bestR + 1e-9) {
      best = f;
      bestR = r;
    }
  }
  return best;
}

/**
 * How near letters at `sizes` in `font` come to its smallest size: 1 or more when they all reach
 * it (a size above the font's largest counts as its largest, which sews fine), Infinity for no
 * letters or a font with no range.
 */
function rangeRatio(font: string, sizes: number[]): number {
  const lo = minSize(font);
  if (!sizes.length || lo <= 0) return Infinity;
  return Math.min(...sizes.map((s) => Math.min(s, maxSize(font)) / lo));
}

/** True when every letter at `sizes` in `font` reaches its smallest size (`pickFromChain`'s test). */
export const inFontRange = (font: string, sizes: number[]): boolean =>
  rangeRatio(font, sizes) >= 1 - 1e-9;

/**
 * #73: lay a word out in the font of `chain` that suits it (`pickFromChain`); `make` builds and
 * fits the word in the font it is given. The result is held to its font's max (`clampToFont`).
 *
 * #125: with `nudges` above 0, `make` is also asked for that many roomier layouts (`nudge` 1, 2,
 * ...). They are tried only when the plain pick misses: its word is below its font's smallest size,
 * or it stepped down to a font too small for the space (held at its largest size). Then each font
 * in turn is taken in the first layout that brings the word into its range, so a near miss stays in
 * the bigger font. A word the plain layouts suit is laid out exactly as with no nudges.
 */
export function fitInChain(
  chain: FontChain,
  make: (font: string, nudge: number) => DraftText,
  nudges = 0,
): DraftText {
  const made = new Map<string, DraftText>();
  const get = (f: string, n = 0) => {
    const key = `${n}\u0000${f}`;
    if (!made.has(key)) made.set(key, make(f, n));
    return made.get(key)!;
  };
  const sizes = (t: DraftText) => (t.text.trim() ? [t.size] : []);
  const font = pickFromChain(chain, (f) => sizes(get(f)));
  const plain = get(font);
  const missed =
    !inFontRange(font, sizes(plain)) || (font !== chain[0] && plain.size > maxSize(font));
  if (nudges > 0 && missed)
    for (const f of chain)
      for (let n = 0; n <= nudges; n++)
        if (inFontRange(f, sizes(get(f, n)))) return clampToFont(get(f, n));
  return clampToFont(plain);
}

/** The fonts plus each one's small sibling, so `ensureFonts` loads both. */
export function withSiblings(fonts: string[]): string[] {
  return [...new Set(fonts.flatMap((f) => (SMALL_SIBLING[f] ? [f, SMALL_SIBLING[f]] : [f])))];
}

/**
 * R5 and R8: a template letter takes the small sibling when its size suits that better, then is
 * held to its font's `maxScale` (letters are 0.7 x size tall, `sizeMM` at scale 1). Below `minScale`
 * it keeps its size; the planner warns. Legacy fonts are left alone. Reads the catalog only.
 */
export function clampToFont<T extends DraftText>(o: T): T {
  o.font = fontForSize(o.font, o.size);
  const max = maxSize(o.font);
  if (o.size > max) {
    o._asked = o.size;
    o.size = max;
  }
  return o;
}

/** The largest size a font sews well at (Infinity for a font with no range). */
function maxSize(font: string): number {
  const e = entry(font);
  return e ? (e.maxScale * e.sizeMM) / LETTER_HEIGHT_RATIO : Infinity;
}

/** The smallest size a font sews well at (0 for a font with no range, such as the legacy app's). */
export function minSize(font: string): number {
  const e = entry(font);
  return e ? (e.minScale * e.sizeMM) / LETTER_HEIGHT_RATIO : 0;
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

/** True for a shape and for words with something in them (empty words are dropped by `buildTemplate`). */
export const isLive = (o: DraftObject): boolean => o.type !== 'text' || o.text.trim() !== '';

/** `stackV` of what is live: words left empty take no room and leave no gap. */
export const stackLive = (items: DraftObject[], gap: number, m: TextMeasurer, y0 = 0): number =>
  items.some(isLive) ? stackV(items.filter(isLive), gap, m, y0) : 0;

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
  font: string | FontChain,
  color: RGB,
  maxW: number,
  bigH: number,
  smallH: number,
  m: TextMeasurer,
): DraftText[] {
  // #75: no letters typed, no letters stitched (legacy fell back to 'ABC', then 'A')
  const up = L.toUpperCase()
    .replace(/[^A-Z0-9&]/g, '')
    .slice(0, 3);
  if (!up) return [];
  if (typeof font !== 'string') {
    // #73: all three letters in one font, the one whose range suits their sizes best
    const f = pickFromChain(font, (f) =>
      monoLetters(up, f, color, maxW, bigH, smallH, m).map((t) => t.size),
    );
    return monoLetters(up, f, color, maxW, bigH, smallH, m);
  }
  if (up.length < 3) return [clampToFont(fitT(mkText(up, font, 20, color), maxW, bigH, m))];
  const a = fitT(mkText(up[0]!, font, 20, color), maxW, smallH, m);
  const b = fitT(mkText(up[1]!, font, 20, color), maxW, bigH, m);
  const c = fitT(mkText(up[2]!, font, 20, color), maxW, smallH, m);
  const k = Math.min(1, ...[a, b, c].map((t) => maxSize(t.font) / t.size));
  // R12: the size each letter would get with no font max, so the width fit counts. A letter that ends
  // up smaller than this was held back by its font, and the frame follows (`buildTemplate`).
  const free = Math.min(
    1,
    maxW / ([a, b, c].reduce((n, t) => n + boxOf(t, m).w, 0) + 2 * bigH * 0.06),
  );
  const asked = [a, b, c].map((t) => t.size * free);
  [a, b, c].forEach((t, i) => {
    clampToFont(Object.assign(t, { size: t.size * k }));
    if (t.size < asked[i]! * (1 - 1e-9) && k < 1) t._asked = asked[i]!;
    else delete t._asked;
  });
  const gap = bigH * 0.06 * k;
  const total = boxOf(a, m).w + boxOf(b, m).w + boxOf(c, m).w + 2 * gap;
  if (total > maxW) {
    const f = maxW / total;
    for (const t of [a, b, c]) t.size *= f;
  }
  rowH([a, b, c], gap * Math.min(1, maxW / total), m);
  return [a, b, c];
}

/** Hoops smaller than Medium (100 mm across), where a template's second lines are left out (#125). */
export const isSmallHoop = (hoop: { w: number; h: number }): boolean =>
  Math.min(hoop.w, hoop.h) < 100;
