// Ported from legacy/Embroidery-Maker.html autosave and the restore at startup (the original MVP, GPL-3.0-or-later)
import { parseDesign, serializeDesign } from '../doc/file';
import { useEditor } from '../state/store';
import { strings } from '../strings';
import type { KV } from './idb';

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

/** Keep `text` under design.previous (IndexedDB, else localStorage). Never throws; says whether it
 * was kept. */
export async function preserveDesign(kv: KV | null, win: Window, text: string): Promise<boolean> {
  try {
    if (!kv) throw new Error('no storage');
    await kv.set(PREVIOUS_KEY, text);
    return true;
  } catch {
    try {
      win.localStorage.setItem(PREVIOUS_LS_KEY, text);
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
      setSaveFailed(false);
    } catch {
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
        doc = tryParse(text);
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
          if (stored && stored !== restoredText && (tryParse(stored)?.objects.length ?? 1) > 0) {
            await preserveDesign(store, win, stored);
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
