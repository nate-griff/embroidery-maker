// The page's side of the planner worker (Stage 8a): requests by id, a newer plan cancels the older
// one (latest wins), and a crashed worker rejects everything pending and is replaced on the next
// request. A worker that goes quiet for too long while work is pending (a hung GEOS call or font
// fetch) is treated as crashed (#69). Original code.
import type { DesignDoc, InkstitchExport, PlanResult, TuningSet } from '@em/engine';
import { WORKER_LOAD_FAILED } from '../pwa/updateState';
import type { PlanReply, PlanRequest } from './protocol';

/** The part of a Worker the client uses (a fake in tests; a real one through `workerPort`). */
export type PortLike = {
  postMessage(m: PlanRequest): void;
  onmessage: ((e: { data: PlanReply }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  terminate(): void;
};

/** A plan that a newer plan (or `dispose`) replaced. */
export class PlanSupersededError extends Error {
  constructor() {
    super('a newer plan replaced this one');
    this.name = 'PlanSupersededError';
  }
}

/** The worker failed (it threw outside a request, or could not start). */
export class PlannerCrashedError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('the planner stopped working', options);
    this.name = 'PlannerCrashedError';
  }
}

/** The worker sent nothing for `stallMs` while work was pending, so it was stopped (#69). */
export class PlannerStalledError extends PlannerCrashedError {
  constructor() {
    super();
    this.message = 'the planner stopped responding';
    this.name = 'PlannerStalledError';
  }
}

/**
 * How long the worker may stay silent while work is pending before it's stopped and replaced. It
 * sends a heartbeat before each object (#69), each legacy-font letter (#97), each piece of a
 * shape's outline, each element it assembles and each step of a fill (#148), so only one such step
 * running this long trips it.
 */
export const PLANNER_STALL_MS = 120_000;

/** The planner was disposed: it takes no more requests and starts no worker. */
export class PlannerDisposedError extends Error {
  constructor() {
    super('the planner was disposed');
    this.name = 'PlannerDisposedError';
  }
}

/** The worker answered a request with an error. */
export class PlanFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlanFailedError';
  }
}

export interface Planner {
  /** The design planned; a newer `plan` cancels this one, which rejects PlanSupersededError. */
  plan(doc: DesignDoc, key: string, tuning?: TuningSet): Promise<PlanResult>;
  /** The design as an Ink/Stitch SVG (reuses the worker's plan for `key`). */
  svg(doc: DesignDoc, key: string, tuning?: TuningSet): Promise<InkstitchExport>;
  /** Cancels the latest plan if it is still pending; it rejects PlanSupersededError (#97). */
  cancel(): void;
  /** Final: rejects what is pending, and every later request rejects PlannerDisposedError. */
  dispose(): void;
}

/**
 * A real Worker as a PortLike (ruling C4): a Worker's handlers take a `MessageEvent`, which a
 * structural type with `{ data: PlanReply }` can't accept under strict function types.
 */
export function workerPort(w: Worker): PortLike {
  const port: PortLike = {
    postMessage: (m) => w.postMessage(m),
    onmessage: null,
    onerror: null,
    terminate: () => w.terminate(),
  };
  let heard = false;
  w.onmessage = (e: MessageEvent<PlanReply>) => {
    heard = true;
    port.onmessage?.({ data: e.data });
  };
  w.onerror = (e) => {
    // failing before a word: perhaps its script is gone with an old build (#39)
    if (!heard && typeof window !== 'undefined')
      window.dispatchEvent(new Event(WORKER_LOAD_FAILED));
    port.onerror?.(e);
  };
  w.onmessageerror = (e) => port.onerror?.(e);
  return port;
}

interface Pending {
  type: 'plan' | 'svg';
  key: string;
  promise: Promise<unknown>;
  resolve(v: unknown): void;
  reject(e: unknown): void;
}

export function createPlanner(makePort: () => PortLike, opts: { stallMs?: number } = {}): Planner {
  const stallMs = opts.stallMs ?? PLANNER_STALL_MS;
  let port: PortLike | null = null;
  let nextId = 1;
  const pending = new Map<number, Pending>();
  let latestPlan: number | null = null;
  let watchdog: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  /** Restarts the silence timer while anything is pending; stops it when nothing is. */
  function armWatchdog(): void {
    if (watchdog !== null) clearTimeout(watchdog);
    watchdog = null;
    if (pending.size === 0 || !port) return;
    const watched = port;
    watchdog = setTimeout(() => {
      watchdog = null;
      if (port !== watched) return;
      // the worker can't be interrupted mid-call, so it goes and the next request makes a new one
      port = null;
      try {
        watched.terminate();
      } catch {
        // already gone
      }
      rejectAll(() => new PlannerStalledError());
    }, stallMs);
  }

  function onReply(r: PlanReply): void {
    if (r.type === 'alive') return;
    const p = pending.get(r.id);
    if (!p) return; // cancelled, or from a port that crashed
    pending.delete(r.id);
    if (r.type === 'plan') p.resolve(r.result);
    else if (r.type === 'svg') p.resolve(r.svg);
    else if (r.type === 'error') p.reject(new PlanFailedError(r.message));
    else p.reject(new PlanSupersededError());
  }

  function rejectAll(e: () => Error): void {
    const all = [...pending.values()];
    pending.clear();
    latestPlan = null;
    for (const p of all) p.reject(e());
    armWatchdog();
  }

  function getPort(): PortLike {
    if (port) return port;
    const p = makePort();
    p.onmessage = (e) => {
      if (port !== p) return;
      onReply(e.data);
      armWatchdog();
    };
    p.onerror = (e) => {
      if (port !== p) return;
      port = null;
      p.terminate();
      rejectAll(() => new PlannerCrashedError({ cause: e }));
    };
    return (port = p);
  }

  function request<T>(
    type: 'plan' | 'svg',
    doc: DesignDoc,
    key: string,
    tuning?: TuningSet,
  ): Promise<T> {
    if (disposed) return Promise.reject(new PlannerDisposedError());
    const id = nextId++;
    let resolve!: (v: unknown) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<unknown>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    pending.set(id, { type, key, promise, resolve, reject });
    if (type === 'plan') latestPlan = id;
    try {
      getPort().postMessage({ type, id, key, doc, ...(tuning ? { tuning } : {}) });
    } catch (cause) {
      // the worker couldn't start (CSP, no module workers) or the message couldn't be cloned:
      // this request fails, as does anything else pending on the port it drops; the next request
      // makes a new port
      pending.delete(id);
      if (latestPlan === id) latestPlan = null;
      const p = port;
      port = null;
      try {
        p?.terminate();
      } catch {
        // already gone
      }
      rejectAll(() => new PlannerCrashedError({ cause }));
      return Promise.reject(new PlannerCrashedError({ cause }));
    }
    // the silence clock starts with the first pending request and restarts only on the worker's own
    // messages, so edits can't keep a hung worker alive (a queued request waits on the one ahead of
    // it, which keeps sending heartbeats)
    if (watchdog === null) armWatchdog();
    return promise as Promise<T>;
  }

  /**
   * Cancels the latest plan, if still pending. A plan that replaces it keeps the silence clock
   * running (an edit never restarts it, see request); a plain cancel stops it if nothing is left.
   */
  function cancelLatest(replaced: boolean): void {
    const id = latestPlan;
    const prev = id === null ? undefined : pending.get(id);
    latestPlan = null;
    if (!prev || id === null) return;
    pending.delete(id);
    try {
      port?.postMessage({ type: 'cancel', id });
    } catch {
      // a port that can't take a cancel fails on the next request instead
    }
    prev.reject(new PlanSupersededError());
    if (!replaced && pending.size === 0) armWatchdog();
  }

  return {
    plan(doc, key, tuning) {
      const prev = latestPlan === null ? undefined : pending.get(latestPlan);
      if (prev?.key === key) return prev.promise as Promise<PlanResult>;
      cancelLatest(true);
      return request<PlanResult>('plan', doc, key, tuning);
    },
    svg: (doc, key, tuning) => request<InkstitchExport>('svg', doc, key, tuning),
    cancel: () => cancelLatest(false),
    dispose() {
      disposed = true;
      const p = port;
      port = null;
      p?.terminate();
      rejectAll(() => new PlanSupersededError());
    },
  };
}
