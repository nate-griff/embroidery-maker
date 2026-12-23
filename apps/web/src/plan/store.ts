// Ported from legacy/Embroidery-Maker.html scheduleEstimate, runEstimate (the original MVP, GPL-3.0-or-later)
// The plan store (Stage 8a): the editor's design planned in the worker a moment after the last change
// (R10: 1300 ms, or 700 ms after a drag ends), so the estimate, Watch it sew and the export screen
// read one result. `ready` only ever holds the current design's plan.
import { create } from 'zustand';
import type { InkstitchExport, PlanResult } from '@em/engine';
import { toDesignDoc } from '../doc/file';
import type { LocalDesignDoc } from '../doc/model';
import { useEditor } from '../state/store';
import { useTuning } from '../state/tuning';
import { PlanSupersededError, type Planner } from './client';
import { fontMissing, planKey } from './key';

export type PlanStatus = 'idle' | 'working' | 'ready' | 'error';

export interface PlanState {
  /** The current design's key; null when nothing is visible. */
  key: string | null;
  status: PlanStatus;
  /** The current key's plan, only when `ready`. */
  result: PlanResult | null;
}

/** Legacy scheduleEstimate's delay after the last change. */
export const PLAN_DELAY_MS = 1300;
/** Legacy runEstimate's delay while a drag is in progress, here after it ends. */
export const BUSY_DELAY_MS = 700;

const idle = (): PlanState => ({ key: null, status: 'idle', result: null });

export const usePlan = create<PlanState>()(idle);

interface Session {
  planner: Planner;
  delayMs: number;
  busyDelayMs: number;
  timer: ReturnType<typeof setTimeout> | null;
  /** The timer fired during a drag: plan `busyDelayMs` after it ends. */
  waitingForBusy: boolean;
  inflight: { key: string; promise: Promise<PlanResult> } | null;
}

let session: Session | null = null;

const visible = (doc: LocalDesignDoc) =>
  doc.objects.some((o) => !(o as { hidden?: unknown }).hidden);

function clearTimer(s: Session): void {
  if (s.timer !== null) clearTimeout(s.timer);
  s.timer = null;
  s.waitingForBusy = false;
}

function schedule(s: Session, ms: number): void {
  clearTimer(s);
  s.timer = setTimeout(() => {
    s.timer = null;
    if (useEditor.getState().busy) s.waitingForBusy = true;
    else void runNow(s);
  }, ms);
}

/** Stops the plan in flight: it is for a design that is no longer on the board (#97). */
function cancelInflight(s: Session): void {
  if (!s.inflight) return;
  s.inflight = null;
  s.planner.cancel();
}

/** Plans the editor's design now; a plan already running for its key is shared. */
function runNow(s: Session): Promise<PlanResult> {
  clearTimer(s);
  const doc = useEditor.getState().doc;
  const tuning = useTuning.getState().tuning;
  const key = planKey(doc, tuning);
  if (s.inflight?.key === key) return s.inflight.promise;
  let started: Promise<PlanResult>;
  try {
    started = s.planner.plan(toDesignDoc(doc), key, tuning);
  } catch (e) {
    started = Promise.reject(e);
  }
  const promise = started.then(
    (result) => {
      if (session === s && usePlan.getState().key === key) {
        usePlan.setState({ status: 'ready', result });
      }
      return result;
    },
    (e: unknown) => {
      // a superseded plan has a newer one behind it, which sets the status
      if (!(e instanceof PlanSupersededError) && session === s && usePlan.getState().key === key) {
        usePlan.setState({ status: 'error', result: null });
      }
      throw e;
    },
  );
  const entry = { key, promise };
  s.inflight = entry;
  const done = () => {
    if (s.inflight === entry) s.inflight = null;
  };
  // also marks the rejection handled for background runs
  promise.then(done, done);
  return promise;
}

function onDoc(s: Session): void {
  const doc = useEditor.getState().doc;
  if (!visible(doc)) {
    clearTimer(s);
    cancelInflight(s);
    if (usePlan.getState().status !== 'idle') usePlan.setState(idle());
    return;
  }
  const key = planKey(doc, useTuning.getState().tuning);
  // the same stitches (a new name, an undo back before the timer fired): nothing to do, unless a
  // letter style didn't load in the ready plan: then any change (a rename too) tries it again (#97)
  if (key === usePlan.getState().key && !fontFailed()) return;
  usePlan.setState({ key, status: 'working', result: null });
  // an older design's plan stops now, not when the next plan is posted (#97); so no plan for an
  // older key can finish while this one waits, and a return to it plans it afresh
  if (s.inflight?.key !== key) cancelInflight(s);
  schedule(s, s.delayMs);
}

/** The ready plan left text out because its letter style couldn't load. */
function fontFailed(): boolean {
  const st = usePlan.getState();
  return st.status === 'ready' && !!st.result && fontMissing(st.result.warnings);
}

/** Back online: a plan that left text out for want of its letters tries them again (#97). */
function onOnline(s: Session): void {
  if (fontFailed()) onDoc(s);
}

function onBusy(s: Session): void {
  if (!useEditor.getState().busy && s.waitingForBusy) schedule(s, s.busyDelayMs);
}

/**
 * Plans the editor's design after each change (R10) until the returned function is called. Status
 * `idle` with no visible object, `working` at once on a change, `ready` only for the current key,
 * `error` when the plan failed.
 */
export function startPlanning(
  planner: Planner,
  opts: { delayMs?: number; busyDelayMs?: number } = {},
): () => void {
  const s: Session = {
    planner,
    delayMs: opts.delayMs ?? PLAN_DELAY_MS,
    busyDelayMs: opts.busyDelayMs ?? BUSY_DELAY_MS,
    timer: null,
    waitingForBusy: false,
    inflight: null,
  };
  session = s;
  usePlan.setState(idle());
  const unsubscribe = useEditor.subscribe((st, prev) => {
    if (st.doc !== prev.doc) onDoc(s);
    if (st.busy !== prev.busy) onBusy(s);
  });
  // a tuning change plans like a doc change (a new key: working at once, the plan after the delay)
  const unsubscribeTuning = useTuning.subscribe((st, prev) => {
    if (st.tuning !== prev.tuning) onDoc(s);
  });
  const online = () => onOnline(s);
  if (typeof window !== 'undefined') window.addEventListener('online', online);
  onDoc(s);
  return () => {
    if (typeof window !== 'undefined') window.removeEventListener('online', online);
    unsubscribe();
    unsubscribeTuning();
    clearTimer(s);
    if (session === s) session = null;
  };
}

function current(): Session {
  if (!session) throw new Error('startPlanning has not been called');
  return session;
}

/**
 * The current design's plan: the ready one (unless a font didn't load in it), else planned now
 * (skipping the delay). Follows the design when it changes meanwhile, so it never resolves with an
 * older design's plan; rejects when planning fails.
 */
export function ensurePlan(): Promise<PlanResult> {
  let s: Session;
  try {
    s = current();
  } catch (e) {
    return Promise.reject(e);
  }
  const doc = useEditor.getState().doc;
  const tuning = useTuning.getState().tuning;
  const key = planKey(doc, tuning);
  const st = usePlan.getState();
  // a ready plan whose letter style didn't load is planned again, so the font is retried
  if (st.status === 'ready' && st.result && st.key === key && !fontMissing(st.result.warnings)) {
    return Promise.resolve(st.result);
  }
  // nothing visible: plan it (an empty plan) without touching the store
  if (!visible(doc)) {
    try {
      return s.planner.plan(toDesignDoc(doc), key, tuning);
    } catch (e) {
      return Promise.reject(e);
    }
  }
  if (st.status !== 'working') usePlan.setState({ key, status: 'working', result: null });
  // only ever the current design's plan (#97): one the design moved on from is planned again
  return runNow(s).then(
    (result) =>
      session === s && planKey(useEditor.getState().doc, useTuning.getState().tuning) !== key
        ? ensurePlan()
        : result,
    (e: unknown) => {
      if (e instanceof PlanSupersededError) return ensurePlan();
      throw e;
    },
  );
}

/** Plans the current design again at once (after an error). */
export function retryPlan(): void {
  const s = session;
  if (!s) return;
  const doc = useEditor.getState().doc;
  if (!visible(doc)) return;
  usePlan.setState({
    key: planKey(doc, useTuning.getState().tuning),
    status: 'working',
    result: null,
  });
  void runNow(s);
}

/** The current design as an Ink/Stitch SVG, from the worker's plan of it (R3). */
export function inkstitchSvg(): Promise<InkstitchExport> {
  let s: Session;
  try {
    s = current();
  } catch (e) {
    return Promise.reject(e);
  }
  const doc = useEditor.getState().doc;
  const tuning = useTuning.getState().tuning;
  try {
    return s.planner.svg(toDesignDoc(doc), planKey(doc, tuning), tuning);
  } catch (e) {
    return Promise.reject(e);
  }
}
