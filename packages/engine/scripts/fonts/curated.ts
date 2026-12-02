// The curated "sews best" set (L§5.4): Latin, class A or B, no NC licence.

import type { FontGroup } from '../../src/lettering/bundle';

export const DEFAULT_FONT_ID = 'caffeine_KOR';

const GROUPS: Record<FontGroup, string> = {
  'bold-sans':
    'caffeine_KOR barstitch_bold tt_masters tt_directors manga_impact milli_marif_bold excalibur_KOR dinomouse72 bluenesia_satin geneva_rounded',
  serif: 'violin_serif roman_ags apex_simple_AGS chicken_little dejavufont',
  script: 'magnolia_KOR pacificlo mam_script stebor_AGS auberge_marif amitaclo chopin sacramarif',
  // decadent_flowers_monogram: floral monograms (spec priority, ruling P8).
  monogram:
    'initials_medium initials_XL invercelia circular_3letters_monogram emilio_20 kum_tsoan_AGS decadent_flowers_monogram',
  small:
    'glacial_tiny caffeine_tiny magnolia_small pacificlo_tiny excalibur_small chicken_little_small apex_simple_small_AGS bathaus_FI_Small emilio_20_simple_small',
};

export const CURATED: { id: string; group: FontGroup }[] = (
  Object.entries(GROUPS) as [FontGroup, string][]
).flatMap(([group, ids]) => ids.split(' ').map((id) => ({ id, group })));

/** Test-only fonts, pruned to these glyphs into `test/corpus/text-fonts/<id>/`. */
export const TEST_FONTS: { id: string; glyphs: string }[] = [
  { id: 'apesplit', glyphs: 'ABE' },
  { id: 'chicken_scratch', glyphs: 'ab' },
];
