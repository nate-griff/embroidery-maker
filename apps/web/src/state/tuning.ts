// Ported from legacy/Embroidery-Maker.html tuneSet, tuneUndoLast, tuneReset, tuneCode, tunePaste (the original MVP, GPL-3.0-or-later)
// Per-fabric tuning with a change log, undo (this session only), reset and a settings code (R4, R5).
// Stored under embroideryMaker.tuning in legacy's shape { [fabric]: { v, log } }; legacy's own key is never read.
import {
  FABRIC_IDS,
  applyTuningChanges,
  normalizeTuning,
  type FabricId,
  type FabricTuning,
  type TuningSet,
} from '@em/engine';
import { create } from 'zustand';
import { strings } from '../strings';
import { useEditor, type ModalId } from './store';
import { fabricWord, tuneLine } from '../tune/words';

export const TUNING_KEY = 'embroideryMaker.tuning';
const MAX_LOG = 40;

export interface TuneLogEntry {
  d: string;
  what: string;
}
type TuneLog = Partial<Record<FabricId, TuneLogEntry[]>>;
interface Snapshot {
  tuning: TuningSet;
  log: TuneLog;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isFabric = (k: string): k is FabricId => (FABRIC_IDS as readonly string[]).includes(k);

function cleanLog(raw: unknown): TuneLogEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(-MAX_LOG).map((e: unknown) => {
    const r = isRecord(e) ? e : {};
    return {
      d: String(r.d ?? '').slice(0, 20),
      what: String(r.what ?? '').slice(0, 400),
    };
  });
}

/** Clean a stored or pasted { fabric: { v, log } } object. Unknown fabrics drop. */
function parseStored(raw: unknown): Snapshot {
  const tuning: TuningSet = {};
  const log: TuneLog = {};
  if (!isRecord(raw)) return { tuning, log };
  for (const [k, t] of Object.entries(raw)) {
    if (!isFabric(k) || !isRecord(t)) continue;
    const v = normalizeTuning({ [k]: t.v })[k];
    const l = cleanLog(t.log);
    if (v) tuning[k] = v;
    if (l.length) log[k] = l;
  }
  return { tuning, log };
}

function toStored(s: Snapshot): Record<string, { v: FabricTuning; log: TuneLogEntry[] }> {
  const out: Record<string, { v: FabricTuning; log: TuneLogEntry[] }> = {};
  for (const id of FABRIC_IDS) {
    const v = s.tuning[id];
    const log = s.log[id] ?? [];
    if (v || log.length) out[id] = { v: v ?? {}, log };
  }
  return out;
}

function read(): Snapshot {
  try {
    const raw = localStorage.getItem(TUNING_KEY);
    if (raw) return parseStored(JSON.parse(raw));
  } catch {
    /* storage unavailable or broken: start empty */
  }
  return { tuning: {}, log: {} };
}

function save(s: Snapshot): void {
  try {
    localStorage.setItem(TUNING_KEY, JSON.stringify(toStored(s)));
  } catch {
    /* storage unavailable: the settings last until the page closes */
  }
}

const initial = read();

export const useTuning = create<{ tuning: TuningSet; log: TuneLog; canUndo: boolean }>(() => ({
  tuning: initial.tuning,
  log: initial.log,
  canUndo: false,
}));

// Undo lasts the session only (R4), and goes back at most MAX_UNDO steps.
export const MAX_UNDO = 100;
const undoStack: Snapshot[] = [];

const snapshot = (): Snapshot => {
  const { tuning, log } = useTuning.getState();
  return { tuning, log };
};

function commit(next: Snapshot, undoable: Snapshot | null): void {
  if (undoable) {
    undoStack.push(undoable);
    if (undoStack.length > MAX_UNDO) undoStack.splice(0, undoStack.length - MAX_UNDO);
  }
  useTuning.setState({ tuning: next.tuning, log: next.log, canUndo: undoStack.length > 0 });
  save(next);
}

/** Local time as YYYY-MM-DD HH:MM. */
export function localStamp(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}`;
}

/** Apply changes to one fabric; returns the readable lines of what changed. */
export function tuneSet(fab: FabricId, changes: FabricTuning, why: string): string[] {
  const before = snapshot();
  const { tuning, changes: done } = applyTuningChanges(before.tuning, fab, changes);
  const lines = done.map(tuneLine);
  if (!lines.length) return lines;
  const entries = [
    ...(before.log[fab] ?? []),
    { d: localStamp(), what: `${why}: ${lines.join('; ')}` },
  ].slice(-MAX_LOG);
  commit({ tuning, log: { ...before.log, [fab]: entries } }, before);
  return lines;
}

/** Undo the last change, reset or paste. False when there is nothing to undo. */
export function tuneUndo(): boolean {
  const prev = undoStack.pop();
  if (!prev) return false;
  commit(prev, null);
  return true;
}

/** Put one fabric back to its normal settings (undoable). */
export function tuneReset(fab: FabricId): string[] {
  const before = snapshot();
  if (!before.tuning[fab] && !before.log[fab]) return [];
  const tuning = { ...before.tuning };
  const log = { ...before.log };
  delete tuning[fab];
  delete log[fab];
  commit({ tuning, log }, before);
  return [strings.tune.result.reset(fabricWord(fab))];
}

export function isTuned(fab: FabricId): boolean {
  const t = useTuning.getState().tuning[fab];
  return !!t && Object.keys(t).length > 0;
}

function toBase64(text: string): string {
  let bin = '';
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b);
  return btoa(bin);
}

function fromBase64(b64: string): string {
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/** The settings as a code to copy (R5). */
export function tuneCode(): string {
  const tune = toStored(snapshot());
  return (
    'EMT2:' +
    toBase64(JSON.stringify({ tune, app: 'Embroidery Maker', at: new Date().toISOString() }))
  );
}

/** Load settings from pasted text; returns the line to show. */
export function tunePaste(text: string): string[] {
  const src = String(text).trim();
  const m = /EMT2:([A-Za-z0-9+/=]+)/.exec(src);
  if (!m) return [/EMT1:/.test(src) ? strings.tune.result.oldCode : strings.tune.result.badCode];
  let parsed: Snapshot;
  try {
    const d: unknown = JSON.parse(fromBase64(m[1]!));
    if (!isRecord(d) || !isRecord(d.tune)) throw new Error('no settings');
    parsed = parseStored(d.tune);
    // A fabric that was in the code stays listed even with no values (legacy keeps its log).
    for (const k of Object.keys(d.tune)) {
      if (isFabric(k) && isRecord(d.tune[k])) parsed.log[k] ??= [];
    }
  } catch {
    return [strings.tune.result.badCode];
  }
  const listed = Object.keys(parsed.log).filter(isFabric);
  for (const k of listed) {
    parsed.log[k] = [
      ...(parsed.log[k] ?? []),
      { d: localStamp(), what: strings.tune.why.pasted },
    ].slice(-MAX_LOG);
  }
  commit(parsed, snapshot());
  const words = FABRIC_IDS.filter((k) => listed.includes(k))
    .map(fabricWord)
    .join(', ');
  return [strings.tune.result.loaded(words || strings.tune.result.loadedNone)];
}

// ---------- the Dial in screen's own state (R7) ----------

export const NOTE_SEEN_KEY = 'embroideryMaker.tuneNoteSeen';

export type TuneTab = 'test' | 'fix' | 'hand';

export const useTuneUI = create<{ tab: TuneTab; fabric: FabricId; back: ModalId | null }>(() => ({
  tab: 'fix',
  fabric: 'woven',
  back: null,
}));

/** Open the screen on a tab for a fabric; `back` is the screen to return to (R7). */
export function openTune(tab: TuneTab, fabric: FabricId, back?: ModalId): void {
  useTuneUI.setState({ tab, fabric, back: back ?? null });
  useEditor.getState().openModal('tune');
}

/** Close the screen, and reopen the one it was opened from. */
export function closeTune(): void {
  const { back } = useTuneUI.getState();
  const ed = useEditor.getState();
  ed.closeModal();
  if (back) {
    useTuneUI.setState({ back: null });
    ed.openModal(back);
  }
}
