// Ported from Ink/Stitch v3.3.0 lib/elements/satin_column.py (_get_center_line_stitches, line 1199;
// do_contour_underlay, _get_peak and _shorten_contour_underlay_for_zigzag, lines 1408-1489;
// do_center_walk, line 1491; do_zigzag_underlay and _generate_zigzag_stitch_group, lines
// 1523-1578; to_stitch_groups, line 1996) (GPL-3)
//
// Only the path without start or end points is ported (R§4.4 is a later task): each underlay is
// one pass over the whole column, and the layers are joined centre walk -> contour -> zigzag
// underlay -> top. Stitch tags are not kept.

import { InvalidPlanError } from '../errors';
import { dist, type Pt } from '../geometry/point';
import { project, reversePolyline, type Polyline } from '../geometry/polyline';
import { evenRunningStitch } from '../stitches/runningStitch';
import { addRunningStitches, connectAndAdd } from './connect';
import { plotPointsOnRails } from './plot';
import { applyPushComp } from './sections';
import { splitSegmentEvenDist } from './split';
import { centerWalkIsOdd, topLayer, type TopLayerResult } from './topLayer';
import type { SatinParams } from './types';

type Sections = readonly (readonly [Polyline, Polyline])[];

const neg = (v: readonly [number, number]): [number, number] => [-v[0], -v[1]];
const pct = (v: readonly [number, number]): [number, number] => [v[0] / 100, v[1] / 100];

/**
 * Running stitches along the line `positionPct` of the way from rail 0 to rail 1
 * (`_get_center_line_stitches`, SC:1199). Like the contour underlay, but inset all the way to the
 * centre. A single stitch is doubled so the result is a line.
 */
export function centerLine(
  sections: Sections,
  positionPct: number,
  stitchLenMM: number,
  p: SatinParams,
): Pt[] {
  // upstream quirk: the centre line is sampled and stitched at running_stitch_tolerance, never at
  // center_walk_underlay_stitch_tolerance (declared but unread upstream)
  const tol = p.runningStitchToleranceMM;
  const insetProp: [number, number] = [-positionPct / 100, -(100 - positionPct) / 100];
  const pairs = plotPointsOnRails(sections, tol, [0, 0], insetProp);
  const stitches = evenRunningStitch(
    pairs.map((pair) => pair[0]),
    [stitchLenMM],
    tol,
  );
  if (stitches.length === 1) stitches.push(stitches[0]!);
  return stitches;
}

/**
 * Centre walk underlay: a running stitch down the centre line and back, `centerWalkRepeats`
 * passes in all (do_center_walk, SC:1491). An odd count ends at the far end; the other layers are
 * then reversed (`centerWalkIsOdd`).
 */
export function centerWalk(sections: Sections, p: SatinParams): Pt[] {
  const repeats = p.centerWalkRepeats;
  if (!Number.isInteger(repeats)) {
    throw new InvalidPlanError('centre walk repeats must be an integer');
  }
  const stitches = centerLine(sections, p.centerWalkPosition, p.centerWalkStitchLengthMM, p);
  const pass = stitches.slice();
  const back = pass.slice().reverse();
  // range(repeats - 1): a count below 1 adds nothing (upstream clamps it to 1 at read)
  for (let i = 0; i < repeats - 1; i++) stitches.push(...(i % 2 === 0 ? back : pass));
  return stitches;
}

/** The stitch at the first (or, `fromEnd`, the last) of the sorted `peaks` indices (SC:1473). */
function getPeak(stitches: readonly Pt[], peaks: readonly number[], fromEnd: boolean): Pt | null {
  if (peaks.length === 0) return null;
  return stitches[fromEnd ? peaks[peaks.length - 1]! : peaks[0]!] ?? null;
}

/** Cut `rail` at the point nearest `endPoint`, keeping its start or its end (SC:1479). */
function shortenForZigzag(rail: Pt[], endPoint: Pt | null, cutEnd = false): Pt[] {
  if (!endPoint) return rail;
  if (cutEnd) {
    const end = project(reversePolyline(rail), endPoint);
    return [...applyPushComp(rail, 0, end)];
  }
  const start = project(rail, endPoint);
  return [...applyPushComp(rail, start, 0)];
}

/**
 * Contour underlay: running stitches up one side, inset from rail 0, and back down the other,
 * inset from rail 1, with a running stitch between them when they are far apart
 * (do_contour_underlay, SC:1408). `top` is the top layer; the zigzag method's contour is trimmed
 * to its peaks.
 */
export function contourUnderlay(sections: Sections, top: TopLayerResult, p: SatinParams): Pt[] {
  const tol = p.contourStitchToleranceMM;
  const pairs = plotPointsOnRails(
    sections,
    tol,
    neg(p.contourInsetMM),
    neg(pct(p.contourInsetPercent)),
  );
  if (pairs.length === 0) return [];

  let firstSide = evenRunningStitch(
    pairs.map((pair) => pair[0]),
    [p.contourStitchLengthMM],
    tol,
  );
  let secondSide = evenRunningStitch(
    pairs.map((pair) => pair[1]),
    [p.contourStitchLengthMM],
    tol,
  );

  if (p.satinMethod === 'zigzag') {
    // the last peak_a ends the first side; the last and first peak_b end and start the second
    // side; the first side's start is left as is (SC:1436-1448)
    const st = top.stitches;
    const peaks = top.peaks ?? { a: [], b: [] };
    const endFirst = getPeak(st, peaks.a, true);
    firstSide = shortenForZigzag(firstSide, endFirst, true);
    const endSecond = getPeak(st, peaks.b, true);
    secondSide = shortenForZigzag(secondSide, endSecond, true);
    const startSecond = getPeak(st, peaks.b, false);
    secondSide = shortenForZigzag(secondSide, startSecond);
  }

  // upstream quirk: the fixed contour inset is reused as push compensation, shortening both sides
  // at the start by inset[0] and at the end by inset[1] (SC:1442-1443)
  const [inset0, inset1] = p.contourInsetMM;
  firstSide = [...applyPushComp(firstSide, inset0, inset1)];
  secondSide = [...applyPushComp(secondSide, inset0, inset1)];

  if (centerWalkIsOdd(p)) firstSide.reverse();
  else secondSide.reverse();

  const group = firstSide;
  addRunningStitches(group[group.length - 1]!, secondSide[0]!, group, p.runningStitchLengthMM);
  group.push(...secondSide);
  return group;
}

/**
 * Zigzag underlay points with long legs split evenly at `maxLen` (`_generate_zigzag_stitch_group`,
 * SC:1565). A null or zero `maxLen` does not split.
 */
function zigzagStitchGroup(points: readonly Pt[], maxLen: number | null): Pt[] {
  const out: Pt[] = [];
  let lastPoint: Pt | null = null;
  for (const point of points) {
    if (lastPoint && maxLen && dist(lastPoint, point) > maxLen) {
      out.push(...splitSegmentEvenDist(lastPoint, point, maxLen));
    }
    lastPoint = point;
    out.push(point);
  }
  return out;
}

/**
 * Zigzag underlay, usually much sparser than the satin itself: \/\/\/ forward, then /\/\/\ back
 * over the other points (do_zigzag_underlay, SC:1523). Returns the forward and back groups.
 */
export function zigzagUnderlay(sections: Sections, p: SatinParams): Pt[][] {
  const maxLen = p.zigzagUnderlayMaxStitchLengthMM;
  if (maxLen !== null && !Number.isFinite(maxLen)) {
    throw new InvalidPlanError('zigzag underlay max stitch length must be finite');
  }
  // upstream quirk: the default inset is half the contour inset, even with the contour underlay
  // off (SC:568-591)
  const insetMM = p.zigzagUnderlayInsetMM ?? [p.contourInsetMM[0] * 0.5, p.contourInsetMM[1] * 0.5];
  const insetPct = p.zigzagUnderlayInsetPercent ?? [
    p.contourInsetPercent[0] * 0.5,
    p.contourInsetPercent[1] * 0.5,
  ];
  const pairs = plotPointsOnRails(
    sections,
    p.zigzagUnderlaySpacingMM / 2,
    neg(insetMM),
    neg(pct(insetPct)),
  );
  if (centerWalkIsOdd(p)) pairs.reverse();

  // the points of each side in visiting order: one from each rail in turn, then back over the
  // other points
  const fwd = pairs.map((pair, i) => pair[i % 2]!);
  const back = pairs.map((pair, i) => pair[(i + 1) % 2]!).reverse();
  return [zigzagStitchGroup(fwd, maxLen), zigzagStitchGroup(back, maxLen)];
}

/**
 * The whole satin as one stitch list (to_stitch_groups, SC:1996, without start or end points):
 * centre walk, contour and zigzag underlays as enabled, then the top layer, each joined to the
 * one before by `connectAndAdd`. Empty when the rails plot nothing.
 */
export function satinStitches(sections: Sections, p: SatinParams): Pt[] {
  const top = topLayer(sections, p);
  const groups: Pt[][] = [];
  if (p.centerWalk) groups.push(centerWalk(sections, p));
  if (p.contourUnderlay) groups.push(contourUnderlay(sections, top, p));
  if (p.zigzagUnderlay) groups.push(...zigzagUnderlay(sections, p));
  groups.push(top.stitches);

  let result: Pt[] = [];
  for (const layer of groups) {
    if (layer.length > 0) result = connectAndAdd(result, layer, p.runningStitchLengthMM);
  }
  return result;
}
