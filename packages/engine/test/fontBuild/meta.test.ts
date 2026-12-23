import { describe, expect, it } from 'vitest';
import { CURATED, DEFAULT_FONT_ID, TEST_FONTS } from '../../scripts/fonts/curated';
import { readFontJson, pruneKerning } from '../../scripts/fonts/meta';
import {
  applyAuthorBugOverrides,
  applyAuthorBugOverridesToDump,
  AUTHOR_BUG_OVERRIDES,
  type DumpGlyphLike,
} from '../../scripts/fonts/overrides';
import type { BundleGlyph } from '../../src/lettering/bundle';

describe('readFontJson', () => {
  it('strips a BOM and applies the upstream defaults (FO:160-202)', () => {
    const f = readFontJson('﻿{}');
    expect(f.leading).toBe(100);
    expect(f.horiz_adv_x_space).toBe(20);
    expect(f.default_glyph).toBe('�');
    expect(f.min_scale).toBe(1);
    expect(f.max_scale).toBe(1);
    expect(f.reversible).toBe(true);
    expect(f.auto_satin).toBe(true);
    expect(f.horiz_adv_x_default).toBeNull();
    expect(f.font_license).toBe('SIL Open Font License v1.1');
  });

  it('normalises keywords to a list: array kept, missing key and empty string give []', () => {
    expect(readFontJson('{"keywords":["sans_serif","satin","latin"]}').keywords).toEqual([
      'sans_serif',
      'satin',
      'latin',
    ]);
    expect(readFontJson('{}').keywords).toEqual([]);
    expect(readFontJson('{"keywords":""}').keywords).toEqual([]);
  });

  it('splits a string of keywords on commas, trimmed, empties dropped (#45)', () => {
    expect(readFontJson('{"keywords":" script, satin ,,latin"}').keywords).toEqual([
      'script',
      'satin',
      'latin',
    ]);
  });

  it('throws, naming the key, for a value of the wrong JSON type (#45)', () => {
    expect(() => readFontJson('{"leading":"64"}')).toThrow(/leading must be number, not string/);
    expect(() => readFontJson('{"glyphs":{}}')).toThrow(/glyphs must be array, not object/);
    expect(() => readFontJson('{"kerning_pairs":[]}')).toThrow(/kerning_pairs must be object/);
    expect(() => readFontJson('{"reversible":"false"}')).toThrow(/reversible must be boolean/);
    expect(() => readFontJson('{"combine_at_sort_indices":["x"]}')).toThrow(/must hold ints/);
    expect(readFontJson('{"horiz_adv_x_default":12}').horiz_adv_x_default).toBe(12);
    expect(readFontJson('{"horiz_adv_x_default":null}').horiz_adv_x_default).toBeNull();
  });

  it('keeps given values and coerces combine_at_sort_indices to int', () => {
    const f = readFontJson('{"leading":64,"combine_at_sort_indices":["0"],"reversible":false}');
    expect(f.leading).toBe(64);
    expect(f.combine_at_sort_indices).toEqual([0]);
    expect(f.reversible).toBe(false);
  });
});

describe('pruneKerning', () => {
  it('prefers the spaced key, falls back to the legacy key and drops zero and unreachable pairs', () => {
    expect(
      pruneKerning({ 'A V': -5, AV: -9, 'V A': 0, 'Th e': 2, XY: 3 }, ['A', 'V', 'Th', 'e']),
    ).toEqual({ 'A V': -5, 'Th e': 2 });
    expect(pruneKerning({ AV: -9 }, ['A', 'V'])).toEqual({ 'A V': -9 });
  });

  it('reads only own keys, never Object.prototype (#45)', () => {
    expect(pruneKerning({}, ['to', 'String', 'constructor'])).toEqual({});
  });

  it('lets an explicit zero hide the legacy key (Python dict.get)', () => {
    expect(pruneKerning({ 'A V': 0, AV: -9 }, ['A', 'V'])).toEqual({});
  });
});

describe('CURATED', () => {
  it('has 39 unique ids, the default and no auto-satin fonts', () => {
    const ids = CURATED.map((c) => c.id);
    expect(new Set(ids).size).toBe(39);
    expect(ids).toHaveLength(39);
    expect(ids).toContain(DEFAULT_FONT_ID);
    expect(ids).not.toContain('medium_font');
    expect(ids).not.toContain('small_font');
    expect(CURATED.find((c) => c.id === 'decadent_flowers_monogram')?.group).toBe('monogram');
    expect(TEST_FONTS.map((t) => t.id)).toEqual(['apesplit', 'chicken_scratch']);
  });
});

function glyph(name: string): BundleGlyph {
  return {
    name,
    width: 10,
    minX: 0,
    baseline: 0,
    bbox: [0, 0, 1, 1],
    elements: [
      {
        kind: 'satin',
        d: 'M0 0L1 1',
        color: '#000000',
        attrs: { 'inkstitch:stop_after': 'true', 'inkstitch:satin_column': 'true' },
        stopAfter: true,
      },
    ],
  };
}

describe('AUTHOR_BUG_OVERRIDES', () => {
  it('names milli_marif_bold glyph 2', () => {
    expect(AUTHOR_BUG_OVERRIDES).toHaveLength(1);
    expect(AUTHOR_BUG_OVERRIDES[0]).toMatchObject({ font: 'milli_marif_bold', glyph: '2' });
  });

  it('strips the attribute and the flag from glyph 2 only', () => {
    const glyphs = [glyph('1'), glyph('2')];
    applyAuthorBugOverrides('milli_marif_bold', 'ltr', glyphs);
    expect(glyphs[1]!.elements[0]!.stopAfter).toBeUndefined();
    expect(glyphs[1]!.elements[0]!.attrs['inkstitch:stop_after']).toBeUndefined();
    expect(glyphs[1]!.elements[0]!.attrs['inkstitch:satin_column']).toBe('true');
    expect(glyphs[0]!.elements[0]!.stopAfter).toBe(true);
  });

  it('throws when glyph 2 is missing, and ignores other fonts and variants', () => {
    expect(() => applyAuthorBugOverrides('milli_marif_bold', 'ltr', [glyph('1')])).toThrow(
      /milli_marif_bold.*glyph "2"/,
    );
    const g = [glyph('1')];
    expect(applyAuthorBugOverrides('caffeine_KOR', 'ltr', g)).toBe(g);
    expect(applyAuthorBugOverrides('milli_marif_bold', 'rtl', g)).toBe(g);
  });

  it('strips the attribute and stop command from dump-shaped glyphs', () => {
    const dump: DumpGlyphLike[] = [
      {
        name: '2',
        elements: [
          {
            attributes: { 'inkstitch:stop_after': 'true', 'inkstitch:x': '1' },
            commands: [{ command: 'stop' }, { command: 'trim' }],
          },
        ],
      },
    ];
    applyAuthorBugOverridesToDump('milli_marif_bold', 'ltr', dump);
    expect(dump[0]!.elements[0]!.attributes).toEqual({ 'inkstitch:x': '1' });
    expect(dump[0]!.elements[0]!.commands).toEqual([{ command: 'trim' }]);
    expect(() => applyAuthorBugOverridesToDump('milli_marif_bold', 'ltr', [])).toThrow();
  });
});
