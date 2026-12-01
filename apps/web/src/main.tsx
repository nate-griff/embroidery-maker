import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { boot } from './boot';
import { restoreDesign, startAutosave } from './persist/autosave';
import { openKV } from './persist/idb';
import './styles/tokens.css';
import './styles/app.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

void boot({
  openKV,
  restoreDesign,
  startAutosave,
  render: () =>
    createRoot(root).render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
});
