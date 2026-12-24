// Machine profiles: the file type, hoops and default hoop for each machine family (Stage 8b).
// Hoop sizes come from packages/engine; names are UI strings in strings.ts. `sources` records where
// each hoop size was confirmed (a URL), or null where no page was found. `models` are popular
// models whose maker-stated limits pre-fill the export screen (#82).
import { HOOPS, LEGACY_HOOP_IDS, type FormatId, type HoopId } from '@em/engine';

export type MachineId = 'bernina' | 'brother' | 'janome' | 'viking' | 'singer' | 'other';

export const MACHINE_IDS: readonly MachineId[] = [
  'bernina',
  'brother',
  'janome',
  'viking',
  'singer',
  'other',
];

export interface MachineProfile {
  id: MachineId;
  format: FormatId;
  hoops: readonly HoopId[];
  defaultHoop: HoopId;
  sources: Partial<Record<HoopId, string | null>>;
  /** Offers a typed-in hoop size ("Other / not sure"). */
  custom?: true;
  /** Popular models whose limits pre-fill the export screen's limit boxes (#82). */
  models?: readonly MachineModel[];
}

/** A limit the maker states, with the maker page or manual it was read from. */
export interface StatedLimit {
  value: number;
  source: string;
}

export type MachineModelId =
  | 'bernette70deco'
  | 'bernette79'
  | 'brotherPe900'
  | 'brotherSe700'
  | 'brotherPe800'
  | 'brotherSe2000'
  | 'janomeMc500e'
  | 'janomeMc550e'
  | 'vikingTopaz40'
  | 'pfaffCreative45'
  | 'singerSe9180'
  | 'singerHd9120';

/** One machine model (#82). `popular` is the best-seller or featured list it was picked from; a
 * limit is set only where the maker states it, so a missing one leaves the box as the user had it. Names are in
 * strings.machineModels. */
export interface MachineModel {
  id: MachineModelId;
  popular: string | null;
  maxStitches?: StatedLimit;
  maxColors?: StatedLimit;
}

// Where the models were picked from (checked 2026-12-23). eBay's "Best selling products" lists for
// computerized embroidery machines; Singer's own "top sellers" article (Singer, Husqvarna Viking and
// Pfaff are one maker); Singer's Best-Sellers collection; SewingMachinesPlus's embroidery machines.
const EBAY_EMB =
  'https://www.ebay.com/t/SINGER-Computerized-Embroidery-Craft-Sewing-Machines/3118/bn_72682973';
const EBAY_HOME = 'https://www.ebay.com/t/Computerized-Home-Embroidery-Machines/71196/bn_2803493';
const SVP_TOP =
  'https://www.singer.com/blogs/sewing-embroidery-guides/the-best-embroidery-machine-discovering-top-embroidery-machines-for-the-home';
const SINGER_BEST = 'https://www.singer.com/collections/bestselling-singer';
const SMP_EMB = 'https://sewingmachinesplus.com/collections/best-selling-embroidery-machines-2016';

// BERNINA's bernette 70 user manual (5020070.40A.04, 2023-06), error messages, p. 81: "The maximum
// number of stitches of 120,000 is reached." (a dealer's copy of BERNINA's own manual).
const B70_MANUAL =
  'https://cdn.shopify.com/s/files/1/0617/3933/5936/files/5020070_40A_04_web_manual_b70_2023-06_EN_1.pdf';

const BROTHER_SRC =
  'https://echidnasewing.com.au/article/machines/brother-machines-maximum-embroidery-field';

export const MACHINES: Record<MachineId, MachineProfile> = {
  bernina: {
    id: 'bernina',
    format: 'exp',
    hoops: LEGACY_HOOP_IDS,
    defaultHoop: 'medium',
    // the legacy app's own hoops: no external sources.
    sources: { small: null, medium: null, oval: null, maxi: null, jumbo: null },
    models: [
      // no best-seller list found that names the bernette 70 DECO; kept as the one model whose maker
      // states a limit
      { id: 'bernette70deco', popular: null, maxStitches: { value: 120_000, source: B70_MANUAL } },
      { id: 'bernette79', popular: SMP_EMB },
    ],
  },
  brother: {
    id: 'brother',
    format: 'pes',
    hoops: ['100x100', '130x180', '160x260', '200x300'],
    defaultHoop: '130x180',
    sources: {
      '100x100': BROTHER_SRC,
      '130x180': BROTHER_SRC,
      '160x260': BROTHER_SRC,
      '200x300': BROTHER_SRC,
    },
    // Brother's product pages state no limits. The operation manuals on Brother's support site
    // (PE800 888-L90 om03, PE900 888-K80 om01, SE700 888-P10 om01, SE2000 888-K10 om01) state none
    // in the pages that could be read, but their data-precaution, error-message and specification
    // pages (PE800 E-31 and A-10, PE900 pp. 55-58, SE700 pp. 93-96, SE2000 pp. 112-115) could not
    // be read (checked 2026-12-24, #82)
    models: [
      { id: 'brotherPe900', popular: EBAY_HOME },
      { id: 'brotherSe700', popular: EBAY_EMB },
      { id: 'brotherPe800', popular: EBAY_EMB },
      { id: 'brotherSe2000', popular: EBAY_HOME },
    ],
  },
  janome: {
    id: 'janome',
    format: 'jef',
    hoops: ['140x140', '140x200', '200x280', '230x230'],
    defaultHoop: '140x200',
    sources: {
      '140x140': 'https://sewingmachinesplus.com/products/smp-3864414003',
      '140x200': 'https://sewingmachinesplus.com/products/smp-3864413002',
      '200x280': 'https://www.janome.com/accessories/hoops/embroidery-hoop-re28b/',
      '230x230': 'https://sewingmachinesplus.com/products/ebroidery-hoop-sq23-9-1x9-1',
    },
    // the Memory Craft 500E's instruction book and product page state no limits, nor does the
    // Memory Craft 550E's instruction book (864-860-190, a dealer's copy of Janome's book, read
    // whole: https://cdn.sewingmachinesplus.com/media/products/Janome/j-550ele/MANUAL.pdf,
    // checked 2026-12-24, #82)
    models: [
      { id: 'janomeMc500e', popular: EBAY_EMB },
      { id: 'janomeMc550e', popular: SMP_EMB },
    ],
  },
  viking: {
    id: 'viking',
    format: 'vp3',
    hoops: ['120x120', '150x240', '200x260', '150x260'],
    defaultHoop: '150x240',
    sources: {
      '120x120': 'https://singer.com/products/pfaff-creative-120-square-hoop-120-x-120-mm',
      '150x240': 'https://europe.singer.com/products/pfaff-creative-master-hoop-240-x-150-mm',
      '200x260': 'https://singer.com/products/pfaff-creative-elite-hoop-260-x-200',
      '150x260': 'https://europe.singer.com/products/pfaff-creative-grand-endless-hoop-260-x150-mm',
    },
    // the Topaz 40's product page states no limits (its manual is password-protected); the creative
    // 4.5 owner's manual (a dealer's copy) states none up to its sewing chapters, and its embroidery
    // chapters could not be read (checked 2026-12-24, #82)
    models: [
      { id: 'vikingTopaz40', popular: SVP_TOP },
      { id: 'pfaffCreative45', popular: SVP_TOP },
    ],
  },
  singer: {
    id: 'singer',
    // Singer's SE9150 / SE9155 / SE9180 / SE9185 instruction manual, Embroidery Preparations, p. 23:
    // "Your machine can only load embroidery files in the .VP3 format." (a dealer's copy of Singer's
    // manual: https://cdn.sewingmachinesplus.com/media/products/singer/230311112/Manual.pdf). Older
    // Singer machines and Singer's own software use .XXX, which stays in the file-type list.
    format: 'vp3',
    // 260 x 150 mm was dropped (#74): only a Pfaff/Viking page lists it, and singer.com's SINGER
    // hoop pages list only 100 x 100 and 40 x 40 mm (checked 2026-12-20). A design or stored choice
    // on it keeps it: hoopsFor lists the current hoop (R4).
    hoops: ['100x100'],
    defaultHoop: '100x100',
    sources: {
      '100x100': 'https://singer.com/products/singer-100-x-100mm-embroidery-hoop',
    },
    // the SE9180's product page states no limits, nor does its instruction manual (the dealer's copy
    // above, read whole: its "Too many designs selected" pop-up, p. 49, gives no number); the Smart
    // Heavy Duty 9120's product page states none and its manual is password-protected (checked
    // 2026-12-24, #82)
    models: [
      { id: 'singerSe9180', popular: SVP_TOP },
      { id: 'singerHd9120', popular: SINGER_BEST },
    ],
  },
  other: {
    id: 'other',
    format: 'dst',
    hoops: HOOPS.map((h) => h.id),
    defaultHoop: 'medium',
    sources: {},
    custom: true,
  },
};

/** The machine's hoops, plus `current` (in HOOPS order) when it isn't one of them (R4). */
export function hoopsFor(machine: MachineId, current: HoopId): HoopId[] {
  const own = MACHINES[machine].hoops;
  if (own.includes(current)) return [...own];
  return [...own, current];
}

/** The limits a model's maker states (#82); one it doesn't state is left out (no limit). */
export function modelLimits(m: MachineModel): { maxStitches?: number; maxColors?: number } {
  const out: { maxStitches?: number; maxColors?: number } = {};
  if (m.maxStitches) out.maxStitches = m.maxStitches.value;
  if (m.maxColors) out.maxColors = m.maxColors.value;
  return out;
}
