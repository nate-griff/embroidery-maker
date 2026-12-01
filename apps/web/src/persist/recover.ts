import { PENDING_KEY, preserveDesign, SAVED_AT_KEY, stopAutosave } from './autosave';
import { openKV, type KV } from './idb';

const KEY = 'design.current';

/** Set the stored design aside under design.previous, then empty the current slot, so the next load
 * starts fresh without destroying what was there. Nothing is cleared unless the copy was kept.
 * Never throws. */
export async function setAsideStoredDesign(
  opts: { openKV?: () => Promise<KV | null>; win?: Window; timeoutMs?: number } = {},
): Promise<void> {
  const win = opts.win ?? window;
  stopAutosave(); // a pagehide must not write the broken design back
  try {
    const kv = await Promise.race([
      (opts.openKV ?? openKV)().catch(() => null),
      new Promise<null>((r) => setTimeout(() => r(null), opts.timeoutMs ?? 1500)),
    ]);
    let pending: string | undefined;
    try {
      const raw = win.localStorage.getItem(PENDING_KEY);
      const p = raw ? (JSON.parse(raw) as { design?: unknown }) : null;
      if (p && typeof p.design === 'string') pending = p.design;
    } catch {
      /* unreadable pending copy */
    }
    let stored: string | undefined;
    if (kv) {
      try {
        stored = await Promise.race([
          kv.get(KEY),
          new Promise<undefined>((r) => setTimeout(() => r(undefined), opts.timeoutMs ?? 1500)),
        ]);
      } catch {
        /* unreadable */
      }
    }
    const text = pending ?? stored;
    if (text && !(await preserveDesign(kv, win, text))) return; // could not keep it: change nothing
    try {
      win.localStorage.removeItem(PENDING_KEY);
      win.localStorage.removeItem(SAVED_AT_KEY);
    } catch {
      /* storage unavailable */
    }
    if (kv && stored) await kv.set(KEY, '');
  } catch {
    /* best effort: the reload below still happens */
  }
}
