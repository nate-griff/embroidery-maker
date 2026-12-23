// Ported from Ink/Stitch v3.3.0 lib/elements/satin_column.py (plot_points_on_rails, line 1237;
// SatinProcessor, line 2044) (GPL-3)
//
// Randomness is not ported (R§3.2): with every random_* param at 0, SatinProcessor's spacing
// multiple is always 1 and process_points is plain offsetPoints, so both are inlined here.

import { InvalidPlanError } from '../errors';
import type { Pt } from '../geometry/point';
import { normalizedInterpolator, polylineLength, type Polyline } from '../geometry/polyline';
import { offsetPoints, stitchDistance } from './offset';
import { PX, type Pair } from './types';

function requireFinitePair(v: readonly [number, number], what: string): void {
  if (!Array.isArray(v) || v.length !== 2 || !Number.isFinite(v[0]) || !Number.isFinite(v[1])) {
    throw new InvalidPlanError(`${what} must be two finite numbers`);
  }
}

/**
 * Take a section from each rail in turn, and plot out an equal number of points on both rails.
 * Return the points plotted. The points are contracted or expanded by `offsetPoints(offMM,
 * offProp)`. `sections` is `flattenedSections` output; `spacingMM` is the perpendicular spacing
 * between consecutive pairs.
 */
export function plotPointsOnRails(
  sections: readonly (readonly [Polyline, Polyline])[],
  spacingMM: number,
  offMM: [number, number] = [0, 0],
  offProp: [number, number] = [0, 0],
): Pair[] {
  if (!Number.isFinite(spacingMM) || spacingMM <= 0) {
    throw new InvalidPlanError('plotPointsOnRails spacing must be a finite number > 0');
  }
  requireFinitePair(offMM, 'plotPointsOnRails offMM');
  requireFinitePair(offProp, 'plotPointsOnRails offProp');

  const spacing = spacingMM;
  // SatinProcessor.process_points without randomness (SC:2058)
  const processPoints = (pos0: Pt, pos1: Pt): Pair => offsetPoints(pos0, pos1, offMM, offProp);
  // SatinProcessor.get_stitch_spacing_multiple without randomness (SC:2069) is always 1.0
  const spacingMultiple = 1.0;

  const pairs: Pair[] = [];
  let oldPos0: Pt = { x: 0, y: 0 };
  let oldPos1: Pt = { x: 0, y: 0 };
  let section0: Polyline | null = null;
  let section1: Polyline | null = null;

  for (let i = 0; i < sections.length; i++) {
    [section0, section1] = sections[i]!;
    // flattenedSections never gives an empty rail; a direct caller gets a typed error, not a
    // TypeError on section0[0] (#21)
    if (section0.length === 0 || section1.length === 0) {
      throw new InvalidPlanError('plotPointsOnRails sections need a point on each rail');
    }

    if (i === 0) {
      oldPos0 = section0[0]!;
      oldPos1 = section1[0]!;
      pairs.push(processPoints(oldPos0, oldPos1));
    }

    const path0 = normalizedInterpolator(section0);
    const path1 = normalizedInterpolator(section1);

    // Base the number of stitches in each section on the _longer_ of the two sections.
    // Otherwise, things could get too sparse when one side is significantly longer (e.g. when
    // going around a corner).
    // SC:1258 floor `0.01` (px)
    const numPoints =
      Math.max(polylineLength(section0), polylineLength(section1), 0.01 * PX) / spacing;

    // Section stitch spacing and the cursor are expressed as a fraction of the total length of
    // the path, because we use normalized interpolation below.
    const sectionStitchSpacing = 1.0 / numPoints;

    // currentSpacing, however, is in mm.
    let currentSpacing = spacing * spacingMultiple;

    // In all sections after the first, we need to figure out how far to travel before placing
    // the first stitch.
    let distance = stitchDistance(section0[0]!, section1[0]!, oldPos0, oldPos1);
    let toTravel = (1 - Math.min(distance / spacing, 1.0)) * sectionStitchSpacing * spacingMultiple;

    let cursor = 0;
    let iterations = 0;
    while (cursor + toTravel <= 1) {
      iterations += 1;
      const pos0 = path0(cursor + toTravel);
      const pos1 = path1(cursor + toTravel);

      // If the rails are parallel, then our stitch spacing will be perfect. If the rails are
      // coming together or spreading apart, then we'll have to travel much further along the
      // rails to get the right stitch spacing. Imagine a satin like the letter V:
      //
      // \______/
      //  \____/
      //   \__/
      //    \/
      //
      // In this case the stitches will be way too close together. We'll compensate for that
      // here.
      //
      // We'll measure how far this stitch is from the previous one. If we went one third as far
      // as we were expecting to, then we'll need to try again, this time travelling 3x as far as
      // we originally tried.
      //
      // This works great for the V, but what if things change mid-stitch?
      //
      // \      /
      //  \    /
      //   \  /
      //    ||
      //
      // In this case, we may way overshoot. We can also undershoot for similar reasons. To deal
      // with that, we'll revise our guess a second time. Two tries seems to be the sweet spot.
      //
      // In any case, we'll only revise if our stitch spacing is off by more than 5%.
      if (iterations <= 2) {
        distance = stitchDistance(pos0, pos1, oldPos0, oldPos1);
        // SC:1316 `distance > 0.01` (px)
        if (distance > 0.01 * PX && Math.abs((currentSpacing - distance) / currentSpacing) > 0.05) {
          // We'll revise toTravel then go back to the start of the loop and try again.
          toTravel = (currentSpacing / distance) * toTravel;
          if (iterations === 1) {
            // Don't overshoot the end of this section on the first try. If we've gone too far,
            // we want to have a chance to correct.
            toTravel = Math.min(toTravel, 1 - cursor);
          }
          continue;
        }
      }

      cursor += toTravel;
      toTravel = sectionStitchSpacing * spacingMultiple;
      currentSpacing = spacing * spacingMultiple;

      oldPos0 = pos0;
      oldPos1 = pos1;
      pairs.push(processPoints(pos0, pos1));
      iterations = 0;
    }
  }

  // Add one last stitch at the end unless our previous stitch is already really close to the end.
  if (pairs.length > 0 && section0 && section1) {
    const end0 = section0[section0.length - 1]!;
    const end1 = section1[section1.length - 1]!;
    // SC:1340 `> 0.1 * PIXELS_PER_MM` px, i.e. already 0.1 mm
    if (stitchDistance(end0, end1, oldPos0, oldPos1) > 0.1) {
      pairs.push(processPoints(end0, end1));
    }
  }

  return pairs;
}
