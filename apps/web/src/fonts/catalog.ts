// The letter-style picker's model: "Sews best" (Ink/Stitch) fonts grouped by kind, then Ken's
// fonts by category. Pure data; the picker UI reads it.
import {
  INKSTITCH_CATALOG,
  KEN_FONT_CATS,
  KEN_FONTS,
  PERSONAL_USE_TAG,
  kenBestLarge,
  type CatalogEntry,
  type FontGroup,
  type KenFontCat,
} from '@em/engine';
import { strings } from '../strings';

export type PickerCat = 'all' | 'best' | KenFontCat;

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
  family: 'inkstitch' | 'ken';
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

function kenSection(cat: KenFontCat): PickerSection {
  return {
    id: cat,
    title: strings.fonts.cats[cat],
    fonts: KEN_FONTS.filter((f) => f.cat === cat && f.review !== 'hidden').map((f) => ({
      id: f.id,
      family: 'ken',
      label: f.label,
      licence: f.licence,
      personalUse: false,
      bestLarge: kenBestLarge(f.id),
    })),
  };
}

export function pickerSections(cat: PickerCat): PickerSection[] {
  if (cat === 'best') return bestSections();
  if (cat === 'all') return [...bestSections(), ...KEN_FONT_CATS.map((c) => kenSection(c.id))];
  return [kenSection(cat)];
}

/** The picker label for a font, or the id when the font is unknown. */
export function fontLabel(id: string): string {
  const e = INKSTITCH_CATALOG.fonts.find((f) => f.id === id);
  if (e) return e.name.trim();
  return KEN_FONTS.find((f) => f.id === id)?.label ?? id;
}

/** What a Sews best preview picture spells: the font's name, or ABC for a monogram font. */
export function previewText(e: CatalogEntry): string {
  if (e.group === 'monogram') return 'ABC';
  const n = e.name.trim();
  return e.letterCase === 'upper' ? n.toUpperCase() : n;
}
