import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { boot } from './boot';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ensureFont } from './canvas/fonts';
import { restoreDesign, startAutosave } from './persist/autosave';
import { installE2EHooks } from './e2eHooks';
import { openKV } from './persist/idb';
import './styles/tokens.css';
import './styles/app.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

// Legacy loads its fonts at startup; start ours now so the first Add words measures the real face.
void ensureFont('fredoka');

let autosave: { flush(): Promise<void> } | null = null;
if (__E2E__) installE2EHooks(() => autosave?.flush() ?? Promise.resolve());

void boot({
  openKV,
  restoreDesign,
  startAutosave: (kv) => (autosave = startAutosave(kv)),
  render: () =>
    createRoot(root).render(
      <StrictMode>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </StrictMode>,
    ),
});
