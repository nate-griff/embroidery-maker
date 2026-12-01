// Ported from Ink/Stitch v3.3.0 lib/stitches/running_stitch.py (GPL-3)
//
// Running stitch (even-length, curve-aware) and bean stitch. Units are float millimetres; the
// algorithm itself is unit-agnostic, so lengths and tolerances arrive already converted. The only
// constants are the unitless angle slack (1e-6 rad), the unitless parameter slack, and the
// 0.000001 stitch-length rounding correction, which upstream applies in px (1e-6 px = 2.6e-7 mm);
// we keep 1e-6 as-is (now mm), which is a negligible, equally harmless correction.
// Polyline maths (distance, interpolation) is done directly here rather than through shapely/GEOS.

import { type Pt } from '../geometry/point';
import { InvalidPlanError } from '../errors';

/** Smallest stitch length / tolerance accepted (mm), like upstream's minimum; guards against runaway output. */
const MIN_LENGTH_MM = 0.01;

/** Validate and clamp a stitch-length pattern: non-empty, each entry finite and > 0, then >= 0.01 mm. */
function checkedLengths(stitchLength: readonly number[]): number[] {
  if (stitchLength.length === 0) throw new InvalidPlanError('stitch length list is empty');
  return stitchLength.map((l) => {
    if (!Number.isFinite(l) || l <= 0) throw new InvalidPlanError(`invalid stitch length ${l}`);
    return Math.max(l, MIN_LENGTH_MM);
  });
}

function checkedTolerance(tolerance: number): number {
  if (!Number.isFinite(tolerance)) throw new InvalidPlanError(`invalid tolerance ${tolerance}`);
  return Math.max(tolerance, MIN_LENGTH_MM);
}

const TAU = Math.PI * 2;

/** Python-style modulo: the result takes the sign of the divisor (non-negative for TAU). */
const mod = (x: number, m: number): number => ((x % m) + m) % m;

const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Modular interval containing either the entire circle or less than half of it.
 *
 * Partially based on https://fgiesen.wordpress.com/2015/09/24/intervals-in-modular-arithmetic/
 */
export class AngleInterval {
  constructor(
    readonly a: number,
    readonly b: number,
    readonly isAll: boolean = false,
  ) {}

  /** An interval containing all angles. */
  static allAngles(): AngleInterval {
    return new AngleInterval(0, TAU, true);
  }

  /** Interval of directions from the origin that hit a ball of radius `epsilon` centred at `p`. */
  static fromBall(p: Pt, epsilon: number): AngleInterval {
    const d = Math.hypot(p.x, p.y);
    if (d <= epsilon) return AngleInterval.allAngles();
    const center = Math.atan2(p.y, p.x);
    const delta = Math.asin(epsilon / d);
    return new AngleInterval(center - delta, center + delta);
  }

  /** Interval of directions swept by the segment a-b as seen from the origin. */
  static fromSegment(a: Pt, b: Pt): AngleInterval | null {
    const angleA = Math.atan2(a.y, a.x);
    const angleB = Math.atan2(b.y, b.x);
    const diff = mod(angleB - angleA, TAU);
    if (diff === 0 || diff === Math.PI) return null;
    // slightly larger than normal to avoid rounding error
    if (diff < Math.PI) return new AngleInterval(angleA - 1e-6, angleB + 1e-6);
    return new AngleInterval(angleB - 1e-6, angleA + 1e-6);
  }

  containsAngle(angle: number): boolean {
    if (this.isAll) return true;
    return mod(angle - this.a, TAU) <= mod(this.b - this.a, TAU);
  }

  containsPoint(p: Pt): boolean {
    return this.containsAngle(Math.atan2(p.y, p.x));
  }

  intersect(other: AngleInterval | null): AngleInterval | null {
    // assume that each interval contains less than half the circle (or all of it)
    if (other === null) return null;
    if (this.isAll) return other;
    if (other.isAll) return this;
    if (this.containsAngle(other.a)) {
      if (other.containsAngle(this.b)) return new AngleInterval(other.a, this.b);
      return new AngleInterval(other.a, other.b);
    }
    if (other.containsAngle(this.a)) {
      if (this.containsAngle(other.b)) return new AngleInterval(this.a, other.b);
      return new AngleInterval(this.a, this.b);
    }
    return null;
  }

  /** Cut segment a-b at the boundary of this interval (seen from `origin`). */
  cutSegment(origin: Pt, a: Pt, b: Pt): Pt | null {
    if (this.isAll) return null;
    const segArc = AngleInterval.fromSegment(
      { x: a.x - origin.x, y: a.y - origin.y },
      { x: b.x - origin.x, y: b.y - origin.y },
    );
    if (segArc === null) return a; // b is exactly behind origin from a
    if (segArc.containsAngle(this.a)) return cutSegmentWithAngle(origin, this.a, a, b);
    if (segArc.containsAngle(this.b)) return cutSegmentWithAngle(origin, this.b, a, b);
    return null;
  }
}

/** Cut segment a-b at its intersection with a ray from `origin` at `angle`. The crossing must lie inside the segment. */
export function cutSegmentWithAngle(origin: Pt, angle: number, a: Pt, b: Pt): Pt {
  const px = a.x - origin.x;
  const py = a.y - origin.y;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const cx = Math.cos(angle);
  const cy = Math.sin(angle);
  const t = (py * cx - px * cy) / (dx * cy - dy * cx);
  if (!(t >= -0.000001 && t <= 1.000001)) {
    throw new Error(`cutSegmentWithAngle returned a parameter of ${t}`);
  }
  return { x: a.x + dx * t, y: a.y + dy * t };
}

/** Cut segment a-b at its intersection with a circle at `origin`. Point a must be inside the circle and b outside. */
export function cutSegmentWithCircle(origin: Pt, r: number, a: Pt, b: Pt): Pt {
  const px = a.x - origin.x;
  const py = a.y - origin.y;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const p2 = px * px + py * py;
  const d2 = dx * dx + dy * dy;
  const r2 = r * r;
  const pd = px * dx + py * dy;
  // r2 = p2 + 2*pd*t + d2*t*t, quadratic formula
  const t = (Math.sqrt(pd * pd + r2 * d2 - p2 * d2) - pd) / d2;
  if (!(t >= -0.000001 && t <= 1.000001)) {
    throw new Error(`cutSegmentWithCircle returned a parameter of ${t}`);
  }
  return { x: a.x + dx * t, y: a.y + dy * t };
}

/**
 * Take a single stitch based on the Zhao-Saalfeld curve simplification algorithm.
 *
 * Based on: https://cartogis.org/docs/proceedings/archive/auto-carto-13/pdf/
 * linear-time-sleeve-fitting-polyline-simplification-algorithms.pdf
 * Adds early termination condition based on stitch length.
 */
export function takeStitch(
  start: Pt,
  points: readonly Pt[],
  idx: number,
  stitchLength: number,
  tolerance: number,
): [Pt | null, number | null] {
  if (idx >= points.length) return [null, null];

  let sleeve: AngleInterval = AngleInterval.allAngles();
  let last = start;
  for (let i = idx; i < points.length; i++) {
    const p = points[i]!;
    const v = { x: p.x - start.x, y: p.y - start.y };
    if (sleeve.containsPoint(v)) {
      if (dist(start, p) < stitchLength) {
        // intersect() only returns null for a null argument, and fromBall never returns null
        sleeve = sleeve.intersect(AngleInterval.fromBall(v, tolerance))!;
        last = p;
        continue;
      }
      return [cutSegmentWithCircle(start, stitchLength, last, p), i];
    }
    let cut = sleeve.cutSegment(start, last, p);
    // Upstream would raise on a null cut (distance of None); we fall back to the previous point.
    if (cut === null) cut = last;
    if (dist(start, cut) > stitchLength) {
      cut = cutSegmentWithCircle(start, stitchLength, last, p);
    }
    return [cut, i];
  }
  return [points[points.length - 1]!, null];
}

/**
 * Split a curve into even-length stitches while handling curves correctly.
 * Includes the end point but not the start point. `pos` is the index into the stitch length pattern.
 */
export function stitchCurveEvenly(
  points: readonly Pt[],
  stitchLength: readonly number[],
  tolerance: number,
  pos = 0,
): [Pt[], number] {
  stitchLength = checkedLengths(stitchLength);
  tolerance = checkedTolerance(tolerance);
  if (points.length < 2) return [[], pos];
  const distLeft = new Array<number>(points.length).fill(0);
  for (let j = points.length - 2; j >= 0; j--) {
    distLeft[j] = distLeft[j + 1]! + dist(points[j]!, points[j + 1]!);
  }

  let i: number | null = 1;
  let last = points[0]!;
  const stitches: Pt[] = [];
  while (i !== null && i < points.length) {
    const d = dist(last, points[i]!) + distLeft[i]!;
    if (d === 0) return [stitches, pos];
    // correction for rounding error
    const stitchLen = d / Math.ceil(d / stitchLength[pos]!) + 0.000001;

    const [stitch, newIdx] = takeStitch(last, points, i, stitchLen, tolerance);
    i = newIdx;
    if (stitch !== null) {
      stitches.push(stitch);
      last = stitch;
      pos += 1;
      if (pos > stitchLength.length - 1) pos = 0;
    }
  }
  return [stitches, pos];
}

/**
 * Split a path at obvious corner points so they get stitched exactly.
 *
 * `minLen` controls the minimum length after splitting for which it won't split again, used to
 * avoid creating large numbers of corner points when encountering micro-messes.
 */
export function pathToCurves(points: Pt[], minLen: number): Pt[][] {
  if (points.length < 3) return [points];
  const curves: Pt[][] = [];

  let last = 0;
  let lastSeg = { x: points[1]!.x - points[0]!.x, y: points[1]!.y - points[0]!.y };
  let segLen = Math.hypot(lastSeg.x, lastSeg.y);
  for (let i = 1; i < points.length - 1; i++) {
    // vectors of the last and next segments
    const a = lastSeg;
    const b = { x: points[i + 1]!.x - points[i]!.x, y: points[i + 1]!.y - points[i]!.y };
    const aa = a.x * a.x + a.y * a.y;
    const bb = b.x * b.x + b.y * b.y;
    const ab = a.x * b.x + a.y * b.y;
    const aabb = aa * bb;
    const abab = ab * Math.abs(ab);

    // Test if the turn angle from vectors a to b is more than 45 degrees.
    // Optimized version of checking if cos(angle(a,b)) <= sqrt(0.5) and is defined
    if (aabb > 0 && abab <= 0.5 * aabb) {
      if (segLen >= minLen) {
        curves.push(points.slice(last, i + 1));
        last = i;
      }
      segLen = 0;
    }

    if (bb > 0) lastSeg = b;
    segLen += Math.sqrt(bb);
  }

  curves.push(points.slice(last));
  return curves;
}

/**
 * Turn a continuous path into a running stitch with even length (upstream `adapt_to_length=True`).
 *
 * Creates stitches as close to even length as possible (including first and last segments),
 * keeping within the tolerance of the path.
 */
export function evenRunningStitch(
  points: Pt[],
  stitchLength: readonly number[],
  tolerance: number,
): Pt[] {
  const lengths = checkedLengths(stitchLength);
  const tol = checkedTolerance(tolerance);
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
      throw new InvalidPlanError('non-finite coordinate in running stitch path');
    }
  }
  if (points.length === 0) return [];
  const stitches: Pt[] = [points[0]!];
  let pos = 0;
  // Segments longer than twice tolerance are usually forced
  for (const curve of pathToCurves(points, 2 * tol)) {
    const [s, newPos] = stitchCurveEvenly(curve, lengths, tol, pos);
    pos = newPos;
    for (const p of s) stitches.push(p);
  }
  return stitches;
}

/**
 * Generate bean stitch from a set of stitches: each stitch is backtracked to make it heavier.
 *
 * `repeats` is a repeating pattern, e.g. [0, 1, 3] doesn't repeat the first stitch, goes back and
 * forth once on the second, three times on the third, and starts over at the fourth.
 * An empty `repeats` list is treated as `[0]` (no repeats). Entries must be non-negative integers,
 * otherwise InvalidPlanError. (Upstream's `tags_to_ignore` is not ported; this engine has no stitch tags.)
 */
export function beanStitch(stitches: Pt[], repeats: readonly number[]): Pt[] {
  for (const r of repeats) {
    if (!Number.isInteger(r) || r < 0)
      throw new InvalidPlanError(`invalid bean stitch repeat ${r}`);
  }
  if (repeats.length === 0) repeats = [0];
  if (stitches.length < 2) return stitches;
  const n = repeats.length;
  const out: Pt[] = [stitches[0]!];
  for (let i = 1; i < stitches.length; i++) {
    const stitch = stitches[i]!;
    out.push(stitch);
    const reps = repeats[(i - 1) % n]!;
    for (let r = 0; r < reps; r++) {
      // extend with a copy of the last two stitches (backtrack and go forward again)
      const prev = out[out.length - 2]!;
      const cur = out[out.length - 1]!;
      out.push(prev, cur);
    }
  }
  return out;
}

/** Repeat a stitch list `repeats` times, reversing every other pass (as `Stroke.running_stitch`). */
export function repeatPasses(stitches: Pt[], repeats: number): Pt[] {
  if (!Number.isFinite(repeats)) throw new InvalidPlanError(`invalid repeats ${repeats}`);
  const passes = Math.max(1, Math.floor(repeats));
  const out: Pt[] = [];
  for (let i = 0; i < passes; i++) {
    if (i % 2 === 1) {
      for (let j = stitches.length - 1; j >= 0; j--) out.push(stitches[j]!);
    } else {
      for (const p of stitches) out.push(p);
    }
  }
  return out;
}
