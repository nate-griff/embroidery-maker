// Nonzero-winding union of closed rings (K§2.6 step 4). Font outlines may overlap or nest in either
// orientation; GEOS's makeValid/unaryUnion give even-odd semantics, so instead: node every ring as
// linework, polygonize into faces, keep the faces whose winding number summed over all input rings
// is not zero, and union them.

import type { Geom, GeomHandle, PolygonRings } from './geos';
import type { Pt } from './point';

/** True when every point lies on one line (or coincides): the ring encloses nothing. */
function isCollinear(r: Pt[]): boolean {
  const a = r[0]!;
  const b = r.find((q) => q.x !== a.x || q.y !== a.y);
  if (b === undefined) return true;
  return r.every((q) => (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x) === 0);
}

/** Winding number of an implicitly closed ring around `p` (p not on the ring). */
function winding(r: Pt[], p: Pt): number {
  let w = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!;
    const b = r[(i + 1) % r.length]!;
    if (a.y <= p.y) {
      if (b.y > p.y && (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y) > 0) w++;
    } else if (b.y <= p.y && (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y) < 0) w--;
  }
  return w;
}

/**
 * The nonzero-winding union of `rings` as valid polygons (exterior plus holes), in input units.
 * Rings may be in any orientation and need not repeat their first point. Rings with fewer than
 * 3 points or with all points on one line are ignored. Polygons are ordered by bounds minX, then minY.
 */
export function nonzeroUnion(rings: Pt[][], geom: Geom): PolygonRings[] {
  const usable = rings.filter(
    (r) =>
      r.length >= 3 &&
      r.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)) &&
      !isCollinear(r),
  );
  if (usable.length === 0) return [];

  const owned: GeomHandle[] = [];
  const track = (h: GeomHandle): GeomHandle => {
    owned.push(h);
    return h;
  };
  try {
    const lines = usable.map((r) => {
      const first = r[0]!;
      const last = r[r.length - 1]!;
      return first.x === last.x && first.y === last.y ? r : [...r, first];
    });
    const noded = track(geom.node(track(geom.multiLineString(lines))));
    const edges: GeomHandle[] = [];
    for (let i = 0; i < geom.numParts(noded); i++) edges.push(track(geom.part(noded, i)));
    const faces = track(geom.polygonize(edges));

    const kept: PolygonRings[] = [];
    for (let i = 0; i < geom.numParts(faces); i++) {
      const face = track(geom.part(faces, i));
      const inside = geom.pointOnSurface(face);
      let sum = 0;
      for (const r of usable) sum += winding(r, inside);
      if (sum !== 0) kept.push(...geom.polygonRings(face));
    }
    if (kept.length === 0) return [];

    const merged = track(geom.unaryUnion(track(geom.multiPolygon(kept))));
    const out = geom.polygonRings(merged);
    const minOf = (p: PolygonRings, k: 'x' | 'y'): number => Math.min(...p.shell.map((q) => q[k]));
    return out
      .map((p) => ({ p, x: minOf(p, 'x'), y: minOf(p, 'y') }))
      .sort((a, b) => a.x - b.x || a.y - b.y)
      .map((e) => e.p);
  } finally {
    geom.dispose(...owned);
  }
}
