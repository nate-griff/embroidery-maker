// planDesign: a whole design document to one safety-checked stitch plan, with its appliqué stops,
// warnings and stats. Objects stitch bottom first (R4); every drawn object's elements go through
// one stitchElements call in the hoop-centred frame, so travel between objects is planned (ruling
// E); imported stitch files keep their own stitches (R9); pictures wait for Stage 9 (R5).
// Original code. Runs in a Web Worker and in Node: no DOM.
import { hoopById } from '../design/hoops';
import { tunedFabric } from '../design/tuning';
import {
  isBitmap,
  isShape,
  isStitches,
  isText,
  type BitmapObject,
  type DesignDoc,
  type ObjectBase,
  type ShapeObject,
  type TextObject,
} from '../design/types';
import { stitchElements, type EngineElement } from '../elements/sequence';
import { InvalidPlanError, PlanAbortedError } from '../errors';
import { defaultShapeOutline } from '../export/shapeOutline';
import { DEFAULT_FRAME } from '../fill/types';
import { loadGeometry } from '../geometry/geos';
import { loadOutlineLibs } from '../outline/triangulate';
import { checkPlanSafety } from '../safety/checks';
import { assemblePlanDetailed } from '../stitchPlan/assemble';
import type { StitchGroup } from '../stitchPlan/types';
import { knockLabels, knockRegion, type Knock } from '../picture/knock';
import { applyMatrix } from '../geometry/transform';
import { objectMatrix } from './geometry';
import { planBitmap } from './bitmap';
import { planShape } from './shape';
import { planStats } from './stats';
import { stitchesGroups } from './stitchFile';
import { placeTextPlan, planTextLocal } from './text';
import type {
  NotPlannedReason,
  PlanOptions,
  PlanResult,
  PlanSignal,
  PlanWarning,
  PlannedDesignObject,
  PlannedObject,
  StopKind,
  TextContext,
} from './types';

/** A text's fields that only place its plan (`placeTextPlan`), left out of its cache key. */
const PLACEMENT = new Set(['x', 'y', 'rot', 'flip']);

function throwIfAborted(signal: PlanSignal | undefined): void {
  if (signal?.aborted) throw new PlanAbortedError();
}

/** Awaits `opts.yieldEvery` (when given), then checks the signal (8a R2). */
async function yieldPoint(opts: Pick<PlanOptions, 'signal' | 'yieldEvery'>): Promise<void> {
  if (opts.yieldEvery) await opts.yieldEvery();
  throwIfAborted(opts.signal);
}

/**
 * Why `e` stopped an object being planned (#67): `too-complex` when it is a work or size budget
 * (`fill too large: …`, `outline too complex: …`, `legacy text: the text is too large …`, and the
 * satin's and running stitch's `… too much work: …`, #48), `cannot-stitch` for any other
 * InvalidPlanError.
 */
export function notPlannedReason(e: InvalidPlanError): NotPlannedReason {
  return /\btoo (large|complex|much work)\b/.test(e.message) ? 'too-complex' : 'cannot-stitch';
}

/**
 * One PlannedObject per visible object, bottom first, in hoop mm, each with its object. A
 * picture's elements are its traced colour regions (`planBitmap`); a stitch file's has no elements
 * (its stitches are its own, `stitchesGroups`); an object whose planning throws an
 * InvalidPlanError carries `object-not-planned` (with its `notPlannedReason`) and no elements. `opts.yieldEvery` is awaited
 * before each visible object, the signal checked right after. Rejects with an `AbortError` when
 * `opts.signal` aborts, and with any other error.
 */
export async function planObjects(
  doc: DesignDoc,
  opts: PlanOptions,
): Promise<PlannedDesignObject[]> {
  throwIfAborted(opts.signal);
  const [geom] = await Promise.all([loadGeometry(), loadOutlineLibs()]);
  const ctx: TextContext = {
    fabric: tunedFabric(doc.fabric, opts.tuning),
    geom,
    shapeOutline: opts.shapeOutline ?? defaultShapeOutline,
    // the default fill rule is shapeRings' own
    ...(opts.shapeFillRule ? { fillRule: opts.shapeFillRule } : {}),
    fonts: opts.fonts,
    ...(opts.heartbeat ? { heartbeat: opts.heartbeat } : {}),
  };
  const cache = opts.cache;
  cache?.bind(opts);
  const fabricKey = cache ? JSON.stringify(ctx.fabric) : '';
  const out: PlannedDesignObject[] = [];
  // Texts that clear what lies under them (R6) are planned before the picture or traced shape they
  // clear and kept for their own turn, so each text is planned once and the order is unchanged.
  const textPlans = new Map<number, PlannedObject | InvalidPlanError>();
  const planTextOnce = async (t: TextObject): Promise<PlannedObject | InvalidPlanError> => {
    const hit = textPlans.get(t.id);
    if (hit) return hit;
    let res: PlannedObject | InvalidPlanError;
    try {
      res = placeTextPlan(await cachedTextLocal(t), t);
    } catch (e) {
      if (!(e instanceof InvalidPlanError)) throw e;
      res = e;
    }
    textPlans.set(t.id, res);
    return res;
  };
  // #67: a text's plan in its own frame is cached by everything but where it sits, so moving or
  // turning it replans nothing; one whose font did not load is planned again next time
  const cachedTextLocal = async (t: TextObject): Promise<PlannedObject> => {
    if (!cache) return planTextLocal(t, ctx);
    const own = JSON.stringify(t, function (this: unknown, k, v: unknown) {
      return this === t && PLACEMENT.has(k) ? undefined : v;
    });
    const key = `text|${fabricKey}|${own}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const p = await planTextLocal(t, ctx);
    if (!p.warnings.some((w) => w.code === 'font-unavailable')) cache.set(key, p);
    return p;
  };
  // a shape's plan is in hoop mm (its fill rows sit on the hoop's grid), so the key is all of it;
  // a traced shape under clearing words is not cached
  const cachedShape = (o: ShapeObject, knocks: Knock[]): PlannedObject => {
    if (!cache || knocks.length > 0) return planShape(o, ctx, knocks);
    const key = `shape|${fabricKey}|${JSON.stringify(o)}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const p = planShape(o, ctx, knocks);
    cache.set(key, p);
    return p;
  };
  const knockOf = new Map<number, Knock | null>();
  // the hoop-mm box, as [x0, y0, x1, y1], of an object's own frame from -hw..hw by -hh..hh
  const frameBox = (o: ObjectBase, hw: number, hh: number): [number, number, number, number] => {
    const m = objectMatrix(o);
    const q = [
      [-hw, -hh],
      [hw, -hh],
      [hw, hh],
      [-hw, hh],
    ].map(([x, y]) => applyMatrix(m, { x: x!, y: y! }));
    return [
      Math.min(...q.map((p) => p.x)),
      Math.min(...q.map((p) => p.y)),
      Math.max(...q.map((p) => p.x)),
      Math.max(...q.map((p) => p.y)),
    ];
  };
  const bitmapBox = (o: BitmapObject) => frameBox(o, o.mmW / 2, (o.mmW * o.h) / o.w / 2);
  // A traced shape's points span -0.5..0.5 of w by h; a smoothed curve may bow a little past
  // them, so the box is padded by a tenth of the shape (a knock it wrongly lets through only
  // is cut as before #89, which finds nothing to cut).
  const tracedBox = (o: ShapeObject) => {
    const pad = 0.1 * Math.max(Math.abs(o.w), Math.abs(o.h));
    return frameBox(o, Math.abs(o.w) / 2 + pad, Math.abs(o.h) / 2 + pad);
  };
  /** Does the knock's region reach into `b`? A region that misses the object clears nothing (M3). */
  const reaches = (k: Knock, b: [number, number, number, number]): boolean => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const ring of k.region)
      for (const p of ring) {
        x0 = Math.min(x0, p.x);
        x1 = Math.max(x1, p.x);
        y0 = Math.min(y0, p.y);
        y1 = Math.max(y1, p.y);
      }
    return x0 < b[2] && b[0] < x1 && y0 < b[3] && b[1] < y1;
  };
  const knocksOf = async (
    i: number,
    within?: [number, number, number, number],
  ): Promise<Knock[]> => {
    const ks: Knock[] = [];
    for (const t of doc.objects.slice(i + 1)) {
      if (!isText(t) || t.hidden || !t.text.trim()) continue;
      if (t.clearUnder !== 'box' && t.clearUnder !== 'letters') continue;
      const p = await planTextOnce(t);
      if (p instanceof InvalidPlanError) continue;
      if (!knockOf.has(t.id)) knockOf.set(t.id, knockRegion(t, p, geom));
      const k = knockOf.get(t.id);
      if (k && (!within || reaches(k, within))) ks.push(k);
    }
    return ks;
  };
  for (const [i, o] of doc.objects.entries()) {
    if (o.hidden) continue;
    await yieldPoint(opts);
    const none: PlannedObject = { objectId: o.id, elements: [], stops: [], warnings: [] };
    let p: PlannedObject = none;
    try {
      // #89: words that miss a traced shape clear nothing, so they neither cut it nor stop its cache
      if (isShape(o)) p = cachedShape(o, o.traced ? await knocksOf(i, tracedBox(o)) : []);
      else if (isText(o)) {
        const t = await planTextOnce(o);
        if (t instanceof InvalidPlanError) throw t;
        p = t;
      } else if (isBitmap(o)) {
        const ks = await knocksOf(i, bitmapBox(o));
        p = ks.length > 0 ? planBitmap(o, ctx, knockLabels(o, ks)) : planBitmap(o, ctx);
      }
    } catch (e) {
      // one object that can't be planned warns and the rest plans; anything else (an abort, a
      // bug) still rejects
      if (!(e instanceof InvalidPlanError)) throw e;
      p = {
        ...none,
        warnings: [{ code: 'object-not-planned', objectId: o.id, reason: notPlannedReason(e) }],
      };
    }
    out.push({ ...p, object: o });
  }
  throwIfAborted(opts.signal);
  return out;
}

/**
 * The design as one stitch plan, checked and cleaned (`checkPlanSafety` with the lock-stitch mask,
 * the hoop, the tuned fabric and the doc). `stops[i].afterRecord` is the index of its `stop`
 * record in `plan`. Rejects with an `AbortError` when `opts.signal` aborts; never resolves with a
 * partial plan.
 */
export async function planDesign(doc: DesignDoc, opts: PlanOptions): Promise<PlanResult> {
  return assembleDesign(doc, await planObjects(doc, opts), opts);
}

/**
 * `planDesign`'s second half: `planned` (from `planObjects` of the same doc and tuning) as one
 * checked and cleaned stitch plan, so one `planObjects` result can be assembled and exported
 * (8a R3). `opts.yieldEvery` is awaited before stitching, the signal checked right after;
 * `opts.heartbeat` is called before each element and while a fill stitches (#97, #148).
 */
export async function assembleDesign(
  doc: DesignDoc,
  planned: PlannedDesignObject[],
  opts: Pick<PlanOptions, 'tuning' | 'signal' | 'yieldEvery' | 'heartbeat' | 'cache'>,
): Promise<PlanResult> {
  const geom = await loadGeometry();
  const fabric = tunedFabric(doc.fabric, opts.tuning);

  // every drawn object's elements, in layer order, appliqué stops flagged on their elements
  const elements: EngineElement[] = [];
  const spans: [number, number][] = [];
  const stopAt = new Map<number, { kind: StopKind; objectId: number }>();
  for (const p of planned) {
    const start = elements.length;
    p.elements.forEach((e, i) => {
      const stop = p.stops.find((s) => s.afterElement === i);
      if (stop) stopAt.set(start + i, { kind: stop.kind, objectId: p.objectId });
      elements.push(stop ? { ...e, stopAfter: true } : e);
    });
    spans.push([start, elements.length]);
  }
  await yieldPoint(opts);
  // #112: the cache's kept passes, so a fill whose shape and context did not change is not
  // stitched again
  const fillPasses = opts.cache?.fillPasses;
  const stitched = stitchElements(elements, geom, DEFAULT_FRAME, {
    ...(fillPasses ? { fillPasses } : {}),
    ...(opts.heartbeat ? { heartbeat: opts.heartbeat } : {}),
  });
  throwIfAborted(opts.signal);

  // groups in layer order, stitch files in their place; stops whose group survives assembly
  const groups: StitchGroup[] = [];
  const stops: { kind: StopKind; objectId: number }[] = [];
  planned.forEach((p, k) => {
    const o = p.object;
    if (isStitches(o)) {
      const file = stitchesGroups(o);
      if (file.length === 0) return;
      // a file is its own piece: tie off, trim and jump into it and out of it (assembly skips an
      // empty group, so the flag goes on the last group that sews)
      for (let j = groups.length - 1; j >= 0; j--)
        if (groups[j]!.stitches.length > 0) {
          groups[j]!.forceLock = true;
          break;
        }
      file[file.length - 1]!.forceLock = true;
      groups.push(...file);
      return;
    }
    const [start, end] = spans[k]!;
    for (let i = start; i < end; i++) {
      const gs = stitched[i]!;
      groups.push(...gs);
      const stop = stopAt.get(i);
      // assembly skips an empty group, and its stop with it
      if (stop && (gs[gs.length - 1]?.stitches.length ?? 0) > 0) stops.push(stop);
    }
  });

  const { plan: raw, ties, asIs } = assemblePlanDetailed(groups);
  // R9: the cleanup keeps lock stitches and every stitch of a stitch file; the other checks see all
  const keep = ties.map((t, i) => t || asIs[i]!);
  const safety = checkPlanSafety(raw, { ties: keep, hoop: hoopById(doc.hoop), fabric, doc });
  const plan = safety.plan;
  const stopRecords = plan.records.flatMap((r, i) => (r.cmd === 'stop' ? [i] : []));
  if (stopRecords.length !== stops.length)
    throw new InvalidPlanError(`${stops.length} stops planned, ${stopRecords.length} in the plan`);
  const warnings: PlanWarning[] = [...planned.flatMap((p) => p.warnings), ...safety.warnings];
  return {
    plan,
    ties: safety.kept.map((i) => ties[i]!),
    asIs: safety.kept.map((i) => asIs[i]!),
    stats: planStats(plan, safety.summary),
    warnings,
    stops: stops.map((s, i) => ({ ...s, afterRecord: stopRecords[i]! })),
  };
}
