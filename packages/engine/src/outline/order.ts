// The stitch order of algorithm 7's elements (K§3.4 step 10): fills, then unpaired satins, then
// through satins, then runs, each group greedy nearest-end. Original code (no upstream source).
// Split out of emit.ts (#58, #59).

import type { EngineElement } from '../elements/sequence';
import type { Pt } from '../geometry/point';
import type { Subpath } from '../geometry/svgPath';
import { distance } from './pieceGeometry';

/** One element with what ordering needs: its group and where it can start and end. */
export interface Item {
  el: EngineElement;
  /** 0 fill, 1 unpaired satin, 2 through satin, 3 run. */
  group: 0 | 1 | 2 | 3;
}

/** Where an item starts and ends when stitched forwards; a fill's start is any shell vertex. */
function endsOf(e: EngineElement): { starts: Pt[]; end: Pt | null } {
  if (e.kind === 'fill') return { starts: e.rings[0] ?? [], end: null };
  if (e.kind === 'stroke') {
    const pl = e.polylines[0]!;
    return { starts: [pl[0]!], end: pl[pl.length - 1]! };
  }
  const [r0, r1] = e.subpaths as [Subpath, Subpath];
  const last = (sp: Subpath): Pt => sp.segments[sp.segments.length - 1]?.to ?? sp.start;
  const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  return { starts: [mid(r0.start, r1.start)], end: mid(last(r0), last(r1)) };
}

/**
 * Groups in order (fills, unpaired satins, through satins, runs), each greedy nearest-end from
 * where the last element ended. A run may start from either end (reversed when it starts from its
 * end). A satin starts at its own start: its command points were set when it was stitched for the
 * checks, and turning it round would ship stitches the checks never saw (Task 9 ruling I5).
 */
export function order(items: Item[]): EngineElement[] {
  const out: EngineElement[] = [];
  let cursor: Pt | undefined;
  for (const group of [0, 1, 2, 3] as const) {
    const left = items.filter((it) => it.group === group);
    while (left.length > 0) {
      const pick = nearest(left, cursor);
      const [it] = left.splice(pick.index, 1);
      const placed = place(it!.el, pick.reversed);
      out.push(placed.el);
      cursor = placed.exit;
    }
  }
  return out;
}

function nearest(items: Item[], cursor: Pt | undefined): { index: number; reversed: boolean } {
  if (cursor === undefined) return { index: 0, reversed: false };
  let best = { index: 0, reversed: false, d: Infinity };
  items.forEach((it, index) => {
    const { starts, end } = endsOf(it.el);
    for (const s of starts) {
      const d = distance(cursor, s);
      if (d < best.d) best = { index, reversed: false, d };
    }
    if (end !== null && it.el.kind === 'stroke' && distance(cursor, end) < best.d) {
      best = { index, reversed: true, d: distance(cursor, end) };
    }
  });
  return best;
}

function place(e: EngineElement, reversed: boolean): { el: EngineElement; exit: Pt | undefined } {
  const { starts, end } = endsOf(e);
  if (e.kind === 'fill') return { el: e, exit: starts[0] };
  if (e.kind === 'satin') return { el: e, exit: end! };
  if (!reversed) return { el: e, exit: end! };
  return { el: { ...e, polylines: [[...e.polylines[0]!].reverse()] }, exit: starts[0] };
}
