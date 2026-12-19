// Web app manifest and service worker options for vite-plugin-pwa (Stage 10).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { VitePWAOptions } from 'vite-plugin-pwa';
import { FONT_BUNDLE_VERSION } from '../../packages/engine/src/lettering/bundle.ts';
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

/** The lettering font bundle (public/fonts/inkstitch/, about 30 MiB for 39 fonts), under the site root. */
const LETTERING_DIR = 'fonts/inkstitch/';
/** The only lettering files precached: the catalog and the default font, so text works offline after
 * one visit. Every other font is fetched on first use and kept by the runtime cache below. */
export const PRECACHED_LETTERING = [
  `${LETTERING_DIR}catalog.json`,
  `${LETTERING_DIR}caffeine_KOR/font.json`,
  `${LETTERING_DIR}caffeine_KOR/glyphs.json`,
  `${LETTERING_DIR}caffeine_KOR/LICENSE`,
];
/** The runtime cache for the other fonts, CacheFirst by URL. The app fetches each font at
 * `?v=<content hash>` from catalog.json (src/fonts/load.ts, #49), so a rebuilt font, even a
 * data-only fix, gets a new URL and is fetched anew; the old entry ages out under `maxEntries`.
 * A new FONT_BUNDLE_VERSION (packages/engine/src/lettering/bundle.ts, a format change) starts an
 * empty cache. (The superseded cache is not deleted automatically: it lingers until the browser
 * evicts it. Fonts change rarely, so that is accepted.) */
export const LETTERING_CACHE = `em-lettering-fonts-v${FONT_BUNDLE_VERSION}`;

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
      globPatterns: [
        '**/*.{js,css,html,svg,png,ico,woff,woff2,ttf,otf,wasm,txt}',
        // The lettering bundle is mostly not precached (design: "Download budget"): only the
        // catalog and the default font, listed as exact paths so they get revision hashes.
        ...PRECACHED_LETTERING,
      ],
      // The font review page (review.html, src/review) is a dev tool: never precached. It is not a
      // build input either (vite.config.ts), so this only guards a build that adds it.
      globIgnores: ['**/review.html', '**/review/**'],
      // (vite-plugin-pwa adds manifest.webmanifest itself.)
      // The GEOS chunk is about 2.6 MB, over Workbox's 2 MiB default, which would silently drop it.
      maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
      // The rest of the lettering fonts: cached on first fetch, then served offline.
      runtimeCaching: [
        {
          // A RegExp, not a function: generateSW serializes the pattern into sw.js, where a
          // function's closure variables (base, LETTERING_DIR) would not exist. Workbox tests it
          // against the full URL, anchored at the start.
          urlPattern: new RegExp(
            `^https?://[^/]+${`${base}${LETTERING_DIR}`.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}`,
          ),
          handler: 'CacheFirst',
          options: {
            cacheName: LETTERING_CACHE,
            // 39 fonts x 3 files plus the catalog is about 120; leave room for growth.
            expiration: { maxEntries: 400, purgeOnQuotaError: true },
          },
        },
      ],
      // The font fetches carry `?v=<hash>` (#49); the precached default font is found without it
      // (its precache revision busts it). Workbox's own defaults first.
      ignoreURLParametersMatching: [/^utm_/, /^fbclid$/, /^v$/],
      navigateFallback: 'index.html',
      cleanupOutdatedCaches: true,
      skipWaiting: false,
      clientsClaim: true,
    },
  };
}
