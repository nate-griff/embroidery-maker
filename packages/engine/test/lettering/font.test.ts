import { describe, expect, it } from 'vitest';
import { InvalidFontError, InvalidPathError } from '../../src/errors';
import { loadFont } from '../../src/lettering/font';
import { isLetter, isMark, splitLinesPy, stripPy } from '../../src/lettering/pyText';
import { bundledFiles, bundledFont, syntheticFiles, syntheticFont } from './helpers';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function files(id = 'caffeine_KOR'): { meta: Json; glyphs: Json } {
  return structuredClone(bundledFiles(id)) as { meta: Json; glyphs: Json };
}

describe('loadFont', () => {
  it('loads a reversible font with separate rtl glyphs', () => {
    const raw = bundledFiles('caffeine_KOR') as { glyphs: Json };
    const font = bundledFont('caffeine_KOR');
    expect(font.meta.reversible).toBe(true);
    expect(font.rtl).not.toBe(font.ltr);
    expect(font.ltr.order).toEqual(raw.glyphs.variants.ltr.map((g: Json) => g.name));
    expect(font.ltr.order).toContain('0');
    const h = font.ltr.glyphs.get('H')!;
    expect(h.elements.length).toBeGreaterThan(0);
    expect(h.subpaths.length).toBe(h.elements.length);
    expect(h.subpaths[0]!.length).toBeGreaterThan(0);
  });

  it('uses ltr for rtl when the font has no rtl variant', () => {
    const font = bundledFont('tt_masters');
    expect(font.rtl).toBe(font.ltr);
    expect(font.meta.letterCase).toBe('upper');
  });

  it('accepts a missing default glyph and glyphs with no elements', () => {
    const font = syntheticFont({ glyphs: ['a', '�'], empty: ['�'], defaultGlyph: 'zz' });
    expect(font.ltr.glyphs.get('�')!.elements).toEqual([]);
    for (const id of ['circular_3letters_monogram', 'invercelia']) {
      expect(bundledFont(id).ltr.glyphs.get('�')!.elements).toHaveLength(0);
    }
  });

  it('rejects malformed bundles with InvalidFontError', () => {
    const cases: [string, (f: { meta: Json; glyphs: Json }) => void][] = [
      ['font.json bundleVersion', (f) => (f.meta.bundleVersion = 2)],
      ['glyphs.json bundleVersion', (f) => (f.glyphs.bundleVersion = 2)],
      ['fontId mismatch', (f) => (f.glyphs.fontId = 'other')],
      ['missing meta field', (f) => delete f.meta.sizeMM],
      ['mistyped meta field', (f) => (f.meta.reversible = 'yes')],
      ['bad letterCase', (f) => (f.meta.letterCase = 'title')],
      ['non-finite kerning', (f) => (f.meta.kerning = { 'a b': Number.NaN })],
      ['NaN width', (f) => (f.glyphs.variants.ltr[0].width = Number.NaN)],
      ['Infinity bbox', (f) => (f.glyphs.variants.ltr[0].bbox[2] = Infinity)],
      ['short bbox', (f) => (f.glyphs.variants.ltr[0].bbox = [0, 0, 1])],
      ['unknown kind', (f) => (f.glyphs.variants.ltr[0].elements[0].kind = 'ripple')],
      ['bad colour', (f) => (f.glyphs.variants.ltr[0].elements[0].color = 'red')],
      ['short colour', (f) => (f.glyphs.variants.ltr[0].elements[0].color = '#fff')],
      ['non-string attr', (f) => (f.glyphs.variants.ltr[0].elements[0].attrs = { a: 1 })],
      ['trimAfter false', (f) => (f.glyphs.variants.ltr[0].elements[0].trimAfter = false)],
      ['missing ltr', (f) => delete f.glyphs.variants.ltr],
      [
        'duplicate names',
        (f) => f.glyphs.variants.ltr.push(structuredClone(f.glyphs.variants.ltr[0])),
      ],
    ];
    for (const [label, mutate] of cases) {
      const f = files();
      mutate(f);
      expect(() => loadFont(f.meta, f.glyphs), label).toThrow(InvalidFontError);
    }
  });

  it('rejects bad path data and keeps the path error as cause', () => {
    const f = files();
    f.glyphs.variants.ltr[0].elements[0].d = 'M 0 0 L x';
    let error: unknown;
    try {
      loadFont(f.meta, f.glyphs);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(InvalidFontError);
    expect((error as Error).cause).toBeInstanceOf(InvalidPathError);
  });

  it('rejects null and non-object input', () => {
    expect(() => loadFont(null, null)).toThrow(InvalidFontError);
    const { meta } = syntheticFiles({ glyphs: [] });
    expect(() => loadFont(meta, [])).toThrow(InvalidFontError);
  });

  it('rejects a satin point that is not a finite pair', () => {
    const f = files();
    f.glyphs.variants.ltr[0].elements[0] = {
      kind: 'satin',
      d: 'M 0 0 L 1 1',
      color: '#000000',
      attrs: {},
      startingPoint: [0, Number.NaN],
    };
    expect(() => loadFont(f.meta, f.glyphs)).toThrow(InvalidFontError);
  });
});

describe('pyText', () => {
  it('splitLinesPy follows str.splitlines', () => {
    expect(splitLinesPy('a\r\nb\n')).toEqual(['a', 'b']);
    expect(splitLinesPy('a\n\nb')).toEqual(['a', '', 'b']);
    expect(splitLinesPy('a b')).toEqual(['a b']);
    expect(splitLinesPy('')).toEqual([]);
    expect(splitLinesPy('a\rb')).toEqual(['a', 'b']);
    expect(splitLinesPy('a\u2028b\x85c')).toEqual(['a', 'b', 'c']);
    expect(splitLinesPy('\n')).toEqual(['']);
  });

  it('stripPy follows str.strip()', () => {
    expect(stripPy(' a\u3000')).toBe('a');
    expect(stripPy('\u00a0\ta b\u2003')).toBe('a b');
    expect(stripPy('\ufeffa')).toBe('\ufeffa');
    expect(stripPy('  ')).toBe('');
  });

  // #46: the whole separator sets, as Python 3 gives them (a scan of every code point with
  // str.splitlines and str.isspace / str.strip).
  const PY_LINE_BREAKS = [0xa, 0xb, 0xc, 0xd, 0x1c, 0x1d, 0x1e, 0x85, 0x2028, 0x2029];
  const PY_WHITESPACE = [
    0x9, 0xa, 0xb, 0xc, 0xd, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2001,
    0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f,
    0x205f, 0x3000,
  ];

  it('splitLinesPy breaks on exactly the characters str.splitlines does (#46)', () => {
    const breaks: number[] = [];
    for (let cp = 0; cp <= 0xffff; cp++) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue;
      if (splitLinesPy(`a${String.fromCodePoint(cp)}b`).length === 2) breaks.push(cp);
    }
    expect(breaks).toEqual(PY_LINE_BREAKS);
  });

  it('stripPy strips exactly the characters str.strip() does (#46)', () => {
    const spaces: number[] = [];
    for (let cp = 0; cp <= 0xffff; cp++) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue;
      if (stripPy(`${String.fromCodePoint(cp)}a`) === 'a') spaces.push(cp);
    }
    expect(spaces).toEqual(PY_WHITESPACE);
  });

  it('classifies letters and marks', () => {
    expect(isLetter('a')).toBe(true);
    expect(isLetter('ب')).toBe(true);
    expect(isLetter('1')).toBe(false);
    expect(isMark('́')).toBe(true);
    expect(isMark('a')).toBe(false);
  });
});
