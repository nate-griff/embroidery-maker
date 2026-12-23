// Ported from Ink/Stitch v3.3.0 lib/elements/satin_column.py (do_satin, do_e_stitch, do_s_stitch,
// do_zigzag, lines 1616-1821; _center_walk_is_odd, line 935) (GPL-3)
//
// Stitch tags are not kept, except the zigzag method's peak_a/peak_b, returned as stitch indices
// for the zigzag-method contour underlay trim.

import { pushAll, type Pt } from '../geometry/point';
import type { Polyline } from '../geometry/polyline';
import { plotPointsOnRails } from './plot';
import { insetShortStitches, splitPoints } from './split';
import type { Pair, SatinParams } from './types';

type Sections = readonly (readonly [Polyline, Polyline])[];

export interface ZigzagResult {
  stitches: Pt[];
  /** Indices into `stitches` of the rail-0 (a) and rail-1 (b) peaks. */
  peaks: { a: number[]; b: number[] };
}

export interface TopLayerResult {
  stitches: Pt[];
  /** Only for satinMethod 'zigzag'. */
  peaks?: { a: number[]; b: number[] };
}

/** `_center_walk_is_odd` (SC:935): the centre walk is on and its repeat count is odd. */
export function centerWalkIsOdd(p: SatinParams): boolean {
  // Python `%`: the result takes the divisor's sign
  return p.centerWalk && ((p.centerWalkRepeats % 2) + 2) % 2 === 1;
}

/**
 * Satin: zigzag between the rails, |/|/|/|, splitting rows and diagonals at the max stitch length
 * (do_satin, SC:1616). `pairs` is plotPointsOnRails output at the zigzag spacing.
 */
export function doSatin(pairs: readonly Pair[], p: SatinParams): Pt[] {
  const shortPairs = insetShortStitches(pairs, p);
  const out: Pt[] = [];
  let lastPoint: Pt | null = null;
  let lastShort: Pt | null = null;
  let lastCount: number | null = null;
  pairs.forEach(([a, b], i) => {
    const [aShort, bShort] = shortPairs[i]!;
    if (lastPoint && lastShort) {
      // upstream quirk: the diagonal reuses the previous row's segment count (satin_column.py:1648,
      // last_count). When the row was at or under max_stitch_length (count 1, unsplit) but the
      // diagonal after it is longer, the diagonal is not split and can exceed max_stitch_length.
      // Kept for exact Ink/Stitch v3.3.0 parity.
      pushAll(out, splitPoints(lastPoint, a, lastShort, aShort, p, lastCount, 2 * i, true)[0]);
    }
    out.push(aShort);
    let rowPts: Pt[];
    [rowPts, lastCount] = splitPoints(a, b, aShort, bShort, p, null, 2 * i + 1, false);
    pushAll(out, rowPts);
    out.push(bShort);
    lastPoint = b;
    lastShort = bShort;
  });
  return centerWalkIsOdd(p) ? out.reverse() : out;
}

/** E stitch: _|_|_|, each row out and back on itself (do_e_stitch, SC:1671). */
export function doEStitch(pairs: readonly Pair[], p: SatinParams): Pt[] {
  const shortPairs = insetShortStitches(pairs, p);
  const maxLen = p.maxStitchLengthMM;
  const out: Pt[] = [];
  let lastPoint: Pt | null = null;
  pairs.forEach(([left, right], i) => {
    const [aShort, bShort] = shortPairs[i]!;
    const [split] = splitPoints(left, right, aShort, bShort, p, null, 2 * i + 1, false);
    // zigzag spacing is wider than stitch length, subdivide the spine
    if (lastPoint !== null && maxLen && p.zigzagSpacingMM > maxLen) {
      pushAll(out, splitPoints(lastPoint, left, lastPoint, left, p, null, 0, false)[0]);
    }
    out.push(aShort);
    pushAll(out, split);
    out.push(bShort);
    for (let k = split.length - 1; k >= 0; k--) out.push(split[k]!);
    out.push(aShort);
    lastPoint = aShort;
  });
  return centerWalkIsOdd(p) ? out.reverse() : out;
}

/** S stitch: _| |_| |_, alternating row direction (do_s_stitch, SC:1721). */
export function doSStitch(pairs: readonly Pair[], p: SatinParams): Pt[] {
  const shortPairs = insetShortStitches(pairs, p);
  const out: Pt[] = [];
  pairs.forEach(([a, b], i) => {
    const [aShort, bShort] = shortPairs[i]!;
    // upstream passes row_num = i here (not 2i+1 as the other methods do)
    const [split] = splitPoints(a, b, aShort, bShort, p, null, i, false);
    const pts = [aShort, ...split, bShort];
    if (i % 2 === 0) pts.reverse();
    // upstream quirk: the spine subdivision (`initial_points`, SC:1757-1758) is computed when the
    // zigzag spacing exceeds the max stitch length but never added, so it is not ported.
    pushAll(out, pts);
  });
  return centerWalkIsOdd(p) ? out.reverse() : out;
}

/**
 * Take one point from each pair, alternating rail 0 and rail 1, and regroup them in twos; an
 * unpaired last point is dropped (do_zigzag, SC:1779-1787). Upstream crashes on an empty list.
 */
export function zigzagPairs(pairs: readonly Pair[]): Pair[] {
  const pts = pairs.map((pair, i) => pair[i % 2]!);
  const out: Pair[] = [];
  for (let i = 0; i + 1 < pts.length; i += 2) out.push([pts[i]!, pts[i + 1]!]);
  return out;
}

/**
 * Zigzag: plot at half the zigzag spacing and stitch one point per pair, alternating rails
 * (do_zigzag, SC:1769). Takes sections because it plots its own pairs, as upstream does.
 */
export function doZigzag(sections: Sections, p: SatinParams): ZigzagResult {
  const pairs = zigzagPairs(
    plotPointsOnRails(sections, p.zigzagSpacingMM / 2, p.pullCompMM, pullProp(p)),
  );
  const shortPairs = insetShortStitches(pairs, p);
  const stitches: Pt[] = [];
  const peaks = { a: [] as number[], b: [] as number[] };
  let lastPoint: Pt | null = null;
  let lastShort: Pt | null = null;
  pairs.forEach(([a, b], i) => {
    const [aShort, bShort] = shortPairs[i]!;
    if (lastPoint && lastShort) {
      // no count carry-over in the zigzag method
      pushAll(stitches, splitPoints(lastPoint, a, lastShort, aShort, p, null, 2 * i, true)[0]);
    }
    peaks.a.push(stitches.length);
    stitches.push(aShort);
    pushAll(stitches, splitPoints(a, b, aShort, bShort, p, null, 2 * i + 1, false)[0]);
    peaks.b.push(stitches.length);
    stitches.push(bShort);
    lastPoint = b;
    lastShort = bShort;
  });
  if (centerWalkIsOdd(p)) {
    const n = stitches.length;
    stitches.reverse();
    peaks.a = peaks.a.map((k) => n - 1 - k).reverse();
    peaks.b = peaks.b.map((k) => n - 1 - k).reverse();
  }
  return { stitches, peaks };
}

function pullProp(p: SatinParams): [number, number] {
  return [p.pullCompPercent[0] / 100, p.pullCompPercent[1] / 100];
}

/**
 * The satin top layer: plot pairs at the zigzag spacing with pull compensation, then stitch them
 * with the configured satin method. The zigzag method plots its own pairs at half spacing.
 */
export function topLayer(sections: Sections, p: SatinParams): TopLayerResult {
  if (p.satinMethod === 'zigzag') return doZigzag(sections, p);
  const pairs = plotPointsOnRails(sections, p.zigzagSpacingMM, p.pullCompMM, pullProp(p));
  switch (p.satinMethod) {
    case 'e_stitch':
      return { stitches: doEStitch(pairs, p) };
    case 's_stitch':
      return { stitches: doSStitch(pairs, p) };
    default:
      return { stitches: doSatin(pairs, p) };
  }
}
