import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { restoreDesign, startAutosave } from './persist/autosave';
import { openKV, type KV } from './persist/idb';
import './styles/tokens.css';
import './styles/app.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

async function boot(el: HTMLElement) {
  // A missing or failing IndexedDB must never block the first render.
  const kv: KV | null = await openKV().catch(() => null);
  await restoreDesign(kv);
  startAutosave(kv);
  createRoot(el).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void boot(root);
