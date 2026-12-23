import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesignDoc, InkstitchExport, PlanResult, TuningSet } from '@em/engine';
import type { LocalDesignDoc } from '../../src/doc/model';
import { PlannerCrashedError, PlanSupersededError, type Planner } from '../../src/plan/client';
import { planKey } from '../../src/plan/key';
import { ensurePlan, inkstitchSvg, retryPlan, startPlanning, usePlan } from '../../src/plan/store';
import { resetEditor, useEditor } from '../../src/state/store';
import { tuneSet, useTuning } from '../../src/state/tuning';
import { docOf, square, words } from './fixtures';

const result = (n: number) => ({ stats: { stitches: n }, warnings: [] }) as unknown as PlanResult;
/** Nothing planned: the text's letter style couldn't load. */
const fontless = () =>
  ({
    stats: { stitches: 0 },
    warnings: [{ code: 'font-unavailable', objectId: 2, font: 'roman_ags' }],
  }) as unknown as PlanResult;

interface Call {
  doc: DesignDoc;
  key: string;
  tuning?: TuningSet;
  resolve(r: PlanResult): void;
  reject(e: unknown): void;
}

function fakePlanner() {
  const calls: Call[] = [];
  const planner: Planner & {
    plan: ReturnType<typeof vi.fn>;
    svg: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
  } = {
    plan: vi.fn(
      (doc: DesignDoc, key: string, tuning?: TuningSet) =>
        new Promise<PlanResult>((resolve, reject) =>
          calls.push({ doc, key, tuning, resolve, reject }),
        ),
    ),
    svg: vi.fn(async () => ({ svg: '<svg/>', notes: [] }) as unknown as InkstitchExport),
    // as the client: the latest plan, if still pending, rejects superseded
    cancel: vi.fn(() => calls.at(-1)?.reject(new PlanSupersededError())),
    dispose: vi.fn(),
  };
  return { planner, calls };
}

const setDoc = (doc: LocalDesignDoc) => useEditor.setState({ doc });
const setBusy = (busy: boolean) => useEditor.getState().setBusy(busy);
const flush = () => vi.advanceTimersByTimeAsync(0);

let stop: () => void = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  resetEditor();
  localStorage.clear();
  useTuning.setState({ tuning: {}, log: {}, canUndo: false });
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe('startPlanning', () => {
  it('plans once, 1300 ms after the last of three edits 500 ms apart', async () => {
    const { planner, calls } = fakePlanner();
    stop = startPlanning(planner);
    setDoc(docOf([square({ x: 0 })]));
    expect(usePlan.getState().status).toBe('working');
    await vi.advanceTimersByTimeAsync(500);
    setDoc(docOf([square({ x: 1 })]));
    await vi.advanceTimersByTimeAsync(500);
    const last = docOf([square({ x: 2 })]);
    setDoc(last);
    await vi.advanceTimersByTimeAsync(1299);
    expect(planner.plan).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(planner.plan).toHaveBeenCalledTimes(1);
    expect(calls[0]!.key).toBe(planKey(last));
    expect(calls[0]!.doc.objects[0]).toMatchObject({ x: 2 });
    calls[0]!.resolve(result(10));
    await flush();
    expect(usePlan.getState()).toMatchObject({
      key: planKey(last),
      status: 'ready',
      result: result(10),
    });
  });

  it('waits until 700 ms after busy clears when an edit was made during a drag', async () => {
    const { planner } = fakePlanner();
    stop = startPlanning(planner);
    setBusy(true);
    setDoc(docOf([square()]));
    await vi.advanceTimersByTimeAsync(5000);
    expect(planner.plan).not.toHaveBeenCalled();
    expect(usePlan.getState().status).toBe('working');
    setBusy(false);
    await vi.advanceTimersByTimeAsync(699);
    expect(planner.plan).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(planner.plan).toHaveBeenCalledTimes(1);
  });

  it('never sets ready from a reply for an older key', async () => {
    const { planner, calls } = fakePlanner();
    stop = startPlanning(planner);
    setDoc(docOf([square({ x: 0 })]));
    await vi.advanceTimersByTimeAsync(1300);
    const b = docOf([square({ x: 5 })]);
    setDoc(b);
    calls[0]!.resolve(result(1));
    await flush();
    expect(usePlan.getState()).toMatchObject({ key: planKey(b), status: 'working', result: null });
    await vi.advanceTimersByTimeAsync(1300);
    calls[1]!.resolve(result(2));
    await flush();
    expect(usePlan.getState()).toMatchObject({ status: 'ready', result: result(2) });
  });

  it('a design change stops the plan in flight at once, not when the next plan posts (#97)', async () => {
    const { planner, calls } = fakePlanner();
    stop = startPlanning(planner);
    setDoc(docOf([square({ x: 0 })]));
    await vi.advanceTimersByTimeAsync(1300);
    expect(planner.cancel).not.toHaveBeenCalled();
    const b = docOf([square({ x: 5 })]);
    setDoc(b);
    expect(planner.cancel).toHaveBeenCalledTimes(1);
    await flush();
    expect(usePlan.getState()).toMatchObject({ key: planKey(b), status: 'working' });
    // a change while nothing is in flight cancels nothing
    setDoc(docOf([square({ x: 6 })]));
    expect(planner.cancel).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1300);
    expect(planner.plan).toHaveBeenCalledTimes(2);
    calls[1]!.resolve(result(2));
    await flush();
    expect(usePlan.getState()).toMatchObject({ status: 'ready', result: result(2) });
  });

  it('emptying the design stops the plan in flight (#97)', async () => {
    const { planner } = fakePlanner();
    stop = startPlanning(planner);
    setDoc(docOf([square()]));
    await vi.advanceTimersByTimeAsync(1300);
    setDoc(docOf([]));
    expect(planner.cancel).toHaveBeenCalledTimes(1);
    expect(usePlan.getState().status).toBe('idle');
  });

  it('is idle and plans nothing for an empty design or one with every object hidden', async () => {
    const { planner } = fakePlanner();
    stop = startPlanning(planner);
    setDoc(docOf([square()]));
    expect(usePlan.getState().status).toBe('working');
    setDoc(docOf([]));
    expect(usePlan.getState()).toMatchObject({ key: null, status: 'idle', result: null });
    setDoc(docOf([square({ hidden: true })]));
    expect(usePlan.getState().status).toBe('idle');
    await vi.advanceTimersByTimeAsync(5000);
    expect(planner.plan).not.toHaveBeenCalled();
  });

  it('does not plan again for a new name', async () => {
    const { planner, calls } = fakePlanner();
    stop = startPlanning(planner);
    setDoc(docOf([square()]));
    await vi.advanceTimersByTimeAsync(1300);
    calls[0]!.resolve(result(3));
    await flush();
    useEditor.getState().setName('Towel');
    expect(usePlan.getState().status).toBe('ready');
    await vi.advanceTimersByTimeAsync(5000);
    expect(planner.plan).toHaveBeenCalledTimes(1);
  });

  it('plans the design already open when it starts', async () => {
    const { planner } = fakePlanner();
    setDoc(docOf([square()]));
    stop = startPlanning(planner);
    expect(usePlan.getState().status).toBe('working');
    await vi.advanceTimersByTimeAsync(1300);
    expect(planner.plan).toHaveBeenCalledTimes(1);
  });

  it('shows an error, and retryPlan plans again at once', async () => {
    const { planner, calls } = fakePlanner();
    stop = startPlanning(planner);
    setDoc(docOf([square()]));
    await vi.advanceTimersByTimeAsync(1300);
    calls[0]!.reject(new Error('worker died'));
    await flush();
    expect(usePlan.getState()).toMatchObject({ status: 'error', result: null });
    retryPlan();
    expect(usePlan.getState().status).toBe('working');
    expect(planner.plan).toHaveBeenCalledTimes(2);
    calls[1]!.resolve(result(4));
    await flush();
    expect(usePlan.getState()).toMatchObject({ status: 'ready', result: result(4) });
  });

  it('ends in error when the planner rejects at once (a worker that cannot start)', async () => {
    const { planner } = fakePlanner();
    planner.plan.mockImplementation(() => Promise.reject(new PlannerCrashedError()));
    stop = startPlanning(planner);
    setDoc(docOf([square()]));
    await vi.advanceTimersByTimeAsync(1300);
    expect(usePlan.getState()).toMatchObject({ status: 'error', result: null });
    await expect(ensurePlan()).rejects.toBeInstanceOf(PlannerCrashedError);
    expect(usePlan.getState().status).toBe('error');
  });

  it('ends in error, not an uncaught throw, when the planner throws synchronously', async () => {
    const { planner } = fakePlanner();
    planner.plan.mockImplementation(() => {
      throw new Error('sync');
    });
    stop = startPlanning(planner);
    setDoc(docOf([square()]));
    await vi.advanceTimersByTimeAsync(1300);
    expect(usePlan.getState().status).toBe('error');
    await expect(ensurePlan()).rejects.toThrow('sync');
  });

  it('leaves the status alone when a plan is superseded', async () => {
    const { planner, calls } = fakePlanner();
    stop = startPlanning(planner);
    setDoc(docOf([square()]));
    await vi.advanceTimersByTimeAsync(1300);
    calls[0]!.reject(new PlanSupersededError());
    await flush();
    expect(usePlan.getState().status).toBe('working');
  });

  it('stops listening after the returned stop', async () => {
    const { planner } = fakePlanner();
    stop = startPlanning(planner);
    stop();
    setDoc(docOf([square()]));
    await vi.advanceTimersByTimeAsync(5000);
    expect(planner.plan).not.toHaveBeenCalled();
  });
});

describe('ensurePlan', () => {
  it('plans at once while working, skipping the delay, and resolves with the current key', async () => {
    const { planner, calls } = fakePlanner();
    stop = startPlanning(planner);
    const d = docOf([square(), words()]);
    setDoc(d);
    const p = ensurePlan();
    expect(planner.plan).toHaveBeenCalledTimes(1);
    expect(calls[0]!.key).toBe(planKey(d));
    calls[0]!.resolve(result(7));
    await expect(p).resolves.toEqual(result(7));
    expect(usePlan.getState().status).toBe('ready');
    await vi.advanceTimersByTimeAsync(5000);
    expect(planner.plan).toHaveBeenCalledTimes(1);
  });

  it('shares a plan already running for the current key', async () => {
    const { planner, calls } = fakePlanner();
    stop = startPlanning(planner);
    setDoc(docOf([square()]));
    await vi.advanceTimersByTimeAsync(1300);
    const p = ensurePlan();
    expect(planner.plan).toHaveBeenCalledTimes(1);
    calls[0]!.resolve(result(8));
    await expect(p).resolves.toEqual(result(8));
  });

  it('resolves with the ready result without planning', async () => {
    const { planner, calls } = fakePlanner();
    stop = startPlanning(planner);
    setDoc(docOf([square()]));
    await vi.advanceTimersByTimeAsync(1300);
    calls[0]!.resolve(result(9));
    await flush();
    await expect(ensurePlan()).resolves.toEqual(result(9));
    expect(planner.plan).toHaveBeenCalledTimes(1);
  });

  it('plans again, not reusing the ready result, when a font did not load', async () => {
    const { planner, calls } = fakePlanner();
    stop = startPlanning(planner);
    const d = docOf([words()]);
    setDoc(d);
    await vi.advanceTimersByTimeAsync(1300);
    calls[0]!.resolve(fontless());
    await flush();
    expect(usePlan.getState()).toMatchObject({ status: 'ready', result: fontless() });
    const p = ensurePlan();
    expect(planner.plan).toHaveBeenCalledTimes(2);
    expect(calls[1]!.key).toBe(planKey(d));
    expect(usePlan.getState()).toMatchObject({ key: planKey(d), status: 'working', result: null });
    calls[1]!.resolve(result(12));
    await expect(p).resolves.toEqual(result(12));
    expect(usePlan.getState()).toMatchObject({ status: 'ready', result: result(12) });
  });

  it('after a font failed to load, a rename or going back online plans again (#97)', async () => {
    const { planner, calls } = fakePlanner();
    stop = startPlanning(planner);
    const d = docOf([words()]);
    setDoc(d);
    await vi.advanceTimersByTimeAsync(1300);
    calls[0]!.resolve(fontless());
    await flush();
    // a rename keeps the key, but the plan that left the words out is tried again
    setDoc({ ...d, name: 'Renamed' });
    expect(usePlan.getState()).toMatchObject({ key: planKey(d), status: 'working' });
    await vi.advanceTimersByTimeAsync(1300);
    expect(planner.plan).toHaveBeenCalledTimes(2);
    calls[1]!.resolve(fontless());
    await flush();
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(1300);
    expect(planner.plan).toHaveBeenCalledTimes(3);
    calls[2]!.resolve(result(12));
    await flush();
    // with the letters in, a rename changes nothing again
    setDoc({ ...d, name: 'Again' });
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(1300);
    expect(planner.plan).toHaveBeenCalledTimes(3);
    expect(usePlan.getState()).toMatchObject({ status: 'ready', result: result(12) });
  });

  it('follows the design when the plan it waited on is superseded', async () => {
    const { planner, calls } = fakePlanner();
    stop = startPlanning(planner);
    setDoc(docOf([square({ x: 0 })]));
    const p = ensurePlan();
    const b = docOf([square({ x: 9 })]);
    setDoc(b);
    calls[0]!.reject(new PlanSupersededError());
    await flush();
    expect(calls[1]!.key).toBe(planKey(b));
    calls[1]!.resolve(result(11));
    await expect(p).resolves.toEqual(result(11));
  });

  it("never resolves with an older design's plan, even one that finished (#97)", async () => {
    const { planner, calls } = fakePlanner();
    // the worker answered before the cancel could land
    planner.cancel.mockImplementation(() => {});
    stop = startPlanning(planner);
    setDoc(docOf([square({ x: 0 })]));
    const p = ensurePlan();
    const b = docOf([square({ x: 9 })]);
    setDoc(b);
    calls[0]!.resolve(result(10));
    await flush();
    expect(calls[1]!.key).toBe(planKey(b));
    calls[1]!.resolve(result(11));
    await expect(p).resolves.toEqual(result(11));
  });

  it('rejects when planning fails', async () => {
    const { planner, calls } = fakePlanner();
    stop = startPlanning(planner);
    setDoc(docOf([square()]));
    const p = ensurePlan();
    calls[0]!.reject(new Error('nope'));
    await expect(p).rejects.toThrow('nope');
    expect(usePlan.getState().status).toBe('error');
  });
});

describe('inkstitchSvg', () => {
  it('asks the planner for the svg of the current design and key', async () => {
    const { planner } = fakePlanner();
    stop = startPlanning(planner);
    const d = docOf([square()]);
    setDoc(d);
    await inkstitchSvg();
    expect(planner.svg).toHaveBeenCalledWith(
      expect.objectContaining({ hoop: 'medium' }),
      planKey(d),
      {},
    );
  });
});

describe('tuning', () => {
  it("a tuning change of the design's fabric plans again with the tuning", async () => {
    const { planner, calls } = fakePlanner();
    stop = startPlanning(planner);
    const d = docOf([square()]);
    setDoc(d);
    await vi.advanceTimersByTimeAsync(1300);
    calls[0]!.resolve(result(10));
    await flush();
    expect(usePlan.getState().status).toBe('ready');
    const before = usePlan.getState().key;
    tuneSet('woven', { pull: 0.35 }, 'test');
    expect(usePlan.getState().status).toBe('working');
    expect(usePlan.getState().key).not.toBe(before);
    expect(usePlan.getState().key).toBe(planKey(d, { woven: { pull: 0.35 } }));
    await vi.advanceTimersByTimeAsync(1300);
    expect(planner.plan).toHaveBeenCalledTimes(2);
    expect(calls[1]!.tuning?.woven?.pull).toBe(0.35);
  });

  it('a tuning change of another fabric leaves the plan alone', async () => {
    const { planner, calls } = fakePlanner();
    stop = startPlanning(planner);
    setDoc(docOf([square()]));
    await vi.advanceTimersByTimeAsync(1300);
    calls[0]!.resolve(result(10));
    await flush();
    tuneSet('knit', { pull: 0.35 }, 'test');
    await vi.advanceTimersByTimeAsync(2000);
    expect(usePlan.getState().status).toBe('ready');
    expect(planner.plan).toHaveBeenCalledTimes(1);
  });

  it('inkstitchSvg sends the tuning', async () => {
    const { planner } = fakePlanner();
    stop = startPlanning(planner);
    setDoc(docOf([square()]));
    tuneSet('woven', { pull: 0.35 }, 'test');
    await inkstitchSvg();
    expect(planner.svg.mock.calls[0]![2]).toMatchObject({ woven: { pull: 0.35 } });
  });
});
