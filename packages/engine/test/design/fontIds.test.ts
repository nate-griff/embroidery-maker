import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fontFamilyOf, INKSTITCH_CATALOG, INKSTITCH_FONT_IDS } from '../../src/design/fontIds';
import { LEGACY_FONTS } from '../../src/legacyfonts/catalog';

describe('font ids', () => {
  it('tells the two catalogs apart', () => {
    expect(fontFamilyOf('fredoka')).toBe('legacy');
    expect(fontFamilyOf('caffeine_KOR')).toBe('inkstitch');
    expect(fontFamilyOf('nope')).toBeUndefined();
  });

  it('keeps the id sets disjoint', () => {
    const legacy = new Set(LEGACY_FONTS.map((f) => f.id));
    expect(INKSTITCH_FONT_IDS.length).toBeGreaterThan(0);
    for (const id of INKSTITCH_FONT_IDS) expect(legacy.has(id), id).toBe(false);
  });

  it('exports the parsed catalog', () => {
    expect(INKSTITCH_CATALOG.fonts.map((f) => f.id)).toEqual(INKSTITCH_FONT_IDS);
    expect(INKSTITCH_CATALOG.defaultFont).toBe('caffeine_KOR');
  });

  it('ships the same catalog as the web app', () => {
    const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
    expect(read('../../src/lettering/catalog.json')).toEqual(
      read('../../../../apps/web/public/fonts/inkstitch/catalog.json'),
    );
  });
});
