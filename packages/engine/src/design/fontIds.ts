// Which catalog a font id belongs to: The legacy WOFF2 fonts (legacyfonts) or the Ink/Stitch bundle
// (lettering). The two id sets do not overlap, so an id names one font.
import { LEGACY_FONTS } from '../legacyfonts/catalog';
import type { Catalog } from '../lettering/bundle';
import { parseCatalog } from '../lettering/font';
import catalogJson from '../lettering/catalog.json';

/** The bundled Ink/Stitch catalog (`lettering/catalog.json`), parsed once. */
export const INKSTITCH_CATALOG: Catalog = parseCatalog(catalogJson);

/** Ids of the bundled Ink/Stitch fonts, in catalog order. */
export const INKSTITCH_FONT_IDS: readonly string[] = INKSTITCH_CATALOG.fonts.map((f) => f.id);

const legacy = new Set(LEGACY_FONTS.map((f) => f.id));
const inkstitch = new Set(INKSTITCH_FONT_IDS);

/** The family of a font id, or undefined when neither catalog has it. */
export function fontFamilyOf(id: string): 'legacy' | 'inkstitch' | undefined {
  if (legacy.has(id)) return 'legacy';
  if (inkstitch.has(id)) return 'inkstitch';
  return undefined;
}
