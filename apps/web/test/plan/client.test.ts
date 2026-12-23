import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesignDoc, InkstitchExport, PlanResult } from '@em/engine';
import {
  createPlanner,
  PlannerCrashedError,
  PlannerDisposedError,
  PlannerStalledError,
  PlanSupersededError,
  type PortLike,
  workerPort,
} from '../../src/plan/client';
import { WORKER_LOAD_FAILED } from '../../src/pwa/updateState';
import type { PlanReply, PlanRequest } from '../../src/plan/protocol';

const doc = { name: 'x' } as unknown as DesignDoc;
const result = (n: number) => ({ stats: { stitches: n } }) as unknown as PlanResult;

class FakePort implements PortLike {
  sent: PlanRequest[] = [];
  onmessage: ((e: { data: PlanReply }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  terminated = false;
  postMessage(m: PlanRequest) {
    this.sent.push(m);
  }
  terminate() {
    this.terminated = true;
  }
  reply(r: PlanReply) {
    this.onmessage?.({ data: r });
  }
  idOf(type: PlanRequest['type'], nth = 0): number {
    return this.sent.filter((m) => m.type === type)[nth]!.id;
  }
}

function setup(opts?: { stallMs?: number }) {
  const ports: FakePort[] = [];
  const makePort = vi.fn(() => {
    const p = new FakePort();
    ports.push(p);
    return p;
  });
  return { ports, makePort, planner: createPlanner(makePort, opts) };
}

describe('createPlanner', () => {
  it('posts a plan request and resolves with its reply', async () => {
    const { ports, planner } = setup();
    const p = planner.plan(doc, 'a');
    const port = ports[0]!;
    expect(port.sent[0]).toMatchObject({ type: 'plan', key: 'a', doc });
    port.reply({ type: 'plan', id: port.idOf('plan'), result: result(5) });
    await expect(p).resolves.toEqual(result(5));
  });

  it('makes the port lazily, once', () => {
    const { makePort, planner } = setup();
    expect(makePort).not.toHaveBeenCalled();
    void planner.plan(doc, 'a').catch(() => {});
    void planner.svg(doc, 'a');
    expect(makePort).toHaveBeenCalledTimes(1);
  });

  it('a newer plan cancels the older one, which rejects PlanSupersededError', async () => {
    const { ports, planner } = setup();
    const first = planner.plan(doc, 'a');
    const second = planner.plan(doc, 'b');
    const port = ports[0]!;
    const firstId = port.idOf('plan', 0);
    expect(port.sent[1]).toEqual({ type: 'cancel', id: firstId });
    await expect(first).rejects.toBeInstanceOf(PlanSupersededError);
    port.reply({ type: 'plan', id: port.idOf('plan', 1), result: result(2) });
    await expect(second).resolves.toEqual(result(2));
  });

  it('a plan for the key already being planned shares its result', async () => {
    const { ports, planner } = setup();
    const first = planner.plan(doc, 'a');
    const again = planner.plan(doc, 'a');
    const port = ports[0]!;
    expect(port.sent.filter((m) => m.type === 'plan')).toHaveLength(1);
    port.reply({ type: 'plan', id: port.idOf('plan'), result: result(3) });
    await expect(first).resolves.toEqual(result(3));
    await expect(again).resolves.toEqual(result(3));
  });

  it('ignores a late reply for a cancelled id', async () => {
    const { ports, planner } = setup();
    const first = planner.plan(doc, 'a');
    first.catch(() => {});
    const second = planner.plan(doc, 'b');
    const port = ports[0]!;
    port.reply({ type: 'plan', id: port.idOf('plan', 0), result: result(1) });
    port.reply({ type: 'aborted', id: port.idOf('plan', 0) });
    port.reply({ type: 'plan', id: port.idOf('plan', 1), result: result(2) });
    await expect(second).resolves.toEqual(result(2));
    await expect(first).rejects.toBeInstanceOf(PlanSupersededError);
  });

  it('an svg request does not cancel a plan', async () => {
    const { ports, planner } = setup();
    const plan = planner.plan(doc, 'a');
    const svg = planner.svg(doc, 'a');
    const port = ports[0]!;
    expect(port.sent.map((m) => m.type)).toEqual(['plan', 'svg']);
    const out = { svg: '<svg/>', notes: [] } as unknown as InkstitchExport;
    port.reply({ type: 'svg', id: port.idOf('svg'), svg: out });
    port.reply({ type: 'plan', id: port.idOf('plan'), result: result(4) });
    await expect(svg).resolves.toBe(out);
    await expect(plan).resolves.toEqual(result(4));
  });

  it('rejects with the message of an error reply', async () => {
    const { ports, planner } = setup();
    const p = planner.plan(doc, 'a');
    ports[0]!.reply({ type: 'error', id: ports[0]!.idOf('plan'), message: 'GEOS buffer failed' });
    await expect(p).rejects.toThrow('GEOS buffer failed');
  });

  it('a port error rejects every pending request PlannerCrashedError and the next plan makes a new port', async () => {
    const { ports, makePort, planner } = setup();
    const plan = planner.plan(doc, 'a');
    const svg = planner.svg(doc, 'a');
    ports[0]!.onerror?.(new Error('boom'));
    await expect(plan).rejects.toBeInstanceOf(PlannerCrashedError);
    await expect(svg).rejects.toBeInstanceOf(PlannerCrashedError);
    expect(ports[0]!.terminated).toBe(true);
    const next = planner.plan(doc, 'a');
    expect(makePort).toHaveBeenCalledTimes(2);
    const port = ports[1]!;
    port.reply({ type: 'plan', id: port.idOf('plan'), result: result(6) });
    await expect(next).resolves.toEqual(result(6));
  });

  it('rejects PlannerCrashedError when the port cannot be made, and the next plan makes one', async () => {
    const ports: FakePort[] = [];
    let first = true;
    const makePort = vi.fn(() => {
      if (first) {
        first = false;
        throw new TypeError('module workers are not supported');
      }
      const p = new FakePort();
      ports.push(p);
      return p;
    });
    const planner = createPlanner(makePort);
    await expect(planner.plan(doc, 'a')).rejects.toBeInstanceOf(PlannerCrashedError);
    const next = planner.plan(doc, 'a');
    expect(makePort).toHaveBeenCalledTimes(2);
    const port = ports[0]!;
    port.reply({ type: 'plan', id: port.idOf('plan'), result: result(12) });
    await expect(next).resolves.toEqual(result(12));
  });

  it('rejects PlannerCrashedError when posting throws, and drops that port', async () => {
    const { ports, makePort, planner } = setup();
    const svg = planner.svg(doc, 'a');
    const port = ports[0]!;
    port.postMessage = () => {
      throw new Error('DataCloneError');
    };
    await expect(planner.plan(doc, 'b')).rejects.toBeInstanceOf(PlannerCrashedError);
    // the svg was pending on the port that was dropped
    await expect(svg).rejects.toBeInstanceOf(PlannerCrashedError);
    expect(port.terminated).toBe(true);
    const next = planner.plan(doc, 'b');
    expect(makePort).toHaveBeenCalledTimes(2);
    const p2 = ports[1]!;
    p2.reply({ type: 'plan', id: p2.idOf('plan'), result: result(13) });
    await expect(next).resolves.toEqual(result(13));
  });

  it('dispose terminates the port and rejects what is pending', async () => {
    const { ports, planner } = setup();
    const p = planner.plan(doc, 'a');
    planner.dispose();
    await expect(p).rejects.toBeInstanceOf(PlanSupersededError);
    expect(ports[0]!.terminated).toBe(true);
  });

  it('dispose is final: a later request rejects and starts no worker (#97)', async () => {
    const { makePort, planner } = setup();
    void planner.plan(doc, 'a').catch(() => {});
    planner.dispose();
    await expect(planner.plan(doc, 'b')).rejects.toBeInstanceOf(PlannerDisposedError);
    await expect(planner.svg(doc, 'b')).rejects.toBeInstanceOf(PlannerDisposedError);
    expect(makePort).toHaveBeenCalledTimes(1);
  });

  it('cancel stops the latest plan, posts a cancel and leaves an svg alone (#97)', async () => {
    const { ports, planner } = setup();
    const p = planner.plan(doc, 'a');
    const s = planner.svg(doc, 'a');
    const port = ports[0]!;
    const svg = { svg: '<svg/>', notes: [] } as unknown as InkstitchExport;
    planner.cancel();
    await expect(p).rejects.toBeInstanceOf(PlanSupersededError);
    expect(port.sent.at(-1)).toEqual({ type: 'cancel', id: port.idOf('plan') });
    port.reply({ type: 'svg', id: port.idOf('svg'), svg });
    await expect(s).resolves.toEqual(svg);
    // nothing to cancel: a no-op
    planner.cancel();
    expect(port.sent.filter((m) => m.type === 'cancel')).toHaveLength(1);
    // the next plan of the same key is a new request, not the cancelled one
    const again = planner.plan(doc, 'a');
    port.reply({ type: 'plan', id: port.idOf('plan', 1), result: result(3) });
    await expect(again).resolves.toEqual(result(3));
  });

  it('carries tuning in plan and svg requests', () => {
    const { ports, planner } = setup();
    const tuning = { woven: { pull: 0.35 } };
    void planner.plan(doc, 'a', tuning).catch(() => {});
    void planner.svg(doc, 'a', tuning).catch(() => {});
    expect(ports[0]!.sent[0]).toMatchObject({ type: 'plan', tuning });
    expect(ports[0]!.sent[1]).toMatchObject({ type: 'svg', tuning });
  });
});

describe('createPlanner watchdog (#69)', () => {
  afterEach(() => vi.useRealTimers());

  it('stops a worker that sends nothing for stallMs, rejects with PlannerStalledError, and the next plan gets a new worker', async () => {
    vi.useFakeTimers();
    const { ports, makePort, planner } = setup({ stallMs: 1000 });
    const p = planner.plan(doc, 'a');
    const s = planner.svg(doc, 'a');
    const pErr = p.catch((e: unknown) => e);
    const sErr = s.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(999);
    expect(ports[0]!.terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(ports[0]!.terminated).toBe(true);
    const e = await pErr;
    expect(e).toBeInstanceOf(PlannerStalledError);
    // the store and the export screen treat it as a crash: an error state with Try again
    expect(e).toBeInstanceOf(PlannerCrashedError);
    expect(await sErr).toBeInstanceOf(PlannerStalledError);

    const again = planner.plan(doc, 'a');
    expect(makePort).toHaveBeenCalledTimes(2);
    const port = ports[1]!;
    port.reply({ type: 'plan', id: port.idOf('plan'), result: result(4) });
    await expect(again).resolves.toEqual(result(4));
  });

  it('heartbeats keep a long plan alive', async () => {
    vi.useFakeTimers();
    const { ports, planner } = setup({ stallMs: 1000 });
    const p = planner.plan(doc, 'a');
    const port = ports[0]!;
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(900);
      port.reply({ type: 'alive' });
    }
    expect(port.terminated).toBe(false);
    port.reply({ type: 'plan', id: port.idOf('plan'), result: result(1) });
    await expect(p).resolves.toEqual(result(1));
  });

  it('never fires while nothing is pending', async () => {
    vi.useFakeTimers();
    const { ports, planner } = setup({ stallMs: 1000 });
    const p = planner.plan(doc, 'a');
    const port = ports[0]!;
    port.reply({ type: 'plan', id: port.idOf('plan'), result: result(1) });
    await p;
    await vi.advanceTimersByTimeAsync(5000);
    expect(port.terminated).toBe(false);
  });

  it('new edits do not restart the clock on a silent worker', async () => {
    vi.useFakeTimers();
    const { ports, planner } = setup({ stallMs: 1000 });
    void planner.plan(doc, 'a').catch(() => {});
    await vi.advanceTimersByTimeAsync(600);
    const latest = planner.plan(doc, 'b').catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(400);
    expect(ports[0]!.terminated).toBe(true);
    expect(await latest).toBeInstanceOf(PlannerStalledError);
  });

  it('a late reply after everything settled is ignored and arms no clock', async () => {
    vi.useFakeTimers();
    const { ports, planner } = setup({ stallMs: 1000 });
    const p = planner.plan(doc, 'a');
    const port = ports[0]!;
    const id = port.idOf('plan');
    port.reply({ type: 'plan', id, result: result(1) });
    await expect(p).resolves.toEqual(result(1));
    port.reply({ type: 'plan', id, result: result(2) });
    port.reply({ type: 'alive' });
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(port.terminated).toBe(false);
  });

  it('a cancel with nothing else pending stops the clock', async () => {
    vi.useFakeTimers();
    const { ports, planner } = setup({ stallMs: 1000 });
    void planner.plan(doc, 'a').catch(() => {});
    planner.cancel();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(ports[0]!.terminated).toBe(false);
  });

  it('dispose stops the clock', async () => {
    vi.useFakeTimers();
    const { ports, planner } = setup({ stallMs: 1000 });
    void planner.plan(doc, 'a').catch(() => {});
    planner.dispose();
    expect(vi.getTimerCount()).toBe(0);
    expect(ports[0]!.terminated).toBe(true);
  });
});

describe('workerPort', () => {
  /** A stand-in for a Worker: only its handlers. */
  const fakeWorker = () =>
    ({ onmessage: null, onerror: null, onmessageerror: null }) as unknown as Worker & {
      onmessage: (e: { data: unknown }) => void;
      onerror: (e: unknown) => void;
    };

  it('passes requests, replies, message errors and terminate through', () => {
    const posted: unknown[] = [];
    let terminated = false;
    const w = Object.assign(fakeWorker(), {
      postMessage: (m: unknown) => posted.push(m),
      terminate: () => {
        terminated = true;
      },
    }) as ReturnType<typeof fakeWorker> & { onmessageerror: (e: unknown) => void };
    const port = workerPort(w);
    const got: unknown[] = [];
    const errors: unknown[] = [];
    port.onmessage = (e) => got.push(e.data);
    port.onerror = (e) => errors.push(e);
    port.postMessage({ type: 'cancel', id: 3 });
    expect(posted).toEqual([{ type: 'cancel', id: 3 }]);
    w.onmessage({ data: { type: 'aborted', id: 3 } });
    expect(got).toEqual([{ type: 'aborted', id: 3 }]);
    // a reply that can't be read is a crash of the worker, as an error is
    const bad = new Event('messageerror');
    w.onmessageerror(bad);
    expect(errors).toEqual([bad]);
    port.terminate();
    expect(terminated).toBe(true);
  });

  it('tells the page when the worker fails before it said anything (#39)', () => {
    const seen = vi.fn();
    window.addEventListener(WORKER_LOAD_FAILED, seen);
    try {
      const w = fakeWorker();
      const port = workerPort(w);
      port.onerror = vi.fn();
      w.onerror(new Event('error'));
      expect(seen).toHaveBeenCalledTimes(1);
      expect(port.onerror).toHaveBeenCalledTimes(1);
      // once it has answered, a later error is a crash, not a missing script
      const w2 = fakeWorker();
      const port2 = workerPort(w2);
      port2.onmessage = () => {};
      w2.onmessage({ data: { type: 'alive' } });
      w2.onerror(new Event('error'));
      expect(seen).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(WORKER_LOAD_FAILED, seen);
    }
  });
});
