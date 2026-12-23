// The planner worker's request loop (Stage 8a), kept apart from `self` so it can be tested with
// fake deps. Requests run one at a time in arrival order; a cancel marks its request's signal, which
// the engine checks after each yield (R2); the last `planObjects` result is kept by key and tuning
// and reused for the next plan or svg of the same design (R3), unless a font didn't load. Original
// code.
import {
  assembleDesign,
  designSvgFrom,
  planObjects,
  PlanCache,
  type DesignDoc,
  type FontProvider,
  type InkstitchExport,
  type PlannedDesignObject,
  type PlanOptions,
  type PlanResult,
} from '@em/engine';
import { fontMissing } from './key';
import { webShapeFillRule, webShapeOutline } from './shapeOutline';
import type { PlanReply, PlanRequest } from './protocol';

/** What the host passes to the engine for every request. */
export type HostPlanOptions = Pick<PlanOptions, 'tuning' | 'signal' | 'yieldEvery' | 'heartbeat'>;

export interface PlannerHostDeps {
  /** `planObjects` with the fonts and shape outlines already bound. */
  planObjects(doc: DesignDoc, opts: HostPlanOptions): Promise<PlannedDesignObject[]>;
  assembleDesign(
    doc: DesignDoc,
    planned: PlannedDesignObject[],
    opts: HostPlanOptions,
  ): Promise<PlanResult>;
  designSvgFrom(doc: DesignDoc, planned: PlannedDesignObject[]): InkstitchExport;
  post(r: PlanReply): void;
  /** Lets a waiting message (a cancel) run; `planObjects` awaits it before each object. */
  yieldTask(): Promise<void>;
}

/** The engine's planner with the web app's fonts, shape outlines and fill rules. */
export function webPlannerDeps(
  fonts: FontProvider,
): Pick<PlannerHostDeps, 'planObjects' | 'assembleDesign' | 'designSvgFrom'> {
  // #67: objects nobody changed since the last plan are not planned again, only assembled
  const cache = new PlanCache();
  return {
    planObjects: (doc, opts) =>
      planObjects(doc, {
        ...opts,
        fonts,
        shapeOutline: webShapeOutline,
        shapeFillRule: webShapeFillRule,
        cache,
      }),
    assembleDesign,
    designSvgFrom,
  };
}

type Work = Extract<PlanRequest, { type: 'plan' | 'svg' }>;
interface Job {
  req: Work;
  signal: { aborted: boolean };
}

export function createPlannerHost(deps: PlannerHostDeps): (m: PlanRequest) => void {
  const queue: Job[] = [];
  let running: Job | null = null;
  let kept: { key: string; planned: PlannedDesignObject[] } | null = null;

  async function run({ req, signal }: Job): Promise<PlanReply> {
    if (signal.aborted) return { type: 'aborted', id: req.id };
    const opts: HostPlanOptions = {
      tuning: req.tuning,
      signal,
      yieldEvery: aliveThenYield,
      heartbeat: alive,
    };
    // other tuning plans other stitches, so it is part of what the kept plan is for
    const key = `${req.key}|${JSON.stringify(req.tuning ?? null)}`;
    try {
      let planned: PlannedDesignObject[];
      if (kept?.key === key) planned = kept.planned;
      else {
        planned = await deps.planObjects(req.doc, opts);
        // a font that didn't load is tried again next time, so that plan isn't kept
        kept = planned.some((p) => fontMissing(p.warnings)) ? null : { key, planned };
      }
      if (req.type === 'plan') {
        const result = await deps.assembleDesign(req.doc, planned, opts);
        return { type: 'plan', id: req.id, result };
      }
      if (signal.aborted) return { type: 'aborted', id: req.id };
      return { type: 'svg', id: req.id, svg: deps.designSvgFrom(req.doc, planned) };
    } catch (e) {
      // only this request's own cancel is a cancel: an AbortError from anything else (a font
      // fetch the browser gave up on) is a failure, or the page would wait on it for good (#97)
      if (signal.aborted) return { type: 'aborted', id: req.id };
      return { type: 'error', id: req.id, message: e instanceof Error ? e.message : String(e) };
    }
  }

  /** Tells the page the worker is still making progress (#69). */
  function alive(): void {
    try {
      deps.post({ type: 'alive' });
    } catch {
      // a heartbeat that can't be posted only costs the page's patience
    }
  }

  /** A heartbeat, then lets a waiting cancel run. */
  function aliveThenYield(): Promise<void> {
    alive();
    return deps.yieldTask();
  }

  /** Posts a reply; one that can't be posted (a DataCloneError) fails its own request only. */
  function send(r: PlanReply): void {
    try {
      deps.post(r);
    } catch (e) {
      if (r.type === 'error' || r.type === 'aborted' || r.type === 'alive') return;
      try {
        deps.post({ type: 'error', id: r.id, message: e instanceof Error ? e.message : String(e) });
      } catch {
        // nothing more can reach the page about this request
      }
    }
  }

  async function pump(): Promise<void> {
    if (running) return;
    for (let job = queue.shift(); job; job = queue.shift()) {
      running = job;
      try {
        send(await run(job));
      } finally {
        running = null;
      }
    }
  }

  return (m) => {
    if (m.type === 'cancel') {
      if (running?.req.id === m.id) running.signal.aborted = true;
      const i = queue.findIndex((j) => j.req.id === m.id);
      if (i >= 0) {
        queue.splice(i, 1);
        send({ type: 'aborted', id: m.id });
      }
      return;
    }
    queue.push({ req: m, signal: { aborted: false } });
    void pump();
  };
}
