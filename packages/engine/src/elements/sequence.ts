// Ported from Ink/Stitch v3.3.0 lib/elements/element.py (GPL-3): the element sequence. Each
// element is stitched with the context upstream gives it (previous_stitch, next_stitch, EL:784)
// and an element's trim/stop flags land on its last group (EL:770-773).
import type { Geom } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import type { Subpath } from '../geometry/svgPath';
import type { FillFrame, FillParams } from '../fill/types';
import type { Thread } from '../plan/types';
import type { SatinParams } from '../satin/types';
import type { StitchGroup } from '../stitchPlan/types';
import type { FillPassMemo } from '../fill/prepMemo';
import { stitchFill, type FillContext } from './fill';
import { firstStitchApprox, stitchSatin, type SatinContext } from './satin';
import { stitchStroke, type StrokeParams } from './stroke';

interface Flags {
  trimAfter?: boolean;
  stopAfter?: boolean;
}

export type EngineElement =
  | ({ kind: 'stroke'; polylines: Pt[][]; params: StrokeParams; color: Thread } & Flags)
  | ({
      kind: 'satin';
      subpaths: Subpath[];
      params: SatinParams;
      color: Thread;
      startCommandPoint?: Pt;
      endCommandPoint?: Pt;
    } & Flags)
  | ({
      kind: 'fill';
      rings: Pt[][];
      params: FillParams;
      color: Thread;
      /**
       * Not upstream: the origin of this fill's row grid, in place of the frame's (the frame's
       * pxPerMM stays). A fill that moves with its glyph keeps its rows where they were on it
       * (algorithm 7's fills; Task 9 ruling I5). Unset, the frame's origin, as upstream.
       */
      gridOriginMM?: Pt;
    } & Flags);

/** The frame a fill element is stitched in: `frame`, at the element's own grid origin if it has one. */
export function fillFrameOf(e: { gridOriginMM?: Pt }, frame: FillFrame): FillFrame {
  return e.gridOriginMM === undefined ? frame : { ...frame, originMM: e.gridOriginMM };
}

function lastStitch(groups: readonly StitchGroup[]): Pt | undefined {
  const g = groups[groups.length - 1];
  const p = g?.stitches[g.stitches.length - 1];
  return p ? { x: p.x, y: p.y } : undefined;
}

/**
 * Stitch groups for each element, in document order. Strokes go through stitchStroke, each satin
 * through stitchSatin with a SatinContext and each fill through stitchFill with a FillContext in
 * `frame`. previousStitch is the last stitch of the last group an earlier element produced
 * (upstream last_stitch_group.stitches[-1]). A satin's nextStitchApprox is the next element's
 * first stitch: firstStitchApprox for a satin, the first stitch of its groups for a stroke, and
 * the first ring point for a fill. A fill's next is the next fill's rings (upstream next_stitch
 * uses the shape of a fill, EL:784), else the point a satin's next would get.
 *
 * Not upstream (#97, #148): `heartbeat`, when given, is called, without waiting, before each
 * element and between the steps of every fill pass, so a watcher can tell a long design from a
 * hung planner. It must not throw.
 */
export function stitchElements(
  elements: readonly EngineElement[],
  geom: Geom,
  frame: FillFrame,
  opts: { fillPasses?: FillPassMemo; heartbeat?: () => void } = {},
): StitchGroup[][] {
  // strokes take no context, so stitch them first; their first stitch is the next element's target
  const out: (StitchGroup[] | null)[] = elements.map((e) => {
    if (e.kind !== 'stroke') return null;
    opts.heartbeat?.();
    return stitchStroke(e.polylines, e.params, e.color);
  });
  const firstOf = (i: number): Pt | undefined => {
    const e = elements[i];
    if (!e) return undefined;
    if (e.kind === 'satin') return firstStitchApprox(e.subpaths, e.params);
    if (e.kind === 'fill') {
      const p = e.rings.find((r) => r.length > 0)?.[0];
      return p ? { x: p.x, y: p.y } : undefined;
    }
    const p = out[i]?.[0]?.stitches[0];
    return p ? { x: p.x, y: p.y } : undefined;
  };
  for (let i = 0; i < elements.length; i++) {
    const e = elements[i]!;
    if (e.kind === 'stroke') continue;
    opts.heartbeat?.();
    // upstream's last_stitch_group: the last group any earlier element produced
    let prev: Pt | undefined;
    for (let j = i - 1; j >= 0 && !prev; j--) prev = lastStitch(out[j] ?? []);
    const nextEl = elements[i + 1];
    if (e.kind === 'satin') {
      const ctx: SatinContext = {};
      if (prev) ctx.previousStitch = prev;
      const next = firstOf(i + 1);
      if (next) ctx.nextStitchApprox = next;
      if (e.startCommandPoint) ctx.startCommandPoint = e.startCommandPoint;
      if (e.endCommandPoint) ctx.endCommandPoint = e.endCommandPoint;
      out[i] = stitchSatin(e.subpaths, e.params, e.color, ctx).groups;
    } else {
      const ctx: FillContext = { frame: fillFrameOf(e, frame) };
      if (opts.heartbeat) ctx.heartbeat = opts.heartbeat;
      if (opts.fillPasses) ctx.passes = opts.fillPasses;
      if (prev) ctx.previousStitch = prev;
      if (nextEl?.kind === 'fill') {
        ctx.next = { kind: 'fill', rings: nextEl.rings };
      } else {
        const next = firstOf(i + 1);
        if (next) ctx.next = { kind: 'point', point: next };
      }
      out[i] = stitchFill(e.rings, e.params, e.color, geom, ctx).groups;
    }
  }
  // EL:770-773: the element's flags go on its last group
  return out.map((g, i) => {
    const groups = g ?? [];
    const last = groups[groups.length - 1];
    const e = elements[i]!;
    if (last) {
      if (e.trimAfter) last.trimAfter = true;
      if (e.stopAfter) last.stopAfter = true;
    }
    return groups;
  });
}
