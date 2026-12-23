// parseCatalog (catalog.json's validator) and the shipped bundle read the way Stage 8 will:
// catalog.json through parseCatalog, then every listed font through loadFont and renderText.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  InvalidFontError,
  PERSONAL_USE_TAG,
  loadFont,
  parseCatalog,
  renderText,
  type Catalog,
  type CatalogEntry,
} from '../../src/index';
import { bundledFiles } from './helpers';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const CATALOG_PATH = fileURLToPath(
  new URL('../../../../apps/web/public/fonts/inkstitch/catalog.json', import.meta.url),
);
const rawCatalog = (): Json => JSON.parse(readFileSync(CATALOG_PATH, 'utf8')) as Json;

/** parseCatalog's error message for `raw` after `edit`. */
function errorFor(edit: (c: Json) => void): string {
  const c = rawCatalog();
  edit(c);
  try {
    parseCatalog(c);
  } catch (e) {
    expect(e).toBeInstanceOf(InvalidFontError);
    return (e as Error).message;
  }
  throw new Error('parseCatalog accepted a malformed catalog');
}

describe('parseCatalog', () => {
  it('accepts the shipped catalog.json and returns it as a Catalog', () => {
    const raw = rawCatalog();
    const catalog: Catalog = parseCatalog(raw);
    expect(catalog).toEqual(raw);
    expect(catalog.defaultFont).toBe('caffeine_KOR');
    const entry: CatalogEntry = catalog.fonts[0]!;
    expect(entry.id).toBe('caffeine_KOR');
  });

  it('throws a located InvalidFontError for each malformed field', () => {
    expect(() => parseCatalog(null)).toThrow(InvalidFontError);
    expect(() => parseCatalog([])).toThrow('catalog.json: expected an object');
    expect(errorFor((c) => (c.bundleVersion = 2))).toBe(
      'catalog.json: unsupported bundleVersion 2',
    );
    expect(errorFor((c) => (c.inkstitchVersion = '3.2.0'))).toBe(
      'catalog.json inkstitchVersion: expected "3.3.0", got "3.2.0"',
    );
    expect(errorFor((c) => (c.defaultFont = 7))).toBe(
      'catalog.json defaultFont: expected a string',
    );
    expect(errorFor((c) => (c.fonts = {}))).toBe('catalog.json fonts: expected an array');
    expect(errorFor((c) => (c.fonts[1] = 'x'))).toBe('catalog.json fonts[1]: expected an object');
    const id1 = rawCatalog().fonts[1].id as string;
    const at = `catalog.json fonts[1] (${JSON.stringify(id1)})`;
    expect(errorFor((c) => delete c.fonts[1].name)).toBe(`${at} name: expected a string`);
    expect(errorFor((c) => (c.fonts[1].group = 'gothic'))).toBe(
      `${at} group: unknown group "gothic"`,
    );
    expect(errorFor((c) => (c.fonts[1].commercialUse = 'yes'))).toBe(
      `${at} commercialUse: expected a boolean`,
    );
    expect(errorFor((c) => (c.fonts[1].sizeMM = null))).toBe(`${at} sizeMM: expected a number`);
    expect(errorFor((c) => (c.fonts[1].maxScale = Infinity))).toBe(
      `${at} maxScale: expected a finite number`,
    );
    expect(errorFor((c) => (c.fonts[1].letterCase = 'title'))).toBe(
      `${at} letterCase: expected "", "upper" or "lower"`,
    );
    expect(errorFor((c) => (c.fonts[1].glyphCount = 1.5))).toBe(
      `${at} glyphCount: expected a whole number ≥ 0`,
    );
    expect(errorFor((c) => (c.fonts[1].bytes = -1))).toBe(
      `${at} bytes: expected a whole number ≥ 0`,
    );
    expect(errorFor((c) => delete c.fonts[1].hash)).toBe(`${at} hash: expected a string`);
    expect(errorFor((c) => (c.fonts[1].hash = 'ABC123../'))).toBe(
      `${at} hash: expected 8 to 64 lower-case hex digits`,
    );
    // #68: optional, two or more #rrggbb
    expect(errorFor((c) => (c.fonts[1].colors = '#000000'))).toBe(
      `${at} colors: expected an array`,
    );
    expect(errorFor((c) => (c.fonts[1].colors = ['#000000']))).toBe(
      `${at} colors: expected at least 2 colours`,
    );
    expect(errorFor((c) => (c.fonts[1].colors = ['#000000', '#FF0000']))).toBe(
      `${at} colors[1]: expected #rrggbb in lower case`,
    );
  });

  it('ties the personal-use tag to commercialUse (never-break rule 5)', () => {
    // No shipped font is personal-use only today, so make one.
    const c = rawCatalog();
    c.fonts[1].commercialUse = false;
    c.fonts[1].tag = PERSONAL_USE_TAG;
    expect(parseCatalog(c).fonts[1]!.tag).toBe(PERSONAL_USE_TAG);
    const at = `catalog.json fonts[1] (${JSON.stringify(c.fonts[1].id)}) tag`;
    expect(
      errorFor((x) => {
        x.fonts[1].commercialUse = false;
        x.fonts[1].tag = null;
      }),
    ).toBe(`${at}: expected "${PERSONAL_USE_TAG}" when commercialUse is false`);
    expect(errorFor((x) => (x.fonts[0].tag = PERSONAL_USE_TAG))).toBe(
      'catalog.json fonts[0] ("caffeine_KOR") tag: expected null when commercialUse is true',
    );
  });

  it('rejects a repeated id and a default font the catalog does not list', () => {
    expect(errorFor((c) => (c.fonts[2].id = c.fonts[0].id))).toBe(
      'catalog.json fonts[2]: duplicate font id "caffeine_KOR"',
    );
    expect(errorFor((c) => (c.defaultFont = 'comic_sans'))).toBe(
      'catalog.json defaultFont: "comic_sans" is not in fonts',
    );
  });
});

describe('every catalog font loads and renders (as Stage 8 reads the bundle)', () => {
  const catalog = parseCatalog(rawCatalog());

  it.each(catalog.fonts.map((f) => [f.id, f] as const))('%s', (id, entry) => {
    const { meta, glyphs } = bundledFiles(id);
    const font = loadFont(meta, glyphs);
    // the catalog agrees with the bundle it lists
    expect(entry).toMatchObject({
      id: font.meta.id,
      name: font.meta.name,
      license: font.meta.license,
      commercialUse: font.meta.commercialUse,
      sizeMM: font.meta.sizeMM,
      minScale: font.meta.minScale,
      maxScale: font.meta.maxScale,
      letterCase: font.meta.letterCase,
      reversible: font.meta.reversible,
      glyphCount: font.ltr.order.length,
    });
    // a short text from the font's first glyphs: base names, so positional forms take their
    // own lookup ('A.init' contributes 'A')
    const text = font.ltr.order
      .slice(0, 3)
      .map((name) => name.split('.')[0])
      .join('');
    const r = renderText(font, text, { scale: (entry.minScale + entry.maxScale) / 2 });
    expect(r.glyphs.length, `${id} renders ${JSON.stringify(text)}`).toBeGreaterThan(0);
    expect(r.elements.length).toBeGreaterThan(0);
    expect(r.boundsMM!.every((v) => Number.isFinite(v))).toBe(true);
  });
});
