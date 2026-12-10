// legacy fonts through fontkit (K§2.5, K§2.6): shaping with kerning, glyph outlines as em-space
// subpaths, and cached nonzero-unioned polygons. fontkit is imported on first use only (its core
// entry plus the WOFF2 reader, ~129 KB gzipped) so it stays out of the main app chunk.
import { InvalidPlanError } from '../errors';
import { flattenSubpaths } from '../geometry/flatten';
import type { Geom, PolygonRings } from '../geometry/geos';
import { nonzeroUnion } from '../geometry/nonzero';
import type { Pt } from '../geometry/point';
import type { Subpath } from '../geometry/svgPath';
import { loadOutlineLibs } from '../outline/triangulate';
import type { FontkitFont, FontkitGlyph } from 'fontkit/core';

export interface LegacyRunGlyph {
  /** The font's glyph id, or -1 when the font lacks the character (never `.notdef`, id 0). */
  glyphId: number;
  codePoints: number[];
  xAdvanceEm: number;
  xOffsetEm: number;
  yOffsetEm: number;
}

export interface LegacyFont {
  id: string;
  unitsPerEm: number;
  /** hhea ascent in em. */
  ascentEm: number;
  /** hhea descent in em, negative. */
  descentEm: number;
  /** Shapes a run with kerning on; ligatures on unless `features.liga` is false (canvas default). */
  layoutRun(text: string, features?: { liga?: boolean }): LegacyRunGlyph[];
  /** Advance of `text` in em, with kerning. */
  advanceEm(text: string): number;
  /** Closed subpaths in em, y down, origin on the baseline at the pen position. Quadratics become cubics. */
  glyphSubpaths(glyphId: number): Subpath[];
  /** Nonzero-unioned polygons in em, flattened at 5e-4 em (0.05 mm at 100 mm), cached per glyphId. */
  glyphPolygons(glyphId: number, geom: Geom): PolygonRings[];
}

/** Flatten tolerance in em (ruling A). */
const FLATTEN_TOL_EM = 5e-4;

/**
 * Reads a font. Also awaits `loadOutlineLibs()` (idempotent, lazy), so a font that loaded is one
 * `renderLegacyText` can stitch with no separate call (final review M3).
 */
export async function loadLegacyFont(id: string, bytes: Uint8Array): Promise<LegacyFont> {
  const [core, woff2] = await Promise.all([
    import('fontkit/core'),
    import('fontkit/formats/WOFF2Font'),
    loadOutlineLibs(),
  ]);
  registerOnce(core, woff2.WOFF2Font);
  let font: FontkitFont;
  try {
    font = core.create(bytes);
  } catch (e) {
    throw new InvalidPlanError(
      `font: cannot read ${id}: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  const upm = font.unitsPerEm;
  if (!(upm > 0)) throw new InvalidPlanError(`font: ${id} has no unitsPerEm`);
  const spaceAdvanceEm = font.glyphForCodePoint(0x20).advanceWidth / upm;
  const subpathCache = new Map<number, Subpath[]>();
  const polyCache = new Map<number, PolygonRings[]>();

  const subpathsOf = (glyph: FontkitGlyph): Subpath[] => {
    const out: Subpath[] = [];
    let cur: Subpath | null = null;
    let pen: Pt = { x: 0, y: 0 };
    const pt = (x: number, y: number): Pt => ({ x: x / upm, y: -y / upm });
    const close = (): void => {
      if (cur !== null && cur.segments.length > 0) out.push(cur);
      cur = null;
    };
    for (const { command, args } of glyph.path.commands) {
      if (command === 'moveTo') {
        close();
        pen = pt(args[0]!, args[1]!);
        cur = { start: pen, segments: [], closed: true };
      } else if (cur === null) {
        continue;
      } else if (command === 'lineTo') {
        pen = pt(args[0]!, args[1]!);
        cur.segments.push({ kind: 'line', to: pen });
      } else if (command === 'quadraticCurveTo') {
        const q = pt(args[0]!, args[1]!);
        const to = pt(args[2]!, args[3]!);
        cur.segments.push({
          kind: 'cubic',
          c1: { x: pen.x + (2 / 3) * (q.x - pen.x), y: pen.y + (2 / 3) * (q.y - pen.y) },
          c2: { x: to.x + (2 / 3) * (q.x - to.x), y: to.y + (2 / 3) * (q.y - to.y) },
          to,
        });
        pen = to;
      } else if (command === 'bezierCurveTo') {
        const to = pt(args[4]!, args[5]!);
        cur.segments.push({
          kind: 'cubic',
          c1: pt(args[0]!, args[1]!),
          c2: pt(args[2]!, args[3]!),
          to,
        });
        pen = to;
      } else {
        close();
      }
    }
    close();
    return out;
  };

  const layoutRun = (text: string, features?: { liga?: boolean }): LegacyRunGlyph[] => {
    const run = font.layout(text, features?.liga === false ? { liga: false } : undefined);
    return run.glyphs.map((g, i) => {
      const p = run.positions[i]!;
      if (g.id === 0) {
        return {
          glyphId: -1,
          codePoints: [...g.codePoints],
          xAdvanceEm: spaceAdvanceEm,
          xOffsetEm: 0,
          yOffsetEm: 0,
        };
      }
      return {
        glyphId: g.id,
        codePoints: [...g.codePoints],
        xAdvanceEm: p.xAdvance / upm,
        xOffsetEm: p.xOffset / upm,
        yOffsetEm: -p.yOffset / upm,
      };
    });
  };

  const legacyFont: LegacyFont = {
    id,
    unitsPerEm: upm,
    ascentEm: font.hhea.ascent / upm,
    descentEm: font.hhea.descent / upm,
    layoutRun,
    advanceEm: (text) => layoutRun(text).reduce((s, g) => s + g.xAdvanceEm, 0),
    glyphSubpaths(glyphId) {
      if (glyphId < 0) return [];
      let sp = subpathCache.get(glyphId);
      if (sp === undefined) {
        sp = subpathsOf(font.getGlyph(glyphId));
        subpathCache.set(glyphId, sp);
      }
      return sp;
    },
    glyphPolygons(glyphId, geom) {
      const hit = polyCache.get(glyphId);
      if (hit !== undefined) return hit;
      const polys = nonzeroUnion(
        flattenSubpaths(this.glyphSubpaths(glyphId), FLATTEN_TOL_EM),
        geom,
      );
      polyCache.set(glyphId, polys);
      return polys;
    },
  };
  return legacyFont;
}

let registered = false;
function registerOnce(core: typeof import('fontkit/core'), woff2Format: unknown): void {
  if (registered) return;
  core.registerFormat(woff2Format);
  registered = true;
}
