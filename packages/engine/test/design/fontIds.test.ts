import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fontFamilyOf, INKSTITCH_FONT_IDS } from '../../src/design/fontIds';
import { KEN_FONTS } from '../../src/kenfonts/catalog';

describe('font ids', () => {
  it('tells the two catalogs apart', () => {
    expect(fontFamilyOf('fredoka')).toBe('ken');
    expect(fontFamilyOf('caffeine_KOR')).toBe('inkstitch');
    expect(fontFamilyOf('nope')).toBeUndefined();
  });

  it('keeps the id sets disjoint', () => {
    const ken = new Set(KEN_FONTS.map((f) => f.id));
    expect(INKSTITCH_FONT_IDS.length).toBeGreaterThan(0);
    for (const id of INKSTITCH_FONT_IDS) expect(ken.has(id), id).toBe(false);
  });

  it('ships the same catalog as the web app', () => {
    const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
    expect(read('../../src/lettering/catalog.json')).toEqual(
      read('../../../../apps/web/public/fonts/inkstitch/catalog.json'),
    );
  });
});
