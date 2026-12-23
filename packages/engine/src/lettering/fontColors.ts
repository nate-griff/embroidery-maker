// A lettering font's own thread colours (#68): which fonts are really made in several colours,
// which colour is colour 1, and the order Ink/Stitch's lettering colour sort stitches them in
// (lib/lettering/font.py `do_color_sort`, `_get_color_sorted_elements`, v3.3.0, GPL-3). The font
// builder writes `fontColors(...).colors` into catalog.json for the multicolour fonts, and the
// planner reads the same answers from the loaded font, so the two never disagree.

import { deltaE } from '../design/palette';
import type { RGB } from '../plan/types';
import type { BundleElement, BundleGlyph } from './bundle';
import type { LoadedFont } from './font';

/**
 * Two font colours closer than this (CIE76 ΔE) are one thread for deciding whether a font is
 * multicolour: DinoMouse72's #260605 beside its #000000 is 16.8 apart, the closest real pair (Circular
 * 3 Letters Monogram's two blues) 26.6.
 */
export const SAME_THREAD_DELTA_E = 20;

/** A colour counts towards multicolour only when at least this many glyphs use it (a stray element doesn't). */
export const MIN_COLOR_GLYPHS = 2;

/** Where upstream puts an element with no `color_sort_index` (FO:738-740): after every index. */
export const UNSORTED_INDEX = 404;

export interface FontColors {
  /** Two or more colours, each in `MIN_COLOR_GLYPHS` glyphs and `SAME_THREAD_DELTA_E` apart. */
  multicolor: boolean;
  /**
   * Every colour the glyphs use, `#rrggbb` lower case, colour 1 first: by the number of glyphs
   * that use it, then of elements, then first seen in glyph order. Colour 1 is the colour most
   * letters are made in, so it follows the text's own colour.
   */
  colors: string[];
}

export const hexToRgb = (hex: string): RGB => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** `glyphs`' colours (one variant, bundle order), counted as `FontColors` says. */
export function fontColors(glyphs: readonly BundleGlyph[]): FontColors {
  const stats = new Map<string, { glyphs: number; elements: number; first: number }>();
  let seen = 0;
  for (const g of glyphs) {
    const inGlyph = new Set<string>();
    for (const el of g.elements) {
      const c = el.color.toLowerCase();
      let s = stats.get(c);
      if (s === undefined) stats.set(c, (s = { glyphs: 0, elements: 0, first: seen++ }));
      s.elements++;
      if (!inGlyph.has(c)) {
        inGlyph.add(c);
        s.glyphs++;
      }
    }
  }
  const colors = [...stats.keys()].sort((a, b) => {
    const p = stats.get(a)!;
    const q = stats.get(b)!;
    return q.glyphs - p.glyphs || q.elements - p.elements || p.first - q.first;
  });
  const threads: RGB[] = [];
  for (const c of colors) {
    if (stats.get(c)!.glyphs < MIN_COLOR_GLYPHS) continue;
    const rgb = hexToRgb(c);
    if (threads.every((t) => deltaE(t, rgb) >= SAME_THREAD_DELTA_E)) threads.push(rgb);
  }
  return { multicolor: threads.length >= 2, colors };
}

/** Python `int()` of an attribute string, or null where it would raise. */
function pyInt(s: string): number | null {
  const t = s.trim().replace(/_/g, '');
  return /^[+-]?\d+$/.test(t) ? Number(t) : null;
}

/**
 * The colour sort's key for each element of a font with `glyphs`. A font whose glyphs carry
 * `inkstitch:color_sort_index` sorts by it, an element without one last (`UNSORTED_INDEX`), as
 * upstream. Deviation: upstream sorts only fonts marked `sortable`, which our bundle doesn't keep;
 * a font with no index (Initials XL, Initials Medium) sorts its colours in the order its
 * two-colour letters stitch them: by the mean place of each colour's first element among a
 * letter's colours, a colour in no such letter last, then first seen.
 */
export function colorSortKey(glyphs: readonly BundleGlyph[]): (el: BundleElement) => number {
  const indexed = glyphs.some((g) =>
    g.elements.some((el) => el.attrs['inkstitch:color_sort_index'] !== undefined),
  );
  if (indexed) {
    return (el) => {
      const raw = el.attrs['inkstitch:color_sort_index'];
      // FO:738: `if not sort_index`, so only a missing or empty one goes last
      return raw === undefined || raw === '' ? UNSORTED_INDEX : (pyInt(raw) ?? UNSORTED_INDEX);
    };
  }
  const places = new Map<string, number[]>();
  const first = new Map<string, number>();
  for (const g of glyphs) {
    const order: string[] = [];
    for (const el of g.elements) {
      const c = el.color.toLowerCase();
      if (!first.has(c)) first.set(c, first.size);
      if (!order.includes(c)) order.push(c);
    }
    if (order.length < 2) continue;
    order.forEach((c, i) => {
      const p = places.get(c) ?? [];
      p.push(i / (order.length - 1));
      places.set(c, p);
    });
  }
  const mean = (c: string): number => {
    const p = places.get(c);
    return p === undefined ? Infinity : p.reduce((a, b) => a + b, 0) / p.length;
  };
  const ranked = [...first.keys()].sort(
    (a, b) => mean(a) - mean(b) || first.get(a)! - first.get(b)!,
  );
  const rank = new Map(ranked.map((c, i) => [c, i]));
  return (el) => rank.get(el.color.toLowerCase()) ?? ranked.length;
}

export interface LoadedFontColors extends FontColors {
  /** `colorSortKey` of the font's ltr glyphs. */
  sortKey: (el: BundleElement) => number;
}

const memo = new WeakMap<LoadedFont, LoadedFontColors>();

/** `fontColors` and `colorSortKey` of a loaded font's ltr variant, worked out once per font. */
export function loadedFontColors(font: LoadedFont): LoadedFontColors {
  let c = memo.get(font);
  if (c === undefined) {
    const glyphs = font.ltr.order.map((n) => font.ltr.glyphs.get(n)!);
    c = { ...fontColors(glyphs), sortKey: colorSortKey(glyphs) };
    memo.set(font, c);
  }
  return c;
}
