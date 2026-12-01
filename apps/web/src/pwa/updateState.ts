import { create } from 'zustand';

export interface UpdateState {
  /** A new version is installed and waiting for the person to tap the prompt. */
  ready: boolean;
  /** Save, then switch to the new version and reload. Set together with `ready`. */
  accept: (() => void) | null;
}

export const useUpdate = create<UpdateState>()(() => ({ ready: false, accept: null }));

export function resetUpdate(): void {
  useUpdate.setState({ ready: false, accept: null });
}
