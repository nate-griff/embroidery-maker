// The committed lettering font bundle (apps/web/public/fonts/inkstitch) and the test-only fonts
// (test/corpus/text-fonts), written by `npm run build-fonts -w @em/engine -- --yes`. Reads files
// only; Python and xz never run here.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CURATED, DEFAULT_FONT_ID, TEST_FONTS } from '../../scripts/fonts/curated';
import { fontContentHash } from '../../scripts/fonts/hash';
import { NORMALISED_LICENSES } from '../../scripts/fonts/license';
import {
  FONT_BUNDLE_VERSION,
  PERSONAL_USE_TAG,
  type Catalog,
  type FontMeta,
  type GlyphsFile,
} from '../../src/lettering/bundle';
import { fontColors } from '../../src/lettering/fontColors';

const BUNDLE = fileURLToPath(
  new URL('../../../../apps/web/public/fonts/inkstitch/', import.meta.url),
);
const TEXT_FONTS = fileURLToPath(new URL('../corpus/text-fonts/', import.meta.url));

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const catalog = readJson<Catalog>(join(BUNDLE, 'catalog.json'));

function checkFontFolder(dir: string, id: string): { meta: FontMeta; glyphs: GlyphsFile } {
  expect(readdirSync(join(dir, id)).sort()).toEqual(['LICENSE', 'font.json', 'glyphs.json']);
  const meta = readJson<FontMeta>(join(dir, id, 'font.json'));
  const glyphs = readJson<GlyphsFile>(join(dir, id, 'glyphs.json'));
  expect(meta.bundleVersion).toBe(FONT_BUNDLE_VERSION);
  expect(meta.id).toBe(id);
  expect(glyphs.bundleVersion).toBe(FONT_BUNDLE_VERSION);
  expect(glyphs.fontId).toBe(id);
  expect(NORMALISED_LICENSES.has(meta.license), meta.license).toBe(true);
  expect(readFileSync(join(dir, id, 'LICENSE'), 'utf8').trim()).not.toBe('');
  expect(glyphs.variants.ltr.length).toBeGreaterThan(0);
  expect(glyphs.variants.rtl === undefined || meta.reversible).toBe(true);
  for (const variant of [glyphs.variants.ltr, glyphs.variants.rtl ?? []]) {
    const names = variant.map((g) => g.name);
    expect(new Set(names).size, `${id}: no repeated glyph name`).toBe(names.length);
  }
  return { meta, glyphs };
}

describe('catalog.json', () => {
  it('lists the curated fonts in order, with the default font', () => {
    expect(catalog.bundleVersion).toBe(FONT_BUNDLE_VERSION);
    expect(catalog.inkstitchVersion).toBe('3.3.0');
    expect(catalog.defaultFont).toBe('caffeine_KOR');
    expect(catalog.defaultFont).toBe(DEFAULT_FONT_ID);
    expect(catalog.fonts.map((f) => f.id)).toEqual(CURATED.map((c) => c.id));
    expect(catalog.fonts.map((f) => f.group)).toEqual(CURATED.map((c) => c.group));
  });

  it('holds only the curated font folders and the catalog', () => {
    expect(readdirSync(BUNDLE).sort()).toEqual(
      [...CURATED.map((c) => c.id), 'catalog.json'].sort(),
    );
  });
});

describe.each(CURATED.map((c) => c.id))('%s', (id) => {
  it('has three files, a normalised licence and a catalog entry that agrees', () => {
    const { meta, glyphs } = checkFontFolder(BUNDLE, id);
    const entry = catalog.fonts.find((f) => f.id === id)!;
    expect(entry.tag === PERSONAL_USE_TAG).toBe(meta.commercialUse === false);
    expect(entry.tag === null).toBe(meta.commercialUse === true);
    expect(entry).toMatchObject({
      name: meta.name,
      license: meta.license,
      commercialUse: meta.commercialUse,
      sizeMM: meta.sizeMM,
      minScale: meta.minScale,
      maxScale: meta.maxScale,
      letterCase: meta.letterCase,
      reversible: meta.reversible,
      glyphCount: glyphs.variants.ltr.length,
      bytes: statSync(join(BUNDLE, id, 'glyphs.json')).size,
      // #49: the app fetches the font at this hash, so it must be the files' own
      hash: fontContentHash(join(BUNDLE, id)),
    });
    // #68: the colours of a font really made in several, worked out from its own glyphs
    const colors = fontColors(glyphs.variants.ltr);
    expect(entry.colors).toEqual(colors.multicolor ? colors.colors : undefined);
  });
});

describe('author-bug overrides', () => {
  it('milli_marif_bold glyph 2 has no stop', () => {
    const glyphs = readJson<GlyphsFile>(join(BUNDLE, 'milli_marif_bold', 'glyphs.json'));
    const two = glyphs.variants.ltr.find((g) => g.name === '2')!;
    expect(two.elements.length).toBeGreaterThan(0);
    for (const el of two.elements) {
      expect(el.stopAfter).toBeUndefined();
      expect(el.attrs['inkstitch:stop_after']).toBeUndefined();
    }
  });
});

describe('test-only fonts (test/corpus/text-fonts)', () => {
  it('holds exactly TEST_FONTS', () => {
    expect(existsSync(TEXT_FONTS)).toBe(true);
    expect(readdirSync(TEXT_FONTS).sort()).toEqual(TEST_FONTS.map((f) => f.id).sort());
  });

  it.each(TEST_FONTS)(
    '$id is pruned to its glyphs and the default glyph',
    ({ id, glyphs: chars }) => {
      const { meta, glyphs } = checkFontFolder(TEXT_FONTS, id);
      const allowed = new Set(chars);
      for (const variant of [glyphs.variants.ltr, glyphs.variants.rtl ?? []]) {
        for (const g of variant) {
          expect(g.name === meta.defaultGlyph || [...g.name].every((c) => allowed.has(c))).toBe(
            true,
          );
        }
      }
      for (const ch of chars) {
        expect(
          glyphs.variants.ltr.some((g) => g.name === ch),
          `${id} has ${ch}`,
        ).toBe(true);
      }
    },
  );
});
