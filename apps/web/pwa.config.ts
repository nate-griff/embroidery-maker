// Web app manifest and service worker options for vite-plugin-pwa (Stage 10).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { VitePWAOptions } from 'vite-plugin-pwa';
import { strings } from './src/strings.ts';

/** The site path the app is served from: `BASE_PATH` with a leading and a trailing slash
 * (`/embroidery-maker/` on GitHub Pages), or `/`. */
export function basePath(env: Record<string, string | undefined>): string {
  const raw = (env.BASE_PATH ?? '').replace(/^\/+|\/+$/g, '');
  return raw ? `/${raw}/` : '/';
}

const here = dirname(fileURLToPath(import.meta.url));
const tokens = readFileSync(join(here, 'src/styles/tokens.css'), 'utf8');
function token(name: string): string {
  const m = tokens.match(new RegExp(`${name}:\\s*([^;]+);`));
  if (!m) throw new Error(`pwa.config: no ${name} in src/styles/tokens.css`);
  return m[1]!.trim();
}

export function pwaOptions(base: string): Partial<VitePWAOptions> {
  return {
    // A new build waits until the person taps the update prompt (src/pwa/register.ts); it never
    // takes over a page mid-edit.
    registerType: 'prompt',
    injectRegister: false,
    // workbox.globPatterns already precaches every icon; listing them again would add duplicates.
    includeManifestIcons: false,
    manifest: {
      id: base,
      name: strings.top.brand,
      short_name: strings.pwa.shortName,
      start_url: base,
      scope: base,
      display: 'standalone',
      // The top bar is --card, the page behind it --bg.
      theme_color: token('--card'),
      background_color: token('--bg'),
      icons: [
        { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
        { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
        { src: 'maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    workbox: {
      // Everything the build emits, so the app works offline after one visit: the shell, the lazy
      // GEOS chunk (its WebAssembly is inlined in a JS chunk today; .wasm covers a separate file)
      // and the bundled fonts with their licences.
      globPatterns: ['**/*.{js,css,html,svg,png,ico,woff,woff2,ttf,otf,wasm,txt}'],
      // (vite-plugin-pwa adds manifest.webmanifest itself.)
      // The GEOS chunk is about 2.6 MB, over Workbox's 2 MiB default, which would silently drop it.
      maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
      navigateFallback: 'index.html',
      cleanupOutdatedCaches: true,
      skipWaiting: false,
      clientsClaim: true,
    },
  };
}
