// Service worker registration and the "new version" hand-over (Stage 10). main.tsx passes in
// registerSW from virtual:pwa-register, so tests can use a fake.
import type { RegisterSWOptions } from 'vite-plugin-pwa/types';
import { useUpdate, WORKER_LOAD_FAILED } from './updateState';

export type RegisterSW = (options: RegisterSWOptions) => (reloadPage?: boolean) => Promise<void>;

export interface PwaDeps {
  registerSW: RegisterSW;
  /** Write the current design to storage now (autosave's flush). */
  flush(): Promise<void>;
  reload?: () => void;
  /** navigator.serviceWorker (tests pass a fake). */
  serviceWorker?: ServiceWorkerContainer;
  /** How often to look for a new version while the app stays open. */
  intervalMs?: number;
}

/** The build this page runs, from VITE_BUILD_ID (vite.config.ts); 'dev' outside a build. */
export const BUILD_ID: string = (import.meta.env.VITE_BUILD_ID as string | undefined) ?? 'dev';

const HOUR = 60 * 60 * 1000;
/** Longest wait for the save before the update goes ahead. The reload's pagehide still writes the
 * localStorage copy, which restore reads first, so a hung IndexedDB loses nothing. */
const SAVE_WAIT_MS = 3000;
/** How long after the tap to wait for the new worker to take over before looking again. */
const TAKEOVER_WAIT_MS = 5000;
/** Longest wait for a takeover while a new worker is still waiting (#123). On a slow phone, or a
 * loaded CI runner, the waiting worker can take more than TAKEOVER_WAIT_MS to activate; reloading
 * before then lands on the old worker and so on the old build, as if the tap did nothing. */
const TAKEOVER_MAX_MS = 20_000;

/**
 * Register the service worker. A new build installs in the background and then waits: the update
 * prompt appears, and only a tap saves the design, lets the new worker take over and reloads. A page
 * whose person has not tapped is never reloaded, even when another tab took the update.
 */
export function startPwa(deps: PwaDeps): void {
  const reload = deps.reload ?? (() => window.location.reload());
  const container =
    deps.serviceWorker ?? ('serviceWorker' in navigator ? navigator.serviceWorker : undefined);
  document.documentElement.dataset.build = BUILD_ID;

  let tapped = false;
  let busy = false;
  let reloading = false;
  // Set when a new worker took control without a tap here (another tab accepted the update).
  let alreadySwitched = false;

  const reloadOnce = () => {
    if (reloading) return;
    reloading = true;
    reload();
  };
  const save = () =>
    Promise.race([
      deps.flush(),
      new Promise<void>((_, reject) =>
        setTimeout(() => reject(new Error('timed out')), SAVE_WAIT_MS),
      ),
    ]).catch((e: unknown) => console.warn('Saving before the update failed', e));

  const accept = () => {
    if (busy) return;
    busy = true;
    // The page reloads once the save and the takeover are done (or have timed out).
    useUpdate.setState({ busy: true });
    void save()
      .then(() => {
        if (alreadySwitched) return reloadOnce();
        tapped = true;
        // Normally the new worker takes over and controllerchange reloads. If it hasn't after
        // TAKEOVER_WAIT_MS: with a worker still waiting, ask it again and keep waiting (up to
        // TAKEOVER_MAX_MS), since reloading now would bring back the old build (#123); with none
        // waiting, reload anyway: the person asked for it and the design is saved.
        let waited = 0;
        const check = () => {
          if (reloading) return;
          waited += TAKEOVER_WAIT_MS;
          if (waited >= TAKEOVER_MAX_MS || !container) return reloadOnce();
          container
            .getRegistration()
            .then((r) => {
              if (reloading) return;
              if (!r?.waiting) return reloadOnce();
              void updateSW(true);
              setTimeout(check, TAKEOVER_WAIT_MS);
            })
            .catch(() => reloadOnce());
        };
        setTimeout(check, TAKEOVER_WAIT_MS);
        return updateSW(true);
      })
      // If the new worker never takes over, a later tap may try again.
      .finally(() => (busy = false));
  };

  // After the tap, any takeover means the new version is in charge: reload. Without a tap, a
  // takeover is an update only if a worker controlled the page before: on the first visit the first
  // worker claims the page, which changes nothing. (The plugin's own 'controlling' check misses an
  // update on a page that loaded without a worker in charge, so the page watches this itself.)
  let controlled = !!container?.controller;
  // A Shift-reload loads the page without the worker in charge although one is active: a later
  // takeover by another tab's update is still an update.
  container
    ?.getRegistration()
    .then((r) => {
      if (r?.active) controlled = true;
    })
    .catch(() => {});
  container?.addEventListener('controllerchange', () => {
    const wasControlled = controlled;
    controlled = true;
    if (tapped) return reloadOnce();
    if (!wasControlled) return;
    alreadySwitched = true;
    useUpdate.setState({ ready: true, accept });
  });

  // A chunk of this build that no longer loads (a newer worker took over and dropped it, or the server
  // has moved on): this page is out of date, so offer the reload. Vite still reports the error.
  window.addEventListener('vite:preloadError', () => {
    alreadySwitched = true;
    useUpdate.setState({ ready: true, accept });
  });

  // The planner worker failed to start: its chunk may belong to this out-of-date build. Offer the
  // reload when a newer version took over or is waiting (#39); otherwise it's a crash, not an update.
  window.addEventListener(WORKER_LOAD_FAILED, () => {
    if (alreadySwitched) return useUpdate.setState({ ready: true, accept });
    container
      ?.getRegistration()
      .then((r) => {
        if (r?.waiting) useUpdate.setState({ ready: true, accept });
      })
      .catch(() => {});
  });

  const updateSW = deps.registerSW({
    onNeedRefresh: () => useUpdate.setState({ ready: true, accept }),
    // Without this the plugin reloads every tab the new worker takes over, tapped or not. The
    // controllerchange listener above reloads only the page whose person tapped.
    onNeedReload: () => {},
    onRegisteredSW: (_url, registration) => {
      if (!registration) return;
      setInterval(() => {
        if (navigator.onLine) registration.update().catch(() => {});
      }, deps.intervalMs ?? HOUR);
    },
    onRegisterError: (e: unknown) => console.warn('Service worker registration failed', e),
  });
}
