import type { KV } from './persist/idb';
import { useEditor } from './state/store';

export interface BootDeps {
  openKV(): Promise<KV | null>;
  restoreDesign(kv: KV | null, cancelled?: () => boolean): Promise<boolean>;
  startAutosave(kv: KV | null): unknown;
  render(): void;
  timeoutMs?: number;
}

/** Open storage, restore the last design, start autosave, then render. A missing, failing or
 * stalled IndexedDB must never keep the app from rendering. */
export async function boot(deps: BootDeps): Promise<void> {
  const ms = deps.timeoutMs ?? 1800;
  let timedOut = false;
  const within = <T>(p: Promise<T>, fallback: T): Promise<T> =>
    new Promise<T>((resolve) => {
      const t = setTimeout(() => {
        timedOut = true;
        resolve(fallback);
      }, ms);
      p.then(resolve, () => resolve(fallback)).finally(() => clearTimeout(t));
    });
  try {
    const kv = await within(deps.openKV(), null);
    if (!kv) useEditor.getState().setSaveFailed(true);
    const restoreTimedOut = () => timedOut;
    timedOut = false;
    await within(deps.restoreDesign(kv, restoreTimedOut), false);
    deps.startAutosave(kv);
  } catch {
    /* fall through: render regardless */
  } finally {
    deps.render();
  }
}
