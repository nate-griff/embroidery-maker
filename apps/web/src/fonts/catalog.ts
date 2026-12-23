// The letter-style picker's model: "Sews best" (Ink/Stitch) fonts grouped by kind, then the legacy app's
// fonts by category. Pure data; the picker UI reads it.
import {
  INKSTITCH_CATALOG,
  LEGACY_FONT_CATS,
  LEGACY_FONTS,
  PERSONAL_USE_TAG,
  legacyBestLarge,
  type CatalogEntry,
  type FontGroup,
  type LegacyFontCat,
} from '@em/engine';
import { strings } from '../strings';

export type PickerCat = 'all' | 'best' | LegacyFontCat;

export const PICKER_CATS: PickerCat[] = [
  'all',
  'best',
  'bold',
  'fun',
  'classic',
  'script',
  'hand',
  'theme',
];

export interface PickerFont {
  id: string;
  family: 'inkstitch' | 'legacy';
  label: string;
  licence: string;
  personalUse: boolean;
  bestLarge: boolean;
}

export interface PickerSection {
  id: string;
  title: string;
  fonts: PickerFont[];
}

/** #68: a "Sews best" font's own colours (colour 1 first) when it is made in several, else undefined. */
export const fontColorsOf = (id: string): readonly string[] | undefined =>
  INKSTITCH_CATALOG.fonts.find((e) => e.id === id)?.colors;

const GROUPS: FontGroup[] = ['bold-sans', 'serif', 'script', 'monogram', 'small'];

const inkFont = (e: CatalogEntry): PickerFont => ({
  id: e.id,
  family: 'inkstitch',
  label: e.name.trim(),
  licence: e.license,
  personalUse: e.tag === PERSONAL_USE_TAG,
  bestLarge: false,
});

function bestSections(): PickerSection[] {
  return GROUPS.map((g) => ({
    id: g,
    title: strings.fonts.groups[g],
    fonts: INKSTITCH_CATALOG.fonts.filter((e) => e.group === g).map(inkFont),
  })).filter((s) => s.fonts.length > 0);
}

function legacySection(cat: LegacyFontCat): PickerSection {
  return {
    id: cat,
    title: strings.fonts.cats[cat],
    fonts: LEGACY_FONTS.filter((f) => f.cat === cat && f.review !== 'hidden').map((f) => ({
      id: f.id,
      family: 'legacy',
      label: f.label,
      licence: f.licence,
      personalUse: false,
      bestLarge: legacyBestLarge(f.id),
    })),
  };
}

export function pickerSections(cat: PickerCat): PickerSection[] {
  if (cat === 'best') return bestSections();
  if (cat === 'all')
    return [...bestSections(), ...LEGACY_FONT_CATS.map((c) => legacySection(c.id))];
  return [legacySection(cat)];
}

/** The picker label for a font, or the id when the font is unknown. */
/** Whether either catalog (Sews best or the legacy fonts) has this font id. */
export function isKnownFont(id: string): boolean {
  return INKSTITCH_CATALOG.fonts.some((f) => f.id === id) || LEGACY_FONTS.some((f) => f.id === id);
}

export function fontLabel(id: string): string {
  const e = INKSTITCH_CATALOG.fonts.find((f) => f.id === id);
  if (e) return e.name.trim();
  return LEGACY_FONTS.find((f) => f.id === id)?.label ?? id;
}

/** What a Sews best preview picture spells: the font's name, or ABC for a monogram font. */
export function previewText(e: CatalogEntry): string {
  if (e.group === 'monogram') return 'ABC';
  const n = e.name.trim();
  return e.letterCase === 'upper' ? n.toUpperCase() : n;
}
