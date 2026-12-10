// Ported from legacy/Embroidery-Maker.html FABRICS and DENS (the original MVP, GPL-3.0-or-later).
// the legacy app's fabric presets, numbers only: each fabric's label and stabilizer advice are UI strings and
// live in apps/web/src/strings.ts. `fabric-map.ts` turns a preset into the ported Ink/Stitch params.

export type FabricId = 'woven' | 'knit' | 'fleece' | 'towel';
export const FABRIC_IDS: readonly FabricId[] = ['woven', 'knit', 'fleece', 'towel'];
export const DEFAULT_FABRIC: FabricId = 'woven';
export const isFabricId = (v: unknown): v is FabricId => FABRIC_IDS.includes(v as FabricId);

/** One fabric's settings, in legacy units (see each field). */
export interface FabricPreset {
  /** mm added at the edges (pull compensation and colour overlap). */
  pull: number;
  /** Row spacing multiplier (1 = normal; larger is sparser). */
  dens: number;
  /** Fill underlay row spacing, 0.1 mm. */
  ul: number;
  /** Satin underlay row spacing, 0.1 mm. */
  satUl: number;
  /** Run a holding line around shapes before filling them. */
  edgeRun: boolean;
  /** Widest part, mm, that gets satin in Auto. */
  satMax: number;
  /** Smallest letter height, mm, that reads well (a warning below it). */
  minLetter: number;
  /** Appliqué satin edge width, 0.1 mm. */
  appW: number;
}

export const FABRICS: Readonly<Record<FabricId, Readonly<FabricPreset>>> = Object.freeze({
  woven: {
    pull: 0.25,
    dens: 1.0,
    ul: 20,
    satUl: 15,
    edgeRun: false,
    satMax: 6.5,
    minLetter: 5,
    appW: 30,
  },
  knit: {
    pull: 0.4,
    dens: 1.1,
    ul: 16,
    satUl: 12,
    edgeRun: true,
    satMax: 6,
    minLetter: 6,
    appW: 35,
  },
  fleece: {
    pull: 0.45,
    dens: 1.0,
    ul: 15,
    satUl: 12,
    edgeRun: true,
    satMax: 6,
    minLetter: 7,
    appW: 35,
  },
  towel: {
    pull: 0.45,
    dens: 0.9,
    ul: 14,
    satUl: 10,
    edgeRun: true,
    satMax: 5,
    minLetter: 8,
    appW: 40,
  },
});
for (const f of Object.values(FABRICS)) Object.freeze(f);

/** Legacy measures a letter's height as 0.7 of the font size (the `minLetter` check, LEG:3138). */
export const LETTER_HEIGHT_RATIO = 0.7;

/** Row spacing multiplier per density (legacy `DENS`: light, normal, dense). */
export const DENSITY_FACTOR = { light: 1.3, normal: 1, dense: 0.8 } as const;
