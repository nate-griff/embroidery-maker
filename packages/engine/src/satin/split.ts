// Ported from Ink/Stitch v3.3.0 lib/elements/satin_column.py (get_split_points and friends,
// line 1823; inset_short_stitches_sawtooth, line 1885) and lib/stitches/running_stitch.py
// (split_segment_even_n, split_segment_even_dist, split_segment_stagger_phase, lines 26-89) (GPL-3)
//
// Randomness is not ported: no jitter, no random phase, and min_random_split_length is always the
// max stitch length (its upstream default, SC:217-220).

import { InvalidPlanError } from '../errors';
import { dist, type Pt } from '../geometry/point';
import { offsetPoints } from './offset';
import type { Pair, SatinParams } from './types';

/** shapely `LineString((a, b)).interpolate(d)`: the point `d` along a->b, clamped to the segment. */
function along(a: Pt, b: Pt, d: number, len: number): Pt {
  if (len === 0) return a;
  const t = Math.max(0, Math.min(1, d / len));
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** shapely `LineString((a, b)).project(q)`: distance along a->b of q's nearest point. */
function projectOnSegment(a: Pt, b: Pt, q: Pt): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const len = Math.hypot(vx, vy);
  if (len === 0) return 0;
  const d = ((q.x - a.x) * vx + (q.y - a.y) * vy) / len;
  return Math.max(0, Math.min(len, d));
}

/** Split a->b into `segments` even parts and return the inner points (RS:26-40, no jitter). */
export function splitSegmentEvenN(a: Pt, b: Pt, segments: number): Pt[] {
  if (segments <= 1) return [];
  const len = dist(a, b);
  const out: Pt[] = [];
  for (let k = 1; k < segments; k++) out.push(along(a, b, (k / segments) * len, len));
  return out;
}

/** Split a->b into even parts no longer than `maxLength` (RS:43-47). */
export function splitSegmentEvenDist(a: Pt, b: Pt, maxLength: number): Pt[] {
  return splitSegmentEvenN(a, b, Math.ceil(dist(a, b) / maxLength));
}

/**
 * Above this many leading steps outside the keep-window, the stagger loop jumps to the window
 * instead of walking up to it (final review I1). Walking keeps upstream's `pos += segmentLength`
 * accumulation bit for bit; the jump computes `phase + k * segmentLength` once, which can differ
 * from the accumulated value in the last bits. No hoop-scale row skips this many steps.
 */
const STAGGER_EXACT_SKIP_STEPS = 16;

/**
 * Points every `segmentLength` along a->b, phase-shifted by `(segmentNum / staggers) mod 1` of
 * a segment, keeping only positions strictly between `minVal` and `maxVal` (RS:66-89).
 *
 * deviation (final review I1): the loop is clipped to the keep-window. It stops at `maxVal` and,
 * when more than STAGGER_EXACT_SKIP_STEPS steps lie before `minVal`, starts just below it, so the
 * work is the output, not the segment length / step. Throws InvalidPlanError when the step no
 * longer advances the position (a segment over about 2^52 steps long).
 */
export function splitSegmentStaggerPhase(
  a: Pt,
  b: Pt,
  segmentLength: number,
  staggers: number,
  segmentNum: number,
  minVal = 0,
  maxVal: number | null = null,
): Pt[] {
  const len = dist(a, b);
  // Python `%` on floats: the result takes the divisor's sign, so it is in [0, 1)
  const phase = (((segmentNum / staggers) % 1) + 1) % 1;
  // positions only grow, so none at or past `end` is kept (upstream walks on to `len`)
  const end = Math.min(len, maxVal ?? len);
  const out: Pt[] = [];
  let pos = phase * segmentLength;
  // one step short of the first step past minVal, so rounding never skips a kept position
  const skip = Math.floor((minVal - pos) / segmentLength) - 1;
  if (skip > STAGGER_EXACT_SKIP_STEPS) pos += skip * segmentLength;
  for (; pos < end; pos += segmentLength) {
    if (pos > minVal) out.push(along(a, b, pos, len));
    if (pos + segmentLength === pos) {
      throw new InvalidPlanError('satin split step is too small for the stitch length');
    }
  }
  return out;
}

/**
 * Split points for one satin stitch a->b (`get_split_points`, SC:1823). `aShort`/`bShort` are the
 * short-stitch-inset ends. `count` carries the previous row's segment count into the next diagonal
 * (default method only). Returns `[points, count]`; count is null for simple/staggered.
 */
export function splitPoints(
  a: Pt,
  b: Pt,
  aShort: Pt,
  bShort: Pt,
  p: SatinParams,
  count: number | null,
  rowNum: number,
  fromEnd: boolean,
): [Pt[], number | null] {
  const length = p.maxStitchLengthMM;
  if (p.splitMethod === 'default') {
    // _get_split_points_default (SC:1831)
    if (!length) return [[], null];
    // deviation: min_random_split_length_mm is not read; it is always the max stitch length, its
    // upstream default (SC:217-220)
    if (dist(a, b) <= length) return [[], 1];
    if (count !== null) return [splitSegmentEvenN(a, b, count), count];
    const pts = splitSegmentEvenDist(a, b, length);
    return [pts, pts.length + 1];
  }
  // simple = staggered with one stagger (SC:1855); staggered (SC:1858)
  const staggers = p.splitMethod === 'simple' ? 1 : p.splitStaggers;
  if (!length || dist(a, b) <= length) return [[], null];
  let [s, e, sShort, eShort] = [a, b, aShort, bShort];
  if (fromEnd) [s, e, sShort, eShort] = [b, a, bShort, aShort];
  const pts = splitSegmentStaggerPhase(
    s,
    e,
    length,
    staggers,
    rowNum,
    projectOnSegment(s, e, sShort),
    projectOnSegment(s, e, eShort),
  );
  if (fromEnd) pts.reverse();
  return [pts, null];
}

/**
 * Sawtooth short-stitch inset (SC:1885-1920). Each rail tracks its own last full-length point;
 * a point nearer than `shortStitchDistanceMM` to it is pulled toward the other rail by the next
 * inset fraction (min(v / 100, 0.5), so never past the column centre).
 */
export function insetShortStitches(pairs: readonly Pair[], p: SatinParams): Pair[] {
  const insets = p.shortStitchInset.map((v) => Math.min(v / 100, 0.5));
  if (!p.shortStitchDistanceMM || insets.length === 0) return [...pairs];
  // random_split_phase is not ported, so the cap always applies for the default method
  const maxLen = p.maxStitchLengthMM;

  const offset = (pt: Pt, other: Pt, last: Pt | null, idx: number): [number, Pt, number] => {
    if (idx >= insets.length) idx = 0;
    let insetMM = insets[idx]! * dist(pt, other);
    // make sure the inset is less than the split stitch length
    if (p.splitMethod === 'default' && maxLen) insetMM = Math.min(insetMM, maxLen / 3);
    if (last === null || dist(pt, last) >= p.shortStitchDistanceMM) return [0, pt, 0];
    // `last` is not updated for an inset point
    return [-insetMM, last, idx + 1];
  };

  const out: Pair[] = [];
  let lastA: Pt | null = null;
  let lastB: Pt | null = null;
  let idxA = 0;
  let idxB = 0;
  for (const [a, b] of pairs) {
    let offA: number;
    let offB: number;
    [offA, lastA, idxA] = offset(a, b, lastA, idxA);
    [offB, lastB, idxB] = offset(b, a, lastB, idxB);
    out.push(offsetPoints(a, b, [offA, offB], [0, 0]));
  }
  return out;
}
