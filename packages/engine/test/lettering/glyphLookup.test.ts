import { describe, expect, it } from 'vitest';
import {
  getNextGlyph,
  getNextGlyphShape,
  glyphsStartWith,
  wordGlyphs,
} from '../../src/lettering/glyphLookup';
import { bundledFont, syntheticFont } from './helpers';

const names = (r: { glyphs: ({ name: string } | null)[] }) => r.glyphs.map((g) => g && g.name);

describe('glyphsStartWith', () => {
  const font = syntheticFont({ glyphs: ['T', 'Th', 'h', 'a.alt1', 'a', '1', '10'] });
  it('sorts longest base name first, then longest name', () => {
    expect(glyphsStartWith(font.ltr, 'T')).toEqual(['Th', 'T']);
    expect(glyphsStartWith(font.ltr, 'a')).toEqual(['a.alt1', 'a']);
    expect(glyphsStartWith(font.ltr, 'x')).toEqual([]);
  });

  it('pins the base name as the first key, ahead of the whole name, ties in bundle order (#46)', () => {
    const f = syntheticFont({ glyphs: ['T.alternate1', 'Th.alt', 'T.b', 'T.a'] });
    // 'Th.alt' has the longer base name but the shorter whole name; the base name wins.
    expect(glyphsStartWith(f.ltr, 'T')).toEqual(['Th.alt', 'T.alternate1', 'T.b', 'T.a']);
  });
});

describe('wordGlyphs', () => {
  const font = syntheticFont({ glyphs: ['T', 'Th', 'h', 'a.alt1', 'a', '1', '10'] });
  it('prefers ligatures and alternates by longest match', () => {
    expect(names(wordGlyphs(font, font.ltr, 'Tha'))).toEqual(['Th', 'a']);
    expect(names(wordGlyphs(font, font.ltr, 'a.alt1'))).toEqual(['a.alt1']);
    expect(names(wordGlyphs(font, font.ltr, '10'))).toEqual(['10']);
  });

  it('picks positional forms', () => {
    const inver = bundledFont('invercelia');
    expect(names(wordGlyphs(inver, inver.ltr, 'AC'))).toEqual(['A.init', 'C.fina']);
    const mono = bundledFont('circular_3letters_monogram');
    expect(names(wordGlyphs(mono, mono.ltr, 'ABC'))).toEqual(['A.init', 'B.medi', 'C.fina']);
    expect(names(wordGlyphs(mono, mono.ltr, '(ABC'))).toEqual(['(', 'A.init', 'B.medi', 'C.fina']);
  });

  it('does not throw on punctuation-only or longer words in positional fonts', () => {
    const mono = bundledFont('circular_3letters_monogram');
    expect(wordGlyphs(mono, mono.ltr, '()').glyphs).toHaveLength(2);
    expect(wordGlyphs(mono, mono.ltr, 'ABCD').glyphs).toHaveLength(4);
  });

  it('applies the forced letter case', () => {
    const tt = bundledFont('tt_masters');
    const r = wordGlyphs(tt, tt.ltr, 'hen');
    expect(names(r)).toEqual(['H', 'E', 'N']);
    expect(r.missing).toEqual([]);
  });

  it('uses a space default as an advance-only slot', () => {
    const f = syntheticFont({ glyphs: ['A'], defaultGlyph: ' ' });
    const r = wordGlyphs(f, f.ltr, 'A€');
    expect(r.glyphs[0]!.name).toBe('A');
    expect(r.glyphs[1]).toBeNull();
    expect(r.missing).toEqual(['€']);
  });

  it('uses the default glyph for a missing character', () => {
    const f = syntheticFont({ glyphs: ['A', '?'], defaultGlyph: '?' });
    const r = wordGlyphs(f, f.ltr, 'A€');
    expect(names(r)).toEqual(['A', '?']);
    expect(r.missing).toEqual(['€']);
  });

  it('gives an advance-only slot when the font lacks its default glyph (FO:446-453)', () => {
    const f = syntheticFont({ glyphs: ['A'], defaultGlyph: '�' });
    const r = wordGlyphs(f, f.ltr, 'A€A');
    expect(r.glyphs.map((g) => g?.name ?? null)).toEqual(['A', null, 'A']);
    expect(r.missing).toEqual(['€']);
  });

  it('treats a tab as a missing glyph, not whitespace', () => {
    const f = syntheticFont({ glyphs: ['A'] });
    const r = wordGlyphs(f, f.ltr, 'A\tA');
    expect(r.glyphs.map((g) => g?.name ?? null)).toEqual(['A', null, 'A']);
    expect(r.missing).toEqual(['\t']);
  });

  it('indexes by code point', () => {
    const f = syntheticFont({ glyphs: ['\u{1F600}', 'a'] });
    const r = wordGlyphs(f, f.ltr, 'a\u{1F600}a');
    expect(names(r)).toEqual(['a', '\u{1F600}', 'a']);
    expect(r.missing).toEqual([]);
  });

  it('treats a missing astral character as one missing character', () => {
    const f = syntheticFont({ glyphs: ['a', '?'], defaultGlyph: '?' });
    const r = wordGlyphs(f, f.ltr, 'a\u{1F600}a');
    expect(names(r)).toEqual(['a', '?', 'a']);
    expect(r.missing).toEqual(['\u{1F600}']);
  });
});

describe('wordGlyphs: Arabic joining (FV:172-229, #46)', () => {
  // no shipped font is Arabic; a synthetic one with every form of beh, and alef and dal, which
  // the next letter cannot join
  const forms = (ch: string): string[] => ['isol', 'init', 'medi', 'fina'].map((f) => `${ch}.${f}`);
  const font = syntheticFont({ glyphs: [...forms('ب'), ...forms('ا'), ...forms('د')] });
  const shapes = (word: string) => names(wordGlyphs(font, font.ltr, word));

  it('joins beh on both sides: init, medi, fina', () => {
    expect(shapes('ببب')).toEqual(['ب.init', 'ب.medi', 'ب.fina']);
    expect(shapes('ب')).toEqual(['ب.isol']);
  });

  it('a letter after alef cannot join it: alef ends the run as fina, the next starts as init', () => {
    expect(shapes('بابب')).toEqual(['ب.init', 'ا.fina', 'ب.init', 'ب.fina']);
  });

  it('a word starting with dal: dal is isol, and the letter after it too when it ends the word', () => {
    expect(shapes('دب')).toEqual(['د.isol', 'ب.isol']);
    expect(shapes('دبب')).toEqual(['د.isol', 'ب.init', 'ب.fina']);
  });

  it('a mark keeps the binding of the letter before it', () => {
    const f = syntheticFont({ glyphs: [...forms('ب'), ...forms('ا'), '\u064e'] });
    // fatha after alef: still not binding, so the beh after it starts again
    expect(names(wordGlyphs(f, f.ltr, 'با\u064eب'))).toEqual([
      'ب.init',
      'ا.fina',
      '\u064e',
      'ب.isol',
    ]);
  });
});

describe('getNextGlyphShape', () => {
  it('gives isol for a word with no letter', () => {
    expect(getNextGlyphShape(['(', ')'], 0, 0, true)).toBe('isol');
  });
  it('follows FV:194-229 for a plain word', () => {
    const w = ['a', 'b', 'c'];
    expect(getNextGlyphShape(w, 0, 0, true)).toBe('init');
    expect(getNextGlyphShape(w, 1, 1, true)).toBe('medi');
    expect(getNextGlyphShape(w, 1, 1, false)).toBe('init');
    expect(getNextGlyphShape(w, 2, 2, true)).toBe('fina');
    expect(getNextGlyphShape(w, 2, 2, false)).toBe('isol');
    expect(getNextGlyphShape(['a'], 0, 0, true)).toBe('isol');
  });
});

describe('getNextGlyph', () => {
  it('returns the glyph, its length and the binding', () => {
    const f = syntheticFont({ glyphs: ['Th', 'T', '́'] });
    const r = getNextGlyph(f.ltr, Array.from('Th'), 0, true, '');
    expect(r.glyph!.name).toBe('Th');
    expect(r.length).toBe(2);
    expect(r.binding).toBe(true);
    // a combining mark keeps the previous binding
    expect(getNextGlyph(f.ltr, ['́'], 0, false, '').binding).toBe(false);
    const miss = getNextGlyph(f.ltr, ['x'], 0, true, '');
    expect(miss).toEqual({ glyph: null, length: 1, binding: true });
  });
});
