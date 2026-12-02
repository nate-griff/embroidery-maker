import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { basePath, pwaOptions } from './pwa.config.ts';

// E2E=1 adds the GEOS smoke page as an extra build input. The production build is unchanged.
const e2e = process.env.E2E
  ? { rollupOptions: { input: { main: 'index.html', geos: 'e2e/geos.html' } } }
  : {};

// review.html (the font review page, Task 10 of stage 5b) is for the dev server only: `npm run dev`
// serves it at /review.html with no config, and it is deliberately not a build input, so the
// production build, the bundle check and the service worker precache never see it.

// BASE_PATH=/embroidery-maker/ for GitHub Pages (.github/workflows/deploy-pages.yml); `/` otherwise,
// which is what Cloudflare Workers serves (wrangler.jsonc, .github/workflows/deploy-workers.yml).
const base = basePath(process.env);
// Marks each build (src/pwa/register.ts BUILD_ID): EM_BUILD_ID, else the commit, else 'dev'.
const buildId = process.env.EM_BUILD_ID || process.env.GITHUB_SHA?.slice(0, 7) || 'dev';

export default defineConfig({
  base,
  plugins: [react(), VitePWA(pwaOptions(base))],
  build: e2e,
  // True only in an E2E=1 build: gates src/e2eHooks.ts so the production bundle drops it.
  define: {
    __E2E__: JSON.stringify(process.env.E2E === '1'),
    'import.meta.env.VITE_BUILD_ID': JSON.stringify(buildId),
  },
  // Workers must be ES modules: the default 'iife' format cannot code-split, so it inlines the
  // dynamic import('geos-wasm') (2.5 MB) into the worker entry and GEOS is no longer lazy.
  worker: { format: 'es' },
});
