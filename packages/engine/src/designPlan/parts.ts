// The stitched parts every planned object builds from (Stage 6b): an object colour's thread, a
// region stitched by algorithm 7, a running line round rings, and the fabric's holding line round
// each piece of a region (legacy planEmbroidery's edgeRun). Shapes, text and pictures share them.
// Original code.
import { EDGE_RUN_MIN_AREA_MM2, runningParamsFor } from '../design/fabric-map';
import type { Density } from '../design/types';
import type { EngineElement } from '../elements/sequence';
import type { Geom, PolygonRings } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import { outlineToElements } from '../outline/emit';
import type { OutlineMode } from '../outline/pieceRails';
import type { RGB, Thread } from '../plan/types';
import { polygonsOf } from './geometry';
import type { ObjectContext } from './types';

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

/** Rings (evenodd, as geometry.ts gives them) stitched by algorithm 7 in `mode`. */
export function region(
  rings: Pt[][],
  mode: OutlineMode,
  color: RGB,
  o: { density?: Density },
  ctx: ObjectContext,
): EngineElement[] {
  const opts = {
    fabric: ctx.fabric,
    color: threadOf(color),
    mode,
    density: o.density ?? 'normal',
    ...(ctx.heartbeat ? { heartbeat: ctx.heartbeat } : {}),
  };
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

/** The index of the vertex of `r` nearest `q` (the first of equals). */
function nearestVertex(r: Pt[], q: Pt): number {
  let at = 0;
  let best = Infinity;
  r.forEach((p, i) => {
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    if (d < best) {
      best = d;
      at = i;
    }
  });
  return at;
}

/** Ring `r` started at its vertex nearest `q`, going the same way round. */
function startNearest(r: Pt[], q: Pt): Pt[] {
  const i = nearestVertex(r, q);
  return i === 0 ? r : [...r.slice(i), ...r.slice(0, i)];
}

/**
 * The appliqué's placement and tack-down rings, in sewing order (#65). Placement sews each shell
 * as given, then the holes inside it (the inside of an O, a band's inner edge), nearest first,
 * each hole starting at its vertex nearest where the needle is. Tack-down, after the stop, starts
 * where placement ended and goes back through the rings the other way, each ring starting nearest
 * the needle, so it begins with no travel. A region with no holes keeps its rings as given for
 * both. Rings are evenodd, as geometry.ts gives them; a hole belongs to the innermost shell
 * round it.
 */
export function appliqueRings(rings: Pt[][]): { placement: Pt[][]; tackdown: Pt[][] } {
  const probes = rings.map(probe);
  const depth = rings.map((_, i) =>
    rings.reduce((n, o, j) => (j !== i && inside(o, probes[i]!) ? n + 1 : n), 0),
  );
  if (depth.every((d) => d % 2 === 0)) return { placement: rings, tackdown: rings };
  const holesOf = new Map<number, number[]>();
  const orphans: number[] = [];
  depth.forEach((d, i) => {
    if (d % 2 === 0) return;
    let owner = -1;
    rings.forEach((o, j) => {
      if (j === i || depth[j]! % 2 !== 0 || !inside(o, probes[i]!)) return;
      if (owner < 0 || depth[j]! > depth[owner]!) owner = j;
    });
    if (owner < 0) orphans.push(i);
    else holesOf.set(owner, [...(holesOf.get(owner) ?? []), i]);
  });
  const placement: Pt[][] = [];
  const sewHoles = (left: number[]) => {
    while (left.length > 0) {
      const at = placement[placement.length - 1]![0]!;
      let pick = 0;
      let best = Infinity;
      left.forEach((h, k) => {
        const r = rings[h]!;
        const v = r[nearestVertex(r, at)]!;
        const d = Math.hypot(v.x - at.x, v.y - at.y);
        if (d < best) {
          best = d;
          pick = k;
        }
      });
      placement.push(startNearest(rings[left.splice(pick, 1)[0]!]!, at));
    }
  };
  depth.forEach((d, i) => {
    if (d % 2 !== 0) return;
    placement.push(rings[i]!);
    sewHoles([...(holesOf.get(i) ?? [])]);
  });
  for (const h of orphans) placement.push(rings[h]!);
  const tackdown: Pt[][] = [];
  for (const r of [...placement].reverse()) {
    const at = (tackdown[tackdown.length - 1] ?? placement[placement.length - 1]!)[0]!;
    tackdown.push(startNearest(r, at));
  }
  return { placement, tackdown };
}

/** The polygons of `rings` whose area is at least EDGE_RUN_MIN_AREA_MM2, and all of them. */
function holdingPolygons(rings: Pt[][], geom: Geom): { all: PolygonRings[]; big: boolean[] } {
  const all = polygonsOf(rings, geom);
  const big = all.map(
    (p) =>
      Math.abs(signedArea(p.shell)) - p.holes.reduce((s, h) => s + Math.abs(signedArea(h)), 0) >=
      EDGE_RUN_MIN_AREA_MM2,
  );
  return { all, big };
}

/** The running line round one polygon's rings (shell, then holes). */
const lineRound = (p: PolygonRings, color: RGB): EngineElement[] =>
  run([p.shell, ...p.holes], color, false);

/** A point of `e`'s geometry: where it starts as given. */
function firstPoint(e: EngineElement): Pt | undefined {
  if (e.kind === 'stroke') return e.polylines[0]?.[0];
  if (e.kind === 'satin') return e.subpaths[0]?.start;
  return e.rings[0]?.[0];
}

/** The distance from `q` to the polygon `p`: 0 inside it or on its rings. */
function polygonDistance(q: Pt, p: PolygonRings): number {
  if (inside(p.shell, q) && !p.holes.some((h) => inside(h, q))) return 0;
  let best = Infinity;
  for (const r of [p.shell, ...p.holes])
    for (let i = 0; i < r.length; i++) {
      const a = r[i]!;
      const b = r[(i + 1) % r.length]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      const t =
        len2 > 0 ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / len2)) : 0;
      best = Math.min(best, Math.hypot(q.x - a.x - t * dx, q.y - a.y - t * dy));
    }
  return best;
}

/**
 * `elements`, the stitching of the region `rings`, with the fabric's holding line (legacy
 * planEmbroidery, `fab.edgeRun`: a 2.5 mm running line round every ring of each polygon of the
 * region whose area is at least EDGE_RUN_MIN_AREA_MM2) just before the first element that sews in
 * that polygon (#67): legacy runs round one region, then sews it, then moves to the next, so the
 * needle doesn't go round every piece first and come back. Nothing is added when the fabric's
 * (tuned) `edgeRun` is off. Each element belongs to the polygon nearest its first point; a
 * polygon none of them sews in keeps its line at the start. The elements keep their order.
 */
export function withHoldingLines(
  rings: Pt[][],
  elements: EngineElement[],
  color: RGB,
  ctx: ObjectContext,
): EngineElement[] {
  if (!ctx.fabric.edgeRun || rings.length === 0) return elements;
  const { all, big } = holdingPolygons(rings, ctx.geom);
  if (!big.some(Boolean)) return elements;
  const owner = elements.map((e) => {
    const q = firstPoint(e);
    if (!q) return -1;
    let at = -1;
    let best = Infinity;
    all.forEach((p, i) => {
      const d = polygonDistance(q, p);
      if (d < best) {
        best = d;
        at = i;
      }
    });
    return at;
  });
  const sewn = new Set(owner);
  const out: EngineElement[] = all.flatMap((p, i) =>
    big[i] && !sewn.has(i) ? lineRound(p, color) : [],
  );
  const done = new Set<number>();
  elements.forEach((e, j) => {
    const k = owner[j]!;
    if (k >= 0 && big[k] && !done.has(k)) {
      done.add(k);
      out.push(...lineRound(all[k]!, color));
    }
    out.push(e);
  });
  return out;
}

/** `rings` stitched by algorithm 7 in `mode`, each piece after its holding line. */
export function heldRegion(
  rings: Pt[][],
  mode: OutlineMode,
  color: RGB,
  o: { density?: Density },
  ctx: ObjectContext,
): EngineElement[] {
  return withHoldingLines(rings, region(rings, mode, color, o, ctx), color, ctx);
}
