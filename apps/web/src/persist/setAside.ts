import { create } from 'zustand';
import type { KV } from './idb';

/** A stored design that boot set aside instead of opening (#126, from #70 and #98): the person is
 * told, and can bring it back (`restoreSetAside` in autosave.ts) or save its text as a file when it
 * can't be opened. Holds the text itself, so the notice works even when no store could keep it. */
export interface SetAsideNotice {
  text: string;
  /** True when the text opens as a design (else it can only be saved as a file). */
  readable: boolean;
  /** The store it was set aside in, where the design on the board goes when it is restored. */
  kv: KV | null;
  /** False when neither store could keep a copy (#98): autosave will write over it, so this notice
   * holds the only copy and says so. Missing means kept. */
  kept?: boolean;
}

export const useSetAside = create<{ notice: SetAsideNotice | null }>(() => ({ notice: null }));

export function noteSetAside(notice: SetAsideNotice): void {
  useSetAside.setState({ notice });
}

export function dismissSetAside(): void {
  useSetAside.setState({ notice: null });
}
