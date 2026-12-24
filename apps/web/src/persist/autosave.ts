// Ported from legacy/Embroidery-Maker.html autosave and the restore at startup (the original MVP, GPL-3.0-or-later)
import { parseDesign, serializeDesign } from '../doc/file';
import { useEditor } from '../state/store';
import { strings } from '../strings';
import type { KV } from './idb';
import { dismissSetAside, noteSetAside, useSetAside } from './setAside';

const KEY = 'design.current';
/** localStorage: when (ms since epoch) IndexedDB last confirmed a write. */
export const SAVED_AT_KEY = 'embroideryMaker.savedAt';
/** localStorage: a synchronous copy `{ t, design }` made when the page is hidden with edits not yet
 * confirmed in IndexedDB, because an async IDB write started in pagehide may not finish. */
export const PENDING_KEY = 'embroideryMaker.pendingDesign';
/** IndexedDB key for the raw text of a stored design that was not restored and is about to be
 * overwritten (or that the error screen set aside). */
export const PREVIOUS_KEY = 'design.previous';
/** localStorage twin of PREVIOUS_KEY, used when IndexedDB is not available. */
export const PREVIOUS_LS_KEY = 'embroideryMaker.previousDesign';
/** localStorage: the fingerprint (`designFingerprint`) of a stored design the error screen set
 * aside or discarded but could not clear from IndexedDB (#148). Restore leaves that design on the
 * shelf instead of opening it again, and the next save, which replaces it, removes the mark. */
export const SKIP_KEY = 'embroideryMaker.skipStored';

/** A short fingerprint of a design's text: its length and two 32-bit FNV-1a hashes. */
export function designFingerprint(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) ^ (h2 >>> 15);
  }
  return `${text.length}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`;
}

/** Marks `text` as the stored design not to open again (see SKIP_KEY). Never throws. */
export function markSkipped(win: Window, text: string): void {
  try {
    win.localStorage.setItem(SKIP_KEY, designFingerprint(text));
  } catch {
    /* storage blocked: the design opens again on reload, as before */
  }
}

function isSkipped(win: Window, text: string | undefined): boolean {
  if (!text) return false;
  try {
    return win.localStorage.getItem(SKIP_KEY) === designFingerprint(text);
  } catch {
    return false;
  }
}

function clearSkip(win: Window): void {
  try {
    win.localStorage.removeItem(SKIP_KEY);
  } catch {
    /* storage unavailable */
  }
}
/** How many set-aside designs IndexedDB keeps (#98): `design.previous` (the newest), then
 * `design.previous.1` and `design.previous.2`. A design set aside moves the others one place down,
 * so a second one never replaces the first. The localStorage twin keeps two (`keepAsideLs`): it is
 * small, and the pagehide copy needs its room. */
export const PREVIOUS_KEEP = 3;
export const previousKey = (i: number): string => (i === 0 ? PREVIOUS_KEY : `${PREVIOUS_KEY}.${i}`);
/** Longest wait to read the set-aside slots before a copy goes to localStorage instead. */
const KEEP_READ_MS = 2000;

/** Keep `text` as the newest set-aside design in IndexedDB, moving the older ones down a place (the
 * oldest beyond PREVIOUS_KEEP goes). A copy already kept is not kept twice. Rejects when `text` was
 * not kept; the slots are written oldest first, so a failure part-way loses none of them. */
export async function keepAside(kv: KV, text: string, readMs = KEEP_READ_MS): Promise<void> {
  // a read that hangs must not hold autosave's writes for ever: then this copy goes to the
  // localStorage twin instead (preserveDesign), and the slots are left as they are
  let timer: ReturnType<typeof setTimeout> | undefined;
  const held = await Promise.race([
    Promise.all(Array.from({ length: PREVIOUS_KEEP }, (_, i) => kv.get(previousKey(i)))),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('set-aside slots unreadable')), readMs);
    }),
  ]).finally(() => clearTimeout(timer));
  if (held[0] === text) return;
  const rest = held.filter((h): h is string => !!h && h !== text);
  for (let i = PREVIOUS_KEEP - 1; i >= 1; i--) {
    const v = rest[i - 1];
    if (v !== undefined && v !== held[i]) await kv.set(previousKey(i), v);
  }
  await kv.set(PREVIOUS_KEY, text);
}

/** Per store: settles once the stored design has been read and, if it was not restored, set aside.
 * Autosave writes wait for it, so a design the user never saw is never overwritten unpreserved. */
const gates = new WeakMap<KV, Promise<void>>();

function readPending(win: Window): { t: number; design: string } | null {
  try {
    const raw = win.localStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as { t?: unknown; design?: unknown };
    return typeof p.t === 'number' && typeof p.design === 'string'
      ? { t: p.t, design: p.design }
      : null;
  } catch {
    return null;
  }
}

/** Keep `text` as the newest set-aside design in localStorage: `embroideryMaker.previousDesign`,
 * moving what it held to `embroideryMaker.previousDesign.1` first (the copy there goes). Throws
 * when `text` was not kept, and then never replaces the copy it holds. */
export function keepAsideLs(win: Window, text: string): void {
  const ls = win.localStorage;
  const held = ls.getItem(PREVIOUS_LS_KEY);
  if (held === text) return;
  if (held) ls.setItem(`${PREVIOUS_LS_KEY}.1`, held);
  ls.setItem(PREVIOUS_LS_KEY, text);
}

/** Keep `text` under design.previous (IndexedDB, else localStorage). Never throws; says whether it
 * was kept. */
export async function preserveDesign(kv: KV | null, win: Window, text: string): Promise<boolean> {
  try {
    if (!kv) throw new Error('no storage');
    await keepAside(kv, text);
    return true;
  } catch {
    try {
      keepAsideLs(win, text);
      return true;
    } catch {
      return false; // nowhere to keep it
    }
  }
}

function clearPending(win: Window, upTo: number): void {
  try {
    const p = readPending(win);
    if (p && p.t <= upTo) win.localStorage.removeItem(PENDING_KEY);
  } catch {
    /* storage unavailable */
  }
}

/** How long a save may wait on the stored design's read before the save warning shows. */
export const HOLD_WARN_MS = 4000;

export interface Autosave {
  flush(): Promise<void>;
  stop(): void;
  /**
   * Starts saving to `kv`, which opened after autosave started without storage (a slow first open
   * on a phone, #27). Call `restoreDesign(kv)` first so its gate holds writes until the stored
   * design is read and set aside. Does nothing when autosave already has storage.
   */
  attach(kv: KV): void;
}

export function startAutosave(
  initialKv: KV | null,
  opts: { delayMs?: number; holdWarnMs?: number; win?: Window } = {},
): Autosave {
  const delay = opts.delayMs ?? 700;
  const holdWarnMs = opts.holdWarnMs ?? HOLD_WARN_MS;
  const win = opts.win ?? window;
  let kv = initialKv;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let dirty = false;
  let chain: Promise<void> = Promise.resolve();
  let savedVersion = useEditor.getState().version;

  /** Holds writes until the stored design has been read and, if unrestored, set aside. A hold
   * that drags on shows the save warning, since nothing is being saved meanwhile. */
  const waitForGate = async () => {
    const gate = kv ? gates.get(kv) : undefined;
    if (!gate) return;
    const warn = setTimeout(() => useEditor.getState().setSaveFailed(true), holdWarnMs);
    try {
      await gate;
    } finally {
      clearTimeout(warn);
    }
  };
  const save = async () => {
    await waitForGate();
    const { doc, version, setSaveFailed } = useEditor.getState();
    const t = Date.now();
    try {
      if (!kv) throw new Error('no storage');
      await kv.set(KEY, serializeDesign(doc));
      savedVersion = version;
      try {
        win.localStorage.setItem(SAVED_AT_KEY, String(t));
      } catch {
        /* storage unavailable */
      }
      clearPending(win, t);
      clearSkip(win); // design.current no longer holds the design the error screen left there
      setSaveFailed(false);
    } catch {
      // #98: the edit is still unsaved, so the next flush (another edit, pagehide) tries it again
      if (running === api) dirty = true;
      setSaveFailed(true);
    }
  };

  const flush = (): Promise<void> => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!dirty) return chain;
    dirty = false;
    chain = chain.then(save);
    return chain;
  };

  const unsub = useEditor.subscribe((s, prev) => {
    if (s.version === prev.version) return;
    if (!kv) {
      s.setSaveFailed(true);
      return;
    }
    dirty = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void flush(), delay);
  });

  /** Copy unsaved edits to localStorage (synchronous), then start the IDB write. */
  const hide = () => {
    const s = useEditor.getState();
    if (s.version !== savedVersion) {
      try {
        win.localStorage.setItem(
          PENDING_KEY,
          JSON.stringify({ t: Date.now(), design: serializeDesign(s.doc) }),
        );
      } catch {
        /* storage full or blocked: the IDB write below is the only copy */
      }
    }
    void flush();
  };
  const onPageHide = () => hide();
  const onVisibility = () => {
    if (win.document.visibilityState === 'hidden') hide();
  };
  win.addEventListener('pagehide', onPageHide);
  win.document.addEventListener('visibilitychange', onVisibility);

  const api: Autosave = {
    flush,
    attach(next) {
      if (kv || running !== api) return;
      kv = next;
      const s = useEditor.getState();
      // edits made without storage were never saved, and a design the boot restored from the
      // pagehide copy never reached IndexedDB: write what's on the board once the gate opens
      if (s.version !== savedVersion || s.doc.objects.length > 0) {
        dirty = true;
        void flush();
      } else {
        void waitForGate().then(() => {
          if (kv === next) useEditor.getState().setSaveFailed(false);
        });
      }
    },
    stop() {
      // a pending edit is dropped, not written: the error screen stops autosave so that the broken
      // design is never written back (#98: only a hot reload otherwise stops it)
      if (running === api) running = null;
      unsub();
      if (timer) clearTimeout(timer);
      timer = null;
      dirty = false;
      win.removeEventListener('pagehide', onPageHide);
      win.document.removeEventListener('visibilitychange', onVisibility);
    },
  };
  running = api;
  return api;
}

let running: { stop(): void } | null = null;

/** Stop the autosave that is running, if any (the error screen does this before it reloads, so a
 * pagehide cannot write the broken design back). */
export function stopAutosave(): void {
  running?.stop();
}

/** Open the design the set-aside notice holds (#126). The design on the board, if it has anything on
 * it, is kept aside first (the same ring), and Undo brings it back too. False when there is nothing
 * to restore or the text doesn't open. */
export async function restoreSetAside(win: Window = window): Promise<boolean> {
  const notice = useSetAside.getState().notice;
  const doc = tryParse(notice?.text);
  if (!notice || !doc) return false;
  const { doc: current, loadDoc, showToast } = useEditor.getState();
  if (current.objects.length) await preserveDesign(notice.kv, win, serializeDesign(current));
  if (useSetAside.getState().notice !== notice) return false; // dismissed or replaced meanwhile
  loadDoc(doc, { history: true });
  dismissSetAside();
  showToast(strings.setAside.restored);
  return true;
}

const tryParse = (text: string | undefined) => {
  if (!text) return null;
  try {
    return parseDesign(text).doc;
  } catch {
    return null;
  }
};

/** Open the last design, if one was saved and has objects. Never throws.
 *
 * The pagehide copy is read first and does not wait for IndexedDB, so a good copy restores even
 * when the IndexedDB read hangs. Whatever IndexedDB held and was not restored is kept under
 * design.previous before autosave may write (see `gates`). */
export function restoreDesign(
  kv: KV | null,
  cancelled: () => boolean = () => false,
  win: Window = window,
): Promise<boolean> {
  let idbP: Promise<string | undefined>;
  try {
    idbP = kv ? Promise.resolve(kv.get(KEY)).catch(() => undefined) : Promise.resolve(undefined);
  } catch {
    idbP = Promise.resolve(undefined);
  }
  let restoredText: string | undefined;
  let fromPending = false;
  let restoredT = 0;
  // #148: the stored design is one the error screen set aside (or discarded) but couldn't clear
  let skipped = false;

  const result = (async (): Promise<boolean> => {
    try {
      let savedAt = -1;
      try {
        savedAt = Number(win.localStorage.getItem(SAVED_AT_KEY) ?? -1);
        if (Number.isNaN(savedAt)) savedAt = -1;
      } catch {
        /* storage unavailable */
      }
      const pending = readPending(win);
      const pendingDoc = tryParse(pending?.design);
      // With no saved time, pending wins: it is only written on pagehide when edits were unsaved.
      const pendingNewer = !!pending && (savedAt < 0 || pending.t >= savedAt);
      let doc = pendingNewer ? pendingDoc : null;
      if (doc) {
        restoredText = pending?.design;
        restoredT = pending?.t ?? 0;
        fromPending = true;
      } else {
        const text = await idbP;
        skipped = isSkipped(win, text);
        if (!skipped) clearSkip(win);
        doc = skipped ? null : tryParse(text);
        if (doc) restoredText = text;
        else if (pendingDoc) {
          doc = pendingDoc; // a corrupt IndexedDB copy: the older pagehide copy is better than none
          restoredText = pending?.design;
          restoredT = pending?.t ?? 0;
          fromPending = true;
        }
      }
      if (!doc || !doc.objects.length || cancelled()) {
        restoredText = undefined;
        fromPending = false;
        return false;
      }
      const { loadDoc, showToast } = useEditor.getState();
      loadDoc(doc);
      setTimeout(() => showToast(strings.welcomeBack), 400);
      return true;
    } catch {
      restoredText = undefined;
      fromPending = false;
      return false; // unreadable or corrupt: start fresh rather than block the app
    }
  })();

  if (kv) {
    const store = kv;
    gates.set(
      store,
      (async () => {
        try {
          const stored = await idbP;
          await result;
          // Set aside a stored design that was not restored (and is not just an empty one).
          const storedDoc = tryParse(stored);
          if (stored && stored !== restoredText && (storedDoc?.objects.length ?? 1) > 0) {
            const kept = await preserveDesign(store, win, stored);
            // One the person already left on the error screen is kept again (a copy already kept
            // is not kept twice) but not announced (#148).
            // Say so, with a way back (#126). Not for a good copy older than the restored pagehide
            // copy: that is the same design before its last edits, and the board has the newer one.
            // When no store could keep it (#98), writes still go ahead (else nothing would be
            // saved), so the notice, which holds the text, is shown whatever it was.
            if (!(skipped || isSkipped(win, stored)) && (!kept || !(fromPending && storedDoc))) {
              noteSetAside({ text: stored, readable: !!storedDoc, kv: store, kept });
            }
          }
          if (fromPending && restoredText) {
            // Persist the restored pagehide copy promptly so the pending copy can go.
            // Stamp with the restored copy's own time: a newer pending copy, written while writes
            // were held, holds later edits and must survive.
            const t = restoredT;
            await store.set(KEY, restoredText);
            try {
              win.localStorage.setItem(SAVED_AT_KEY, String(t));
            } catch {
              /* storage unavailable */
            }
            clearPending(win, t);
          }
        } catch {
          /* the gate never blocks forever on an error */
        }
      })(),
    );
  }
  return result;
}
