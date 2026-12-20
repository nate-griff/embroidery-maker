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
  /** Whether this page came from an older build than the one now in charge (tests pass a fake). */
  isStale?: () => Promise<boolean>;
  /** sessionStorage (tests pass a fake). */
  session?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

/** The build this page runs, from VITE_BUILD_ID (vite.config.ts); 'dev' outside a build. */
export const BUILD_ID: string = (import.meta.env.VITE_BUILD_ID as string | undefined) ?? 'dev';

const HOUR = 60 * 60 * 1000;
/** Longest wait for the save before the update goes ahead. The reload's pagehide still writes the
 * localStorage copy, which restore reads first, so a hung IndexedDB loses nothing. */
const SAVE_WAIT_MS = 3000;
/** How long after the tap to wait for the new worker to take over before reloading anyway. */
const TAKEOVER_WAIT_MS = 5000;
/** Marks a reload that leaves a new worker still waiting after the tap (#123). Chromium can hold the
 * new worker back while the page is open, so the reload is what lets it take over; the page that
 * loads next finishes the update. */
const FINISH_KEY = 'em-pwa-finish-update';
/** Longest wait on the next page for the new worker to finish taking over. */
const FINISH_WAIT_MS = 10_000;
const FINISH_POLL_MS = 250;
/** How long a reload may take before the page starts it again. */
const RELOAD_RETRY_MS = 15_000;

/** The app's scripts in a page of HTML: their hashed names change with every build. */
function entryScripts(doc: ParentNode): string | null {
  const srcs = [...doc.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')].map(
    (s) => new URL(s.getAttribute('src')!, document.baseURI).pathname,
  );
  return srcs.length ? srcs.join(' ') : null;
}

/** Whether the page the worker now serves runs another build than this one. */
async function servedNewerBuild(): Promise<boolean> {
  const mine = entryScripts(document);
  if (!mine) return false;
  const res = await fetch(new URL('index.html', document.baseURI));
  if (!res.ok) return false;
  const html = new DOMParser().parseFromString(await res.text(), 'text/html');
  const theirs = entryScripts(html);
  console.info(`PWADBG mine=${mine} theirs=${theirs}`);
  return theirs !== null && theirs !== mine;
}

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
  const session = deps.session ?? safeSession();

  let tapped = false;
  let busy = false;
  let reloading = false;
  // Set when a new worker took control without a tap here (another tab accepted the update).
  let alreadySwitched = false;

  const reloadOnce = () => {
    if (reloading) return;
    reloading = true;
    reload();
    // A reload that starts just as the new worker takes over can stall in Chromium (#123). If this
    // page is still here after RELOAD_RETRY_MS, start it once more.
    setTimeout(reload, RELOAD_RETRY_MS);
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
        // TAKEOVER_WAIT_MS, reload anyway: the person asked for it and the design is saved. If a new
        // worker is still waiting then, Chromium is holding it back while this page is open (#123):
        // leaving the page lets it take over, and the next page finishes the update.
        setTimeout(() => {
          if (reloading) return;
          if (!container) return reloadOnce();
          container
            .getRegistration()
            .then((r) => {
              console.info('PWADBG fallback waiting=' + !!r?.waiting); if (r?.waiting) session?.setItem(FINISH_KEY, '1');
            })
            .catch(() => {})
            .finally(reloadOnce);
        }, TAKEOVER_WAIT_MS);
        return updateSW(true);
      })
      // If the new worker never takes over, a later tap may try again.
      .finally(() => (busy = false));
  };

  // The last page reloaded with the new worker still waiting (#123): let it take over, then load
  // the new build if this page came from the old one.
  if (container && session?.getItem(FINISH_KEY)) {
    session.removeItem(FINISH_KEY);
    console.info('PWADBG finishing');
    void finishUpdate(container, deps.isStale ?? servedNewerBuild).then((stale) => {
      console.info('PWADBG finished stale=' + stale);
      if (stale) reloadOnce();
    });
  }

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
    console.info('PWADBG controllerchange tapped=' + tapped);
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

function safeSession(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

/** Ask a still-waiting worker to take over and wait until it has; then whether this page is stale. */
async function finishUpdate(
  container: ServiceWorkerContainer,
  isStale: () => Promise<boolean>,
): Promise<boolean> {
  try {
    for (let waited = 0; ; waited += FINISH_POLL_MS) {
      const r = await container.getRegistration();
      if (!r) return false;
      console.info(`PWADBG poll ${waited} waiting=${!!r.waiting} installing=${!!r.installing} active=${r.active?.state}`);
      if (r.waiting) r.waiting.postMessage({ type: 'SKIP_WAITING' });
      else if (!r.installing && r.active?.state === 'activated') break;
      if (waited >= FINISH_WAIT_MS) return false;
      await new Promise((done) => setTimeout(done, FINISH_POLL_MS));
    }
    return await isStale();
  } catch {
    return false;
  }
}
