// Machine profiles: the file type, hoops and default hoop for each machine family (Stage 8b).
// Hoop sizes come from packages/engine; names are UI strings in strings.ts. `sources` records where
// each hoop size was confirmed (a URL), or null where no page was found.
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
}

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
  },
  singer: {
    id: 'singer',
    format: 'xxx',
    hoops: ['100x100', '150x260'],
    defaultHoop: '100x100',
    sources: {
      '100x100': 'https://singer.com/products/singer-100-x-100mm-embroidery-hoop',
      // Only sourced through a Pfaff/Viking page: not confirmed for Singer machines. singer.com's
      // SINGER hoop pages list only 100 x 100 and 40 x 40 mm (checked 2026-12-20, #74).
      '150x260': null,
    },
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
