// The page's side of the planner worker (Stage 8a): requests by id, a newer plan cancels the older
// one (latest wins), and a crashed worker rejects everything pending and is replaced on the next
// request. Original code.
import type { DesignDoc, InkstitchExport, PlanResult, TuningSet } from '@em/engine';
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
  w.onmessage = (e: MessageEvent<PlanReply>) => port.onmessage?.({ data: e.data });
  w.onerror = (e) => port.onerror?.(e);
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

export function createPlanner(makePort: () => PortLike): Planner {
  let port: PortLike | null = null;
  let nextId = 1;
  const pending = new Map<number, Pending>();
  let latestPlan: number | null = null;

  function onReply(r: PlanReply): void {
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
  }

  function getPort(): PortLike {
    if (port) return port;
    const p = makePort();
    p.onmessage = (e) => {
      if (port === p) onReply(e.data);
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
    return promise as Promise<T>;
  }

  return {
    plan(doc, key, tuning) {
      const prev = latestPlan === null ? undefined : pending.get(latestPlan);
      if (prev && latestPlan !== null) {
        if (prev.key === key) return prev.promise as Promise<PlanResult>;
        pending.delete(latestPlan);
        port?.postMessage({ type: 'cancel', id: latestPlan });
        prev.reject(new PlanSupersededError());
      }
      return request<PlanResult>('plan', doc, key, tuning);
    },
    svg: (doc, key, tuning) => request<InkstitchExport>('svg', doc, key, tuning),
    dispose() {
      const p = port;
      port = null;
      p?.terminate();
      rejectAll(() => new PlanSupersededError());
    },
  };
}
