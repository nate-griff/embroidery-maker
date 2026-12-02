// Ported from Ink/Stitch v3.3.0 lib/lettering/font_variant.py and lib/lettering/font.py (GPL-3)
// Glyph lookup: ligatures, alternates and positional (isol/init/medi/fina) forms, from
// `FontVariant` (FV:160-254) and `Font._get_word_glyphs` (FO:429-457). Words are arrays of code
// points, as Python indexes.

import type { LoadedFont, LoadedGlyph, LoadedVariant } from './font';
import { isLetter, isMark } from './pyText';

export type GlyphShape = 'isol' | 'init' | 'medi' | 'fina';

const SHAPES: readonly string[] = ['isol', 'init', 'medi', 'fina'];

// FV:172-176: the Arabic letters after which the next letter cannot join (NFC-normalised).
const NON_BINDING = new Set(
  ['ا', 'أ', 'ﺇ', 'آ', 'ٱ', 'د', 'ذ', 'ر', 'ز', 'و', 'ؤ'].map((c) => c.normalize('NFC')),
);

const isBinding = (ch: string): boolean => !NON_BINDING.has(ch);

const cpLength = (s: string): number => Array.from(s).length;

/**
 * FV:160-162: the glyph names starting with `ch`, longest base name first, then longest name;
 * ties keep bundle order (Python's sorted with reverse=True is stable).
 */
export function glyphsStartWith(v: LoadedVariant, ch: string): string[] {
  const keyed = v.order
    .filter((name) => name.startsWith(ch))
    .map((name, i) => ({ name, i, a: cpLength(name.split('.')[0]!), b: cpLength(name) }));
  keyed.sort((x, y) => y.a - x.a || y.b - x.b || x.i - y.i);
  return keyed.map((k) => k.name);
}

/**
 * FV:194-229: the shape of the glyph covering word[start..end] (inclusive). Deviation: a word
 * with no letter at all gives 'isol' (upstream's scan runs off the string and raises IndexError).
 */
export function getNextGlyphShape(
  word: string[],
  start: number,
  end: number,
  previousIsBinding: boolean,
): GlyphShape {
  let last = word.length - 1;
  let first = 0;
  while (last >= 0 && !isLetter(word[last]!)) last--;
  while (first < word.length && !isLetter(word[first]!)) first++;
  if (last < 0 || first >= word.length) return 'isol';

  if (start === first) {
    return !isBinding(word[end]!) || word.length === 1 ? 'isol' : 'init';
  }
  if (end === last || !isBinding(word[end]!)) {
    return previousIsBinding ? 'fina' : 'isol';
  }
  return previousIsBinding ? 'medi' : 'init';
}

interface Lookup {
  glyph: LoadedGlyph | null;
  length: number;
  binding: boolean;
  /** False when nothing matched and the default glyph (if any) stands in. */
  found: boolean;
}

/**
 * `''.join(word[i:]).startswith(s)` without the join, which made a long word quadratic: `s`'s
 * code points against `word` from offset i.
 */
function startsWithAt(word: string[], i: number, s: string): boolean {
  let k = i;
  for (const ch of s) {
    if (k >= word.length || word[k] !== ch) return false;
    k++;
  }
  return true;
}

function lookup(
  v: LoadedVariant,
  word: string[],
  i: number,
  previousIsBinding: boolean,
  defaultGlyph: string,
  candidates: (ch: string) => string[] = (ch) => glyphsStartWith(v, ch),
): Lookup {
  for (const name of candidates(word[i]!)) {
    const parts = name.split('.');
    if (parts.length === 2 && SHAPES.includes(parts[1]!)) {
      const base = Array.from(parts[0]!);
      const binding = isBinding(base[base.length - 1]!);
      if (word.length < i + base.length) continue;
      const shape = getNextGlyphShape(word, i, i + base.length - 1, previousIsBinding);
      if (parts[1] === shape && startsWithAt(word, i, parts[0]!)) {
        return { glyph: v.glyphs.get(name)!, length: base.length, binding, found: true };
      }
    } else if (startsWithAt(word, i, name)) {
      // FV:249-252: a mark keeps the previous glyph's binding; anything else binds.
      return {
        glyph: v.glyphs.get(name)!,
        length: cpLength(name),
        binding: isMark(word[i]!) ? previousIsBinding : true,
        found: true,
      };
    }
  }
  return { glyph: v.glyphs.get(defaultGlyph) ?? null, length: 1, binding: true, found: false };
}

/**
 * FV:164-170, 231-254: the glyph starting at word[i], how many characters it covers and whether
 * the next letter may join to it. Falls back to the default glyph (null if the font has none).
 */
export function getNextGlyph(
  v: LoadedVariant,
  word: string[],
  i: number,
  previousIsBinding: boolean,
  defaultGlyph: string,
): { glyph: LoadedGlyph | null; length: number; binding: boolean } {
  const { glyph, length, binding } = lookup(v, word, i, previousIsBinding, defaultGlyph);
  return { glyph, length, binding };
}

/**
 * FO:429-457: the glyphs of one word, after the font's forced letter case. `null` is an
 * advance-only slot: a missing character whose default glyph is the space or is not in the font
 * (upstream appends None for both, FO:446-453, as `glyph_set[default_glyph]` is None then,
 * FV:256-260). `missing` lists every character that had no glyph of its own, in text order,
 * repeats included.
 */
export function wordGlyphs(
  font: LoadedFont,
  v: LoadedVariant,
  word: string,
): { glyphs: (LoadedGlyph | null)[]; missing: string[] } {
  let text = word;
  if (font.meta.letterCase === 'upper') text = text.toUpperCase();
  else if (font.meta.letterCase === 'lower') text = text.toLowerCase();
  const chars = Array.from(text);
  const defaultGlyph = font.meta.defaultGlyph;
  // glyphsStartWith depends on the character only: sort each character's candidates once.
  const cache = new Map<string, string[]>();
  const candidates = (ch: string): string[] => {
    let names = cache.get(ch);
    if (names === undefined) {
      names = glyphsStartWith(v, ch);
      cache.set(ch, names);
    }
    return names;
  };
  const glyphs: (LoadedGlyph | null)[] = [];
  const missing: string[] = [];
  let previousIsBinding = true;
  let i = 0;
  while (i < chars.length) {
    const r = lookup(v, chars, i, previousIsBinding, defaultGlyph, candidates);
    previousIsBinding = r.binding;
    if (!r.found) missing.push(chars[i]!);
    glyphs.push(r.glyph);
    i += r.length;
  }
  return { glyphs, missing };
}
