// Plans one text object into engine elements: Ink/Stitch's digitized lettering fonts (renderText)
// or the legacy outline fonts stitched by algorithm 7 (renderLegacyText), with its shadow and outline
// parts. Every part is built in the text's own frame, centred on (0, 0), then turned, mirrored and
// moved to (x, y) with the object's matrix. Original code.
import { LETTER_HEIGHT_RATIO } from '../design/fabrics';
import { nearestPenColor } from '../design/palette';
import { fontFamilyOf } from '../design/fontIds';
import type { TextObject } from '../design/types';
import type { EngineElement } from '../elements/sequence';
import type { Geom, GeomHandle } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import type { Matrix } from '../geometry/transform';
import type { LegacyFont } from '../legacyfonts/glyphSource';
import { archSpan } from '../legacyfonts/textPlacement';
import {
  renderLegacyText,
  type LegacyRenderOptions,
  type LegacyTextWarning,
} from '../legacyfonts/render';
import type { LoadedFont } from '../lettering/font';
import { hexToRgb, loadedFontColors } from '../lettering/fontColors';
import { splitLinesPy } from '../lettering/pyText';
import {
  renderText,
  type RenderOptions,
  type RenderedText,
  type TextWarning,
} from '../lettering/render';
import type { OutlineMode } from '../outline/pieceRails';
import type { Thread } from '../plan/types';
import {
  borderRegion,
  combine,
  inkRegion,
  objectMatrix,
  polygonRings,
  transformElements,
} from './geometry';
import { heldRegion, run, threadOf, withHoldingLines } from './parts';
import type { PlannedObject, TextContext } from './types';

/**
 * R8's shadow offset, × size: legacy drawText's `off = 8` font units, drawn at (0.7 off, off). The
 * board draws the shadow with these too.
 */
export const SHADOW_DX = 0.056;
export const SHADOW_DY = 0.08;
/** An arched path is sampled every degree. */
const ARC_STEP = Math.PI / 180;

/**
 * The letters in the text's own frame, centred on (0, 0), stitched as their font and stitch choice
 * stitch them (the outline choice's run is made from these later).
 */
interface Letters {
  elements: EngineElement[];
  warnings: (TextWarning | LegacyTextWarning)[];
  /** the legacy app's outline letters, which take the fabric's holding line; Ink/Stitch's stitch as digitized. */
  legacy: boolean;
}

const translation = (d: Pt): Matrix => [1, 0, 0, 1, d.x, d.y];

/** Whether `o` sews in `font`'s own colours (#68): a multicolour font, unless switched off. */
export function usesFontColors(font: LoadedFont, o: TextObject): boolean {
  return o.fontColors !== false && loadedFontColors(font).multicolor;
}

/**
 * Each element's thread. One colour: every letter in the text's colour (Stage 6b). The font's
 * colours (#68): colour 1 (`fontColors`) in the text's colour, every other colour as the nearest
 * palette thread, so the thread list names threads the editor offers.
 */
function threadsOf(r: RenderedText, font: LoadedFont, o: TextObject): Thread[] {
  const own = threadOf(o.color);
  if (!usesFontColors(font, o)) return r.elements.map(() => own);
  const main = loadedFontColors(font).colors[0];
  const mapped = new Map<string, Thread>();
  return r.sources.map((src) => {
    const c = src.color.toLowerCase();
    if (c === main) return own;
    let t = mapped.get(c);
    if (t === undefined) mapped.set(c, (t = threadOf(nearestPenColor(hexToRgb(c)))));
    return t;
  });
}

/**
 * The order to stitch `r`'s elements in. One colour: as rendered. The font's colours: Ink/Stitch's
 * lettering colour sort over the whole text (`color_sort` 1, FO:640-645), stable, so each colour
 * sews once across the letters, letter by letter and each letter's parts in their own order.
 */
function stitchOrder(r: RenderedText, font: LoadedFont, o: TextObject): number[] {
  const order = r.elements.map((_, i) => i);
  if (!usesFontColors(font, o)) return order;
  const key = loadedFontColors(font).sortKey;
  const keys = r.sources.map(key);
  return order.sort((a, b) => keys[a]! - keys[b]! || a - b);
}

/**
 * renderText's elements in their threads and stitch order, moved by `d`, with each fill's row
 * phase pinned to the fill frame (Ruling E).
 */
function placeInkstitch(r: RenderedText, d: Pt, o: TextObject, font: LoadedFont): EngineElement[] {
  const threads = threadsOf(r, font, o);
  const pinned = stitchOrder(r, font, o).map((i): EngineElement => {
    const e = r.elements[i]!;
    const color = threads[i]!;
    return e.kind === 'fill'
      ? { ...e, color, gridOriginMM: r.fillFrame.originMM }
      : { ...e, color };
  });
  return transformElements(pinned, translation(d));
}

/** The move that centres box `b` on (0, 0). */
const centreOf = (b: [number, number, number, number]): Pt => ({
  x: -(b[0] + b[2]) / 2,
  y: -(b[1] + b[3]) / 2,
});

/**
 * The box of the elements' vertices (fill rings, stroke lines, satin path ends), or null. Arched
 * text is centred by this, since the box of its turned glyph boxes is wider than the letters.
 */
function vertexBounds(es: EngineElement[]): [number, number, number, number] | null {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (p: Pt) => {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  };
  for (const e of es) {
    if (e.kind === 'fill') for (const r of e.rings) for (const p of r) add(p);
    else if (e.kind === 'stroke') for (const l of e.polylines) for (const p of l) add(p);
    else
      for (const sp of e.subpaths) {
        add(sp.start);
        for (const g of sp.segments) add(g.to);
      }
  }
  return x0 <= x1 ? [x0, y0, x1, y1] : null;
}

/**
 * A left-to-right arc for text along a circle, as placeText arches it. Without a radius the
 * letters' middles lie on a circle of `width / span` that touches the text's middle; with one,
 * on a circle of that radius centred on (0, 0). Arch up puts the letters on the top of the circle,
 * arch down on its bottom, tops toward the centre; the path runs under the letters ('above').
 */
function arcPath(o: TextObject, width: number, height: number): Pt[] {
  // only arched text has a path, so arch is never 0 here
  const up = o.arch > 0;
  const r = o.radius ? o.radius : width / archSpan(o.arch);
  const cy = o.radius ? 0 : up ? r : -r;
  // the letters' bottoms: inside the middle circle on top of it, outside it on its bottom
  const rb = Math.max(up ? r - height / 2 : r + height / 2, height / 4);
  const half = Math.min(Math.PI * 0.999, width / rb / 2 + 0.25);
  const n = Math.max(2, Math.ceil((2 * half) / ARC_STEP));
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = -half + (2 * half * i) / n;
    pts.push({ x: rb * Math.sin(t), y: cy + (up ? -1 : 1) * rb * Math.cos(t) });
  }
  return pts;
}

/**
 * An Ink/Stitch font's letters for `o` in the text's own frame: R2's scale, centred on (0, 0) by
 * renderText's bounds (an arch by its vertex box; an arch with a radius is not centred: its circle
 * is centred on (0, 0), as legacy's), in the text's colour (or, #68, the font's own colours, colour
 * sorted: `usesFontColors`), before the object's turn, flip and move. R3: every stitch choice
 * stitches as digitized. No GEOS: an arch is one line (every line break, `\r`, `\r\n` and the
 * other Python ones too, joins its lines with a space, as legacy joins them), and a path of one line
 * needs none. `planText` uses it; the canvas draws "Sews best" fonts from it (8a R4).
 */
export function inkstitchTextLetters(
  font: LoadedFont,
  o: TextObject,
): { elements: EngineElement[]; warnings: TextWarning[] } {
  const opts: RenderOptions = {
    scale: (LETTER_HEIGHT_RATIO * o.size) / font.meta.sizeMM,
    align: 'center',
    letterSpacingMM: ((o.spacing ?? 0) * o.size) / 100,
  };
  // legacy arches one line, the lines joined by spaces; the arc is sized from that line, flat.
  // Every Python line break joins, so the line is surely one (renderText needs GEOS for more).
  const line = o.arch
    ? o.text
        .split('\n')
        .map((l) => splitLinesPy(l).join(' '))
        .join(' ')
    : o.text;
  const flat = renderText(font, line, opts);
  if (!o.arch || flat.boundsMM === null) {
    const d = flat.boundsMM === null ? { x: 0, y: 0 } : centreOf(flat.boundsMM);
    return { elements: placeInkstitch(flat, d, o, font), warnings: flat.warnings };
  }
  const [x0, y0, x1, y1] = flat.boundsMM;
  const path = {
    points: arcPath(o, x1 - x0, y1 - y0),
    position: 'center',
    vertical: 'above',
  } as const;
  const arched = renderText(font, line, { ...opts, path });
  const box = o.radius ? null : vertexBounds(arched.elements);
  const d = box === null ? { x: 0, y: 0 } : centreOf(box);
  return { elements: placeInkstitch(arched, d, o, font), warnings: arched.warnings };
}

/** renderLegacyText in the stitch choice's mode; `outline` and `applique` stitch as `auto`. */
function legacyLetters(font: LegacyFont, o: TextObject, ctx: TextContext): Letters {
  const choice = o.stitch ?? 'auto';
  const mode: OutlineMode = choice === 'satin' || choice === 'fill' ? choice : 'auto';
  const opts: LegacyRenderOptions = {
    sizeMM: o.size,
    arch: o.arch,
    fabric: ctx.fabric,
    color: threadOf(o.color),
    mode,
  };
  if (o.radius !== undefined) opts.radius = o.radius;
  if (o.spacing !== undefined) opts.spacing = o.spacing;
  if (o.density !== undefined) opts.density = o.density;
  if (ctx.heartbeat) opts.heartbeat = ctx.heartbeat;
  const r = renderLegacyText(font, o.text, opts, ctx.geom);
  return { elements: r.elements, warnings: r.warnings, legacy: true };
}

/** The letters in the font's family, or null when the id has no family or the font won't load. */
async function letters(o: TextObject, ctx: TextContext): Promise<Letters | null> {
  const family = fontFamilyOf(o.font);
  if (family === 'legacy') {
    let font: LegacyFont;
    try {
      font = await ctx.fonts.legacy(o.font);
    } catch {
      return null;
    }
    return legacyLetters(font, o, ctx);
  }
  if (family === 'inkstitch') {
    let font: LoadedFont;
    try {
      font = await ctx.fonts.inkstitch(o.font);
    } catch {
      return null;
    }
    return { ...inkstitchTextLetters(font, o), legacy: false };
  }
  return null;
}

/** The union of evenodd ring lists, as a new handle (nothing is left undisposed if GEOS throws). */
function unionOf(lists: Pt[][][], geom: Geom): GeomHandle {
  let acc: GeomHandle = geom.emptyCollection();
  try {
    for (const rings of lists) {
      const h = combine(geom, rings, 'evenodd');
      try {
        const next = geom.union(acc, h);
        geom.dispose(acc);
        acc = next;
      } finally {
        geom.dispose(h);
      }
    }
  } catch (e) {
    geom.dispose(acc);
    throw e;
  }
  return acc;
}

/**
 * R8 (as legacy drawText): what is drawn, the letters ∪ their outline (the outline alone when the
 * letters are not filled), moved by `d`, minus what is drawn: the visible shadow.
 */
function shadowRings(drawn: Pt[][][], d: Pt, geom: Geom): Pt[][] {
  const here = unionOf(drawn, geom);
  try {
    const moved = unionOf(
      drawn.map((rings) => rings.map((r) => r.map((p) => ({ x: p.x + d.x, y: p.y + d.y })))),
      geom,
    );
    try {
      const visible = geom.difference(moved, here);
      try {
        return polygonRings(geom, visible);
      } finally {
        geom.dispose(visible);
      }
    } finally {
      geom.dispose(moved);
    }
  } finally {
    geom.dispose(here);
  }
}

/**
 * Plans `o` in hoop mm: shadow, then outline, then letters (legacy's parts order). On a fabric
 * with a holding line (edgeRun), the shadow, the outline and legacy letters each get it first. A
 * font that won't load, or an id in neither catalog, warns `font-unavailable` and plans nothing.
 * Await `loadOutlineLibs()` first.
 */
export async function planText(o: TextObject, ctx: TextContext): Promise<PlannedObject> {
  return placeTextPlan(await planTextLocal(o, ctx), o);
}

/** `planTextLocal`'s plan turned, flipped and moved to `o`'s place in hoop mm. */
export function placeTextPlan(local: PlannedObject, o: TextObject): PlannedObject {
  return { ...local, elements: transformElements(local.elements, objectMatrix(o)) };
}

/**
 * `planText` in the text's own frame, before its turn, flip and move (`placeTextPlan`): nothing
 * in it reads `x`, `y`, `rot` or `flip`, so a moved text can reuse it (#67).
 */
export async function planTextLocal(o: TextObject, ctx: TextContext): Promise<PlannedObject> {
  const out: PlannedObject = { objectId: o.id, elements: [], stops: [], warnings: [] };
  if (o.text.trim() === '') return out;
  const l = await letters(o, ctx);
  if (l === null) {
    out.warnings.push({ code: 'font-unavailable', objectId: o.id, font: o.font });
    return out;
  }
  out.warnings.push(...l.warnings.map((w) => ({ ...w, objectId: o.id })));

  const geom = ctx.geom;
  const filled = o.filled !== false;
  const ink = inkRegion(l.elements, geom);
  const band = o.outline ? borderRegion(ink, o.outlineW, geom) : [];
  const parts: EngineElement[] = [];
  if (o.shadow) {
    // R8: letters ∪ outline (outline only when not filled), moved down-right, turned with the text
    const d = { x: SHADOW_DX * o.size, y: SHADOW_DY * o.size };
    const shadow = shadowRings(filled ? [ink, band] : [band], d, geom);
    if (shadow.length > 0) parts.push(...heldRegion(shadow, 'auto', o.shadowColor, o, ctx));
  }
  if (band.length > 0) parts.push(...heldRegion(band, 'auto', o.outlineColor, o, ctx));
  if (filled && (o.stitch ?? 'auto') === 'outline') parts.push(...run(ink, o.color, true));
  else if (filled) {
    // the fabric's holding line round legacy letters (legacy stitched text as regions); Ink/Stitch
    // letters stitch as digitized (R3)
    parts.push(...(l.legacy ? withHoldingLines(ink, l.elements, o.color, ctx) : l.elements));
  }
  out.elements = parts;
  return out;
}
