import type { KV } from './persist/idb';
import { useEditor } from './state/store';

export interface BootDeps {
  openKV(): Promise<KV | null>;
  restoreDesign(kv: KV | null, cancelled?: () => boolean): Promise<boolean>;
  startAutosave(kv: KV | null): unknown;
  /** Hands storage that opened after the timeout to the running autosave (#27). */
  attachStorage?(kv: KV): void;
  render(): void;
  timeoutMs?: number;
}

/** Open storage, restore the last design, start autosave, then render. A missing, failing or
 * stalled IndexedDB must never keep the app from rendering. Storage that opens after the timeout is
 * still used: its design is restored if nothing has been shown or edited yet (else it is set aside),
 * then autosave starts writing to it (#27). */
export async function boot(deps: BootDeps): Promise<void> {
  const ms = deps.timeoutMs ?? 1800;
  // each wait says for itself whether it timed out (#98: they used to share one flag)
  const within = <T>(p: Promise<T>, fallback: T, onTimeout: () => void): Promise<T> =>
    new Promise<T>((resolve) => {
      const t = setTimeout(() => {
        onTimeout();
        resolve(fallback);
      }, ms);
      p.then(resolve, () => resolve(fallback)).finally(() => clearTimeout(t));
    });
  try {
    const opening = deps.openKV();
    let openTimedOut = false;
    const kv = await within(opening, null, () => (openTimedOut = true));
    if (!kv) useEditor.getState().setSaveFailed(true);
    let restoreTimedOut = false;
    const restored = await within(
      deps.restoreDesign(kv, () => restoreTimedOut),
      false,
      () => (restoreTimedOut = true),
    );
    deps.startAutosave(kv);
    if (!kv && openTimedOut) adoptLate(deps, opening, restored);
  } catch {
    /* fall through: render regardless */
  } finally {
    deps.render();
  }
}

/** Storage that opened late: restore from it only if the board is still as boot left it with
 * nothing restored, otherwise set its design aside; then autosave writes to it. */
function adoptLate(deps: BootDeps, opening: Promise<KV | null>, restoredAtBoot: boolean): void {
  const bootVersion = useEditor.getState().version;
  opening.then(
    (late) => {
      if (!late) return;
      const touched = () => restoredAtBoot || useEditor.getState().version !== bootVersion;
      try {
        // sets the store's gate at once, so autosave holds writes until the read is done
        void deps.restoreDesign(late, touched).catch(() => {});
        deps.attachStorage?.(late);
      } catch {
        /* still no storage: the save warning stays */
      }
    },
    () => {},
  );
}
