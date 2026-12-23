import { describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import { PIXELS_PER_MM as PPM } from '../../src/fill/types';
import { layoutText, type LayoutOptions, type TextLayout } from '../../src/lettering/layout';
import { bundledFont, syntheticFont, type SyntheticSpec } from './helpers';

// The Task 9 synthetic font: A (width 10, minX 2), V (width 10, minX 1), leading 100 px, word
// spacing 20 px, kerning 'A V' = 3, horizAdvXDefault null (advance = width + minX - minX = 10).
// Every bbox is [0, 0, 10, 10] in glyph px.
const AV: SyntheticSpec = {
  glyphs: ['A', 'V'],
  metrics: { A: { width: 10, minX: 2 }, V: { width: 10, minX: 1 } },
  meta: { kerning: { 'A V': 3 } },
};
const av = (extra: Partial<SyntheticSpec> = {}) =>
  syntheticFont({ ...AV, ...extra, meta: { ...AV.meta, ...extra.meta } });

/** [name, x, y] of every glyph in stitch order. */
const placed = (l: TextLayout) => l.glyphs.map((g) => [g.glyph.name, g.x, g.y]);
/** [name, x] per line, in reading order. */
const lineXs = (l: TextLayout) => l.lines.map((ln) => ln.glyphs.map((g) => [g.glyph.name, g.x]));
const lay = (text: string, opts?: LayoutOptions, extra?: Partial<SyntheticSpec>) =>
  layoutText(av(extra), text, opts);

describe('layoutText pen and advance (L§2.3)', () => {
  it('places the first glyph at the pen and kerns the next by its own minX', () => {
    // A at 0, advancing (width + minX) - minX = 10; V at 10 + (1 - 3) = 8.
    const l = lay('AV');
    expect(placed(l)).toEqual([
      ['A', 0, 0],
      ['V', 8, 0],
    ]);
    expect(l.glyphs.map((g) => [g.line, g.word, g.variant])).toEqual([
      [0, 0, 'ltr'],
      [0, 0, 'ltr'],
    ]);
    expect(l.lines).toHaveLength(1);
    expect(l.lines[0]!.bbox).toEqual([0, 0, 18, 10]);
    expect(l.lines[0]!.wordCount).toBe(1);
    expect(l.missing).toEqual([]);
  });

  it('counts every word of a line, empty words included (#46)', () => {
    const l = lay('A  V ');
    expect(l.lines.map((ln) => ln.wordCount)).toEqual([3]);
    expect(l.glyphs.map((g) => g.word)).toEqual([0, 2]);
  });

  it('looks kerning up as "<left> <right>", in that order', () => {
    // 'V A' is not in the table: A at 10 + (2 - 0) = 12.
    expect(placed(lay('VA'))).toEqual([
      ['V', 0, 0],
      ['A', 12, 0],
    ]);
  });

  it('adds word spacing after a word and never kerns across a space', () => {
    // A advances to 10, word spacing 20: V starts its word at 30, with no minX or kerning.
    const l = lay('A V');
    expect(placed(l)).toEqual([
      ['A', 0, 0],
      ['V', 30, 0],
    ]);
    expect(l.glyphs.map((g) => g.word)).toEqual([0, 1]);
  });

  it('starts each line at x 0, one leading lower', () => {
    const l = lay('A\nV');
    expect(placed(l)).toEqual([
      ['A', 0, 0],
      ['V', 0, 100],
    ]);
    expect(l.glyphs.map((g) => g.line)).toEqual([0, 1]);
    expect(l.lines.map((ln) => ln.bbox)).toEqual([
      [0, 0, 10, 10],
      [0, 100, 10, 110],
    ]);
  });

  it('adds letter spacing between glyphs of a word only', () => {
    expect(lay('AV', { letterSpacingMM: 1 }).glyphs[1]!.x).toBeCloseTo(8 + PPM, 12);
    expect(placed(lay('A V', { letterSpacingMM: 1 }))[1]).toEqual(['V', 30, 0]);
  });

  it('adds wordSpacingMM to the font word spacing', () => {
    expect(placed(lay('A V', { wordSpacingMM: 1 }))[1]).toEqual([
      'V',
      expect.closeTo(10 + 20 + PPM, 9),
      0,
    ]);
  });

  it('adds lineHeightMM to the leading', () => {
    expect(placed(lay('A\nV', { lineHeightMM: 2 }))[1]).toEqual([
      'V',
      0,
      expect.closeTo(100 + 2 * PPM, 9),
    ]);
  });

  it('with horizAdvXDefault 0 every advance is -minX', () => {
    // A advances 0 - 2 = -2; V at -2 + (1 - 3) = -4.
    expect(placed(lay('AV', {}, { meta: { horizAdvXDefault: 0 } }))[1]).toEqual(['V', -4, 0]);
  });

  it('uses horizAdvX per glyph name over the default', () => {
    // V advances 14 - 1 = 13; A at 13 + 2 = 15.
    expect(placed(lay('VA', {}, { meta: { horizAdvX: { V: 14 } } }))[1]).toEqual(['A', 15, 0]);
  });
});

describe('layoutText lines and words (L§2.2)', () => {
  it('advances over empty lines and drops them from lines', () => {
    const l = lay('A\n\nV');
    expect(placed(l)).toEqual([
      ['A', 0, 0],
      ['V', 0, 200],
    ]);
    expect(l.lines).toHaveLength(2);
    expect(l.glyphs.map((g) => g.line)).toEqual([0, 2]);
  });

  it('strips lines, splits on every space and counts empty lines (Review Focus 2)', () => {
    const font = syntheticFont({ glyphs: ['H', 'i', 'e', 'n', 'x'] });
    const l = layoutText(font, '  Hi  Hen \r\n\r\n x');
    // Line 0 is 'Hi  Hen': H 0, i 10, pen 20 + 20 = 40; the empty word adds 20 more: H at 60.
    // Line 1 is empty; line 2 'x' sits two leadings down.
    expect(placed(l)).toEqual([
      ['H', 0, 0],
      ['i', 10, 0],
      ['H', 60, 0],
      ['e', 70, 0],
      ['n', 80, 0],
      ['x', 0, 200],
    ]);
    expect(l.glyphs.map((g) => [g.line, g.word])).toEqual([
      [0, 0],
      [0, 0],
      [0, 2],
      [0, 2],
      [0, 2],
      [2, 0],
    ]);
    expect(l.lines).toHaveLength(2);
  });

  it('lays out nothing for empty or blank text', () => {
    for (const text of ['', '   ', '\n\n', ' \r\n ']) {
      expect(lay(text)).toEqual({ glyphs: [], lines: [], missing: [] });
    }
  });

  it('treats a lone \\r as a line break', () => {
    expect(placed(lay('A\rV'))).toEqual([
      ['A', 0, 0],
      ['V', 0, 100],
    ]);
  });

  it('treats an inner tab as a missing glyph, not a word break (ruling F13)', () => {
    // The font has no default glyph, so the tab is an advance-only slot, as upstream's None
    // (FO:415-418): A advances 10, the slot the font word spacing 20, and kerning ends (V at 30).
    const l = lay('A\tV');
    expect(placed(l)).toEqual([
      ['A', 0, 0],
      ['V', 30, 0],
    ]);
    expect(l.glyphs.map((g) => g.word)).toEqual([0, 0]);
    expect(l.missing).toEqual(['\t']);
    // Leading and trailing tabs are stripped with the line.
    expect(lay('\tA\t')).toMatchObject({ missing: [], glyphs: [{ x: 0 }] });
  });

  it('advances a space default glyph by the font word spacing only, ending kerning', () => {
    // The tab becomes an advance-only slot: 10 + 20 = 30, no kerning, no wordSpacingMM.
    const l = lay('A\tV', { wordSpacingMM: 5 }, { defaultGlyph: ' ' });
    expect(placed(l)).toEqual([
      ['A', 0, 0],
      ['V', 30, 0],
    ]);
    expect(l.glyphs.map((g) => g.word)).toEqual([0, 0]);
    expect(l.missing).toEqual(['\t']);
  });

  it("auberge_marif (no default glyph in the font): 'Hi\\tHen' measures like 'Hi Hen'", () => {
    const auberge = bundledFont('auberge_marif');
    expect(auberge.ltr.glyphs.has(auberge.meta.defaultGlyph)).toBe(false);
    const tab = layoutText(auberge, 'Hi\tHen');
    const space = layoutText(auberge, 'Hi Hen');
    expect(tab.lines[0]!.bbox).toEqual(space.lines[0]!.bbox);
    expect(tab.glyphs.map((g) => [g.glyph.name, g.x])).toEqual(
      space.glyphs.map((g) => [g.glyph.name, g.x]),
    );
    expect(tab.missing).toEqual(['\t']);
  });

  it('drops a line whose only character is an advance-only slot', () => {
    const l = lay('€\nA', {}, { defaultGlyph: ' ' });
    expect(l.lines).toHaveLength(1);
    expect(placed(l)).toEqual([['A', 0, 100]]);
    expect(l.missing).toEqual(['€']);
  });

  it('NFC-normalises the text before lookup', () => {
    // 'A' + U+030A COMBINING RING ABOVE composes to U+00C5; without NFC it would be 'A' plus a
    // missing mark.
    const font = syntheticFont({ glyphs: ['A', '\u00c5'] });
    const l = layoutText(font, 'A\u030a');
    expect(l.glyphs.map((g) => g.glyph.name)).toEqual(['\u00c5']);
    expect(l.missing).toEqual([]);
  });

  it('lists missing characters in text order across lines', () => {
    expect(lay('A€\nV£').missing).toEqual(['€', '£']);
  });
});

describe('layoutText alignment (L§2.4)', () => {
  it("'center' centres each line's bbox on 0", () => {
    // Line 0 'AV' spans 0..18 → shift -9; line 1 'A' spans 0..10 → shift -5.
    const l = lay('AV\nA', { align: 'center' });
    expect(lineXs(l)).toEqual([
      [
        ['A', -9],
        ['V', -1],
      ],
      [['A', -5]],
    ]);
    expect(l.lines.map((ln) => ln.bbox)).toEqual([
      [-9, 0, 9, 10],
      [-5, 100, 5, 110],
    ]);
  });

  it("'right' puts each line's right edge at 0", () => {
    const l = lay('AV\nA', { align: 'right' });
    expect(lineXs(l)).toEqual([
      [
        ['A', -18],
        ['V', -10],
      ],
      [['A', -10]],
    ]);
    expect(l.lines.map((ln) => ln.bbox[2])).toEqual([0, 0]);
  });

  it('aligns on glyph bboxes, not on the pen', () => {
    // horizAdvX V = 14 moves the pen to 21, but the line's bbox is still 0..18.
    const l = lay('AV', { align: 'center' }, { meta: { horizAdvX: { V: 14 } } });
    expect(lineXs(l)).toEqual([
      [
        ['A', -9],
        ['V', -1],
      ],
    ]);
  });

  it('aligns on glyph bboxes, not on glyph widths', () => {
    // V's bbox is 6 wide though its width is 10: line 'AV' spans 0..14, so right moves it -14.
    const narrowV: Partial<SyntheticSpec> = {
      metrics: { ...AV.metrics, V: { width: 10, minX: 1, bbox: [0, 0, 6, 10] } },
    };
    const l = lay('AV', { align: 'right' }, narrowV);
    expect(lineXs(l)).toEqual([
      [
        ['A', -14],
        ['V', -6],
      ],
    ]);
    expect(l.lines[0]!.bbox).toEqual([-14, 0, 0, 10]);
  });

  it("upstream quirk: 'center' moves by half the bbox width, wherever the bbox starts", () => {
    // A leading advance-only slot puts A at 20 (bbox 20..30, width 10). Upstream translates by
    // -width / 2 = -5, so A lands at 15 and the bbox at 15..25, not centred on 0.
    const l = lay('€A', { align: 'center' }, { defaultGlyph: ' ' });
    expect(lineXs(l)).toEqual([[['A', 15]]]);
    expect(l.lines[0]!.bbox).toEqual([15, 0, 25, 10]);
  });

  it("'left' is the default", () => {
    expect(placed(lay('AV', { align: 'left' }))).toEqual(placed(lay('AV')));
  });

  it("'block' spreads multi-word lines to the widest line", () => {
    // Hand-computed (L§2.4, FO:316-341), synthetic font above:
    //   Line 0 'A A': A at 0, pen 10 + 20 = 30, A at 30; bbox 0..40, width 40, two words.
    //   Line 1 'AVAVAV': A 0 (pen 10), V 10 + 1 - 3 = 8 (pen 18), A 18 + 2 = 20 (pen 30),
    //   V 30 - 2 = 28 (pen 38), A 40 (pen 50), V 48; bbox 0..58, width 58, one word.
    //   max width 58. Line 0: (58 - 40) / (2 - 1) = 18 per gap, so word 1 moves to 30 + 18 = 48.
    //   Line 1 has one word: unchanged. Both lines end up 58 wide.
    const l = lay('A A\nAVAVAV', { align: 'block' });
    expect(lineXs(l)).toEqual([
      [
        ['A', 0],
        ['A', 48],
      ],
      [
        ['A', 0],
        ['V', 8],
        ['A', 20],
        ['V', 28],
        ['A', 40],
        ['V', 48],
      ],
    ]);
    expect(l.lines.map((ln) => [ln.bbox[0], ln.bbox[2]])).toEqual([
      [0, 58],
      [0, 58],
    ]);
  });

  it("upstream quirk: 'block' counts empty words as gaps", () => {
    // Line 0 'A  A A' is four words, one empty: A 0 (pen 10), + 20 = 30, the empty word + 20 = 50,
    // A at 50 (pen 60), + 20 = 80, A at 80; bbox 0..90, width 90.
    // Line 1 is 'AV' seven times: A at 0, 20, ..., 120, V at 8, ..., 128; bbox 0..138.
    // (138 - 90) / (4 - 1) = 16 per gap: word 2 moves 32 (to 82), word 3 moves 48 (to 128).
    // Skipping the empty word would give 2 gaps of 24, putting the middle A at 74.
    const l = lay('A  A A\n' + 'AV'.repeat(7), { align: 'block' });
    expect(lineXs(l)[0]).toEqual([
      ['A', 0],
      ['A', 82],
      ['A', 128],
    ]);
    expect(l.lines[0]!.bbox[2]).toBe(138);
  });

  it("'block-letters' spreads a one-word line over its glyphs; 'block' does not", () => {
    // Line 0 'AVA': A 0, V 8 (pen 18), A 18 + 2 = 20; width 30. Line 1 'A A': width 40.
    // block-letters: (40 - 30) / (3 - 1) = 5 per gap: A 0, V 8 + 5 = 13, A 20 + 10 = 30.
    expect(lineXs(lay('AVA\nA A', { align: 'block-letters' }))[0]).toEqual([
      ['A', 0],
      ['V', 13],
      ['A', 30],
    ]);
    expect(lineXs(lay('AVA\nA A', { align: 'block' }))[0]).toEqual([
      ['A', 0],
      ['V', 8],
      ['A', 20],
    ]);
    // A multi-word line spreads over words in both modes, its words kept whole. Line 0 'AV A':
    // A 0, V 8 (pen 18), + 20 = 38, A at 38; width 48. Line 1 'AVAVAV' is 58: word 1 moves 10.
    for (const align of ['block', 'block-letters'] as const) {
      expect(lineXs(lay('AV A\nAVAVAV', { align }))[0]).toEqual([
        ['A', 0],
        ['V', 8],
        ['A', 48],
      ]);
    }
  });
});

describe('layoutText back and forth (L§2.2 step 6)', () => {
  it('lays odd lines of a reversible font out from rtl, stitched backwards', () => {
    const font = bundledFont('caffeine_KOR');
    expect(font.meta.reversible).toBe(true);
    const l = layoutText(font, 'AB\nCD', { backAndForth: true });
    const ltr = (n: string) => font.ltr.glyphs.get(n)!;
    const rtl = (n: string) => font.rtl.glyphs.get(n)!;

    expect(l.glyphs.map((g) => [g.glyph.name, g.variant, g.line])).toEqual([
      ['A', 'ltr', 0],
      ['B', 'ltr', 0],
      ['D', 'rtl', 1],
      ['C', 'rtl', 1],
    ]);
    expect(l.glyphs[2]!.glyph).toBe(rtl('D'));
    expect(l.glyphs[3]!.glyph).toBe(rtl('C'));
    // Positions as a forward layout of the rtl glyphs (horizAdvX C = 46, no kerning).
    const [C, D] = [rtl('C'), rtl('D')];
    expect(font.meta.horizAdvX['C']).toBe(46);
    expect(font.meta.kerning['C D']).toBeUndefined();
    expect(l.glyphs[3]!.x).toBe(0);
    expect(l.glyphs[2]!.x).toBeCloseTo(46 - C.minX + D.minX, 12);
    expect(l.glyphs[2]!.y).toBe(font.meta.leadingPx);
    // lines[] is in reading order.
    expect(l.lines[1]!.glyphs.map((g) => g.glyph.name)).toEqual(['C', 'D']);
    expect(l.lines[1]!.bbox[0]).toBe(0);
    expect(l.lines[0]!.glyphs.map((g) => g.glyph)).toEqual([ltr('A'), ltr('B')]);
    // The same PlacedGlyph objects in both orders.
    expect(l.lines[1]!.glyphs[0]).toBe(l.glyphs[3]);
    expect(l.lines[1]!.glyphs[1]).toBe(l.glyphs[2]);
  });

  it('reverses stitch order on odd lines of a reversible font with no rtl variant', () => {
    // FO:372-373: the rtl lookup falls back to ltr; FO:293-294 still reverses the odd line.
    const font = av({ meta: { reversible: true } });
    expect(font.rtl).toBe(font.ltr);
    const l = layoutText(font, 'AV\nA V\nAV', { backAndForth: true });
    expect(l.glyphs.map((g) => [g.glyph.name, g.variant, g.line, g.word, g.x])).toEqual([
      ['A', 'ltr', 0, 0, 0],
      ['V', 'ltr', 0, 0, 8],
      ['V', 'ltr', 1, 1, 30],
      ['A', 'ltr', 1, 0, 0],
      ['A', 'ltr', 2, 0, 0],
      ['V', 'ltr', 2, 0, 8],
    ]);
  });

  it('keeps ltr and forward order without backAndForth', () => {
    const font = bundledFont('caffeine_KOR');
    const l = layoutText(font, 'AB\nCD');
    expect(l.glyphs.map((g) => [g.glyph.name, g.variant])).toEqual([
      ['A', 'ltr'],
      ['B', 'ltr'],
      ['C', 'ltr'],
      ['D', 'ltr'],
    ]);
  });

  it('keeps ltr and forward order for a font that is not reversible', () => {
    const font = bundledFont('tt_masters');
    expect(font.meta.reversible).toBe(false);
    const l = layoutText(font, 'AB\nCD', { backAndForth: true });
    expect(l.glyphs.map((g) => [g.glyph.name, g.variant])).toEqual([
      ['A', 'ltr'],
      ['B', 'ltr'],
      ['C', 'ltr'],
      ['D', 'ltr'],
    ]);
    expect(l.glyphs[3]!.glyph).toBe(font.ltr.glyphs.get('D'));
  });

  it("deviation: 'block' on a reversed line spreads in reading order", () => {
    const font = av({ rtl: ['A', 'V'], meta: { reversible: true } });
    // Line 1 'A A' (rtl, reversed) is 40 wide; line 0 'AVAVAV' is 58: the second word moves 18.
    const l = layoutText(font, 'AVAVAV\nA A', { backAndForth: true, align: 'block' });
    expect(lineXs(l)[1]).toEqual([
      ['A', 0],
      ['A', 48],
    ]);
    // Stitch order: the reading-last word first.
    expect(l.glyphs.slice(6).map((g) => [g.word, g.x, g.variant])).toEqual([
      [1, 48, 'rtl'],
      [0, 0, 'rtl'],
    ]);
  });

  it("deviation: 'block-letters' on a reversed one-word line spreads in reading order", () => {
    const font = av({ rtl: ['A', 'V'], meta: { reversible: true } });
    // Line 1 'AVA' (rtl, reversed) is 30 wide; line 0 'A A' is 40: 5 per gap, as on a forward line.
    const l = layoutText(font, 'A A\nAVA', { backAndForth: true, align: 'block-letters' });
    expect(lineXs(l)[1]).toEqual([
      ['A', 0],
      ['V', 13],
      ['A', 30],
    ]);
    expect(l.glyphs.slice(2).map((g) => [g.glyph.name, g.x])).toEqual([
      ['A', 30],
      ['V', 13],
      ['A', 0],
    ]);
  });
});

describe('layoutText options', () => {
  it('rejects non-finite spacing and unknown alignments', () => {
    const font = av();
    for (const opts of [
      { letterSpacingMM: NaN },
      { wordSpacingMM: Infinity },
      { lineHeightMM: -Infinity },
      { align: 'justify' as never },
    ]) {
      expect(() => layoutText(font, 'AV', opts)).toThrow(InvalidPlanError);
    }
  });

  it('accepts negative spacing', () => {
    expect(lay('AV', { letterSpacingMM: -1 }).glyphs[1]!.x).toBeCloseTo(8 - PPM, 12);
  });
});

describe('layoutText on very long text (nothing hangs)', () => {
  it('lays out a 200,000-character word in linear time, with no RangeError', () => {
    // Half the word is missing, so `missing` and the advance-only slots are 100,000 long too.
    const n = 100_000;
    const t0 = performance.now();
    const l = lay('A'.repeat(n) + '€'.repeat(n));
    expect(performance.now() - t0).toBeLessThan(3000);
    expect(l.glyphs).toHaveLength(n);
    expect(l.missing).toHaveLength(n);
    // A advances 10 and the next A kerns by its minX 2: 12 apart
    expect(l.glyphs[n - 1]!.x).toBe((n - 1) * 12);
  });

  it('lays out 200,000 lines, with no RangeError', () => {
    const n = 200_000;
    const l = lay('A\n'.repeat(n), { align: 'center' });
    expect(l.lines).toHaveLength(n);
    expect(l.glyphs).toHaveLength(n);
    expect(l.glyphs[n - 1]!.y).toBe((n - 1) * 100);
  });
});
