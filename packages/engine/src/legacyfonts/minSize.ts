// The safe minimum size of text in one of the legacy fonts (K§4.3). Legacy had a per-fabric letter
// height (FABRICS.minLetter) and a static `thin` flag on 8 fonts with a fixed 1 inch threshold
// (LEG:3116); this replaces the flag with the font's measured thin strokes (catalog
// `metrics.thinEm`, from scripts/legacy-metrics.ts) against a stroke floor that scales with the
// fabric. Original code (no upstream source). Sizes are `TextObject.size` font sizes in mm.
import { FABRICS, LETTER_HEIGHT_RATIO, type FabricPreset } from '../design/fabrics';
import { legacyFont } from './catalog';

/** Thinnest stroke, mm, that stitches cleanly on the fabric: minLetter / 5 (woven 1.0, towel 1.6). Ruling R9. */
export function minStrokeMM(fabric: Pick<FabricPreset, 'minLetter'>): number {
  return fabric.minLetter / 5;
}

/** The smallest font size, mm, at which a font's thin strokes reach `minStrokeMM`; null when unknown. */
export function legacyStrokeMinSizeMM(
  fontId: string,
  fabric: Pick<FabricPreset, 'minLetter'>,
): number | null {
  const m = legacyFont(fontId)?.metrics;
  return m ? minStrokeMM(fabric) / m.thinEm : null;
}

/**
 * The smallest safe font size, mm: the larger of the letter rule (minLetter / 0.7) and the thin
 * stroke rule. Null for a font that is not one of the legacy app's (Ink/Stitch fonts have their own
 * `min_scale`) or has no metrics.
 */
export function legacyMinSizeMM(
  fontId: string,
  fabric: Pick<FabricPreset, 'minLetter'>,
): number | null {
  const stroke = legacyStrokeMinSizeMM(fontId, fabric);
  return stroke === null ? null : Math.max(fabric.minLetter / LETTER_HEIGHT_RATIO, stroke);
}

/** Woven min size above which the picker says " · best large" (K§4.3: letters over 17.5 mm). */
export const BEST_LARGE_MIN_SIZE_MM = 25;

/** Legacy's " · best large" hint, now measured: the font's woven minimum size is over 25 mm. */
export function legacyBestLarge(fontId: string): boolean {
  const min = legacyMinSizeMM(fontId, FABRICS.woven);
  return min !== null && min > BEST_LARGE_MIN_SIZE_MM;
}
