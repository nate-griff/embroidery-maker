import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildFont } from '../../scripts/fonts/buildFont';
import { FontBuildError } from '../../scripts/fonts/classify';

// Temporary, uncompressed font folders shaped like /opt/inkstitch/fonts/src/<id>. Expected
// values follow Ink/Stitch v3.3.0 (lib/lettering/font.py, font_variant.py). No Python, no xz.

const NS =
  'xmlns="http://www.w3.org/2000/svg" ' +
  'xmlns:svg="http://www.w3.org/2000/svg" ' +
  'xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" ' +
  'xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" ' +
  'xmlns:xlink="http://www.w3.org/1999/xlink" ' +
  'xmlns:inkstitch="http://inkstitch.org/namespace"';

const SATIN =
  'd="M 0 0 L 0 10 M 2 0 L 2 10" style="fill:none;stroke:#000000" inkstitch:satin_column="true"';

function fontSvg(body: string, version = 3): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n<svg height="100" ${NS}>` +
    `<metadata><inkstitch:inkstitch_svg_version>${version}</inkstitch:inkstitch_svg_version></metadata>` +
    `${body}</svg>\n`
  );
}

function layer(name: string, content: string): string {
  return (
    `<g inkscape:groupmode="layer" inkscape:label="GlyphLayer-${name}" style="display:none">` +
    `${content}</g>`
  );
}

/** A glyph whose satin is shifted right by `x`, so glyphs can be told apart by `minX`. */
function satinGlyph(name: string, x = 0): string {
  return layer(name, `<path id="p-${name}-${x}" transform="translate(${x},0)" ${SATIN}/>`);
}

const OFL = 'This Font Software is licensed under the SIL Open Font License, Version 1.1.';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'buildfont-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function writeFont(json: Record<string, unknown>, files: Record<string, string>): string {
  const font = join(dir, 'testfont');
  mkdirSync(font, { recursive: true });
  writeFileSync(join(font, 'font.json'), JSON.stringify({ auto_satin: false, ...json }));
  writeFileSync(join(font, 'LICENSE'), OFL);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(font, name, '..'), { recursive: true });
    writeFileSync(join(font, name), text);
  }
  return font;
}

function failure(fn: () => unknown): FontBuildError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(FontBuildError);
    return e as FontBuildError;
  }
  throw new Error('expected a FontBuildError');
}

const BOTH = {
  'ltr.svg': fontSvg(satinGlyph('A') + satinGlyph('B')),
  'rtl.svg': fontSvg(satinGlyph('B') + satinGlyph('A') + satinGlyph('C')),
};

describe('buildFont', () => {
  it('ships both variants of a reversible font, with metadata and the licence', () => {
    const font = writeFont(
      {
        name: 'Test Font',
        reversible: true,
        leading: 120,
        horiz_adv_x_space: 25,
        horiz_adv_x: { A: 30, Z: 9 },
        horiz_adv_x_default: 40,
        kerning_pairs: { 'A B': 3, AC: -2, 'X Y': 7, 'B A': 0 },
        min_scale: 0.8,
        max_scale: 2,
        size: 16.2,
        letter_case: 'upper',
        default_glyph: '?',
        keywords: ['satin'],
      },
      BOTH,
    );
    const { meta, glyphs, licenseText } = buildFont(font, 'testfont');
    expect(glyphs.bundleVersion).toBe(1);
    expect(glyphs.fontId).toBe('testfont');
    expect(glyphs.variants.ltr.map((g) => g.name)).toEqual(['A', 'B']);
    expect(glyphs.variants.rtl!.map((g) => g.name)).toEqual(['B', 'A', 'C']);
    const a = glyphs.variants.ltr[0]!;
    expect(a.elements).toHaveLength(1);
    expect(a.elements[0]!.kind).toBe('satin');
    expect(a.minX).toBe(0);
    expect(a.width).toBe(2);
    expect(licenseText).toBe(OFL);
    expect(meta).toMatchObject({
      bundleVersion: 1,
      id: 'testfont',
      name: 'Test Font',
      keywords: ['satin'],
      license: 'SIL Open Font License v1.1',
      commercialUse: true,
      noDerivatives: false,
      reversible: true,
      letterCase: 'upper',
      defaultGlyph: '?',
      leadingPx: 120,
      wordSpacingPx: 25,
      horizAdvXDefault: 40,
      minScale: 0.8,
      maxScale: 2,
      sizeMM: 16.2,
    });
    // Only the shipped names (union of both variants) are reachable (P12).
    expect(meta.horizAdvX).toEqual({ A: 30 });
    expect(meta.kerning).toEqual({ 'A B': 3, 'A C': -2 });
  });

  it('ships ltr only for a non-reversible font, even with an rtl file', () => {
    const font = writeFont({ reversible: false }, BOTH);
    const { meta, glyphs } = buildFont(font, 'testfont');
    expect(glyphs.variants.rtl).toBeUndefined();
    expect(meta.reversible).toBe(false);
    expect(meta.kerning).toEqual({});
  });

  it('ships ltr only for a reversible font without an rtl file', () => {
    const font = writeFont({ reversible: true }, { 'ltr.svg': BOTH['ltr.svg'] });
    expect(buildFont(font, 'testfont').glyphs.variants.rtl).toBeUndefined();
  });

  it('throws for auto_satin, a non-ltr text_direction or default_variant', () => {
    expect(
      failure(() => buildFont(writeFont({ auto_satin: true }, BOTH), 'testfont')).message,
    ).toMatch(/auto_satin/);
    expect(
      failure(() => buildFont(writeFont({ text_direction: 'rtl' }, BOTH), 'testfont')).message,
    ).toMatch(/text_direction/);
    expect(
      failure(() => buildFont(writeFont({ default_variant: 'rtl' }, BOTH), 'testfont')).message,
    ).toMatch(/default_variant/);
  });

  it("reads a legacy arrow default_variant as json_default_variant does: '→' is ltr (#45)", () => {
    expect(
      buildFont(writeFont({ default_variant: '→' }, BOTH), 'testfont').glyphs.variants.ltr,
    ).not.toHaveLength(0);
    for (const arrow of ['←', '↓', '↑']) {
      expect(
        failure(() => buildFont(writeFont({ default_variant: arrow }, BOTH), 'testfont')).message,
      ).toMatch(/default_variant/);
    }
  });

  it('defaults auto_satin to true (FO:171), so a font.json without it throws', () => {
    const font = writeFont({}, BOTH);
    writeFileSync(join(font, 'font.json'), '{}');
    expect(failure(() => buildFont(font, 'testfont')).message).toMatch(/auto_satin/);
  });

  it('throws when the ltr variant is missing', () => {
    expect(
      failure(() => buildFont(writeFont({}, { 'rtl.svg': BOTH['rtl.svg'] }), 'testfont')).message,
    ).toMatch(/ltr/);
  });

  it('throws, naming the glyph, for a glyph that fails to classify', () => {
    const font = writeFont(
      {},
      {
        'ltr.svg': fontSvg(
          satinGlyph('A') +
            layer(
              'B',
              '<path id="r" d="M 0 0 L 9 0" style="fill:none;stroke:#000000" inkstitch:stroke_method="ripple_stitch"/>',
            ),
        ),
      },
    );
    const err = failure(() => buildFont(font, 'testfont'));
    expect(err.message).toContain('testfont');
    expect(err.message).toContain('"B"');
    expect(err.message).toMatch(/ripple_stitch/);
  });

  it('throws for a <style> element anywhere in a font SVG (upstream migration would read it)', () => {
    const font = writeFont(
      {},
      { 'ltr.svg': fontSvg('<defs><style>path { fill: red }</style></defs>' + satinGlyph('A')) },
    );
    expect(failure(() => buildFont(font, 'testfont')).message).toMatch(/style/);
  });

  it('throws for a glyph whose upstream Glyph.name differs from its key (GL:40-42)', () => {
    const font = writeFont({}, { 'ltr.svg': fontSvg(satinGlyph('ABCDEFGHIJKL')) });
    expect(failure(() => buildFont(font, 'testfont')).message).toMatch(/Glyph\.name/);
  });

  it('migrates with the glyph layer ancestors in the font document (glyphLayerAncestors)', () => {
    // fill:none on a group above the layer: the migration sees no fill, so the fill's
    // max_stitch_length_mm is not added (as classify.test.ts pins for classifyGlyph).
    const font = writeFont(
      {},
      {
        'ltr.svg': fontSvg(
          '<g id="outer" style="fill:none">' +
            layer('A', '<path id="f" d="M 0 0 L 9 0 L 9 9 Z" style="stroke:none"/>') +
            '</g>',
        ),
      },
    );
    const [el] = buildFont(font, 'testfont').glyphs.variants.ltr[0]!.elements;
    expect(el!.kind).toBe('fill');
    expect(el!.attrs['inkstitch:max_stitch_length_mm']).toBeUndefined();
  });

  it('reads a variant folder: files in name order, a repeated name keeps its first position and last glyph', () => {
    const font = writeFont(
      { reversible: false },
      {
        'ltr/b.svg': fontSvg(satinGlyph('C') + satinGlyph('A', 5)),
        'ltr/a.svg': fontSvg(satinGlyph('A') + satinGlyph('B')),
        'ltr/notes.txt': 'not a font file',
      },
    );
    const ltr = buildFont(font, 'testfont').glyphs.variants.ltr;
    expect(ltr.map((g) => g.name)).toEqual(['A', 'B', 'C']);
    expect(ltr[0]!.minX).toBe(5);
  });

  it('onlyGlyphs keeps glyphs spelled with those characters plus the default glyph', () => {
    const font = writeFont(
      { reversible: false, default_glyph: '?', kerning_pairs: { 'A B': 1, 'A C': 2 } },
      {
        'ltr.svg': fontSvg(
          satinGlyph('A') +
            satinGlyph('AB') +
            satinGlyph('B') +
            satinGlyph('C') +
            satinGlyph('A.alt') +
            satinGlyph('?'),
        ),
      },
    );
    const { meta, glyphs } = buildFont(font, 'testfont', { onlyGlyphs: 'AB' });
    expect(glyphs.variants.ltr.map((g) => g.name)).toEqual(['A', 'AB', 'B', '?']);
    expect(meta.kerning).toEqual({ 'A B': 1 });
  });
});
