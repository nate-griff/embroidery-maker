// Which catalog a font id belongs to: Ken's WOFF2 fonts (kenfonts) or the Ink/Stitch bundle
// (lettering). The two id sets do not overlap, so an id names one font.
import { KEN_FONTS } from '../kenfonts/catalog';
import { parseCatalog } from '../lettering/font';
import catalogJson from '../lettering/catalog.json';

/** Ids of the bundled Ink/Stitch fonts, in catalog order. */
export const INKSTITCH_FONT_IDS: readonly string[] = parseCatalog(catalogJson).fonts.map(
  (f) => f.id,
);

const ken = new Set(KEN_FONTS.map((f) => f.id));
const inkstitch = new Set(INKSTITCH_FONT_IDS);

/** The family of a font id, or undefined when neither catalog has it. */
export function fontFamilyOf(id: string): 'ken' | 'inkstitch' | undefined {
  if (ken.has(id)) return 'ken';
  if (inkstitch.has(id)) return 'inkstitch';
  return undefined;
}
