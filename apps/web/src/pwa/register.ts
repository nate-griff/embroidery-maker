// Service worker registration and the "new version" hand-over (Stage 10). main.tsx passes in
// registerSW from virtual:pwa-register, so tests can use a fake.
import type { RegisterSWOptions } from 'vite-plugin-pwa/types';
import { useUpdate } from './updateState';

export type RegisterSW = (options: RegisterSWOptions) => (reloadPage?: boolean) => Promise<void>;

export interface PwaDeps {
  registerSW: RegisterSW;
  /** Write the current design to storage now (autosave's flush). */
  flush(): Promise<void>;
  reload?: () => void;
  /** How often to look for a new version while the app stays open. */
  intervalMs?: number;
}

/** The build this page runs, from VITE_BUILD_ID (vite.config.ts); 'dev' outside a build. */
export const BUILD_ID: string = (import.meta.env.VITE_BUILD_ID as string | undefined) ?? 'dev';

const HOUR = 60 * 60 * 1000;

/**
 * Register the service worker. A new build installs in the background and then waits: the update
 * prompt appears, and only a tap saves the design, lets the new worker take over and reloads. A page
 * whose person has not tapped is never reloaded, even when another tab took the update.
 */
export function startPwa(deps: PwaDeps): void {
  const reload = deps.reload ?? (() => window.location.reload());
  document.documentElement.dataset.build = BUILD_ID;

  let tapped = false;
  let busy = false;
  // Set when a new worker took control without a tap here (another tab accepted the update).
  let alreadySwitched = false;

  const save = () =>
    deps.flush().catch((e: unknown) => console.warn('Saving before the update failed', e));

  const accept = () => {
    if (busy) return;
    busy = true;
    void save()
      .then(() => {
        if (alreadySwitched) return reload();
        tapped = true;
        return updateSW(true);
      })
      // If the new worker never takes over, a later tap may try again.
      .finally(() => (busy = false));
  };

  const updateSW = deps.registerSW({
    onNeedRefresh: () => useUpdate.setState({ ready: true, accept }),
    onNeedReload: () => {
      if (tapped) reload();
      else alreadySwitched = true;
    },
    onRegisteredSW: (_url, registration) => {
      if (!registration) return;
      setInterval(() => {
        if (navigator.onLine) registration.update().catch(() => {});
      }, deps.intervalMs ?? HOUR);
    },
    onRegisterError: (e: unknown) => console.warn('Service worker registration failed', e),
  });
}
