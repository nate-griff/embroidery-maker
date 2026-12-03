// Plans one shape object into engine elements: its filled region (Auto picks satin or fill),
// its border band, or an appliqué's placement, tack-down and satin edge. On a fabric with a holding
// line (edgeRun: knit, fleece, towel), each filled region and border band of 6 mm² or more gets a
// 2.5 mm run round its rings first, as legacy planEmbroidery does; Outline and Appliqué already run
// round the edge and get none. Original code.
import { EDGE_RUN_MIN_AREA_MM2, runningParamsFor } from '../design/fabric-map';
import type { Density, ShapeObject } from '../design/types';
import type { EngineElement } from '../elements/sequence';
import { SubpathBuilder } from '../export/pathBuilder';
import type { Geom } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import { KNOCK, type Knock } from '../picture/knock';
import { outlineToElements } from '../outline/emit';
import type { OutlineMode } from '../outline/pieceRails';
import type { RGB, Thread } from '../plan/types';
import { borderRegion, combine, polygonRings, polygonsOf, shapeRings } from './geometry';
import type { ObjectContext, PlannedObject } from './types';

/** Placement and tack-down lines stitch at this length (legacy runAlong(pts, 25), 0.1 mm units). */
const APPLIQUE_RUN_MM = 2.5;

/** A thread of `rgb`, named by its hex code. */
export const threadOf = (rgb: RGB): Thread => ({
  rgb,
  name: '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join(''),
});

const signedArea = (r: Pt[]): number => {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!;
    const q = r[(i + 1) % r.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
};

/** Whether `p` lies inside ring `r` (crossing number). */
function inside(r: Pt[], p: Pt): boolean {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!;
    const b = r[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** A point on the middle of the ring's longest edge, for nesting tests. */
function probe(r: Pt[]): Pt {
  let best = 0;
  let at: Pt = r[0]!;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!;
    const b = r[(i + 1) % r.length]!;
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d > best) {
      best = d;
      at = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
  }
  return at;
}

/**
 * Rings from geometry.ts are shells and holes with no marker, read evenodd; the outline planner
 * reads them nonzero. Wind shells counter-clockwise and holes (odd nesting depth) clockwise.
 */
export function windForNonzero(rings: Pt[][]): Pt[][] {
  return rings.map((r, i) => {
    const p = probe(r);
    const depth = rings.reduce((n, o, j) => (j !== i && inside(o, p) ? n + 1 : n), 0);
    const ccw = signedArea(r) > 0;
    return ccw === (depth % 2 === 0) ? r : [...r].reverse();
  });
}

function planned(
  o: ShapeObject,
  elements: EngineElement[],
  stops: PlannedObject['stops'] = [],
): PlannedObject {
  return { objectId: o.id, elements, stops, warnings: [] };
}

/** Rings (evenodd, as geometry.ts gives them) stitched by algorithm 7 in `mode`. */
export function region(
  rings: Pt[][],
  mode: OutlineMode,
  color: RGB,
  o: { density?: Density },
  ctx: ObjectContext,
): EngineElement[] {
  const opts = { fabric: ctx.fabric, color: threadOf(color), mode, density: o.density ?? 'normal' };
  return outlineToElements(windForNonzero(rings), opts, ctx.geom).elements;
}

const closed = (r: Pt[]): Pt[] => [...r, r[0]!];

/** A closed running line around each ring at 2.5 mm; `bean` makes it a triple run. */
export function run(rings: Pt[][], color: RGB, bean: boolean): EngineElement[] {
  return rings.map((r) => ({
    kind: 'stroke',
    polylines: [closed(r)],
    params: {
      ...runningParamsFor(),
      stitchLengthMM: [APPLIQUE_RUN_MM],
      ...(bean ? { beanRepeats: [1] } : {}),
    },
    color: threadOf(color),
  }));
}

/**
 * The fabric's holding line (legacy planEmbroidery, `fab.edgeRun`): a 2.5 mm running line round
 * every ring of each polygon of the region whose area is at least EDGE_RUN_MIN_AREA_MM2, to sew
 * before the region. Nothing when the fabric's (tuned) `edgeRun` is off.
 */
export function holdingLine(rings: Pt[][], color: RGB, ctx: ObjectContext): EngineElement[] {
  if (!ctx.fabric.edgeRun || rings.length === 0) return [];
  const big = polygonsOf(rings, ctx.geom).filter(
    (p) =>
      Math.abs(signedArea(p.shell)) - p.holes.reduce((s, h) => s + Math.abs(signedArea(h)), 0) >=
      EDGE_RUN_MIN_AREA_MM2,
  );
  return run(
    big.flatMap((p) => [p.shell, ...p.holes]),
    color,
    false,
  );
}

/** `rings` stitched by algorithm 7 in `mode`, after the fabric's holding line. */
export function heldRegion(
  rings: Pt[][],
  mode: OutlineMode,
  color: RGB,
  o: { density?: Density },
  ctx: ObjectContext,
): EngineElement[] {
  return [...holdingLine(rings, color, ctx), ...region(rings, mode, color, o, ctx)];
}

/**
 * A traced shape's `rings` under the words that clear it (R6): none when a `box` knock covers at
 * least 30% of it and the shape is no bigger than 3 × that box, else with every knock's region cut
 * out, `box` padded boxes and `letters` grown letters alike (legacy cuts both; null when nothing is
 * left).
 */
function knockedRings(rings: Pt[][], knocks: Knock[], geom: Geom): Pt[][] | null {
  let region = combine(geom, rings, 'evenodd');
  try {
    const area = geom.area(region);
    for (const k of knocks) {
      if (k.mode !== 'box') continue;
      const box = combine(geom, k.region, 'evenodd');
      const under = geom.intersection(region, box);
      const covered = geom.area(under);
      geom.dispose(box, under);
      if (covered >= KNOCK.specInside * area && area <= KNOCK.specMaxBox * k.boxAreaMM2)
        return null;
    }
    for (const k of knocks) {
      const cut = combine(geom, k.region, 'evenodd');
      const next = geom.difference(region, cut);
      geom.dispose(cut, region);
      region = next;
    }
    if (geom.isEmpty(region)) return null;
    const out = polygonRings(geom, region);
    return out.length > 0 ? out : null;
  } finally {
    geom.dispose(region);
  }
}

/**
 * Plans `o` in hoop mm. `loadOutlineLibs()` must have been awaited. `knocks` are the words above
 * that clear it; only a `traced` shape heeds them (`knockedRings`).
 */
export function planShape(o: ShapeObject, ctx: ObjectContext, knocks: Knock[] = []): PlannedObject {
  const geom: Geom = ctx.geom;
  let rings = shapeRings(o, ctx.shapeOutline, geom, ctx.fillRule?.(o));
  if (rings !== null && o.traced && knocks.length > 0) {
    rings = knockedRings(rings, knocks, geom);
    if (rings === null) return planned(o, []);
  }
  if (rings === null) {
    // an unknown kind warns; a known kind with no area is simply nothing
    const known = ctx.shapeOutline(o, new SubpathBuilder());
    const out = planned(o, []);
    if (!known) out.warnings.push({ code: 'shape-outline-unknown', objectId: o.id });
    return out;
  }
  const choice = o.stitch ?? 'auto';
  if (choice === 'outline') return planned(o, run(rings, o.color, true));

  const elements: EngineElement[] = [];
  const stops: PlannedObject['stops'] = [];
  if (choice === 'applique') {
    elements.push(...run(rings, o.color, false));
    stops.push({ kind: 'applique-placement', afterElement: elements.length - 1 });
    elements.push(...run(rings, o.color, false));
    stops.push({ kind: 'applique-tackdown', afterElement: elements.length - 1 });
    const edge = borderRegion(rings, ctx.fabric.appW / 10, geom);
    if (edge.length > 0) elements.push(...region(edge, 'satin', o.color, o, ctx));
  } else if (o.filled) {
    elements.push(...heldRegion(rings, choice, o.color, o, ctx));
  }
  if (o.outline) {
    const band = borderRegion(rings, o.outlineW, geom);
    if (band.length > 0) elements.push(...heldRegion(band, 'auto', o.outlineColor, o, ctx));
  }
  return planned(o, elements, stops);
}
