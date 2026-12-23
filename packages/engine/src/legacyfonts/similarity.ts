// The similarities renderLegacyText places letters with (Stage 5b, Task 7): em to mm maps, their
// snapping to the planner's grids, a glyph's quantised place in its script word, and moving a
// cached element into place. Original code (no upstream source). Split out of render.ts (#59).

import type { EngineElement } from '../elements/sequence';
import type { PolygonRings } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import type { Subpath } from '../geometry/svgPath';
import { OUTLINE_PRECISION_MM } from '../outline/params';
import type { Thread } from '../plan/types';

/** A similarity: scale `s`, rotate by `a` radians (canvas sense, y down), then move by `t`. */
export interface Sim {
  s: number;
  a: number;
  cos: number;
  sin: number;
  t: Pt;
}

export function sim(s: number, a: number, t: Pt): Sim {
  return { s, a, cos: Math.cos(a), sin: Math.sin(a), t };
}

export function apply(m: Sim, p: Pt): Pt {
  return {
    x: m.s * (m.cos * p.x - m.sin * p.y) + m.t.x,
    y: m.s * (m.sin * p.x + m.cos * p.y) + m.t.y,
  };
}

/**
 * The similarity that puts a unit stitched at `sizeKey` (upright at the origin, the anchor glyph's
 * em scaled by sizeKey) where the anchor glyph's em → mm map puts it.
 */
export function unitSim(toMM: Sim, sizeKey: number): Sim {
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
export function onPlanGrid(m: Sim): Sim {
  const steps = Math.round(1 / OUTLINE_PRECISION_MM);
  const q = (v: number): number => Math.round(v * steps) / steps;
  return { ...m, t: { x: q(m.t.x), y: q(m.t.y) } };
}

/** Word-frame offsets are quantised to this many per mm, and relative angles to this many per radian. */
const WORD_OFFSET_STEPS_PER_MM = 1e4;
const WORD_ANGLE_STEPS_PER_RAD = 1e7;

/** A glyph's place in its script word, quantised: the cache key and the geometry both use it. */
export interface RelPlace {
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
export function relativePlace(anchor: Sim, q: Sim, sizeKey: number): RelPlace {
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
export function relSim(r: RelPlace, sizeKey: number): Sim {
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
export function orientedRings(poly: PolygonRings, m: Sim): Pt[][] {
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
