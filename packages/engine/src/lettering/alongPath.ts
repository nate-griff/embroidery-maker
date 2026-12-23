// Ported from Ink/Stitch v3.3.0 lib/extensions/lettering_along_path.py (GPL-3)
// Text along a path (L§2.8): `glyphs_along_path` (TAP:133-140), `transform_glyphs` (TAP:142-207),
// `_get_baseline` (TAP:209-218) and `get_start_position` (TAP:237-243), in mm. Each glyph gets a
// rigid `rotate(angle, first) · translate(first − (left, baseline))`; glyphs are not warped.
// Glyphs are walked in reading order; the dead `backwards` branch (TAP:144, always False, L§2.8)
// is dropped. Upstream's rtl reversal (TAP:164-171) is not needed: bundled fonts are ltr.

import { InvalidPlanError } from '../errors';
import type { Geom, GeomHandle } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import { cumulativeLengths, interpolate } from '../geometry/polyline';
import { multiply, type Matrix } from '../geometry/transform';

export type TextPosition = 'left' | 'center' | 'right' | 'stretch';
export type VerticalAlignment = 'above' | 'below' | 'baseline';

/** One text line: its words in reading order, each a list of glyph bboxes in mm, [minX, minY, maxX, maxY]. */
export interface AlongPathLine {
  words: { bbox: [number, number, number, number] }[][];
}

export interface AlongPathOptions {
  position: TextPosition;
  vertical: VerticalAlignment;
  /** The distance between line paths and between 'baseline' baselines, mm. */
  linePitchMM: number;
}

export interface AlongPathResult {
  /** `matrices[line][word][glyph]`, mm to mm, applied after the glyph's own placement. */
  matrices: Matrix[][][];
  /** The most any line is longer than its path, mm; 0 when every line fits. */
  overflowMM: number;
  /** That line's width and its path's length, mm (0 and 0 when nothing overflows). */
  textMM: number;
  pathMM: number;
}

const POSITIONS: readonly string[] = ['left', 'center', 'right', 'stretch'];
const VERTICALS: readonly string[] = ['above', 'below', 'baseline'];

/** A line's path: its length and shapely's `interpolate`, or null for an empty offset curve. */
interface LinePath {
  length: number;
  at(d: number): Pt | null;
}

/** Line 0 follows the path itself (pure TS). */
function polylinePath(path: Pt[]): LinePath {
  const cum = cumulativeLengths(path);
  const length = cum[cum.length - 1]!;
  return {
    length,
    // upstream quirk: shapely's interpolate measures a negative distance from the path's end
    // (GEOS LengthIndexedLine), so an overflowing 'center' or 'right' line, or a 'stretch' with
    // negative slack, wraps its first glyphs to the far part of the path.
    at: (d) => interpolate(path, d < 0 ? d + length : d, cum),
  };
}

/**
 * Line i > 0 follows an offset curve of the path; GEOS interpolates it as shapely does.
 * Deviation: the curve is offset once from the original path, by i × pitch (see
 * alongPathTransforms); upstream offsets the previous line's curve again for each line
 * (`path = path.offset_curve(line_offset)`, TAP:139-140), which can differ on a curved path.
 */
function offsetPath(geom: Geom, curve: GeomHandle): LinePath {
  if (geom.isEmpty(curve)) return { length: 0, at: () => null };
  return { length: geom.length(curve), at: (d) => geom.interpolate(curve, d) };
}

function checkBBox(b: readonly number[]): void {
  if (b.length !== 4 || !b.every((v) => Number.isFinite(v))) {
    throw new InvalidPlanError(`glyph bbox must be 4 finite numbers, got [${b.join(', ')}]`);
  }
}

/**
 * TAP:142-207 for one line on its path: the matrices of its glyphs and how much the line is longer
 * than the path.
 */
function transformGlyphs(
  line: AlongPathLine,
  lp: LinePath,
  baselineFor: (box: [number, number, number, number]) => number,
  position: TextPosition,
): { matrices: Matrix[][]; textWidth: number } {
  const glyphs = line.words.flat();
  const matrices: Matrix[][] = line.words.map(() => []);
  if (glyphs.length === 0) return { matrices, textWidth: 0 };
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { bbox } of glyphs) {
    x0 = Math.min(x0, bbox[0]);
    y0 = Math.min(y0, bbox[1]);
    x1 = Math.max(x1, bbox[2]);
    y1 = Math.max(y1, bbox[3]);
  }
  const textWidth = x1 - x0;
  const textBaseline = baselineFor([x0, y0, x1, y1]);

  let stretchSpace = 0;
  if (position === 'stretch') {
    // TAP:147-153: the slack goes into every glyph gap and every word gap.
    const totalStretchSpaces = glyphs.length - 1 + (line.words.length - 1);
    // Deviation: upstream divides by zero for a one-glyph, one-word line; we space by 0.
    stretchSpace = totalStretchSpaces > 0 ? (lp.length - textWidth) / totalStretchSpaces : 0;
  }

  // TAP:237-243
  let distance = 0;
  if (position === 'center') distance = (lp.length - textWidth) / 2;
  if (position === 'right') distance = lp.length - textWidth;

  let oldRight: number | null = null;
  line.words.forEach((word, w) => {
    for (const { bbox } of word) {
      const [left, , right] = bbox;
      const width = right - left;
      if (oldRight !== null) distance += left - oldRight + stretchSpace;
      const newDistance = distance + width;
      const first = lp.at(distance);
      const last = lp.at(newDistance);
      if (first === null || last === null) {
        // TAP:190-192: an unusable path leaves the glyph where it is (and the walk unchanged).
        matrices[w]!.push([1, 0, 0, 1, 0, 0]);
        continue;
      }
      const angle = Math.atan2(last.y - first.y, last.x - first.x);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      // TAP:194-197: rotate(angle, first) · translate(first − (left, baseline))
      //   = translate(first) · rotate(angle) · translate(−left, −baseline)
      matrices[w]!.push(
        multiply([cos, sin, -sin, cos, first.x, first.y], [1, 0, 0, 1, -left, -textBaseline]),
      );
      distance = newDistance;
      oldRight = right;
    }
    distance += stretchSpace;
  });
  return { matrices, textWidth };
}

/**
 * Places the glyphs of `lines` along `path` (mm), as Ink/Stitch's "Text along path" does (L§2.8).
 * Line 0 follows the path; line i > 0 follows `geom.offsetCurve(path, i × linePitchMM)`, so more
 * than one line needs `geom`. Throws InvalidPlanError for a path with fewer than 2 points, a
 * non-finite point, bbox or pitch, an unknown position or vertical alignment, and for several
 * lines without `geom`. GEOS failures throw `Error("GEOS <op> failed")`.
 */
export function alongPathTransforms(
  lines: AlongPathLine[],
  path: Pt[],
  opts: AlongPathOptions,
  geom?: Geom,
): AlongPathResult {
  const { position, vertical, linePitchMM } = opts;
  if (!POSITIONS.includes(position)) {
    throw new InvalidPlanError(`unknown text position ${String(position)}`);
  }
  if (!VERTICALS.includes(vertical)) {
    throw new InvalidPlanError(`unknown vertical alignment ${String(vertical)}`);
  }
  if (!Number.isFinite(linePitchMM)) {
    throw new InvalidPlanError(`linePitchMM must be finite, got ${linePitchMM}`);
  }
  if (path.length < 2) throw new InvalidPlanError('a text path needs at least 2 points');
  for (const q of path) {
    if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) {
      throw new InvalidPlanError(`text path has a non-finite point (${q.x}, ${q.y})`);
    }
  }
  for (const line of lines) for (const word of line.words) for (const g of word) checkBBox(g.bbox);
  if (lines.length > 1 && geom === undefined) {
    throw new InvalidPlanError(
      'several lines of path text need geometry (GEOS) to offset the path',
    );
  }

  const out: AlongPathResult = { matrices: [], overflowMM: 0, textMM: 0, pathMM: 0 };
  // One GEOS line string of the path for every offset line (#46), freed after the last.
  const base = lines.length > 1 ? geom!.lineString(path) : undefined;
  try {
    lines.forEach((line, i) => {
      // TAP:209-218
      const baselineFor = ([, top, , bottom]: [number, number, number, number]): number =>
        vertical === 'below' ? top : vertical === 'baseline' ? linePitchMM * i : bottom;
      let r: { matrices: Matrix[][]; textWidth: number; length: number };
      if (i === 0) {
        const lp = polylinePath(path);
        r = { ...transformGlyphs(line, lp, baselineFor, position), length: lp.length };
      } else {
        const g = geom!;
        let curve: GeomHandle | undefined;
        try {
          // Deviation: one offset of the original path per line, not upstream's cumulative
          // offset of the previous line's curve (TAP:139-140; AGENTS.md deviation row).
          curve = g.offsetCurve(base!, i * linePitchMM);
          const lp = offsetPath(g, curve);
          r = { ...transformGlyphs(line, lp, baselineFor, position), length: lp.length };
        } finally {
          if (curve !== undefined) g.dispose(curve);
        }
      }
      out.matrices.push(r.matrices);
      const overflow = r.textWidth - r.length;
      if (line.words.some((w) => w.length > 0) && overflow > out.overflowMM) {
        out.overflowMM = overflow;
        out.textMM = r.textWidth;
        out.pathMM = r.length;
      }
    });
  } finally {
    if (base !== undefined) geom!.dispose(base);
  }
  return out;
}
