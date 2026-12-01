// GEOS's `GEOSProject` (shapely's `LineString.project`) and a LineString's `GEOSLength` in plain JS,
// for speed (issue #37 round 1): no handle to make, no coordinates to copy into GEOS.
//
// A transcription of GEOS's LengthIndexOfPoint::indexOfFromStart (minIndex −1), with
// LineSegment::distance (Distance::pointToSegment), LineSegment::projectionFactor and
// LengthIndexOfPoint::segmentNearestMeasure, doing the same floating-point operations in the same
// order, so it returns the same double: the first segment at the least distance wins, and the
// measure is the sum of the segment lengths before it plus the projection factor times its length.
// `lineLength` is Length::ofLine the same way. test/geometry/project.test.ts checks both against
// GEOS bit for bit.

import type { Pt } from './point';

/** `Coordinate::distance`: `sqrt(dx * dx + dy * dy)`. */
const distance = (a: Pt, b: Pt): number => {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
};

/** `Distance::pointToSegment(p, a, b)`. */
function pointToSegment(p: Pt, a: Pt, b: Pt): number {
  if (a.x === b.x && a.y === b.y) return distance(p, a);
  const len2 = (b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y);
  const r = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / len2;
  if (r <= 0.0) return distance(p, a);
  if (r >= 1.0) return distance(p, b);
  const s = ((a.y - p.y) * (b.x - a.x) - (a.x - p.x) * (b.y - a.y)) / len2;
  return Math.abs(s) * Math.sqrt(len2);
}

/** `LineSegment::projectionFactor(p)` for the segment `a`-`b`. */
function projectionFactor(p: Pt, a: Pt, b: Pt): number {
  if (p.x === a.x && p.y === a.y) return 0.0;
  if (p.x === b.x && p.y === b.y) return 1.0;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 <= 0) return NaN;
  return ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
}

/**
 * The lengths of a line's segments, as GEOS measures them (`LineSegment::getLength`), for
 * `projectOnto`; compute once per line.
 */
export function segmentLengths(line: readonly Pt[]): Float64Array {
  const n = Math.max(line.length - 1, 0);
  const lengths = new Float64Array(n);
  for (let i = 0; i < n; i++) lengths[i] = distance(line[i]!, line[i + 1]!);
  return lengths;
}

/**
 * `GEOSProject(LineString(line), Point(p))`: the distance along `line` of the point on it nearest
 * `p`. `lengths` is `segmentLengths(line)`. A line of fewer than 2 points gives −1, as GEOS's
 * loop with no segment does.
 */
export function projectOnto(line: readonly Pt[], lengths: Float64Array, p: Pt): number {
  let minDistance = Infinity;
  let ptMeasure = -1.0;
  let segmentStartMeasure = 0.0;
  for (let i = 0; i < lengths.length; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const segLength = lengths[i]!;
    const segDistance = pointToSegment(p, a, b);
    // segmentNearestMeasure
    const projFactor = projectionFactor(p, a, b);
    let segMeasureToPt: number;
    if (projFactor <= 0.0) segMeasureToPt = segmentStartMeasure;
    else if (projFactor <= 1.0) segMeasureToPt = segmentStartMeasure + projFactor * segLength;
    else segMeasureToPt = segmentStartMeasure + segLength;
    if (segDistance < minDistance && segMeasureToPt > -1.0) {
      ptMeasure = segMeasureToPt;
      minDistance = segDistance;
    }
    segmentStartMeasure += segLength;
  }
  return ptMeasure;
}

/**
 * `GEOSLength(LineString(line))` (Length::ofLine): the segment lengths summed in order, 0 for
 * fewer than 2 points (a Point's length).
 */
export function lineLength(line: readonly Pt[]): number {
  let len = 0.0;
  for (let i = 1; i < line.length; i++) len += distance(line[i - 1]!, line[i]!);
  return len;
}

/** Segments per leaf, and children per node, of `LineProjector`'s tree. */
const FANOUT = 8;

/**
 * `projectOnto` for many points on one line: the same double, found through a tree of segment
 * boxes instead of a walk over every segment. The tree packs runs of consecutive segments (a line's
 * neighbours are near each other), so a query visits only the boxes that could hold a segment as
 * close as the best so far. GEOS takes the lowest-index segment of least distance, and its
 * distances are computed, not exact, so a box is passed over only when it is farther than the
 * best distance by a margin far above their rounding error (1e-9 of the largest coordinate of the
 * line or the point: the error grows with both); every segment that could tie is still measured,
 * and the lowest index wins. The measure is the same sequential sum GEOS makes. Where no distance
 * is less than infinity (overflow, or a point that is not finite) it gives −1, as GEOS's walk does.
 */
export class LineProjector {
  private readonly lengths: Float64Array;
  /** `starts[i]`: the sum of the lengths of segments 0 to i − 1, added in order as GEOS does. */
  private readonly starts: Float64Array;
  /** Per level, leaves first: boxes as [minx, miny, maxx, maxy] runs of 4. */
  private readonly levels: Float64Array[] = [];
  /** The largest coordinate magnitude of the line, at least 1. */
  private readonly scale: number;

  constructor(private readonly line: readonly Pt[]) {
    this.lengths = segmentLengths(line);
    const n = this.lengths.length;
    this.starts = new Float64Array(n);
    let sum = 0.0;
    let scale = 1;
    for (let i = 0; i < n; i++) {
      this.starts[i] = sum;
      sum += this.lengths[i]!;
    }
    for (const q of line) scale = Math.max(scale, Math.abs(q.x), Math.abs(q.y));
    this.scale = scale;
    // leaves: FANOUT segments each
    let count = Math.ceil(n / FANOUT);
    let boxes = new Float64Array(count * 4);
    for (let k = 0; k < count; k++) {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      const end = Math.min(n, (k + 1) * FANOUT) + 1; // points k·F to end − 1
      for (let i = k * FANOUT; i < end; i++) {
        const q = line[i]!;
        if (q.x < x0) x0 = q.x;
        if (q.y < y0) y0 = q.y;
        if (q.x > x1) x1 = q.x;
        if (q.y > y1) y1 = q.y;
      }
      boxes.set([x0, y0, x1, y1], k * 4);
    }
    this.levels.push(boxes);
    while (count > 1) {
      const below = boxes;
      const belowCount = count;
      count = Math.ceil(belowCount / FANOUT);
      boxes = new Float64Array(count * 4);
      for (let k = 0; k < count; k++) {
        let x0 = Infinity;
        let y0 = Infinity;
        let x1 = -Infinity;
        let y1 = -Infinity;
        const end = Math.min(belowCount, (k + 1) * FANOUT);
        for (let c = k * FANOUT; c < end; c++) {
          x0 = Math.min(x0, below[c * 4]!);
          y0 = Math.min(y0, below[c * 4 + 1]!);
          x1 = Math.max(x1, below[c * 4 + 2]!);
          y1 = Math.max(y1, below[c * 4 + 3]!);
        }
        boxes.set([x0, y0, x1, y1], k * 4);
      }
      this.levels.push(boxes);
    }
  }

  /** `projectOnto(line, segmentLengths(line), p)`. */
  project(p: Pt): number {
    const n = this.lengths.length;
    if (n === 0) return -1.0;
    let bestDistance = Infinity;
    let bestIndex = -1;
    const margin = 1e-9 * Math.max(this.scale, Math.abs(p.x), Math.abs(p.y));
    const boxDistance = (boxes: Float64Array, k: number): number => {
      const dx = Math.max(boxes[k * 4]! - p.x, 0, p.x - boxes[k * 4 + 2]!);
      const dy = Math.max(boxes[k * 4 + 1]! - p.y, 0, p.y - boxes[k * 4 + 3]!);
      return Math.sqrt(dx * dx + dy * dy);
    };
    const visit = (level: number, k: number): void => {
      if (level === 0) {
        const end = Math.min(n, (k + 1) * FANOUT);
        for (let i = k * FANOUT; i < end; i++) {
          const d = pointToSegment(p, this.line[i]!, this.line[i + 1]!);
          if (d < bestDistance || (d === bestDistance && i < bestIndex)) {
            bestDistance = d;
            bestIndex = i;
          }
        }
        return;
      }
      const below = this.levels[level - 1]!;
      const count = below.length / 4;
      const first = k * FANOUT;
      const end = Math.min(count, first + FANOUT);
      const order: [number, number][] = [];
      for (let c = first; c < end; c++) order.push([boxDistance(below, c), c]);
      order.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      for (const [d, c] of order) {
        if (d > bestDistance + margin) break;
        visit(level - 1, c);
      }
    };
    visit(this.levels.length - 1, 0);
    if (bestIndex < 0) return -1.0;
    // segmentNearestMeasure on the winning segment
    const a = this.line[bestIndex]!;
    const b = this.line[bestIndex + 1]!;
    const start = this.starts[bestIndex]!;
    const segLength = this.lengths[bestIndex]!;
    const projFactor = projectionFactor(p, a, b);
    if (projFactor <= 0.0) return start;
    if (projFactor <= 1.0) return start + projFactor * segLength;
    return start + segLength;
  }
}
