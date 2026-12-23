// Ported from Ink/Stitch v3.3.0 lib/lettering/font.py (GPL-3)
// Lettering layout: `Font.render_text` (FO:265-341), `_render_line` (FO:375-427) and the pen of
// `_render_glyph` (FO:459-502), as L§2.2-2.4 describe. Positions are glyph px, y down; spacing
// options are mm, converted with PIXELS_PER_MM as upstream does (FO:300, 426, 487).

import { InvalidPlanError } from '../errors';
import { PIXELS_PER_MM } from '../fill/types';
import type { BundleVariant } from './bundle';
import type { LoadedFont, LoadedGlyph, LoadedVariant } from './font';
import { wordGlyphs } from './glyphLookup';
import { splitLinesPy, stripPy } from './pyText';

/** Upstream `text_align` 0..4 (FO:316-341). */
export type TextAlign = 'left' | 'center' | 'right' | 'block' | 'block-letters';

export interface LayoutOptions {
  /** Odd lines use the reversed variant and stitch backwards, if the font is reversible. Default false. */
  backAndForth?: boolean;
  /** Default 'left'. */
  align?: TextAlign;
  /** Added between the glyphs of a word (mm). Default 0. */
  letterSpacingMM?: number;
  /** Added to the font's word spacing after every word (mm). Default 0. */
  wordSpacingMM?: number;
  /** Added to the font's leading after every line, empty lines included (mm). Default 0. */
  lineHeightMM?: number;
}

/**
 * One glyph of the text. The same object appears in `TextLayout.glyphs` (stitch order) and in its
 * line's `TextLine.glyphs` (reading order).
 */
export interface PlacedGlyph {
  glyph: LoadedGlyph;
  /** The variant the glyph came from: `rtl` on odd back-and-forth lines (`ltr` if the font has none). */
  variant: BundleVariant;
  /** The text line, counted after `splitlines()` with empty lines included (upstream's line_number). */
  line: number;
  /** The word in that line, split on every U+0020, empty words included. */
  word: number;
  /** Where the glyph's origin goes, px, y down, after alignment. */
  x: number;
  y: number;
}

export interface TextLine {
  /** Reading order (left to right), even on a line stitched backwards. Task 10 relies on it. */
  glyphs: PlacedGlyph[];
  /** The union of the glyphs' bboxes, px, after alignment: [minX, minY, maxX, maxY]. */
  bbox: [number, number, number, number];
  /**
   * The line's words split on U+0020, empty words included, so `glyphs[n].word` is below it
   * (text along a path keeps an empty word as a gap; #46).
   */
  wordCount: number;
}

export interface TextLayout {
  /**
   * Stitch order: lines top to bottom, each in reading order except a back-and-forth odd line,
   * whose words and glyphs are reversed (FO:293-297).
   */
  glyphs: PlacedGlyph[];
  /** The lines that have a glyph, top to bottom; lines with none are dropped (FO:305-314). */
  lines: TextLine[];
  /**
   * Every character with no glyph of its own, in text order, repeats included (renderText's
   * `missing-glyphs` warning lists each once).
   */
  missing: string[];
}

/** Every TextAlign, as a record so adding a value to the type without listing it fails to build. */
const ALIGNS: Record<TextAlign, true> = {
  left: true,
  center: true,
  right: true,
  block: true,
  'block-letters': true,
};

/** `dict.get(key)` without reaching Object.prototype (a glyph may be named `constructor`). */
const own = (rec: Record<string, number>, key: string): number | undefined =>
  Object.hasOwn(rec, key) ? rec[key] : undefined;

function finite(value: number | undefined, name: string): number {
  const v = value ?? 0;
  if (!Number.isFinite(v)) throw new InvalidPlanError(`${name} must be finite, got ${v}`);
  return v;
}

/** The spacing of every line, and where layoutLine adds each missing character. */
interface LineSpacing {
  letterSpacing: number;
  wordSpacing: number;
  missing: string[];
}

/** FO:375-427 for an ltr font: per word (empty words included), its glyphs at pen positions. */
function layoutLine(
  font: LoadedFont,
  variant: LoadedVariant,
  line: string,
  at: { line: number; y: number },
  { letterSpacing, wordSpacing, missing }: LineSpacing,
): PlacedGlyph[][] {
  const { line: lineNumber, y } = at;
  const { kerning, horizAdvX, horizAdvXDefault, wordSpacingPx } = font.meta;
  const words: PlacedGlyph[][] = [];
  let x = 0;
  line.split(' ').forEach((word, w) => {
    const r = wordGlyphs(font, variant, word);
    // A loop, not push(...): a spread of a very long word's list overflows the call stack.
    for (const ch of r.missing) missing.push(ch);
    const placed: PlacedGlyph[] = [];
    let last: string | null = null;
    for (const glyph of r.glyphs) {
      if (glyph === null) {
        // upstream quirk: an advance-only slot (a missing character whose default glyph is the
        // space or absent) adds the font's word spacing but not wordSpacingMM, and ends kerning
        // (FO:415-418).
        x += wordSpacingPx;
        last = null;
        continue;
      }
      if (last !== null) {
        // FO:481-487. The builder folds upstream's legacy `last + char` key into
        // `"<last> <char>"` (pruneKerning, scripts/fonts/meta.ts), so one lookup suffices.
        const k = own(kerning, `${last} ${glyph.name}`) ?? 0;
        x += glyph.minX - k + letterSpacing * PIXELS_PER_MM;
      }
      placed.push({ glyph, variant: variant.name, line: lineNumber, word: w, x, y });
      // FO:497-502
      const advDefault = horizAdvXDefault ?? glyph.width + glyph.minX;
      x += (own(horizAdvX, glyph.name) ?? advDefault) - glyph.minX;
      last = glyph.name;
    }
    words.push(placed);
    // FO:426: after every word, the last one included.
    x += wordSpacingPx + wordSpacing * PIXELS_PER_MM;
  });
  return words;
}

function bboxOf(glyphs: PlacedGlyph[]): [number, number, number, number] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { glyph, x, y } of glyphs) {
    x0 = Math.min(x0, x + glyph.bbox[0]);
    y0 = Math.min(y0, y + glyph.bbox[1]);
    x1 = Math.max(x1, x + glyph.bbox[2]);
    y1 = Math.max(y1, y + glyph.bbox[3]);
  }
  return [x0, y0, x1, y1];
}

/**
 * Lays a text out in glyph px (L§2.2-2.4): NFC, Python `splitlines()` and `strip()`, words split
 * on U+0020, the font's kerning and advances, `leadingPx` per line (empty lines included), then
 * alignment on the glyphs' bboxes. Throws InvalidPlanError for a non-finite spacing or an unknown
 * alignment.
 */
export function layoutText(font: LoadedFont, text: string, opts: LayoutOptions = {}): TextLayout {
  const align = opts.align ?? 'left';
  if (!Object.hasOwn(ALIGNS, align))
    throw new InvalidPlanError(`unknown text alignment ${String(align)}`);
  const letterSpacing = finite(opts.letterSpacingMM, 'letterSpacingMM');
  const wordSpacing = finite(opts.wordSpacingMM, 'wordSpacingMM');
  const lineHeight = finite(opts.lineHeightMM, 'lineHeightMM');

  // FO:278-281. Bundled fonts are ltr with an ltr default variant, so only odd back-and-forth
  // lines reverse (FO:293-294).
  const backAndForth = (opts.backAndForth ?? false) && font.meta.reversible;
  const glyphSets = [font.ltr, backAndForth ? font.rtl : font.ltr];

  const missing: string[] = [];
  const spacing: LineSpacing = { letterSpacing, wordSpacing, missing };
  const lines: { words: PlacedGlyph[][]; reversed: boolean }[] = [];
  let y = 0;
  // FO:273, 285-300
  splitLinesPy(text.normalize('NFC')).forEach((raw, i) => {
    const words = layoutLine(font, glyphSets[i % 2]!, stripPy(raw), { line: i, y }, spacing);
    y += font.meta.leadingPx + lineHeight * PIXELS_PER_MM;
    // FO:305-314: a line with no glyph has no bbox and is dropped; its leading stays.
    if (words.some((w) => w.length > 0)) {
      lines.push({ words, reversed: backAndForth && i % 2 === 1 });
    }
  });

  // FO:316-341
  const widths = lines.map((l) => {
    const [x0, , x1] = bboxOf(l.words.flat());
    return x1 - x0;
  });
  let maxWidth = 0;
  for (const w of widths) maxWidth = Math.max(maxWidth, w);
  lines.forEach((l, n) => {
    const width = widths[n]!;
    const glyphs = l.words.flat();
    // upstream quirk: center and right translate by the bbox width alone, so a line whose bbox
    // does not start at x 0 (a first glyph whose bbox does not start at its origin, or a leading
    // advance-only slot) is off by that much.
    if (align === 'center') {
      for (const g of glyphs) g.x += -width / 2;
    } else if (align === 'right') {
      for (const g of glyphs) g.x += -width;
    } else if (align === 'block' || align === 'block-letters') {
      // A multi-word line spreads its words, and with 'block-letters' a one-word line its
      // glyphs, to the widest line's width. upstream quirk: empty words (runs of spaces) count
      // as gaps. Deviation: on a reversed line upstream spreads in stitch (document) order,
      // moving the reading-first word most; we spread in reading order, as on other lines.
      const units =
        align === 'block-letters' && l.words.length === 1 ? glyphs.map((g) => [g]) : l.words;
      if (units.length < 2) return;
      const perGap = (maxWidth - width) / (units.length - 1);
      units.forEach((unit, i) => {
        for (const g of unit) g.x += perGap * i;
      });
    }
  });

  const out: TextLayout = { glyphs: [], lines: [], missing };
  for (const l of lines) {
    const reading = l.words.flat();
    out.lines.push({ glyphs: reading, bbox: bboxOf(reading), wordCount: l.words.length });
    // FO:293-297: a reversed line reverses its words and each word's glyphs, which reverses
    // stitch order only; positions stay.
    if (l.reversed) for (let n = reading.length - 1; n >= 0; n--) out.glyphs.push(reading[n]!);
    else for (const g of reading) out.glyphs.push(g);
  }
  return out;
}
