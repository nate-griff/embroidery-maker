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

function clearPending(win: Window, upTo: number): void {
  try {
    const p = readPending(win);
    if (p && p.t <= upTo) win.localStorage.removeItem(PENDING_KEY);
  } catch {
    /* storage unavailable */
  }
}

export function startAutosave(
  kv: KV | null,
  opts: { delayMs?: number; win?: Window } = {},
): { flush(): Promise<void>; stop(): void } {
  const delay = opts.delayMs ?? 700;
  const win = opts.win ?? window;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let dirty = false;
  let chain: Promise<void> = Promise.resolve();
  let savedVersion = useEditor.getState().version;

  const save = async () => {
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

  return {
    flush,
    stop() {
      unsub();
      if (timer) clearTimeout(timer);
      timer = null;
      dirty = false;
      win.removeEventListener('pagehide', onPageHide);
      win.document.removeEventListener('visibilitychange', onVisibility);
    },
  };
}

/** Open the last design, if one was saved and has objects. Never throws. */
export async function restoreDesign(
  kv: KV | null,
  cancelled: () => boolean = () => false,
  win: Window = window,
): Promise<boolean> {
  try {
    let text: string | undefined;
    if (kv) {
      try {
        text = await kv.get(KEY);
      } catch {
        text = undefined;
      }
    }
    let savedAt = -1;
    try {
      savedAt = Number(win.localStorage.getItem(SAVED_AT_KEY) ?? -1);
      if (Number.isNaN(savedAt)) savedAt = -1;
    } catch {
      /* storage unavailable */
    }
    // The newer of the IndexedDB copy and the pagehide copy wins.
    const pending = readPending(win);
    if (pending && (!text || pending.t >= savedAt)) text = pending.design;
    if (!text || cancelled()) return false;
    const doc = parseDesign(text);
    if (!doc.objects.length) return false;
    const { loadDoc, showToast } = useEditor.getState();
    loadDoc(doc);
    setTimeout(() => showToast(strings.welcomeBack), 400);
    return true;
  } catch {
    return false; // unreadable or corrupt: start fresh rather than block the app
  }
}
