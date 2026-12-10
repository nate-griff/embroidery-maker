// Maps the legacy app's fabric presets (legacy/Embroidery-Maker.html FABRICS, DENS, planEmbroidery; the original MVP,
// GPL-3.0-or-later) onto the ported Ink/Stitch parameters. The table is in AGENTS.md ("Fabric map");
// change both together. Pass a tuned preset (`tunedFabric`) to get the user's dialled-in values.
//
// Legacy spaced rows `4 × DENS[density] × fab.dens` in 0.1 mm for both satin and fill. Satin keeps
// that (Ink/Stitch's default zigzag spacing is 0.4 mm too). Fill takes Ink/Stitch's default row
// spacing (0.25 mm) as the normal-woven base with legacy's ratios on top, because legacy's 0.4 mm
// fill was the light coverage the 2026-11-30 review found.
import { DEFAULT_FILL, type FillParams } from '../fill/types';
import { DEFAULT_SATIN, type SatinParams } from '../satin/types';
import { DEFAULT_STROKE, type StrokeParams } from '../elements/stroke';
import { DENSITY_FACTOR, type FabricPreset } from './fabrics';
import type { Density } from './types';

export const SATIN_SPACING_BASE_MM = 0.4;
export const FILL_ROW_SPACING_BASE_MM = 0.25;
/** Legacy's running stitch (runAlong at 25 units) and Ink/Stitch's default. */
export const RUNNING_STITCH_MM = 2.5;
/** Legacy runs fill underlay only on regions of at least this many mm² (planEmbroidery). */
export const FILL_UNDERLAY_MIN_AREA_MM2 = 20;
/** Legacy's top fill stitch (fillRegion lenU 35), underlay stitch (30) and underlay inset (4). */
export const FILL_MAX_STITCH_MM = 3.5;
export const FILL_UNDERLAY_STITCH_MM = 3;
export const FILL_UNDERLAY_INSET_MM = 0.4;
/** Legacy's holding line goes round regions of at least this many mm² (edgeRun). */
export const EDGE_RUN_MIN_AREA_MM2 = 6;
/** Satin underlay by column width: center walk up to the first, contour up to the second. */
export const SATIN_UNDERLAY_WIDTHS_MM = [1.5, 3.5] as const;

/** A deep copy of plain JSON params (the defaults are frozen and shared). */
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const spacing = (base: number, f: FabricPreset, d: Density) => base * DENSITY_FACTOR[d] * f.dens;

/** Tatami fill params for a fabric and density. */
export function fillParamsFor(
  f: FabricPreset,
  density: Density = 'normal',
  opts: { angleDeg?: number } = {},
): FillParams {
  return {
    ...copy(DEFAULT_FILL),
    angleDeg: opts.angleDeg ?? DEFAULT_FILL.angleDeg,
    rowSpacingMM: spacing(FILL_ROW_SPACING_BASE_MM, f, density),
    maxStitchLengthMM: FILL_MAX_STITCH_MM,
    pullCompMM: [f.pull, f.pull],
    fillUnderlay: true,
    underlayRowSpacingMM: f.ul / 10,
    underlayMaxStitchLengthMM: FILL_UNDERLAY_STITCH_MM,
    underlayInsetMM: FILL_UNDERLAY_INSET_MM,
  };
}

/** Which satin underlays a column of this width gets (unknown width: contour and zigzag). */
export function satinUnderlayFor(widthMM: number | undefined): {
  centerWalk: boolean;
  contour: boolean;
  zigzag: boolean;
} {
  const [walk, contour] = SATIN_UNDERLAY_WIDTHS_MM;
  if (widthMM !== undefined && widthMM <= walk)
    return { centerWalk: true, contour: false, zigzag: false };
  if (widthMM !== undefined && widthMM <= contour)
    return { centerWalk: false, contour: true, zigzag: false };
  return { centerWalk: false, contour: true, zigzag: true };
}

/**
 * Satin column params for a fabric and density. With the column width, pull compensation is capped
 * as legacy does for narrow strokes: `min(pull + 0.05, max(0.12, 0.28 × width))` per side.
 */
export function satinParamsFor(
  f: FabricPreset,
  density: Density = 'normal',
  widthMM?: number,
): SatinParams {
  if (widthMM !== undefined && !(Number.isFinite(widthMM) && widthMM >= 0)) widthMM = undefined;
  const pull =
    widthMM === undefined ? f.pull + 0.05 : Math.min(f.pull + 0.05, Math.max(0.12, 0.28 * widthMM));
  const p = Math.round(pull * 1e6) / 1e6;
  const ul = satinUnderlayFor(widthMM);
  return {
    ...copy(DEFAULT_SATIN),
    zigzagSpacingMM: spacing(SATIN_SPACING_BASE_MM, f, density),
    pullCompMM: [p, p],
    centerWalk: ul.centerWalk,
    contourUnderlay: ul.contour,
    zigzagUnderlay: ul.zigzag,
    // Ink/Stitch's spacing is peak to peak (a crossing every half of it); legacy's satUl is the gap
    // between underlay rows.
    zigzagUnderlaySpacingMM: (2 * f.satUl) / 10,
  };
}

/** Running stitch params (outlines and the holding line). The fabric does not change them today. */
export function runningParamsFor(): StrokeParams {
  return { ...copy(DEFAULT_STROKE), stitchLengthMM: [RUNNING_STITCH_MM] };
}
