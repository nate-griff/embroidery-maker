// Glyph lookup: ligatures, alternates and positional (isol/init/medi/fina) forms.
// Ported from Ink/Stitch v3.3.0 lib/lettering/font_variant.py (FV:160-254) and
// lib/lettering/font.py (FO:429-457) (GPL-3). Words are arrays of code points, as Python indexes.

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

function lookup(
  v: LoadedVariant,
  word: string[],
  i: number,
  previousIsBinding: boolean,
  defaultGlyph: string,
): Lookup {
  const rest = word.slice(i).join('');
  for (const name of glyphsStartWith(v, word[i]!)) {
    const parts = name.split('.');
    if (parts.length === 2 && SHAPES.includes(parts[1]!)) {
      const base = Array.from(parts[0]!);
      const binding = isBinding(base[base.length - 1]!);
      if (word.length < i + base.length) continue;
      const shape = getNextGlyphShape(word, i, i + base.length - 1, previousIsBinding);
      if (parts[1] === shape && rest.startsWith(parts[0]!)) {
        return { glyph: v.glyphs.get(name)!, length: base.length, binding, found: true };
      }
    } else if (rest.startsWith(name)) {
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
 * advance-only slot (a missing character whose default glyph is the space). A character with no
 * glyph and no default glyph yields nothing (upstream's default lookup also finds none). `missing`
 * lists the characters that had no glyph of their own, in order.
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
  const glyphs: (LoadedGlyph | null)[] = [];
  const missing: string[] = [];
  let previousIsBinding = true;
  let i = 0;
  while (i < chars.length) {
    const r = lookup(v, chars, i, previousIsBinding, defaultGlyph);
    previousIsBinding = r.binding;
    if (!r.found) missing.push(chars[i]!);
    if (r.glyph === null) {
      if (defaultGlyph === ' ') glyphs.push(null);
    } else {
      glyphs.push(r.glyph);
    }
    i += r.length;
  }
  return { glyphs, missing };
}
