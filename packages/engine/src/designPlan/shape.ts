// Plans one shape object into engine elements: its filled region (Auto picks satin or fill),
// its border band, or an appliqué's placement, tack-down and satin edge. On a fabric with a holding
// line (edgeRun: knit, fleece, towel), each piece of a filled region or border band of 6 mm² or
// more gets a 2.5 mm run round its rings just before it is sewn, as legacy planEmbroidery does; Outline and Appliqué already run
// round the edge and get none (the parts are in `parts.ts`). Original code.
import type { ShapeObject } from '../design/types';
import type { EngineElement } from '../elements/sequence';
import type { ShapeOutline } from '../export/shapeOutline';
import type { Geom } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import { tracedDropped, type Knock } from '../picture/knock';
import { borderRegion, combine, polygonRings, shapeRings } from './geometry';
import { appliqueRings, heldRegion, region, run } from './parts';
import type { ObjectContext, PlannedObject } from './types';

function planned(
  o: ShapeObject,
  elements: EngineElement[],
  stops: PlannedObject['stops'] = [],
): PlannedObject {
  return { objectId: o.id, elements, stops, warnings: [] };
}

/**
 * A traced shape's `rings` under the words that clear it (R6): none when a `box` knock covers at
 * least 30% of it and the shape is no bigger than 3 × that box, else with every knock's region cut
 * out, `box` padded boxes and `letters` grown letters alike (legacy cuts both; null when nothing is
 * left).
 */
function knockedRings(rings: Pt[][], knocks: Knock[], geom: Geom): Pt[][] | null {
  for (const k of knocks)
    if (k.mode === 'box' && tracedDropped(rings, k.region[0]!, k.boxAreaMM2)) return null;
  let region = combine(geom, rings, 'evenodd');
  try {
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
  // whether the outline knew the kind, seen on the one call shapeRings makes (#65: it was asked a
  // second time below)
  let known = false;
  const outline: ShapeOutline = (s, sink) => (known = ctx.shapeOutline(s, sink));
  let rings = shapeRings(o, outline, geom, ctx.fillRule?.(o));
  if (rings !== null && o.traced && knocks.length > 0) {
    rings = knockedRings(rings, knocks, geom);
    if (rings === null) return planned(o, []);
  }
  if (rings === null) {
    // an unknown kind warns; a known kind with no area is simply nothing
    const out = planned(o, []);
    if (!known) out.warnings.push({ code: 'shape-outline-unknown', objectId: o.id });
    return out;
  }
  const choice = o.stitch ?? 'auto';
  if (choice === 'outline') return planned(o, run(rings, o.color, true));

  const elements: EngineElement[] = [];
  const stops: PlannedObject['stops'] = [];
  if (choice === 'applique') {
    // every ring, holes too (#65): the fabric over a hole is placed, tacked and cut round it
    const { placement, tackdown } = appliqueRings(rings);
    elements.push(...run(placement, o.color, false));
    stops.push({ kind: 'applique-placement', afterElement: elements.length - 1 });
    elements.push(...run(tackdown, o.color, false));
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
