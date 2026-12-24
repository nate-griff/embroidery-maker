// The coverage check of algorithm 7 (K§3.8 step 3): how much of a part the stitches cover, and how
// much lands beyond it. Original code (no upstream source). Split out of emit.ts (#58, #59).

import type { FabricPreset } from '../design/fabrics';
import type { Geom, GeomHandle, PolygonRings } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import type { StitchGroup } from '../stitchPlan/types';
import type { OutlineParams } from './params';

/** K§3.8 step 3: each stitch segment is buffered by half the thread width. */
export const COVERAGE_BUFFER_MM = 0.2;
/** satinParamsFor adds this to the fabric's pull (fabric-map.ts). */
const SATIN_PULL_EXTRA_MM = 0.05;
/** Coverage band slack for rounding and the buffer's polygonal arcs. Chosen here. */
const COVERAGE_SLACK_MM = 0.1;
/** Arc segments per quarter circle in the coverage buffers (speed over a smoother outline). */
const COVERAGE_QUAD_SEGS = 4;

/**
 * The band round the part where stitches may land by design: the widest pull compensation the
 * fabric gives (satin: pull + 0.05 mm), plus the coverage buffer and a small slack.
 */
export function coverageBandMM(fabric: FabricPreset): number {
  return fabric.pull + SATIN_PULL_EXTRA_MM + COVERAGE_BUFFER_MM + COVERAGE_SLACK_MM;
}

/** Each group's stitches as a polyline. */
export function linesOf(groups: StitchGroup[]): Pt[][] {
  return groups.map((g) => g.stitches.map((s) => ({ x: s.x, y: s.y })));
}

/** The most stray coverage a part may have: max(coverageStrayMaxMM2, coverageStrayMaxShare × area). */
export function strayCapMM2(p: OutlineParams, areaMM2: number): number {
  return Math.max(p.coverageStrayMaxMM2, p.coverageStrayMaxShare * areaMM2);
}

/** What `measureCoverage` finds. */
export interface Coverage {
  /** |C ∩ P| / (|P| + strayMM2), in [0, 1]. */
  iou: number;
  /** |C − (P ⊕ band)|: coverage beyond the band, holes and counters included. */
  strayMM2: number;
  /** |P|. */
  areaMM2: number;
}

/**
 * The stitched coverage C (every segment of `lines` buffered by COVERAGE_BUFFER_MM) against the
 * part polygons P. Coverage inside the `bandMM` band round P (pull compensation, by design)
 * counts neither way: iou = |C ∩ P| / (|P| + |C − (P ⊕ band)|). A missing stretch lowers the top;
 * stitches beyond the band (a satin across a gap, a fill over a hole) are `strayMM2`, which the
 * caller also caps on its own (strayCapMM2), so they cannot hide in the IoU's slack. An empty P
 * gives iou 1; no lines give iou 0.
 * @internal Exported for the tests.
 */
export function measureCoverage(
  lines: Pt[][],
  polys: PolygonRings[],
  bandMM: number,
  geom: Geom,
): Coverage {
  const pts = lines.filter((l) => l.some((q) => q.x !== l[0]!.x || q.y !== l[0]!.y));
  const owned: GeomHandle[] = [];
  try {
    const part = geom.multiPolygon(polys);
    owned.push(part);
    const areaP = geom.area(part);
    if (!(areaP > 0)) return { iou: 1, strayMM2: 0, areaMM2: 0 };
    if (pts.length === 0) return { iou: 0, strayMM2: 0, areaMM2: areaP };
    const cover = bufferLines(pts, geom);
    owned.push(cover);
    const inside = geom.intersection(cover, part);
    owned.push(inside);
    const grown = geom.buffer(part, bandMM, COVERAGE_QUAD_SEGS);
    owned.push(grown);
    const outside = geom.difference(cover, grown);
    owned.push(outside);
    const stray = geom.area(outside);
    const iou = Math.min(1, Math.max(0, geom.area(inside) / (areaP + stray)));
    return { iou, strayMM2: stray, areaMM2: areaP };
  } finally {
    geom.dispose(...owned);
  }
}

/**
 * Every line buffered by COVERAGE_BUFFER_MM, as one polygon: each line on its own, then their
 * union. That is the buffer of their MultiLineString (a MultiLineString's buffer is the union of
 * its lines'; areas agree to about 1e-9 mm²), but a cascaded union of the lines' buffers is about
 * 2.4 times faster than one buffer over a fill's many overlapping rows (#161: dancing-script's
 * 20-letter word spent half its time here).
 */
function bufferLines(lines: Pt[][], geom: Geom): GeomHandle {
  if (lines.length === 1) {
    const line = geom.lineString(lines[0]!);
    try {
      return geom.buffer(line, COVERAGE_BUFFER_MM, COVERAGE_QUAD_SEGS);
    } finally {
      geom.dispose(line);
    }
  }
  const polys: PolygonRings[] = [];
  for (const l of lines) {
    const line = geom.lineString(l);
    try {
      const buffered = geom.buffer(line, COVERAGE_BUFFER_MM, COVERAGE_QUAD_SEGS);
      try {
        polys.push(...geom.polygonRings(buffered));
      } finally {
        geom.dispose(buffered);
      }
    } finally {
      geom.dispose(line);
    }
  }
  const all = geom.multiPolygon(polys);
  try {
    return geom.unaryUnion(all);
  } finally {
    geom.dispose(all);
  }
}

/** `measureCoverage(...).iou`. @internal Exported for the tests. */
export function coverageIou(
  lines: Pt[][],
  polys: PolygonRings[],
  bandMM: number,
  geom: Geom,
): number {
  return measureCoverage(lines, polys, bandMM, geom).iou;
}
