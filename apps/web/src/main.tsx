/// <reference types="vite-plugin-pwa/vanillajs" />
import { StrictMode } from 'react';
import { INKSTITCH_CATALOG } from '@em/engine';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { boot } from './boot';
import { ErrorBoundary } from './components/ErrorBoundary';
import { UpdatePrompt } from './components/UpdatePrompt';
import { ensureFont } from './canvas/fonts';
import { restoreDesign, startAutosave, type Autosave } from './persist/autosave';
import { installE2EHooks } from './e2eHooks';
import { openKV } from './persist/idb';
import { createPlanner, workerPort } from './plan/client';
import { startPlanning } from './plan/store';
import { startPwa } from './pwa/register';
import './styles/tokens.css';
import './styles/app.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

// Legacy loads its fonts at startup; start ours now so the first Add words measures the real face.
void ensureFont('fredoka');
void ensureFont(INKSTITCH_CATALOG.defaultFont); // new words start in Caffeine

// The planner worker (Stage 8a): the design is planned there a moment after each change. The
// worker, and GEOS and the fonts with it, loads on the first plan.
startPlanning(
  createPlanner(() =>
    workerPort(new Worker(new URL('./plan/worker.ts', import.meta.url), { type: 'module' })),
  ),
);

let autosave: Autosave | null = null;
if (__E2E__) installE2EHooks(() => autosave?.flush() ?? Promise.resolve());

// The service worker (offline use and the update prompt). Saving goes through autosave's flush.
startPwa({ registerSW, flush: () => autosave?.flush() ?? Promise.resolve() });

void boot({
  openKV,
  restoreDesign,
  startAutosave: (kv) => (autosave = startAutosave(kv)),
  attachStorage: (kv) => autosave?.attach(kv),
  render: () =>
    createRoot(root).render(
      <StrictMode>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
        {/* Outside the boundary: a new version may be the fix for a crash. */}
        <UpdatePrompt />
      </StrictMode>,
    ),
});
