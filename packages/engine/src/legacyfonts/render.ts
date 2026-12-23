// renderLegacyText (Stage 5b, Task 7): a string in one of legacy fonts as engine elements. Letters are
// placed by placeText, the canvas placement maths (K§2.8), so the stitches land where the canvas
// draws each letter; each glyph's outline (or, in a script font, each word's, K§8 R16) is stitched
// by algorithm 7 (outlineToElements). Original code (no upstream source).
//
// Placement, as the canvas draws it (apps/web/src/canvas/draw.ts): translate(dx, dy),
// scale(size / 100), then per item translate(x, y), rotate(a), translate(0, oy) and fillText with
// textAlign center and textBaseline middle. So each glyph is centred on its advance (a straight
// line, drawn as one string, on the line's total advance with kerning), and its baseline lies
// (ascentEm + descentEm) / 2 × size below the item's middle.
//
// Caching (K§6.3): the em polygons are cached by the font (glyphSource). Each glyph's (or script
// word's) OutlineResult is cached here, module-level, in an LRU of LEGACY_TEXT_CACHE_SIZE entries,
// keyed by font, glyph, size, fabric, density and mode. The glyph is stitched at its size, upright
// at the origin, and its elements are then rotated and moved into place. Not at a rounded size:
// emit's checks (satin stitch length, coverage) hold only for the stitches they saw, and a satin
// scaled after its check can stitch differently (Task 9 I5). The output is therefore a function of the inputs alone: a cache
// hit returns exactly what a miss would compute.

import type { FabricPreset } from '../design/fabrics';
import { DENSITIES, type Density } from '../design/types';
import type { EngineElement } from '../elements/sequence';
import { InvalidPlanError } from '../errors';
import type { Geom, PolygonRings } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import type { Subpath } from '../geometry/svgPath';
import {
  outlineStatsOf,
  outlineToElementsDetailed,
  type LimbWidth,
  type OutlineDiagnostic,
  type OutlineStats,
} from '../outline/emit';
import {
  OUTLINE_DEFAULTS,
  OUTLINE_PRECISION_MM,
  resolveOutlineParams,
  type OutlineParams,
} from '../outline/params';
import type { OutlineMode } from '../outline/pieceRails';
import type { Thread } from '../plan/types';
import { legacyFont } from './catalog';
import type { LegacyFont, LegacyRunGlyph } from './glyphSource';
import { placeText, type PlacementMeasurer } from './textPlacement';

export interface LegacyRenderOptions {
  /** Letter size, mm (the canvas's "100px" = size). */
  sizeMM: number;
  /** As `TextObject.arch`: 0 straight, ±190 at most a full circle (larger is clamped). */
  arch?: number;
  /** As `TextObject.radius`, mm: along a circle of this radius, centred on originMM. */
  radius?: number;
  /** As `TextObject.spacing`: extra room between letters, in font units (100 = size). */
  spacing?: number;
  fabric: FabricPreset;
  density?: Density;
  color: Thread;
  mode?: OutlineMode;
  /** Algorithm 7 tuning (the review page's number inputs); defaults to OUTLINE_DEFAULTS. */
  params?: Partial<OutlineParams>;
  /** Where the text object's position lands, mm. Default (0, 0). */
  originMM?: Pt;
  /**
   * Called before each unit (a glyph, or a script word) is stitched, not on a cache hit, so a
   * watcher can tell a long text from a hung planner (#97). It must not throw.
   */
  heartbeat?: () => void;
}

/**
 * Warnings, as codes and numbers (the UI words them). `hairlines` (K§4.3's backstop): a glyph, or
 * script word, whose running-stitch length is more than LEGACY_HAIRLINE_RUN_SHARE of its limbs'
 * length, so its thin strokes are stitched as running stitch. `chars` lists each such unit's text
 * once, in first-seen order, and `maxShare` is the largest share (0..1+).
 */
export type LegacyTextWarning =
  | { code: 'missing-glyphs'; chars: string[] }
  | { code: 'hairlines'; chars: string[]; maxShare: number }
  | OutlineDiagnostic;

/** A unit whose run length share is above this gets a `hairlines` warning (K§4.3, ledger Task 8). */
export const LEGACY_HAIRLINE_RUN_SHARE = 0.25;

export interface LegacyRenderedText {
  /** mm, stitch order. */
  elements: EngineElement[];
  /**
   * One per glyph in placement order (spaces and missing characters included, with empty ranges);
   * `elements[firstElement..endElement)` are its elements. In a script font a word is stitched as
   * one outline, so its first glyph holds the word's elements and the rest have empty ranges.
   */
  glyphs: { ch: string; firstElement: number; endElement: number }[];
  /**
   * The layout box of the inked glyphs, mm, [minX, minY, maxX, maxY]: the union of each glyph's
   * advance × em box (ascent to descent), placed as the glyph is; null when no glyph has ink.
   */
  boundsMM: [number, number, number, number] | null;
  warnings: LegacyTextWarning[];
  stats: OutlineStats;
}

/** Entries in the per-glyph (and per-script-word) OutlineResult cache (K§6.3). */
export const LEGACY_TEXT_CACHE_SIZE = 2000;

/** The work budget per renderLegacyText call (K§6.3: MAX_OUTLINE_TRIANGLES_PER_DESIGN). */
export const MAX_OUTLINE_TRIANGLES_PER_DESIGN = OUTLINE_DEFAULTS.maxTrianglesPerCall;

// ---------------------------------------------------------------------------------------------
// Test hooks and cache control.

/** @internal Test-only hooks, not exported from the package index. */
export interface LegacyTextHooks {
  maxTrianglesPerDesign?: number;
}

let hooks: LegacyTextHooks | undefined;

/** @internal Sets (or, with `undefined`, clears) the test hooks. */
export function setLegacyTextHooks(h: LegacyTextHooks | undefined): void {
  hooks = h;
}

/** @internal Empties the OutlineResult cache (tests and the review page). */
export function clearLegacyTextCache(): void {
  cache.clear();
}

/** One outlineToElements call's result, at the size, upright at the origin. */
interface CacheEntry {
  elements: EngineElement[];
  diagnostics: OutlineDiagnostic[];
  parts: number;
  limbs: LimbWidth[];
  runLengthMM: number;
  triangles: number;
}

// A Map keyed by strings keeps insertion order, which here is recency: a hit moves to the end.
const cache = new Map<string, CacheEntry>();

function cacheGet(key: string): CacheEntry | undefined {
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    cache.set(key, hit);
  }
  return hit;
}

function cacheSet(key: string, entry: CacheEntry): void {
  while (cache.size >= LEGACY_TEXT_CACHE_SIZE) cache.delete(cache.keys().next().value!);
  cache.set(key, entry);
}

// ---------------------------------------------------------------------------------------------
// Entry point.

/** A similarity: scale `s`, rotate by `a` radians (canvas sense, y down), then move by `t`. */
interface Sim {
  s: number;
  a: number;
  cos: number;
  sin: number;
  t: Pt;
}

/** A glyph to draw: `toMM` maps its em coordinates (y down, pen origin) to mm. */
interface Placed {
  ch: string;
  glyphId: number;
  /** The glyph's advance, em (kerning included on a straight line). */
  advanceEm: number;
  /** em → mm: scale sizeMM, rotate, move. */
  toMM: Sim;
  /** A whitespace character, a missing glyph or a new line ends a script word before this one. */
  breakBefore: boolean;
  /** Whitespace and missing glyphs stitch nothing and join no word. */
  inert: boolean;
}

/**
 * Elements for `text` in `font`, placed as the canvas places it. Throws `InvalidPlanError` for a
 * size that is not a positive finite number, a non-finite arch, radius, spacing or origin, a bad
 * density, mode or fabric, and `InvalidPlanError('outline too complex: …')` past the work budget
 * (MAX_OUTLINE_TRIANGLES_PER_DESIGN triangles over the whole call, cached glyphs included).
 * Characters the font lacks leave an advance-only gap and one `missing-glyphs` warning. Call
 * `await loadOutlineLibs()` once first (`loadLegacyFont` already does).
 */
export function renderLegacyText(
  font: LegacyFont,
  text: string,
  opts: LegacyRenderOptions,
  geom: Geom,
): LegacyRenderedText {
  return renderLegacyTextDetailed(font, text, opts, geom).result;
}

/**
 * @internal One stitched unit (a glyph, or a script word) and its outline as placed, mm:
 * `glyphs[first..end)` are its glyphs, and `rings` is what outlineToElements was given, moved
 * into place (the corpus invariants, Task 9, check the elements against it).
 */
export interface LegacyTextUnit {
  first: number;
  end: number;
  rings: Pt[][];
  /** Time spent stitching the unit by the caller's clock (0 on a cache hit or with no clock). */
  ms: number;
  /** The unit's running-stitch length over its real limbs' length, as `OutlineStats.runLengthShare`. */
  runLengthShare: number;
}

/**
 * @internal renderLegacyText plus the triangles counted against the design budget, and, with
 * `withUnits`, each stitched unit's placed outline (timed by `clock`, ms, when one is given).
 */
export function renderLegacyTextDetailed(
  font: LegacyFont,
  text: string,
  opts: LegacyRenderOptions,
  geom: Geom,
  withUnits = false,
  clock?: () => number,
): { result: LegacyRenderedText; triangles: number; units: LegacyTextUnit[] } {
  const o = checkOptions(text, opts);
  const empty: LegacyRenderedText = {
    elements: [],
    glyphs: [],
    boundsMM: null,
    warnings: [],
    stats: outlineStatsOf(0, [], [], [], 0),
  };
  if (text === '') return { result: empty, triangles: 0, units: [] };

  const placed = place(font, text, o, geom);
  // the exact size (see Caching above): what emit checked is what ships
  const sizeKey = o.sizeMM;
  const script = legacyFont(font.id)?.cat === 'script';
  const budget = hooks?.maxTrianglesPerDesign ?? MAX_OUTLINE_TRIANGLES_PER_DESIGN;
  const base = [font.id, sizeKey, fabricKey(o.fabric), o.density, o.mode, paramsKey(o.params)].join(
    '|',
  );

  const elements: EngineElement[] = [];
  const glyphs: LegacyRenderedText['glyphs'] = placed.map((p) => ({
    ch: p.ch,
    firstElement: 0,
    endElement: 0,
  }));
  const diagnostics: OutlineDiagnostic[] = [];
  const limbs: LimbWidth[] = [];
  let parts = 0;
  let runLengthMM = 0;
  let triangles = 0;
  const units: LegacyTextUnit[] = [];
  const hairUnits: { chars: string; share: number }[] = [];

  /** Stitches one unit (a glyph, or a script word anchored at placed[first]) and appends it. */
  const emit = (first: number, end: number, key: string, rings: () => Pt[][]): void => {
    let entry = cacheGet(key);
    let ms = 0;
    if (entry === undefined) {
      opts.heartbeat?.();
      const t0 = clock?.() ?? 0;
      entry = stitchUnit(rings(), o, geom, budget, triangles);
      if (clock !== undefined) ms = clock() - t0;
      cacheSet(key, entry);
    }
    triangles += entry.triangles;
    if (triangles > budget) throw overBudget(budget);
    const sim = onPlanGrid(unitSim(placed[first]!.toMM, sizeKey));
    glyphs[first]!.firstElement = elements.length;
    for (const e of entry.elements) elements.push(transformElement(e, sim, o.color));
    for (let i = first; i < end; i++) {
      if (i > first) glyphs[i]!.firstElement = elements.length;
      glyphs[i]!.endElement = elements.length;
    }
    const s2 = sim.s * sim.s;
    for (const d of entry.diagnostics) {
      diagnostics.push(
        d.code === 'outline-fallback'
          ? { ...d, part: d.part + parts }
          : { ...d, areaMM2: d.areaMM2 * s2 },
      );
    }
    parts += entry.parts;
    for (const l of entry.limbs) {
      limbs.push({ widthMM: l.widthMM * sim.s, lengthMM: l.lengthMM * sim.s });
    }
    runLengthMM += entry.runLengthMM * sim.s;
    const limbLength = entry.limbs.reduce((a, l) => a + l.lengthMM, 0);
    const share = limbLength > 0 ? entry.runLengthMM / limbLength : 0;
    if (share > LEGACY_HAIRLINE_RUN_SHARE) {
      hairUnits.push({
        chars: placed
          .slice(first, end)
          .map((q) => q.ch)
          .join(''),
        share,
      });
    }
    if (withUnits) {
      units.push({
        first,
        end,
        rings: rings().map((r) => r.map((q) => apply(sim, q))),
        ms,
        runLengthShare: share,
      });
    }
  };

  // A glyph alone is stitched upright at the origin, its em scaled by sizeKey.
  const upright = sim(sizeKey, 0, { x: 0, y: 0 });
  const glyphUnit = (i: number): void => {
    const p = placed[i]!;
    emit(i, i + 1, `${base}|g${p.glyphId}`, () =>
      font.glyphPolygons(p.glyphId, geom).flatMap((q) => orientedRings(q, upright)),
    );
  };

  for (let i = 0; i < placed.length; i++) {
    const p = placed[i]!;
    if (p.inert) {
      glyphs[i]!.firstElement = glyphs[i]!.endElement = elements.length;
      continue;
    }
    if (!script) {
      glyphUnit(i);
      continue;
    }
    let end = i + 1;
    while (end < placed.length && !placed[end]!.inert && !placed[end]!.breakBefore) end++;
    if (end === i + 1) {
      glyphUnit(i);
      continue;
    }
    // A script word: every glyph in the frame of the first one (at the size), so the word
    // stitches as one outline that the first glyph's similarity puts in place.
    const anchor = placed[i]!.toMM;
    const rel = placed.slice(i, end).map((q) => relativePlace(anchor, q.toMM, sizeKey));
    const key = `${base}|w${placed
      .slice(i, end)
      .map((q, k) => [q.glyphId, rel[k]!.a, rel[k]!.x, rel[k]!.y].join(','))
      .join(';')}`;
    emit(i, end, key, () =>
      placed
        .slice(i, end)
        .flatMap((q, k) =>
          font
            .glyphPolygons(q.glyphId, geom)
            .flatMap((poly) => orientedRings(poly, relSim(rel[k]!, sizeKey))),
        ),
    );
    i = end - 1;
  }

  const warnings: LegacyTextWarning[] = [];
  // a tab or other whitespace the font lacks is spacing (layout treats it as inert), not a gap to report
  const missing = [
    ...new Set(placed.filter((p) => p.glyphId < 0 && !/^\s+$/u.test(p.ch)).map((p) => p.ch)),
  ];
  if (missing.length > 0) warnings.push({ code: 'missing-glyphs', chars: missing });
  if (hairUnits.length > 0) {
    warnings.push({
      code: 'hairlines',
      chars: [...new Set(hairUnits.map((u) => u.chars))],
      maxShare: Math.max(...hairUnits.map((u) => u.share)),
    });
  }
  warnings.push(...diagnostics);
  return {
    result: {
      elements,
      glyphs,
      boundsMM: boundsOf(font, placed, geom),
      warnings,
      stats: outlineStatsOf(parts, elements, diagnostics, limbs, runLengthMM),
    },
    triangles,
    units,
  };
}

// ---------------------------------------------------------------------------------------------
// Options.

interface Checked {
  sizeMM: number;
  arch: number;
  radius: number | undefined;
  spacing: number;
  fabric: FabricPreset;
  density: Density;
  color: Thread;
  mode: OutlineMode;
  params: Partial<OutlineParams>;
  originMM: Pt;
}

const FABRIC_FIELDS = ['pull', 'dens', 'ul', 'satUl', 'satMax', 'minLetter', 'appW'] as const;

function checkOptions(text: string, opts: LegacyRenderOptions): Checked {
  if (typeof text !== 'string') throw new InvalidPlanError('legacy text: text must be a string');
  const finite = (v: unknown, what: string): number => {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new InvalidPlanError(`legacy text: ${what} must be a finite number, got ${String(v)}`);
    }
    return v;
  };
  const sizeMM = finite(opts.sizeMM, 'sizeMM');
  if (sizeMM <= 0)
    throw new InvalidPlanError(`legacy text: sizeMM must be positive, got ${sizeMM}`);
  const arch = finite(opts.arch ?? 0, 'arch');
  const spacing = finite(opts.spacing ?? 0, 'spacing');
  const radius = opts.radius === undefined ? undefined : finite(opts.radius, 'radius');
  if (radius !== undefined && radius < 0) {
    throw new InvalidPlanError(`legacy text: radius must not be negative, got ${radius}`);
  }
  const origin = opts.originMM ?? { x: 0, y: 0 };
  finite(origin.x, 'originMM.x');
  finite(origin.y, 'originMM.y');
  const density = opts.density ?? 'normal';
  if (!DENSITIES.includes(density)) {
    throw new InvalidPlanError(`legacy text: bad density (${String(density)})`);
  }
  const mode = opts.mode ?? 'auto';
  if (mode !== 'auto' && mode !== 'satin' && mode !== 'fill') {
    throw new InvalidPlanError(`legacy text: bad mode (${String(mode)})`);
  }
  if (typeof opts.fabric !== 'object' || opts.fabric === null) {
    throw new InvalidPlanError('legacy text: fabric must be a fabric preset');
  }
  for (const f of FABRIC_FIELDS) finite(opts.fabric[f], `fabric.${f}`);
  // the same rule validatePlan applies to a thread (it then rounds and clamps each component)
  const rgb = (opts.color as Thread | undefined)?.rgb;
  if (!Array.isArray(rgb) || rgb.length !== 3 || !rgb.every((v) => Number.isFinite(v))) {
    throw new InvalidPlanError('legacy text: color needs an rgb of three finite numbers');
  }
  resolveOutlineParams(opts.params); // a bad value throws here, before any glyph is stitched
  return {
    sizeMM,
    arch,
    radius,
    spacing,
    fabric: opts.fabric,
    density,
    color: opts.color,
    mode,
    params: opts.params ?? {},
    originMM: { x: origin.x, y: origin.y },
  };
}

/** The cache key part for the outline params: only the ones that are set. */
function paramsKey(p: Partial<OutlineParams>): string {
  return Object.keys(OUTLINE_DEFAULTS)
    .filter((k) => p[k as keyof OutlineParams] !== undefined)
    .map((k) => `${k}=${p[k as keyof OutlineParams]}`)
    .join(',');
}

/** The cache key part for a fabric: its numbers, so a custom preset caches on its own. */
function fabricKey(f: FabricPreset): string {
  return [...FABRIC_FIELDS.map((k) => f[k]), f.edgeRun ? 1 : 0].join(',');
}

// ---------------------------------------------------------------------------------------------
// Placement.

function sim(s: number, a: number, t: Pt): Sim {
  return { s, a, cos: Math.cos(a), sin: Math.sin(a), t };
}

function apply(m: Sim, p: Pt): Pt {
  return {
    x: m.s * (m.cos * p.x - m.sin * p.y) + m.t.x,
    y: m.s * (m.sin * p.x + m.cos * p.y) + m.t.y,
  };
}

/** Every glyph of `text`, with its em → mm similarity, as the canvas would draw it. */
function place(font: LegacyFont, text: string, o: Checked, geom: Geom): Placed[] {
  const runs = new Map<string, LegacyRunGlyph[]>();
  const run = (s: string): LegacyRunGlyph[] => {
    let r = runs.get(s);
    if (r === undefined) {
      r = font.layoutRun(s);
      runs.set(s, r);
    }
    return r;
  };
  const advance = (s: string): number => run(s).reduce((a, g) => a + g.xAdvanceEm, 0);
  const baselineEm = (font.ascentEm + font.descentEm) / 2;
  const measurer: PlacementMeasurer = {
    width: (s) => advance(s) * 100,
    bounds: (s) => inkBounds(font, run(s), advance(s), baselineEm, geom),
  };
  const L = placeText(
    {
      text,
      size: o.sizeMM,
      arch: o.arch,
      ...(o.radius === undefined ? {} : { radius: o.radius }),
      spacing: o.spacing,
      outline: false,
      outlineW: 0,
      shadow: false,
    },
    measurer,
  );
  const k = o.sizeMM / 100;
  const ox = L.dx + o.originMM.x;
  const oy = L.dy + o.originMM.y;
  // One item per string the canvas draws: (x, y, a, oy) in font units, as placeText gives them.
  const items = L.straight
    ? [{ ch: text, x: 0, y: 0, a: 0, oy: 0 }]
    : L.chars.map((c) => ({ ch: c.ch, x: c.x, y: c.y, a: c.a, oy: c.oy ?? 0 }));
  // Lines start where placeText's per-letter modes start a new line (arched text joins its lines
  // with a space, which breaks words anyway).
  const lineStarts = new Set<number>();
  if (!L.straight && !o.arch) {
    let n = 0;
    for (const line of text.split('\n')) {
      lineStarts.add(n);
      n += [...line].length;
    }
  }
  const out: Placed[] = [];
  items.forEach((it, idx) => {
    const glyphs = run(it.ch);
    let pen = -advance(it.ch) / 2;
    glyphs.forEach((g, gi) => {
      // em point (u, v): font units 100 (u + pen + xOffset), 100 (v + baseline + yOffset) + oy,
      // then rotate a, move (x, y), scale k, move (dx, dy) + origin.
      const lx = 100 * (pen + g.xOffsetEm);
      const ly = 100 * (baselineEm + g.yOffsetEm) + it.oy;
      const cos = Math.cos(it.a);
      const sin = Math.sin(it.a);
      const t = {
        x: k * (cos * lx - sin * ly + it.x) + ox,
        y: k * (sin * lx + cos * ly + it.y) + oy,
      };
      pen += g.xAdvanceEm;
      const ch = L.straight
        ? String.fromCodePoint(...g.codePoints)
        : gi === 0
          ? it.ch
          : String.fromCodePoint(...g.codePoints);
      const inert = g.glyphId < 0 || /^\s+$/u.test(ch);
      out.push({
        ch,
        glyphId: g.glyphId,
        advanceEm: g.xAdvanceEm,
        toMM: sim(o.sizeMM, it.a, t),
        breakBefore: gi === 0 && lineStarts.has(idx),
        inert,
      });
    });
  });
  return out;
}

/** The canvas's ink box of a run drawn centred and middle-aligned, in font units. */
function inkBounds(
  font: LegacyFont,
  glyphs: LegacyRunGlyph[],
  advanceEm: number,
  baselineEm: number,
  geom: Geom,
): { asc: number; desc: number; left: number; right: number } {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  let pen = -advanceEm / 2;
  for (const g of glyphs) {
    if (g.glyphId >= 0) {
      for (const poly of font.glyphPolygons(g.glyphId, geom)) {
        for (const q of poly.shell) {
          const x = q.x + pen + g.xOffsetEm;
          const y = q.y + baselineEm + g.yOffsetEm;
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
        }
      }
    }
    pen += g.xAdvanceEm;
  }
  if (x0 > x1) return { asc: 0, desc: 0, left: 0, right: 0 };
  return { asc: -100 * y0, desc: 100 * y1, left: -100 * x0, right: 100 * x1 };
}

/**
 * The layout box of the inked glyphs, mm: the union of each one's advance × em box (from the pen
 * to its advance, from the ascent to the descent line), placed as the glyph is. Whitespace,
 * missing glyphs and glyphs with no outline add nothing.
 */
function boundsOf(
  font: LegacyFont,
  placed: Placed[],
  geom: Geom,
): [number, number, number, number] | null {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of placed) {
    if (p.inert || font.glyphPolygons(p.glyphId, geom).length === 0) continue;
    for (const [u, v] of [
      [0, -font.ascentEm],
      [p.advanceEm, -font.ascentEm],
      [p.advanceEm, -font.descentEm],
      [0, -font.descentEm],
    ] as const) {
      const m = apply(p.toMM, { x: u, y: v });
      x0 = Math.min(x0, m.x);
      x1 = Math.max(x1, m.x);
      y0 = Math.min(y0, m.y);
      y1 = Math.max(y1, m.y);
    }
  }
  if (x0 > x1) return null;
  const b: [number, number, number, number] = [x0, y0, x1, y1];
  if (!b.every(Number.isFinite)) {
    throw new InvalidPlanError('legacy text: the text is too large (non-finite bounds)');
  }
  return b;
}

/**
 * The similarity that puts a unit stitched at `sizeKey` (upright at the origin, the anchor glyph's
 * em scaled by sizeKey) where the anchor glyph's em → mm map puts it.
 */
function unitSim(toMM: Sim, sizeKey: number): Sim {
  return { ...toMM, s: toMM.s / sizeKey };
}

/**
 * `m` moved by a whole number of steps of the planner's grids: the prepared outline is snapped to
 * OUTLINE_PRECISION_MM (0.001 mm) and the satin port snaps rails to 1e-5 mm (classifySatin), both
 * anchored at the origin, so a unit moved off them snaps differently and can stitch differently.
 * On the 1e-5 grid alone, ultra W on knit at 15.16 mm stitched 6.56 or 7.24 mm by where it sat;
 * off the 0.001 mm grid, yellowtail's word at woven-min had an end rung whose midpoint was 1 µm
 * inside the outline it was planned in and 1 µm outside the one it shipped in (Task 9 I5). So
 * the stitches and outline emit checked at the origin would not be the ones that ship. Moves the
 * unit by at most 0.5 µm. (A vertex at an exact half step can still round the other way.) A rotation (text on an arc) still turns the unit off both grids; emit's
 * checks hold exactly for upright text.
 */
function onPlanGrid(m: Sim): Sim {
  const steps = Math.round(1 / OUTLINE_PRECISION_MM);
  const q = (v: number): number => Math.round(v * steps) / steps;
  return { ...m, t: { x: q(m.t.x), y: q(m.t.y) } };
}

/** Word-frame offsets are quantised to this many per mm, and relative angles to this many per radian. */
const WORD_OFFSET_STEPS_PER_MM = 1e4;
const WORD_ANGLE_STEPS_PER_RAD = 1e7;

/** A glyph's place in its script word, quantised: the cache key and the geometry both use it. */
interface RelPlace {
  /** Rotation from the anchor glyph, in WORD_ANGLE_STEPS_PER_RAD steps. */
  a: number;
  /** Offset in the word frame (mm at sizeKey), in WORD_OFFSET_STEPS_PER_MM steps. */
  x: number;
  y: number;
}

/**
 * Glyph `q`'s place relative to the anchor glyph, in the word frame (the anchor's em scaled by
 * sizeKey): anchor unit map⁻¹ ∘ q's em → mm map, quantised (fix round 1). The unquantised values
 * carry the line's absolute position in their last bits, so a word that moves (a character typed
 * before it, a new origin) would miss the cache; quantised to 0.1 µm and 1e-7 rad they do not,
 * except at a rounding boundary.
 */
function relativePlace(anchor: Sim, q: Sim, sizeKey: number): RelPlace {
  const u = unitSim(anchor, sizeKey);
  const d = { x: q.t.x - u.t.x, y: q.t.y - u.t.y };
  // R(-a) d / s; `+ 0` turns -0 into 0 so equal keys always mean equal geometry.
  const step = (v: number, n: number): number => Math.round(v * n) + 0;
  return {
    a: step(q.a - u.a, WORD_ANGLE_STEPS_PER_RAD),
    x: step((u.cos * d.x + u.sin * d.y) / u.s, WORD_OFFSET_STEPS_PER_MM),
    y: step((-u.sin * d.x + u.cos * d.y) / u.s, WORD_OFFSET_STEPS_PER_MM),
  };
}

/** The em → word-frame similarity of a quantised place. */
function relSim(r: RelPlace, sizeKey: number): Sim {
  return sim(sizeKey, r.a / WORD_ANGLE_STEPS_PER_RAD, {
    x: r.x / WORD_OFFSET_STEPS_PER_MM,
    y: r.y / WORD_OFFSET_STEPS_PER_MM,
  });
}

const signedArea = (r: Pt[]): number => {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!;
    const b = r[(i + 1) % r.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
};

/**
 * A glyph polygon's rings (em) mapped by `m`, the shell positive and the holes negative in signed
 * area, so the nonzero union of several glyphs is their union.
 */
function orientedRings(poly: PolygonRings, m: Sim): Pt[][] {
  const map = (r: Pt[]): Pt[] => r.map((q) => apply(m, q));
  const shell = map(poly.shell);
  const out = [signedArea(shell) < 0 ? shell.reverse() : shell];
  for (const h of poly.holes) {
    const r = map(h);
    out.push(signedArea(r) > 0 ? r.reverse() : r);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Stitching a unit, with the budget across the design.

const BUDGET = /^outline too complex:/;
const OTHER_BUDGET = /^(fill too large:|satin: too much work:|running stitch: too much work:)/;

function overBudget(budget: number): InvalidPlanError {
  return new InvalidPlanError(`outline too complex: the text needs more than ${budget} triangles`);
}

function stitchUnit(
  rings: Pt[][],
  o: Checked,
  geom: Geom,
  budget: number,
  used: number,
): CacheEntry {
  // #59: the caller decides on the total (`triangles > budget`), as for a cached unit, so a unit
  // that needs no triangles fits a spent budget cold too. The call's own limit is at least 1
  // (the outline params need one); a unit that uses it then goes over and the caller throws.
  const remaining = Math.max(1, budget - used);
  try {
    const { result, detail } = outlineToElementsDetailed(
      rings,
      {
        fabric: o.fabric,
        density: o.density,
        color: o.color,
        mode: o.mode,
        params: {
          ...o.params,
          maxTrianglesPerCall: Math.min(o.params.maxTrianglesPerCall ?? remaining, remaining),
        },
      },
      geom,
    );
    return {
      elements: result.elements,
      diagnostics: result.diagnostics,
      parts: result.stats.parts,
      limbs: detail.limbs,
      runLengthMM: detail.runLengthMM,
      triangles: detail.triangles,
    };
  } catch (e) {
    if (!(e instanceof InvalidPlanError)) throw e;
    if (BUDGET.test(e.message)) {
      // The call's own triangle limit was what is left of the design budget.
      if (/triangles/.test(e.message)) {
        throw new InvalidPlanError(
          `outline too complex: the text needs more than ${budget} triangles (${e.message})`,
          { cause: e },
        );
      }
      throw e;
    }
    // A stitcher's own budget inside one glyph is the outline budget to renderLegacyText's callers.
    if (OTHER_BUDGET.test(e.message)) {
      throw new InvalidPlanError(`outline too complex: ${e.message}`, { cause: e });
    }
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------
// Moving a cached element into place.

/** Degrees in [0, 180), as fillAngleAcross rounds them. */
function normAngle(deg: number): number {
  const n = ((deg % 180) + 180) % 180;
  return Math.round(n * 1e9) / 1e9;
}

/**
 * `e` scaled, rotated and moved by `m`, in thread `color`. A fill's row angle turns with it: the
 * rows run at angleDeg measured counter-clockwise on screen, while a canvas rotation by `a` turns
 * clockwise on screen, so the angle becomes angleDeg − a. The element is a fresh object (its params
 * copied), so callers may change it without touching the cache.
 * @internal Exported for the tests.
 */
export function transformElement(e: EngineElement, m: Sim, color: Thread): EngineElement {
  const pt = (q: Pt): Pt => apply(m, q);
  if (e.kind === 'stroke') {
    return { ...e, polylines: e.polylines.map((pl) => pl.map(pt)), params: clone(e.params), color };
  }
  if (e.kind === 'fill') {
    const deg = (m.a * 180) / Math.PI;
    const params = clone(e.params);
    params.angleDeg = normAngle(params.angleDeg - deg);
    if (params.underlayAnglesDeg !== null) {
      params.underlayAnglesDeg = params.underlayAnglesDeg.map((x) => normAngle(x - deg));
    }
    const out: EngineElement = { ...e, rings: e.rings.map((r) => r.map(pt)), params, color };
    if (e.gridOriginMM !== undefined) out.gridOriginMM = pt(e.gridOriginMM);
    return out;
  }
  const subpath = (sp: Subpath): Subpath => ({
    start: pt(sp.start),
    segments: sp.segments.map((s) =>
      s.kind === 'line'
        ? { kind: 'line', to: pt(s.to) }
        : { kind: 'cubic', c1: pt(s.c1), c2: pt(s.c2), to: pt(s.to) },
    ),
    closed: sp.closed,
  });
  const out: EngineElement = {
    ...e,
    subpaths: e.subpaths.map(subpath),
    params: clone(e.params),
    color,
  };
  if (e.startCommandPoint !== undefined) out.startCommandPoint = pt(e.startCommandPoint);
  if (e.endCommandPoint !== undefined) out.endCommandPoint = pt(e.endCommandPoint);
  return out;
}

/** @internal A similarity for the tests: scale `s`, rotate `a` radians, move `t`. */
export function similarity(s: number, a: number, t: Pt): Sim {
  return sim(s, a, t);
}

/** A deep copy of plain params (objects, arrays and primitives). */
function clone<T>(v: T): T {
  if (Array.isArray(v)) return v.map((x: unknown) => clone(x)) as T;
  if (typeof v === 'object' && v !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = clone(x);
    return out as T;
  }
  return v;
}
