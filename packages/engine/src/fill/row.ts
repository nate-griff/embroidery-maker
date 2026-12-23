// Ported from Ink/Stitch v3.3.0 lib/stitches/fill.py (GPL-3), east, north, row_num, adjust_stagger, stitch_row
//
// The stitches of one fill row, staggered so successive rows offset their needle holes (F§2). px
// throughout; the stagger phase is measured from the frame origin. Random stitch length
// (enable_random_stitch_length) is not ported.

import { InvalidPlanError } from '../errors';
import { add, scale, sub, type Pt } from '../geometry/point';
import { dot, pyMod, pyRound, rotate, unit, vlen } from './pymath';
import { PIXELS_PER_MM } from './types';

/** "east" is the direction to the right along a row (FL:30). */
const east = (angle: number): Pt => rotate({ x: 1, y: 0 }, -angle);

/** FL:36. */
const north = (angle: number): Pt => rotate(east(angle), Math.PI / 2);

/** FL:40. */
const rowNum = (p: Pt, angle: number, rowSpacing: number): number =>
  pyRound(dot(p, north(angle)) / rowSpacing);

/**
 * Not upstream: a row spacing of 0 makes `rowNum` NaN, and NaN stitches (#33). The grating checks
 * it first; this guards a direct caller.
 */
function checkRowSpacing(rowSpacing: number): void {
  if (!(rowSpacing > 0) || !Number.isFinite(rowSpacing))
    throw new InvalidPlanError(`fill row spacing must be positive: ${rowSpacing}`);
}

/** `adjust_stagger` (FL:44-52): moves `p` back along the row onto this row's stagger grid. */
export function adjustStagger(
  p: Pt,
  angle: number,
  rowSpacing: number,
  maxStitchLength: number,
  staggers: number,
): Pt {
  checkRowSpacing(rowSpacing);
  if (staggers === 0) staggers = 1; // upstream's guard against division by zero
  const thisRowNum = rowNum(p, angle, rowSpacing);
  const staggerPhase = pyMod(thisRowNum / staggers, 1);
  const staggerOffset = staggerPhase * maxStitchLength;
  const offset = pyMod(dot(p, east(angle)) - staggerOffset, maxStitchLength);
  return sub(p, scale(east(angle), offset));
}

/**
 * `stitch_row` (FL:55-108) without random stitch length: appends the stitches of the row from
 * `beg` to `end` to `out`. `beg` is appended twice, as upstream does (the plan's duplicate filter
 * drops the copy); `end` is appended when more than 0.1 mm past the last stitch and not `skipLast`.
 */
export function stitchRow(
  out: Pt[],
  beg: Pt,
  end: Pt,
  angle: number,
  rowSpacing: number,
  maxStitchLength: number,
  staggers: number,
  skipLast: boolean,
): void {
  // Not upstream: a stitch length that cannot advance the loop would hang it.
  if (!(maxStitchLength > 0) || !Number.isFinite(maxStitchLength))
    throw new InvalidPlanError(`fill max stitch length must be positive: ${maxStitchLength}`);
  checkRowSpacing(rowSpacing);
  if (end.x === beg.x && end.y === beg.y) {
    out.push({ x: beg.x, y: beg.y });
    return;
  }
  out.push({ x: beg.x, y: beg.y });

  const rowDirection = unit(sub(end, beg));
  const segmentLength = vlen(sub(end, beg));

  // upstream quirk: beg is appended a second time (FL:92)
  out.push({ x: beg.x, y: beg.y });

  let firstStitch = adjustStagger(beg, angle, rowSpacing, maxStitchLength, staggers);
  // we might have chosen our first stitch just outside this row, so move back in
  if (dot(sub(firstStitch, beg), rowDirection) < 0)
    firstStitch = add(firstStitch, scale(rowDirection, maxStitchLength));

  let offset = vlen(sub(firstStitch, beg));
  while (offset < segmentLength) {
    out.push(add(beg, scale(rowDirection, offset)));
    offset += maxStitchLength;
  }

  if (vlen(sub(end, out[out.length - 1]!)) > 0.1 * PIXELS_PER_MM && !skipLast) {
    out.push({ x: end.x, y: end.y });
  }
}
