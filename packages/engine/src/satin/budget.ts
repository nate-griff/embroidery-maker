// Not a port: a per-satin work budget with no upstream counterpart (final review I1, AGENTS.md
// "No input may hang"). Upstream stitches whatever it is given, however long that takes.
//
// `estimateSatinStitches` gives a cheap upper estimate of how many points stitching a satin will
// produce: the top layer, every enabled underlay, the start/end plumbing and the running stitches
// that join them. It reads only the sections' vertices and the params, so its cost is linear in
// the rail vertex count and never depends on the stitch count. It deliberately over-counts (each
// term is a bound, not a prediction); hoop-scale satins stay far below the budget.
//
// The bounds it rests on:
// - plotPointsOnRails accepts at most numPoints + 2 pairs per section (each accepted step
//   advances the cursor by at least one stitch spacing, or ends the section), plus 2 overall.
// - A row joins both rails at the same normalized position t, so within a section its length is
//   piecewise linear in t and longest at a vertex of either rail: `maxRowLength`.
// - offsetPoints moves each point along its row by at most |offMM| + |offProp| * row.
// - A diagonal (or zigzag leg) is at most the next row plus the step along one rail; the steps
//   along a rail sum to at most its length.
// - A split adds at most length / maxStitchLength + 1 points; an even running stitch over length
//   L at stitch length s gives at most 2 L / s + 2 per input point.
// - Every point lies within the rails' bounding box grown by the largest offset and contour
//   extension, so no connecting runner is longer than that box's diagonal.

import { dist, type Pt } from '../geometry/point';
import { cumulativeLengths, type Polyline } from '../geometry/polyline';
import { PX, type SatinParams } from './types';

/**
 * Most stitches (top layer plus underlays and their joins, as estimated by
 * `estimateSatinStitches`) one satin may produce before `stitchSatin` throws InvalidPlanError.
 * A dense 400 mm hoop-filling column is a few hundred thousand; this leaves a wide margin while
 * keeping the worst accepted input to a second or two of work.
 */
export const MAX_SATIN_STITCHES = 2_000_000;

type Sections = readonly (readonly [Polyline, Polyline])[];

/** The point at normalized position `t` on `p` (as normalizedInterpolator), walking `idx` on. */
function pointAt(p: Polyline, cum: readonly number[], t: number, idx: { i: number }): Pt {
  const total = cum[cum.length - 1]!;
  if (total === 0 || p.length === 1) return p[0]!;
  const d = Math.min(1, Math.max(0, t)) * total;
  while (idx.i < p.length - 2 && cum[idx.i + 1]! < d) idx.i++;
  const a = p[idx.i]!;
  const b = p[idx.i + 1]!;
  const seg = cum[idx.i + 1]! - cum[idx.i]!;
  const u = seg === 0 ? 0 : Math.min(1, Math.max(0, (d - cum[idx.i]!) / seg));
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
}

/**
 * Longest |path0(t) - path1(t)| over t: checked at every vertex of either rail. `c0`/`c1` are the
 * rails' cumulative lengths.
 */
function maxRowLength(
  s0: Polyline,
  s1: Polyline,
  c0: readonly number[],
  c1: readonly number[],
): number {
  const t = (cum: readonly number[], k: number): number => {
    const total = cum[cum.length - 1]!;
    return total === 0 ? 0 : cum[k]! / total;
  };
  let best = 0;
  const on1 = { i: 0 };
  for (let k = 0; k < s0.length; k++) {
    best = Math.max(best, dist(s0[k]!, pointAt(s1, c1, t(c0, k), on1)));
  }
  const on0 = { i: 0 };
  for (let k = 0; k < s1.length; k++) {
    best = Math.max(best, dist(s1[k]!, pointAt(s0, c0, t(c1, k), on0)));
  }
  return best;
}

interface Layout {
  /** Rail lengths summed over the sections. */
  len0: number;
  len1: number;
  /** Longest row before any offset. */
  maxRow: number;
  /** Per section, the longer rail's length. */
  longer: number[];
  /** Diagonal of the bounding box of every section vertex. */
  diag: number;
}

function layout(sections: Sections): Layout {
  let len0 = 0;
  let len1 = 0;
  let maxRow = 0;
  const longer: number[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [s0, s1] of sections) {
    const c0 = cumulativeLengths(s0);
    const c1 = cumulativeLengths(s1);
    const l0 = c0[c0.length - 1]!;
    const l1 = c1[c1.length - 1]!;
    len0 += l0;
    len1 += l1;
    longer.push(Math.max(l0, l1));
    maxRow = Math.max(maxRow, maxRowLength(s0, s1, c0, c1));
    for (const side of [s0, s1]) {
      for (const q of side) {
        minX = Math.min(minX, q.x);
        minY = Math.min(minY, q.y);
        maxX = Math.max(maxX, q.x);
        maxY = Math.max(maxY, q.y);
      }
    }
  }
  const diag = sections.length === 0 ? 0 : Math.hypot(maxX - minX, maxY - minY);
  return { len0, len1, maxRow, longer, diag };
}

/** Upper bound on the pairs plotPointsOnRails gives at `spacing` (its 0.01 px floor included). */
function pairs(l: Layout, spacing: number): number {
  let n = 2;
  for (const longer of l.longer) n += Math.max(longer, 0.01 * PX) / spacing + 2;
  return n;
}

/** How far offsetPoints can move a point on side `i`, for a row of at most `row`. */
function reach(offMM: readonly [number, number], offProp: readonly [number, number], row: number) {
  return [
    Math.abs(offMM[0]) + Math.abs(offProp[0]) * row,
    Math.abs(offMM[1]) + Math.abs(offProp[1]) * row,
  ] as const;
}

/**
 * Points from zigzagging between the rails at `spacing` with offsets (offMM, offProp): three per
 * pair, plus the splits of every row and diagonal at `maxLen`, scaled by `splitFactor` (1 for one
 * row and one diagonal per pair; e-stitch walks each row's splits out and back and splits its
 * spine, at most 1.5 times that; the zigzag underlay's forward and back legs, 2).
 */
function zigzagPoints(
  l: Layout,
  spacing: number,
  offMM: readonly [number, number],
  offProp: readonly [number, number],
  maxLen: number | null,
  splitFactor: number,
): { points: number; reach: number } {
  const n = pairs(l, spacing);
  const [r0, r1] = reach(offMM, offProp, l.maxRow);
  const row = l.maxRow + r0 + r1;
  let points = 3 * n;
  if (maxLen) {
    // rows, then diagonals (next row + rail step + both ends' offsets), then the rail steps
    const splitLen = splitFactor * (2 * n * (row + Math.max(r0, r1)) + l.len0 + l.len1);
    points += splitLen / maxLen + 2 * splitFactor * n;
  }
  return { points, reach: Math.max(r0, r1) };
}

/** Points of an even running stitch over a polyline of `pts` points and length `len`. */
function runningPoints(pts: number, len: number, stitchLen: number): number {
  return (2 * len) / stitchLen + 2 * pts + 2;
}

/**
 * Upper estimate of the stitches `satinStitches` makes from `sections` (plus the endpoint
 * geometry `stitchSatin` builds when `usesEnds`). Linear in the sections' vertex count. Can be
 * Infinity or NaN for absurd geometry; the caller treats anything not <= the budget as over it.
 */
export function estimateSatinStitches(
  sections: Sections,
  p: SatinParams,
  usesEnds: boolean,
  /** Summed distance from each start/end command point to the satin: each adds a runner. */
  commandReachMM = 0,
): number {
  if (sections.length === 0) return 0;
  const l = layout(sections);
  const pull: [number, number] = [p.pullCompPercent[0] / 100, p.pullCompPercent[1] / 100];

  // top layer: the zigzag method plots at half spacing and keeps one point per pair
  const top = zigzagPoints(
    l,
    p.satinMethod === 'zigzag' ? p.zigzagSpacingMM / 2 : p.zigzagSpacingMM,
    p.pullCompMM,
    pull,
    p.maxStitchLengthMM,
    p.satinMethod === 'e_stitch' ? 1.5 : 1,
  );
  let total = top.points;
  let maxReach = top.reach;
  let extension = 0;

  // the centre line: points between the rails, so it is no longer than both rails together
  const centre = (stitchLen: number): number =>
    runningPoints(pairs(l, p.runningStitchToleranceMM), l.len0 + l.len1, stitchLen);

  if (p.centerWalk) total += p.centerWalkRepeats * centre(p.centerWalkStitchLengthMM);

  if (p.contourUnderlay) {
    const n = pairs(l, p.contourStitchToleranceMM);
    const prop: [number, number] = [p.contourInsetPercent[0] / 100, p.contourInsetPercent[1] / 100];
    const [r0, r1] = reach(p.contourInsetMM, prop, l.maxRow);
    total += runningPoints(n, l.len0 + 2 * r0 * n, p.contourStitchLengthMM);
    total += runningPoints(n, l.len1 + 2 * r1 * n, p.contourStitchLengthMM);
    maxReach = Math.max(maxReach, r0, r1);
    // a negative inset is applied as push compensation and lengthens both sides
    extension = Math.max(0, -p.contourInsetMM[0], -p.contourInsetMM[1]);
  }

  if (p.zigzagUnderlay) {
    const insetMM = p.zigzagUnderlayInsetMM ?? [p.contourInsetMM[0] / 2, p.contourInsetMM[1] / 2];
    const insetPct = p.zigzagUnderlayInsetPercent ?? [
      p.contourInsetPercent[0] / 2,
      p.contourInsetPercent[1] / 2,
    ];
    // forward and back legs together are one zigzag over every pair
    const under = zigzagPoints(
      l,
      p.zigzagUnderlaySpacingMM / 2,
      insetMM,
      [insetPct[0] / 100, insetPct[1] / 100],
      p.zigzagUnderlayMaxStitchLengthMM,
      2,
    );
    total += under.points;
    maxReach = Math.max(maxReach, under.reach);
  }

  // the longest possible jump between any two points the layers make
  const span = l.diag + 2 * (maxReach + extension);
  const runner = span / p.runningStitchLengthMM + 1;

  if (usesEnds) {
    // ladder and compensated shape (two zigzag plots), the offset centre line and two runners
    // along it (start runner, far-end runner)
    const n = pairs(l, p.zigzagSpacingMM);
    const line = centre(p.runningStitchLengthMM);
    total += 4 * n + line + 2 * (line + runner);
  }

  // joins between layers and groups (at most a dozen groups with an end point, plus the joins
  // inside the contour and zigzag underlays)
  total += 16 * runner;
  // a command point is used as given, so the runners joining it to the satin (a few per layer) are as long as it is far
  total += 8 * (commandReachMM / p.runningStitchLengthMM + 1);
  return total;
}
