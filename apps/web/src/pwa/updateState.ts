import { create } from 'zustand';

export interface UpdateState {
  /** A new version is installed and waiting for the person to tap the prompt. */
  ready: boolean;
  /** Save, then switch to the new version and reload. Set together with `ready`. */
  accept: (() => void) | null;
  /** The person tapped: saving and switching over, until the page reloads. */
  busy: boolean;
}

export const useUpdate = create<UpdateState>()(() => ({ ready: false, accept: null, busy: false }));

export function resetUpdate(): void {
  useUpdate.setState({ ready: false, accept: null, busy: false });
}

/** "Later": hide the prompt. A new update check or a broken chunk shows it again. */
export function dismissUpdate(): void {
  if (!useUpdate.getState().busy) useUpdate.setState({ ready: false });
}
