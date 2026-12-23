import { describe, expect, it, vi } from 'vitest';
import {
  loadGeometry,
  loadOutlineLibs,
  PlanAbortedError,
  type DesignDoc,
  type InkstitchExport,
  type PlannedDesignObject,
  type PlanOptions,
  type PlanResult,
} from '@em/engine';
import { toDesignDoc } from '../../src/doc/file';
import { webFonts } from '../../src/fonts/load';
import { createPlannerHost, webPlannerDeps, type PlannerHostDeps } from '../../src/plan/host';
import type { PlanReply, PlanRequest } from '../../src/plan/protocol';
import { diskFetch } from './diskFetch';
import { docOf, square, words } from './fixtures';

const doc: DesignDoc = toDesignDoc(docOf([square()]));
const planned = [{ objectId: 1, warnings: [] }] as unknown as PlannedDesignObject[];
const result = { stats: { stitches: 9 } } as unknown as PlanResult;
const svg = { svg: '<svg/>', notes: [] } as unknown as InkstitchExport;

type HostOpts = Pick<PlanOptions, 'tuning' | 'signal' | 'yieldEvery' | 'heartbeat'>;

/** Fake engine deps that behave like the engine at its yield points. */
function fakeDeps(over: Partial<PlannerHostDeps> = {}) {
  const replies: PlanReply[] = [];
  const heartbeats: PlanReply[] = [];
  const deps = {
    planObjects: vi.fn(async (_d: DesignDoc, o: HostOpts) => {
      await o.yieldEvery?.();
      if (o.signal?.aborted) throw new PlanAbortedError();
      return planned;
    }),
    assembleDesign: vi.fn(async (_d: DesignDoc, _p: PlannedDesignObject[], o: HostOpts) => {
      await o.yieldEvery?.();
      if (o.signal?.aborted) throw new PlanAbortedError();
      return result;
    }),
    designSvgFrom: vi.fn(() => svg),
    // heartbeats (#69) are kept apart so the reply lists stay one per request
    post: (r: PlanReply) => void (r.type === 'alive' ? heartbeats : replies).push(r),
    yieldTask: () => Promise.resolve(),
    ...over,
  };
  return { deps, replies, heartbeats, handle: createPlannerHost(deps) };
}

/** Lets every queued microtask and 0 ms timer run. */
const settle = () => new Promise((r) => setTimeout(r, 5));

async function until(replies: PlanReply[], n: number) {
  for (let i = 0; i < 200 && replies.length < n; i++) await settle();
}

const planReq = (id: number, key = 'k1'): PlanRequest => ({ type: 'plan', id, key, doc });

describe('createPlannerHost with fake deps', () => {
  it('plans objects once for two plan requests with one key, and assembles twice', async () => {
    const { deps, replies, handle } = fakeDeps();
    handle(planReq(1));
    handle(planReq(2));
    await until(replies, 2);
    expect(replies).toEqual([
      { type: 'plan', id: 1, result },
      { type: 'plan', id: 2, result },
    ]);
    expect(deps.planObjects).toHaveBeenCalledTimes(1);
    expect(deps.assembleDesign).toHaveBeenCalledTimes(2);
    expect(deps.assembleDesign).toHaveBeenLastCalledWith(doc, planned, expect.anything());
  });

  it('plans again for a new key', async () => {
    const { deps, replies, handle } = fakeDeps();
    handle(planReq(1, 'a'));
    handle(planReq(2, 'b'));
    await until(replies, 2);
    expect(deps.planObjects).toHaveBeenCalledTimes(2);
  });

  it('reuses the planned objects for an svg request after a plan with the same key', async () => {
    const { deps, replies, handle } = fakeDeps();
    handle(planReq(1));
    handle({ type: 'svg', id: 2, key: 'k1', doc });
    await until(replies, 2);
    expect(replies[1]).toEqual({ type: 'svg', id: 2, svg });
    expect(deps.planObjects).toHaveBeenCalledTimes(1);
    expect(deps.designSvgFrom).toHaveBeenCalledWith(doc, planned);
  });

  it('plans objects again for the same key after a font-unavailable (the font is retried)', async () => {
    const missing = [
      { objectId: 1, warnings: [{ code: 'font-unavailable', objectId: 1, font: 'roman_ags' }] },
    ] as unknown as PlannedDesignObject[];
    let calls = 0;
    const { deps, replies, handle } = fakeDeps({
      planObjects: vi.fn(async () => (calls++ === 0 ? missing : planned)),
    });
    handle(planReq(1));
    handle(planReq(2));
    handle({ type: 'svg', id: 3, key: 'k1', doc });
    await until(replies, 3);
    expect(deps.planObjects).toHaveBeenCalledTimes(2);
    expect(deps.assembleDesign).toHaveBeenNthCalledWith(1, doc, missing, expect.anything());
    expect(deps.assembleDesign).toHaveBeenNthCalledWith(2, doc, planned, expect.anything());
    // the second plan loaded the font, so it is kept again
    expect(deps.designSvgFrom).toHaveBeenCalledWith(doc, planned);
  });

  it('runs requests one at a time in arrival order', async () => {
    let running = 0;
    let most = 0;
    const { replies, handle } = fakeDeps({
      planObjects: vi.fn(async () => {
        most = Math.max(most, ++running);
        await settle();
        running--;
        return planned;
      }),
    });
    handle(planReq(1, 'a'));
    handle(planReq(2, 'b'));
    handle(planReq(3, 'c'));
    await until(replies, 3);
    expect(replies.map((r) => ('id' in r ? r.id : null))).toEqual([1, 2, 3]);
    expect(most).toBe(1);
  });

  it('replies aborted and never plan when a cancel arrives during the yield', async () => {
    let release!: () => void;
    const yielded = new Promise<void>((r) => (release = r));
    let yields = 0;
    const { deps, replies, handle } = fakeDeps({
      yieldTask: () => (yields++ === 0 ? yielded : Promise.resolve()),
    });
    handle(planReq(1));
    await settle();
    expect(yields).toBe(1);
    handle({ type: 'cancel', id: 1 });
    release();
    await until(replies, 1);
    expect(replies).toEqual([{ type: 'aborted', id: 1 }]);
    expect(deps.assembleDesign).not.toHaveBeenCalled();
  });

  it('replies aborted for a queued request that is cancelled before it runs', async () => {
    let release!: () => void;
    const first = new Promise<void>((r) => (release = r));
    const { deps, replies, handle } = fakeDeps({
      planObjects: vi.fn(async () => {
        await first;
        return planned;
      }),
    });
    handle(planReq(1, 'a'));
    handle(planReq(2, 'b'));
    handle({ type: 'cancel', id: 2 });
    release();
    await until(replies, 2);
    expect(replies).toContainEqual({ type: 'aborted', id: 2 });
    expect(replies).toContainEqual({ type: 'plan', id: 1, result });
    expect(deps.planObjects).toHaveBeenCalledTimes(1);
  });

  it('replies error with the message when assembling throws, and the next request still runs', async () => {
    const assembleDesign = vi
      .fn()
      .mockRejectedValueOnce(new Error('3 stops planned, 2 in the plan'))
      .mockResolvedValue(result);
    const { replies, handle } = fakeDeps({ assembleDesign });
    handle(planReq(1));
    handle(planReq(2));
    await until(replies, 2);
    expect(replies).toEqual([
      { type: 'error', id: 1, message: '3 stops planned, 2 in the plan' },
      { type: 'plan', id: 2, result },
    ]);
  });

  it('replies error in place of a reply that cannot be posted, and the next request still runs', async () => {
    const replies: PlanReply[] = [];
    let fails = 1;
    const { handle } = fakeDeps({
      post: (r: PlanReply) => {
        if (r.type === 'plan' && fails-- > 0) throw new Error('could not be cloned');
        if (r.type !== 'alive') replies.push(r);
      },
    });
    handle(planReq(1));
    handle(planReq(2));
    await until(replies, 2);
    expect(replies).toEqual([
      { type: 'error', id: 1, message: 'could not be cloned' },
      { type: 'plan', id: 2, result },
    ]);
  });

  it('sends a heartbeat at each yield, before letting a cancel run (#69)', async () => {
    const { replies, heartbeats, handle } = fakeDeps();
    handle(planReq(1));
    await until(replies, 1);
    // one yield in planObjects, one in assembleDesign
    expect(heartbeats).toEqual([{ type: 'alive' }, { type: 'alive' }]);
  });

  it('a heartbeat that cannot be posted does not fail the plan', async () => {
    const replies: PlanReply[] = [];
    const { handle } = fakeDeps({
      post: (r: PlanReply) => {
        if (r.type === 'alive') throw new Error('port closed');
        replies.push(r);
      },
    });
    handle(planReq(1));
    await until(replies, 1);
    expect(replies).toEqual([{ type: 'plan', id: 1, result }]);
  });

  it('an AbortError that is not its own cancel is an error, not a cancel (#97)', async () => {
    const abort = Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' });
    const planObjects = vi.fn().mockRejectedValueOnce(abort).mockResolvedValue(planned);
    const { replies, handle } = fakeDeps({ planObjects });
    handle(planReq(1));
    handle(planReq(2));
    await until(replies, 2);
    // an `aborted` reply would leave the page waiting for a plan that never comes
    expect(replies).toEqual([
      { type: 'error', id: 1, message: 'The user aborted a request.' },
      { type: 'plan', id: 2, result },
    ]);
  });

  it('passes a heartbeat that posts alive at once, for work with no yield (#97)', async () => {
    const planObjects = vi.fn(async (_d: DesignDoc, o: HostOpts) => {
      o.heartbeat?.();
      o.heartbeat?.();
      return planned;
    });
    const { replies, heartbeats, handle } = fakeDeps({ planObjects });
    handle(planReq(1));
    await until(replies, 1);
    // two from the heartbeat, one from assembleDesign's yield
    expect(heartbeats).toHaveLength(3);
    expect(replies).toEqual([{ type: 'plan', id: 1, result }]);
  });

  it('keeps the plan for one key and tuning only: other tuning plans again', async () => {
    const { deps, replies, handle } = fakeDeps();
    handle(planReq(1));
    handle({ type: 'plan', id: 2, key: 'k1', doc, tuning: { woven: { dens: 0.5 } } });
    await until(replies, 2);
    expect(deps.planObjects).toHaveBeenCalledTimes(2);
  });
});

describe('createPlannerHost with the engine', () => {
  it('plans a square and "AB" in caffeine_KOR', { timeout: 120_000 }, async () => {
    await loadGeometry();
    await loadOutlineLibs();
    const replies: PlanReply[] = [];
    const handle = createPlannerHost({
      ...webPlannerDeps(webFonts(diskFetch)),
      post: (r) => void (r.type !== 'alive' && replies.push(r)),
      yieldTask: () => new Promise((r) => setTimeout(r, 0)),
    });
    handle({ type: 'plan', id: 7, key: 'x', doc: toDesignDoc(docOf([square(), words()])) });
    for (let i = 0; i < 2000 && replies.length === 0; i++) await settle();
    const r = replies[0]!;
    expect(r.type).toBe('plan');
    if (r.type !== 'plan') return;
    expect(r.id).toBe(7);
    expect(r.result.stats.stitches).toBeGreaterThan(0);
    expect(r.result.warnings.filter((w) => w.code === 'font-unavailable')).toEqual([]);
    // structured clone (R7): the reply survives the trip through postMessage
    expect(structuredClone(r).result.stats.stitches).toBe(r.result.stats.stitches);
  });
});
