// Ported from Ink/Stitch v3.3.0 lib/lettering/font.py (GPL-3)
// Text to engine elements: layoutText (Task 9), then the caller's `scale(s)` group (L§2.6) and
// `_add_trims` (FO:559-616, L§2.5 step 3). Glyph px become mm as
// `mm = originMM + scale × PX × (p + (x, y))`; glyph `*_mm` params are never scaled. Strokes and
// fills flatten as lib/elements/element.py `flatten` (cspsubdiv at 0.1 document px) and manual
// strokes keep their vertices (lib/elements/stroke.py `_get_paths`). Text along a path (L§2.8)
// composes alongPath.ts's matrices (lib/extensions/lettering_along_path.py) after that placement.

import { satinParamsFromAttributes } from '../elements/satin';
import type { EngineElement } from '../elements/sequence';
import { fillParamsFromAttributes } from '../elements/fill';
import { strokeParamsFromAttributes } from '../elements/stroke';
import { InvalidPlanError } from '../errors';
import { PIXELS_PER_MM, type FillFrame } from '../fill/types';
import { flattenSubpaths } from '../geometry/flatten';
import type { Geom } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import { transformSubpaths, type Subpath } from '../geometry/svgPath';
import { applyMatrix, multiply, type Matrix } from '../geometry/transform';
import { PX } from '../geometry/units';
import type { Thread } from '../plan/types';
import { alongPathTransforms, type AlongPathLine } from './alongPath';
import type { BundleElement } from './bundle';
import type { LoadedFont } from './font';
import { layoutText, type LayoutOptions, type PlacedGlyph, type TextLayout } from './layout';
import { splitLinesPy, stripPy } from './pyText';

/** Text along a path (L§2.8). Points are mm, at least 2. */
export interface TextPathOptions {
  points: Pt[];
  /** Default 'left'. 'stretch' spreads the slack over the glyph and word gaps. */
  position?: 'left' | 'center' | 'right' | 'stretch';
  /**
   * Default 'above': each line's bbox bottom on its path; 'below': its top; 'baseline': line i's
   * glyph y of `linePitchMM × i` (y 0 for line 0 only), linePitchMM being the font's leading plus
   * `lineHeightMM`, scaled (TAP:209-218).
   */
  vertical?: 'above' | 'below' | 'baseline';
}

export interface RenderOptions extends LayoutOptions {
  /** The caller's `scale(s)` (L§2.6). Default 1. Outside the font's range it warns, not clamps. */
  scale?: number;
  /** 0 none, 1 per line, 2 per word, 3 per letter (FO:559-565). Default 0. */
  trimOption?: 0 | 1 | 2 | 3;
  /**
   * Where the glyph origin (0, 0) px lands, mm. Default (0, 0). Ignored with `path`: the path
   * places the text and `fillFrame.originMM` is (0, 0).
   */
  originMM?: Pt;
  /** Lays the text along a path (L§2.8); more than one line needs `geom`. */
  path?: TextPathOptions;
}

export type TextWarning =
  | { code: 'missing-glyphs'; chars: string[] }
  | { code: 'scale-below-min'; scale: number; minScale: number }
  | { code: 'scale-above-max'; scale: number; maxScale: number }
  | { code: 'path-too-short'; textMM: number; pathMM: number };

export interface RenderedText {
  /** mm, stitch order. */
  elements: EngineElement[];
  /** The bundle element each of `elements` was made from (its own colour and attributes, #68). */
  sources: BundleElement[];
  /** One per placed glyph, stitch order; `elements[firstElement..endElement)` are its elements. */
  glyphs: { name: string; line: number; word: number; firstElement: number; endElement: number }[];
  /** The union of the placed glyphs' bboxes in mm, [minX, minY, maxX, maxY]; null with no glyph. */
  boundsMM: [number, number, number, number] | null;
  /**
   * The document px frame the fills stitch in (L§2.6): 96 px per inch from `originMM`, or from
   * (0, 0) with `path`.
   */
  fillFrame: FillFrame;
  warnings: TextWarning[];
}

/** cspsubdiv's 0.1 document px (lib/elements/element.py `flatten`), in mm at any scale. */
const FLATTEN_TOLERANCE_MM = 0.1 * PX;

/** A scale this close outside the font's range does not warn (float noise from a UI spinner). */
const SCALE_SLACK = 1e-9;

const TRIM_OPTIONS: readonly number[] = [0, 1, 2, 3];

function thread(hex: string): Thread {
  const n = parseInt(hex.slice(1), 16);
  return { rgb: [(n >> 16) & 255, (n >> 8) & 255, n & 255], name: hex.toLowerCase() };
}

/** One bundle element, its parsed path data and the glyph's matrix, as an engine element. */
function engineElement(el: BundleElement, sps: Subpath[], m: Matrix): EngineElement {
  const subpaths = transformSubpaths(sps, m);
  const color = thread(el.color);
  let out: EngineElement;
  if (el.kind === 'satin') {
    out = { kind: 'satin', subpaths, params: satinParamsFromAttributes(el.attrs), color };
    // F16: bundle command points are [x, y] tuples in glyph px, under the same matrix.
    if (el.startingPoint) {
      const [x, y] = el.startingPoint;
      out.startCommandPoint = applyMatrix(m, { x, y });
    }
    if (el.endingPoint) {
      const [x, y] = el.endingPoint;
      out.endCommandPoint = applyMatrix(m, { x, y });
    }
  } else if (el.kind === 'fill') {
    const params = fillParamsFromAttributes(el.attrs);
    out = { kind: 'fill', rings: flattenSubpaths(subpaths, FLATTEN_TOLERANCE_MM), params, color };
  } else {
    const params = strokeParamsFromAttributes(el.attrs);
    // stroke.py _get_paths: a manual stroke stitches the path's vertices, control points dropped.
    const polylines =
      params.method === 'manual'
        ? subpaths.map((sp) => [sp.start, ...sp.segments.map((s) => s.to)])
        : flattenSubpaths(subpaths, FLATTEN_TOLERANCE_MM);
    out = { kind: 'stroke', polylines, params, color };
  }
  // EL:770-773: a trim or stop the glyph itself carries.
  if (el.trimAfter) out.trimAfter = true;
  if (el.stopAfter) out.stopAfter = true;
  return out;
}

/**
 * FO:559-594 on our own glyph list in stitch order. Deviation: upstream indexes glyph groups
 * against the text's characters, so a ligature, a typed `.altN` name or a missing glyph puts its
 * trims on the wrong glyphs (L§2.5); we use each glyph's own line and word. Upstream reverses odd
 * back-and-forth lines before indexing, which is stitch order, as here.
 */
function trimsAfter(option: number, g: PlacedGlyph, next: PlacedGlyph | undefined): boolean {
  if (option === 3) return true;
  if (next === undefined) return false;
  if (option === 2) return next.line !== g.line || next.word !== g.word;
  if (option === 1) return next.line !== g.line;
  return false;
}

/**
 * Ruling F7: `layout` as alongPathTransforms' input. Each line's glyphs, in reading order, are
 * grouped by word, empty words included (upstream keeps an empty word group, which counts as a
 * 'stretch' gap); each bbox is translated by the glyph's (x, y) and scaled to mm, without the
 * origin. Returns the matrix of every placed glyph, keyed by the glyph object itself, since stitch
 * order differs from reading order on a back-and-forth line.
 */
function pathMatrices(
  layout: TextLayout,
  text: string,
  mmPerPx: number,
  linePitchMM: number,
  path: TextPathOptions,
  warnings: TextWarning[],
  geom: Geom | undefined,
): Map<PlacedGlyph, Matrix> {
  const rawLines = splitLinesPy(text.normalize('NFC'));
  const grouped = layout.lines.map((tl) => {
    // layoutText splits the same stripped line on U+0020, so this is its word count.
    const words: PlacedGlyph[][] = stripPy(rawLines[tl.glyphs[0]!.line]!)
      .split(' ')
      .map(() => []);
    for (const g of tl.glyphs) words[g.word]!.push(g);
    return words;
  });
  const lines: AlongPathLine[] = grouped.map((words) => ({
    words: words.map((w) =>
      w.map(({ glyph, x, y }) => ({
        bbox: [
          (x + glyph.bbox[0]) * mmPerPx,
          (y + glyph.bbox[1]) * mmPerPx,
          (x + glyph.bbox[2]) * mmPerPx,
          (y + glyph.bbox[3]) * mmPerPx,
        ] as [number, number, number, number],
      })),
    ),
  }));
  const r = alongPathTransforms(
    lines,
    path.points,
    { position: path.position ?? 'left', vertical: path.vertical ?? 'above', linePitchMM },
    geom,
  );
  if (r.overflowMM > 0)
    warnings.push({ code: 'path-too-short', textMM: r.textMM, pathMM: r.pathMM });
  const out = new Map<PlacedGlyph, Matrix>();
  grouped.forEach((words, i) =>
    words.forEach((w, j) => w.forEach((g, n) => out.set(g, r.matrices[i]![j]![n]!))),
  );
  return out;
}

/**
 * Lays a text out (layoutText) and turns each placed glyph's elements into engine elements in mm,
 * stitch order, with trims per `trimOption`. With `path`, each glyph then moves along the path
 * (alongPathTransforms; `originMM` no longer places it, as upstream resets the text's transform,
 * TAP:98, and the fill frame starts at (0, 0)) and a text longer than its path warns
 * `path-too-short`. Throws InvalidPlanError for a non-finite or non-positive scale, a non-finite
 * origin, an unknown trim option, a non-finite spacing or an unknown alignment, for a bad path
 * (fewer than 2 points, a non-finite point, an unknown position or vertical) or several path lines
 * without `geom`, and when finite but huge inputs give non-finite bounds. A scale outside the
 * font's range and missing characters (each listed once, first-seen order) are warnings.
 */
export function renderText(
  font: LoadedFont,
  text: string,
  opts: RenderOptions = {},
  geom?: Geom,
): RenderedText {
  const scale = opts.scale ?? 1;
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new InvalidPlanError(`scale must be a positive finite number, got ${scale}`);
  }
  const originMM = opts.originMM ?? { x: 0, y: 0 };
  if (!Number.isFinite(originMM.x) || !Number.isFinite(originMM.y)) {
    throw new InvalidPlanError(`originMM must be finite, got (${originMM.x}, ${originMM.y})`);
  }
  const trimOption = opts.trimOption ?? 0;
  if (!TRIM_OPTIONS.includes(trimOption)) {
    throw new InvalidPlanError(`unknown trim option ${String(trimOption)}`);
  }
  const layout = layoutText(font, text, opts);

  const warnings: TextWarning[] = [];
  const { minScale, maxScale } = font.meta;
  if (scale < minScale - SCALE_SLACK) {
    warnings.push({ code: 'scale-below-min', scale, minScale });
  } else if (scale > maxScale + SCALE_SLACK) {
    warnings.push({ code: 'scale-above-max', scale, maxScale });
  }
  if (layout.missing.length > 0) {
    // Each character once, in first-seen order; layout.missing keeps every occurrence.
    warnings.push({ code: 'missing-glyphs', chars: [...new Set(layout.missing)] });
  }

  // translate(originMM) · scale(scale × PX) · translate(x, y); along a path,
  // pathMatrix · scale(scale × PX) · translate(x, y).
  const mmPerPx = scale * PX;
  // upstream quirk: TAP:139 and 215 add line_height (mm) to the font's leading (px) unconverted.
  const linePitchMM = (font.meta.leadingPx + (opts.lineHeightMM ?? 0)) * mmPerPx;
  const along =
    opts.path === undefined
      ? undefined
      : pathMatrices(layout, text, mmPerPx, linePitchMM, opts.path, warnings, geom);
  const base = multiply([1, 0, 0, 1, originMM.x, originMM.y], [mmPerPx, 0, 0, mmPerPx, 0, 0]);
  const elements: EngineElement[] = [];
  const sources: BundleElement[] = [];
  const glyphs: RenderedText['glyphs'] = [];
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  layout.glyphs.forEach((pg, n) => {
    const m =
      along === undefined
        ? multiply(base, [1, 0, 0, 1, pg.x, pg.y])
        : multiply(along.get(pg)!, [mmPerPx, 0, 0, mmPerPx, mmPerPx * pg.x, mmPerPx * pg.y]);
    const firstElement = elements.length;
    pg.glyph.elements.forEach((el, k) => {
      elements.push(engineElement(el, pg.glyph.subpaths[k]!, m));
      sources.push(el);
    });
    // FO:596-616: the trim goes on the glyph's last element (bundles hold no markers or command
    // connectors); a glyph with no element gets none.
    if (elements.length > firstElement && trimsAfter(trimOption, pg, layout.glyphs[n + 1])) {
      elements[elements.length - 1]!.trimAfter = true;
    }
    glyphs.push({
      name: pg.glyph.name,
      line: pg.line,
      word: pg.word,
      firstElement,
      endElement: elements.length,
    });
    const [bx0, by0, bx1, by1] = pg.glyph.bbox;
    for (const [x, y] of [
      [bx0, by0],
      [bx1, by0],
      [bx0, by1],
      [bx1, by1],
    ] as const) {
      const p = applyMatrix(m, { x, y });
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
  });

  if (glyphs.length > 0 && ![x0, y0, x1, y1].every((v) => Number.isFinite(v))) {
    // Finite but huge inputs (scale, spacing, path coordinates near 1e308) overflow.
    throw new InvalidPlanError(
      `text bounds are not finite: [${x0}, ${y0}, ${x1}, ${y1}] mm (scale, spacing or path too large)`,
    );
  }
  const frameOrigin = along === undefined ? { x: originMM.x, y: originMM.y } : { x: 0, y: 0 };
  return {
    elements,
    sources,
    glyphs,
    boundsMM: glyphs.length > 0 ? [x0, y0, x1, y1] : null,
    fillFrame: { originMM: frameOrigin, pxPerMM: PIXELS_PER_MM },
    warnings,
  };
}
