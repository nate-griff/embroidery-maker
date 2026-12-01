import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { boot } from './boot';
import { restoreDesign, startAutosave } from './persist/autosave';
import { installE2EHooks } from './e2eHooks';
import { openKV } from './persist/idb';
import './styles/tokens.css';
import './styles/app.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

let autosave: { flush(): Promise<void> } | null = null;
if (__E2E__) installE2EHooks(() => autosave?.flush() ?? Promise.resolve());

void boot({
  openKV,
  restoreDesign,
  startAutosave: (kv) => (autosave = startAutosave(kv)),
  render: () =>
    createRoot(root).render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
});
