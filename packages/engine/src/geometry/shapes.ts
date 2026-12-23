// Ported from Ink/Stitch v3.3.0 lib/utils/geometry.py (GPL-3), lines 112-206:
// ensure_multi_line_string, ensure_multi_polygon, ensure_polygon.

import { InvalidPlanError } from '../errors';
import type { Geom, GeomHandle, PolygonRings } from './geos';
import type { Pt } from './point';

/** Polygons of a Polygon, MultiPolygon or GeometryCollection (direct children only, as upstream). */
function collectPolygons(geom: Geom, h: GeomHandle, out: PolygonRings[]): void {
  const t = geom.typeOf(h);
  if (t === 'Polygon' || t === 'MultiPolygon') {
    out.push(...geom.polygonRings(h));
  } else if (t === 'GeometryCollection') {
    for (let i = 0; i < geom.numParts(h); i++) {
      const part = geom.part(h, i);
      try {
        const pt = geom.typeOf(part);
        if (pt === 'Polygon' || pt === 'MultiPolygon') out.push(...geom.polygonRings(part));
      } finally {
        geom.dispose(part);
      }
    }
  }
}

function polygonArea(geom: Geom, p: PolygonRings): number {
  const h = geom.polygon(p.shell, p.holes);
  try {
    return geom.area(h);
  } finally {
    geom.dispose(h);
  }
}

/** Given a geometry, return a new MultiPolygon of its polygons, dropping those with area <= minSize. */
export function ensureMultiPolygon(geom: Geom, h: GeomHandle, minSize = 0): GeomHandle {
  let polys: PolygonRings[] = [];
  if (!geom.isEmpty(h)) collectPolygons(geom, h, polys);
  if (minSize > 0) polys = polys.filter((p) => polygonArea(geom, p) > minSize);
  return geom.multiPolygon(polys);
}

/**
 * Given a Polygon, a MultiPolygon or a GeometryCollection, return a new handle for the Polygon or the
 * biggest Polygon of the MultiPolygon (the first one when areas tie). Any other geometry is cloned.
 */
export function ensurePolygon(geom: Geom, h: GeomHandle): GeomHandle {
  const t = geom.typeOf(h);
  if (t === 'GeometryCollection' || t === 'MultiPolygon') {
    const polys: PolygonRings[] = [];
    if (!geom.isEmpty(h)) collectPolygons(geom, h, polys);
    // upstream quirk: an empty multipolygon makes thing[0] raise IndexError; we throw
    // InvalidPlanError (#31).
    if (polys.length === 0) throw new InvalidPlanError('ensurePolygon: no polygon in geometry');
    let best = polys[0]!;
    let bestArea = polygonArea(geom, best);
    for (let i = 1; i < polys.length; i++) {
      const a = polygonArea(geom, polys[i]!);
      if (a > bestArea) {
        best = polys[i]!;
        bestArea = a;
      }
    }
    return geom.polygon(best.shell, best.holes);
  }
  return geom.clone(h);
}

/**
 * The lines `ensureMultiLineString(geom, h)` holds, as coordinate lists: a LineString's own, a
 * MultiLineString's parts, and those of a GeometryCollection's LineString and MultiLineString parts.
 */
export function lineParts(geom: Geom, h: GeomHandle): Pt[][] {
  const lines: Pt[][] = [];
  if (geom.isEmpty(h)) return lines;
  const t = geom.typeOf(h);
  const addLines = (g: GeomHandle, type: string): void => {
    if (type === 'LineString') lines.push(geom.coords(g));
    else if (type === 'MultiLineString') {
      for (let i = 0; i < geom.numParts(g); i++) {
        const part = geom.part(g, i);
        try {
          lines.push(geom.coords(part));
        } finally {
          geom.dispose(part);
        }
      }
    }
  };
  if (t === 'GeometryCollection') {
    for (let i = 0; i < geom.numParts(h); i++) {
      const part = geom.part(h, i);
      try {
        addLines(part, geom.typeOf(part));
      } finally {
        geom.dispose(part);
      }
    }
  } else addLines(h, t);
  return lines;
}

/** Given a geometry, return a new MultiLineString of its lines, dropping those with length <= minSize. */
export function ensureMultiLineString(geom: Geom, h: GeomHandle, minSize = 0): GeomHandle {
  let lines = lineParts(geom, h);
  if (minSize > 0) {
    lines = lines.filter((l) => {
      const ls = geom.lineString(l);
      try {
        return geom.length(ls) > minSize;
      } finally {
        geom.dispose(ls);
      }
    });
  }
  return geom.multiLineString(lines);
}
