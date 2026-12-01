import { PENDING_KEY, PREVIOUS_KEY, PREVIOUS_LS_KEY, stopAutosave } from './autosave';
import { openKV, type KV } from './idb';

const KEY = 'design.current';

/** Set every copy of the design aside, then clear only what was kept.
 *
 * Rule (one slot per source, so both survive): the IndexedDB text goes to IndexedDB
 * `design.previous`; the pagehide (pending) text goes to localStorage `embroideryMaker.previousDesign`.
 * Neither is checked for validity or age: any copy could be the user's design. `design.current` is
 * emptied only if the IndexedDB text itself was kept, and the pending copy is removed only if it was
 * kept. A copy that could not be kept stays where it is. Never throws. */
export async function setAsideStoredDesign(
  opts: { openKV?: () => Promise<KV | null>; win?: Window; timeoutMs?: number } = {},
): Promise<void> {
  const win = opts.win ?? window;
  stopAutosave(); // a pagehide must not write the broken design back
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
    if (pending) {
      try {
        win.localStorage.setItem(PREVIOUS_LS_KEY, pending);
        win.localStorage.removeItem(PENDING_KEY);
      } catch {
        /* not kept: the pending copy stays */
      }
    }
    if (kv && stored) {
      try {
        await kv.set(PREVIOUS_KEY, stored);
        await kv.set(KEY, '');
      } catch {
        /* not kept: design.current stays (the empty write only follows a kept copy) */
      }
    }
  } catch {
    /* best effort: the reload still happens */
  }
}
