// Object geometry for the design planner: where a shape lies in hoop mm, its border band and the
// region a set of engine elements inks. GEOS comes through the `Geom` wrapper. Original code.
import type { ObjectBase, ShapeObject } from '../design/types';
import type { EngineElement } from '../elements/sequence';
import { SubpathBuilder } from '../export/pathBuilder';
import { shapeFillRule, type ShapeOutline } from '../export/shapeOutline';
import { flattenSubpaths } from '../geometry/flatten';
import type { Geom, GeomHandle, PolygonRings } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import { applyMatrix, type Matrix } from '../geometry/transform';
import { transformSubpaths } from '../geometry/svgPath';
import { classifySatin } from '../satin/rails';
import { flattenedSections } from '../satin/sections';
import type { ShapeFillRule } from './types';

/** Curves flatten to within this many mm. */
const FLATTEN_MM = 0.05;
/** A shape smaller than this (mm²) is nothing. */
const MIN_AREA_MM2 = 0.01;
/** A stroke's ink is its line buffered by this many mm. */
const STROKE_INK_MM = 0.2;

/** Object local to hoop mm: flip (mirror x), then rotate by `rot` degrees, then move to (x, y). */
export function objectMatrix(o: ObjectBase): Matrix {
  const r = (o.rot * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const s = o.flip ? -1 : 1;
  return [cos * s, sin * s, -sin, cos, o.x, o.y];
}

/** The polygon of one ring (made valid), as a handle the caller disposes; null for a degenerate ring. */
function ringPolygon(geom: Geom, ring: Pt[]): GeomHandle | null {
  if (ring.length < 3) return null;
  const h = geom.polygon(ring);
  let fixed: GeomHandle;
  try {
    if (geom.isValid(h)) return h;
    fixed = geom.makeValid(h);
  } catch (e) {
    geom.dispose(h); // GEOS failed: free it rather than leak it (#65)
    throw e;
  }
  geom.dispose(h);
  return fixed;
}

/** Rings of the polygons in `h` (shells and holes), whatever collection `h` is. */
export function polygonRings(geom: Geom, h: GeomHandle): Pt[][] {
  const out: Pt[][] = [];
  if (geom.isEmpty(h)) return out;
  const t = geom.typeOf(h);
  if (t === 'Polygon' || t === 'MultiPolygon') return geom.rings(h);
  if (t === 'GeometryCollection') {
    for (let i = 0; i < geom.numParts(h); i++) {
      const part = geom.part(h, i);
      try {
        out.push(...polygonRings(geom, part));
      } finally {
        geom.dispose(part);
      }
    }
  }
  return out;
}

/** The winding number of a ring around `p` (crossing-number walk, signed). */
function winding(r: Pt[], p: Pt): number {
  let w = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!;
    const b = r[(i + 1) % r.length]!;
    const side = (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y);
    if (a.y <= p.y) {
      if (b.y > p.y && side > 0) w++;
    } else if (b.y <= p.y && side < 0) w--;
  }
  return w;
}

/**
 * The nonzero region of `rings`: node all the linework, polygonize it into faces and keep the
 * faces whose total winding number over every ring is not zero. An opposite-winding inner ring is
 * a hole, a same-winding one is solid, and a self-intersecting ring fills by winding.
 */
function nonzeroRegion(geom: Geom, rings: Pt[][]): GeomHandle {
  const lines = rings
    .filter((r) => r.length >= 3)
    .map((r) => {
      const first = r[0]!;
      const last = r[r.length - 1]!;
      return first.x === last.x && first.y === last.y ? r : [...r, first];
    });
  // every handle is owned from the moment it is made, so a GEOS failure at any step frees the
  // ones made before it (#65)
  const owned: GeomHandle[] = [];
  const own = (h: GeomHandle): GeomHandle => (owned.push(h), h);
  let acc: GeomHandle | null = null;
  try {
    const multi = own(geom.multiLineString(lines));
    const noded = own(geom.node(multi));
    const faces = own(geom.polygonize([noded]));
    acc = geom.emptyCollection();
    for (let i = 0; i < geom.numParts(faces); i++) {
      const face = geom.part(faces, i);
      try {
        const at = geom.pointOnSurface(face);
        const w = rings.reduce((sum, r) => sum + winding(r, at), 0);
        if (w !== 0) {
          const next = geom.union(acc, face);
          geom.dispose(acc);
          acc = next;
        }
      } finally {
        geom.dispose(face);
      }
    }
    const out = acc;
    acc = null;
    return out;
  } finally {
    if (acc !== null) geom.dispose(acc);
    geom.dispose(...owned);
  }
}

/**
 * Combine rings into one region. `evenodd` XORs the ring polygons (a ring inside another is a
 * hole); `nonzero` fills by winding number; `union` is the union of every ring's polygon. The
 * result is a new handle. A ring list is always read with one of these rules: every helper here
 * that takes "rings" (shells and holes, as `polygonRings` gives them) means evenodd (#65).
 */
export function combine(geom: Geom, rings: Pt[][], rule: ShapeFillRule): GeomHandle {
  if (rule === 'nonzero') return nonzeroRegion(geom, rings);
  let acc: GeomHandle = geom.emptyCollection();
  try {
    for (const ring of rings) {
      const p = ringPolygon(geom, ring);
      if (!p) continue;
      try {
        const next = rule === 'union' ? geom.union(acc, p) : geom.symDifference(acc, p);
        geom.dispose(acc);
        acc = next;
      } finally {
        geom.dispose(p);
      }
    }
  } catch (e) {
    geom.dispose(acc); // GEOS failed part way: free the partial region (#65)
    throw e;
  }
  return acc;
}

/** The polygons (each a shell and its holes) of the evenodd region of `rings`. */
export function polygonsOf(rings: Pt[][], geom: Geom): PolygonRings[] {
  const out: PolygonRings[] = [];
  const collect = (h: GeomHandle) => {
    if (geom.isEmpty(h)) return;
    const t = geom.typeOf(h);
    if (t === 'Polygon' || t === 'MultiPolygon') out.push(...geom.polygonRings(h));
    else if (t === 'GeometryCollection')
      for (let i = 0; i < geom.numParts(h); i++) {
        const part = geom.part(h, i);
        try {
          collect(part);
        } finally {
          geom.dispose(part);
        }
      }
  };
  const region = combine(geom, rings, 'evenodd');
  try {
    collect(region);
  } finally {
    geom.dispose(region);
  }
  return out;
}

/**
 * The shape's filled region in hoop mm, as rings (shells and holes), with its fill rule applied
 * (default `shapeFillRule(o)`). Null when the outline doesn't know the kind or the area is under
 * 0.01 mm².
 */
export function shapeRings(
  o: ShapeObject,
  outline: ShapeOutline,
  geom: Geom,
  rule: ShapeFillRule = shapeFillRule(o),
): Pt[][] | null {
  const sink = new SubpathBuilder();
  if (!outline(o, sink)) return null;
  const m = objectMatrix(o);
  const rings = flattenSubpaths(transformSubpaths(sink.result(), m), FLATTEN_MM).filter(
    (r) => r.length >= 3,
  );
  if (rings.length === 0) return null;
  const region = combine(geom, rings, rule);
  try {
    if (geom.isEmpty(region) || geom.area(region) < MIN_AREA_MM2) return null;
    return polygonRings(geom, region);
  } finally {
    geom.dispose(region);
  }
}

/**
 * The band of `widthMM` centred on every ring's boundary: the region grown by half the width minus
 * the region shrunk by it, with mitre joins (limit 5). Rings are shells and holes, taken evenodd.
 */
export function borderRegion(rings: Pt[][], widthMM: number, geom: Geom): Pt[][] {
  if (!(widthMM > 0)) return [];
  const region = combine(geom, rings, 'evenodd');
  try {
    if (geom.isEmpty(region)) return [];
    const owned: GeomHandle[] = [];
    try {
      const outer = geom.buffer(region, widthMM / 2, undefined, 'mitre');
      owned.push(outer);
      const inner = geom.buffer(region, -widthMM / 2, undefined, 'mitre');
      owned.push(inner);
      const band = geom.difference(outer, inner);
      owned.push(band);
      return polygonRings(geom, band);
    } finally {
      geom.dispose(...owned); // all made so far, also when one fails (#65)
    }
  } finally {
    geom.dispose(region);
  }
}

/**
 * Area handles of one element, for `inkRegion` (the caller disposes each). On a GEOS failure it
 * frees the handles it made and throws (#65).
 */
function elementInk(e: EngineElement, geom: Geom): GeomHandle[] {
  const out: GeomHandle[] = [];
  try {
    if (e.kind === 'fill') {
      const h = combine(geom, e.rings, 'evenodd');
      out.push(h);
      if (geom.isEmpty(h)) geom.dispose(out.pop()!);
    } else if (e.kind === 'stroke') {
      for (const line of e.polylines) {
        if (line.length < 2) continue;
        const l = geom.lineString(line);
        try {
          out.push(geom.buffer(l, STROKE_INK_MM));
        } finally {
          geom.dispose(l);
        }
      }
    } else {
      const { rails, rungs } = classifySatin(e.subpaths, e.params);
      if (rails) {
        for (const [a, b] of flattenedSections(rails, rungs, e.params.pushCompMM)) {
          const p = ringPolygon(geom, [...a, ...[...b].reverse()]);
          if (p) out.push(p);
        }
      }
    }
  } catch (err) {
    geom.dispose(...out);
    throw err;
  }
  return out;
}

/** The union of each satin's area, each fill's rings and each stroke buffered by 0.2 mm, as rings. */
export function inkRegion(elements: EngineElement[], geom: Geom): Pt[][] {
  let acc: GeomHandle = geom.emptyCollection();
  try {
    for (const e of elements) {
      const hs = elementInk(e, geom);
      try {
        for (const h of hs) {
          const next = geom.union(acc, h);
          geom.dispose(acc);
          acc = next;
        }
      } finally {
        geom.dispose(...hs); // each once, also when a union fails (#65)
      }
    }
    return polygonRings(geom, acc);
  } finally {
    geom.dispose(acc);
  }
}

/** `es` moved by `m`. Fill row angles turn with a rotation (rows run counter-clockwise on screen). */
export function transformElements(es: EngineElement[], m: Matrix): EngineElement[] {
  const pt = (p: Pt): Pt => applyMatrix(m, p);
  // the rotation, read from the y column, which a mirror in x leaves alone
  const deg = (Math.atan2(-m[2], m[3]) * 180) / Math.PI;
  return es.map((e): EngineElement => {
    if (e.kind === 'stroke') return { ...e, polylines: e.polylines.map((l) => l.map(pt)) };
    if (e.kind === 'fill') {
      const norm = (a: number) => ((a % 360) + 360) % 360;
      const det = m[0] * m[3] - m[1] * m[2];
      // a mirror in x takes angle a to 180 - a; a rotation by d turns it by -d
      const turn = (a: number) => norm(det < 0 ? 180 - a - deg : a - deg);
      const params = { ...e.params, angleDeg: turn(e.params.angleDeg) };
      if (e.params.underlayAnglesDeg !== null) {
        params.underlayAnglesDeg = e.params.underlayAnglesDeg.map(turn);
      }
      const out: EngineElement = { ...e, params, rings: e.rings.map((r) => r.map(pt)) };
      if (e.gridOriginMM) out.gridOriginMM = pt(e.gridOriginMM);
      return out;
    }
    const subpaths = transformSubpaths(e.subpaths, m);
    const out: EngineElement = { ...e, subpaths };
    if (e.startCommandPoint) out.startCommandPoint = pt(e.startCommandPoint);
    if (e.endCommandPoint) out.endCommandPoint = pt(e.endCommandPoint);
    return out;
  });
}
