import { keepAside, keepAsideLs, markSkipped, PENDING_KEY, stopAutosave } from './autosave';
import { openKV, type KV } from './idb';

const KEY = 'design.current';

/** Set every copy of the design aside, then clear only what was kept.
 *
 * Both copies go to IndexedDB's set-aside designs (`keepAside`, #98), which moves what was set aside
 * before down a place rather than replacing it; a copy IndexedDB can't keep goes to localStorage
 * (`keepAsideLs`, two slots, so it holds both if need be). Neither is checked for
 * validity or age: any copy could be the user's design. `design.current` is emptied only if the
 * IndexedDB text itself was kept, and the pending copy is removed only if it was kept; when that
 * empty write fails, the text is marked (`markSkipped`) so the reload doesn't open it again (#148).
 * A copy that could not be kept stays where it is. Never throws. Resolves to the copies that could not be kept
 * (none, one or both texts), so the error screen can offer them as a download (#98). */
export async function setAsideStoredDesign(
  opts: { openKV?: () => Promise<KV | null>; win?: Window; timeoutMs?: number } = {},
): Promise<string[]> {
  const win = opts.win ?? window;
  stopAutosave(); // a pagehide must not write the broken design back
  const unkept: string[] = [];
  try {
    const ms = opts.timeoutMs ?? 1500;
    const kv = await Promise.race([
      (opts.openKV ?? openKV)().catch(() => null),
      new Promise<null>((r) => setTimeout(() => r(null), ms)),
    ]);
    let pending: string | undefined;
    try {
      const raw = win.localStorage.getItem(PENDING_KEY);
      const p = raw ? (JSON.parse(raw) as { design?: unknown }) : null;
      if (p && typeof p.design === 'string') pending = p.design;
      else if (raw) pending = raw; // unreadable envelope: keep the raw text rather than lose it
    } catch {
      pending = win.localStorage.getItem(PENDING_KEY) ?? undefined;
    }
    let stored: string | undefined;
    if (kv) {
      try {
        stored = await Promise.race([
          kv.get(KEY),
          new Promise<undefined>((r) => setTimeout(() => r(undefined), ms)),
        ]);
      } catch {
        /* unreadable */
      }
    }
    const keep = async (text: string): Promise<boolean> => {
      if (kv) {
        try {
          await keepAside(kv, text);
          return true;
        } catch {
          /* IndexedDB can't keep it: try localStorage */
        }
      }
      try {
        keepAsideLs(win, text);
        return true;
      } catch {
        return false;
      }
    };
    if (pending) {
      if (await keep(pending)) {
        try {
          win.localStorage.removeItem(PENDING_KEY);
        } catch {
          /* the pending copy stays */
        }
      } else unkept.push(pending);
    }
    if (kv && stored) {
      // (a copy already kept is kept again at once: keepAside and keepAsideLs skip a duplicate)
      if (await keep(stored)) {
        try {
          await kv.set(KEY, '');
        } catch {
          // design.current stays (the empty write only follows a kept copy), so the reload must
          // not open it again (#148)
          markSkipped(win, stored);
        }
      } else if (stored !== pending) unkept.push(stored);
    }
  } catch {
    /* best effort: the reload still happens */
  }
  return unkept;
}

/** "Start a new design anyway", once the person was offered the copies that couldn't be kept: empty
 * the stored design and the pagehide copy so the reload starts fresh; a stored design that can't be
 * emptied is marked so the reload doesn't open it again (#148). Never throws. */
export async function discardStoredDesign(
  opts: { openKV?: () => Promise<KV | null>; win?: Window; timeoutMs?: number } = {},
): Promise<void> {
  const win = opts.win ?? window;
  stopAutosave();
  try {
    win.localStorage.removeItem(PENDING_KEY);
  } catch {
    /* storage blocked */
  }
  try {
    const ms = opts.timeoutMs ?? 1500;
    const kv = await Promise.race([
      (opts.openKV ?? openKV)().catch(() => null),
      new Promise<null>((r) => setTimeout(() => r(null), ms)),
    ]);
    if (!kv) return;
    try {
      await kv.set(KEY, '');
    } catch {
      // design.current stays: the reload must not open it again (#148)
      const stored = await Promise.race([
        kv.get(KEY).catch(() => undefined),
        new Promise<undefined>((r) => setTimeout(() => r(undefined), ms)),
      ]);
      if (stored) markSkipped(win, stored);
    }
  } catch {
    /* best effort */
  }
}
