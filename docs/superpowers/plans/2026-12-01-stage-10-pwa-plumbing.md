# Stage 10 (PWA plumbing) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the web app an installable, offline-capable PWA with a safe update prompt, and add a manual GitHub Pages deploy workflow.

**Architecture:** vite-plugin-pwa (Workbox `generateSW`, `registerType: 'prompt'`) precaches every built file, so the shell, the lazy GEOS chunk and the bundled fonts work offline after one visit. The page registers the service worker itself; when a new worker is waiting, a small zustand store flips `ready` and an `UpdatePrompt` button appears. Tapping it flushes autosave and then activates the new worker and reloads. Nothing swaps silently. The Vite `base` comes from `BASE_PATH` (`/embroidery-maker/` on Pages, `/` otherwise).

**Tech Stack:** vite-plugin-pwa 2.0.0 (Workbox 7), React 19, zustand, Vitest + happy-dom, Playwright (Chromium, WebKit), GitHub Actions `actions/upload-pages-artifact` + `actions/deploy-pages`.

**Spec:** `docs/superpowers/specs/2026-11-30-embroidery-maker-design.md` §2 (hosting, budget), §7 (PWA, Deploy, Launch), §9 (iOS risks); roadmap row 10 and the Stage 10 notes in `docs/superpowers/plans/2026-11-30-embroidery-maker-rebuild.md`.

## Scope (from the coordinator's brief; it overrides the spec where they differ)

- In: manifest and icons, service worker and update prompt, iOS head tags, a Pages deploy workflow triggered **only** by `workflow_dispatch`, unit and e2e tests.
- Out: the parity checklist, the launch sign-off, UI features, engine work, deferred-review fixes. Never edit `packages/engine`.
- Spec differences, decided by the brief: the deploy does not run on push to `main` (spec §7 says it does), and GEOS and the fonts are **precached**, not cached after first use (spec §7), so the app works offline even if GEOS never loaded while online.

## Global Constraints

- Client-side only; "fully offline after the first visit" (spec §2).
- Main bundle ≤ ~1 MB gzipped; `npm run check:bundle` and `E2E=1 npm run build && REQUIRE_GEOS=1 npm run check:bundle` stay green.
- `worker: { format: 'es' }` stays in `apps/web/vite.config.ts`.
- Viewport stays `width=device-width, initial-scale=1` (no `maximum-scale`, no `user-scalable`).
- Every user-facing string lives in `apps/web/src/strings.ts`. Update prompt copy (roadmap): **"A new version is ready. Tap to refresh."**
- Visible changes get a row in `docs/ui-changes-from-legacy.md`.
- No new branding: icons are built only from existing app art (the hoop's dashed edge `#bfae9c` from `canvas/draw.ts`, the app's heart shape from `canvas/shapes.ts`, the tokens `--bg #f6f1ea`, `--card #fff`, `--accent #b5476b`).
- Autosave (IndexedDB `embroidery-maker`/`kv`, localStorage pending copy) is never touched by the service worker.
- Node 24 in CI.

## Review Focus

1. **Update while editing.** A new build lands while someone is mid-design: the old page keeps running until they tap the prompt, and their last edit is saved before the reload. Pinned by the `startPwa` unit tests (flush before `updateSW(true)`, update still happens when flush rejects) and the e2e update test (old build ID still showing while the prompt is up).
2. **A precache that silently misses a file.** A file over Workbox's 2 MiB default (GEOS is ~2.6 MB) is dropped with only a build warning, and offline GEOS then fails. Pinned by the e2e test that compares the precache to every file in the build and loads GEOS offline.
3. **Wrong base path.** On Pages the app lives under `/embroidery-maker/`; a manifest, icon or worker scope at `/` breaks install and offline. Pinned by the manifest unit test (start_url and scope follow the base) and by every e2e PWA test running against a `/embroidery-maker/` build.
4. **iOS home screen.** Safari ignores manifest icons and needs an opaque 180 px apple-touch-icon and its own meta tags. Pinned by the icon and head unit tests; a real iPhone check is manual (see the report).
5. **Crash screen during an update.** If the app throws, the update prompt must still be reachable, since the new build may be the fix. `UpdatePrompt` renders outside the `ErrorBoundary`; pinned in the component test.

---

### Task 1: Icons, manifest and head tags

**Files:**
- Create: `apps/web/scripts/gen-icons.ts` (writes `public/favicon.svg` and renders the PNGs with Playwright's Chromium), `apps/web/public/favicon.svg`, `apps/web/public/pwa-192x192.png`, `apps/web/public/pwa-512x512.png`, `apps/web/public/maskable-512x512.png`, `apps/web/public/apple-touch-icon.png` (180 × 180)
- Create: `apps/web/pwa.config.ts`, exporting `pwaOptions(base: string): Partial<VitePWAOptions>` and `basePath(env): string`
- Modify: `apps/web/vite.config.ts` (add `base` and `VitePWA(pwaOptions(base))`), `apps/web/index.html` (head tags), `apps/web/package.json` (dependency)
- Test: `apps/web/test/pwa/manifest.test.ts`, `apps/web/test/pwa/head.test.ts`

**Interfaces:**
- Produces: `basePath(env: Record<string, string | undefined>): string` (`BASE_PATH` with leading and trailing `/` enforced, default `/`); `pwaOptions(base)` with `registerType: 'prompt'`, `injectRegister: false`, the manifest, and `workbox` (`globPatterns` covering js, css, html, svg, png, woff2, wasm, txt, webmanifest; `maximumFileSizeToCacheInBytes: 8 MiB`; `navigateFallback: 'index.html'`; `cleanupOutdatedCaches: true`; `skipWaiting: false`; `clientsClaim: true`).

Tests (manifest.test.ts):
- `basePath({})` is `/`; `basePath({ BASE_PATH: 'embroidery-maker' })` and `'/embroidery-maker'` both give `/embroidery-maker/`.
- `pwaOptions('/embroidery-maker/').manifest`: `name` `'Embroidery Maker'` (= `strings.top.brand`), `display` `'standalone'`, `start_url` and `scope` `'/embroidery-maker/'`, `theme_color` = `--card`, `background_color` = `--bg` (both read from `src/styles/tokens.css`).
- Icons: 192 and 512 `any`, 512 `maskable`; every icon file exists in `public/` and its PNG size matches `sizes` (pngjs); maskable and apple-touch-icon are fully opaque.
- Workbox: `registerType` `'prompt'`, `skipWaiting` false, globs match `fonts/fredoka.woff2` and a `.wasm` name, the size limit is ≥ 8 MiB.

Tests (head.test.ts, reading `index.html`):
- `link[rel=apple-touch-icon]` → `/apple-touch-icon.png`; `link[rel=icon]` → `/favicon.svg`; `meta[name=theme-color]` = `--card`; `mobile-web-app-capable` and `apple-mobile-web-app-capable` = `yes`; `apple-mobile-web-app-status-bar-style` = `default`; `apple-mobile-web-app-title` = `strings.pwa.shortName` (`'Embroidery'`: iOS cuts home screen labels at about 12 characters). The viewport test (`test/viewport.test.ts`) stays as is.

- [ ] Write both test files; run `npm test -w @em/web -- pwa` and see them fail.
- [ ] Install `vite-plugin-pwa@2.0.0` as a devDependency of `@em/web`; write `gen-icons.ts`, run it, write `pwa.config.ts`, wire `vite.config.ts`, add the head tags.
- [ ] Run the tests (pass), `npm run build` (dist has `manifest.webmanifest`, `sw.js`, icons) and `npm run check:bundle`.
- [ ] Commit `feat(web): web app manifest, icons and iOS head tags`.

### Task 2: Registration and the update prompt

**Files:**
- Create: `apps/web/src/pwa/updateState.ts` (zustand store `useUpdate`: `{ ready: boolean; accept: (() => void) | null }`), `apps/web/src/pwa/register.ts`, `apps/web/src/components/UpdatePrompt.tsx`, `apps/web/src/styles/update.css`
- Modify: `apps/web/src/main.tsx` (call `startPwa`, render `<UpdatePrompt />` beside the `ErrorBoundary`), `apps/web/src/strings.ts` (`update: { ready: 'A new version is ready. Tap to refresh.' }`), `docs/ui-changes-from-legacy.md`
- Test: `apps/web/test/pwa/register.test.ts`, `apps/web/test/components/UpdatePrompt.test.tsx`

**Interfaces:**
- Consumes: `registerSW` from `virtual:pwa-register` (passed in by `main.tsx`, so tests use a fake).
- Produces: `startPwa(deps: { registerSW: RegisterSW; flush: () => Promise<void>; intervalMs?: number }): void`; `BUILD_ID: string` (from `import.meta.env.VITE_BUILD_ID`, else `'dev'`), written to `document.documentElement.dataset.build` by `startPwa`.

Tests (register.test.ts):
- `onNeedRefresh` sets `useUpdate.ready` true; before that, `ready` is false and `accept` null.
- `accept()` awaits `flush()` and then calls `updateSW(true)` exactly once, in that order.
- When `flush()` rejects, `accept()` still calls `updateSW(true)`.
- A second `accept()` while the first is running does not call `updateSW` twice.
- `onRegisteredSW` with a registration starts an hourly (`intervalMs`) `registration.update()`, skipped while `navigator.onLine` is false.
- `startPwa` sets `data-build` on `<html>`.

Tests (UpdatePrompt.test.tsx):
- Renders nothing while `ready` is false.
- With `ready` true, shows a button named `strings.update.ready`; clicking it calls `accept` once.
- Rendered beside a throwing child under `ErrorBoundary` (as `main.tsx` does), the prompt still shows.

- [ ] Write the tests; run them and see them fail.
- [ ] Implement; `vite.config.ts` defines `import.meta.env.VITE_BUILD_ID` from `EM_BUILD_ID`, else the short `GITHUB_SHA`, else `'dev'`.
- [ ] Run `npm test -w @em/web`, `npm run typecheck`, `npm run lint`, `npm run build`, both bundle checks.
- [ ] Add rows for the update prompt and the install icon to `docs/ui-changes-from-legacy.md`.
- [ ] Commit `feat(web): service worker registration and the update prompt`.

### Task 3: PWA end-to-end tests

**Files:**
- Create: `apps/web/e2e/pwaBuild.ts` (global setup: two `E2E=1` builds with `BASE_PATH=/embroidery-maker/`, `EM_BUILD_ID=v1` and `v2`, into `node_modules/.cache/em-pwa-e2e/{v1,v2}`), `apps/web/e2e/pwaServer.ts` (a static server like Pages: base prefix, no SPA fallback, correct MIME types, `setRoot(dir)` to switch builds, `close()`), `apps/web/e2e/pwa.spec.ts`
- Modify: `apps/web/playwright.config.ts` (`globalSetup`)

Each test starts its own server on a free port, so Chromium and WebKit workers never share service worker state.

Tests (pwa.spec.ts, Chromium and WebKit):
- `manifest is valid and linked`: the page's `link[rel=manifest]` resolves; JSON has name, `display: standalone`, `start_url`/`scope` `/embroidery-maker/`, and every icon URL returns 200 with `image/png`.
- `service worker registers and controls the page`: after load, `navigator.serviceWorker.ready` has an active worker whose scope ends `/embroidery-maker/`, and after a reload `navigator.serviceWorker.controller` is set.
- `precache holds every built file`: the Cache Storage URLs include every file in the v1 build except `sw.js` and `workbox-*.js`.
- `offline reload shows the shell and GEOS still loads`: go offline (`context.setOffline(true)`), reload: `#board` and the brand show; open `e2e/geos.html` offline and the smoke result is ok.
- `update shows the prompt and never swaps silently`: switch the server to v2, call `registration.update()`; the prompt (`strings.update.ready`) appears while `<html data-build>` is still `v1`; click it; after reload `data-build` is `v2` and the prompt is gone.

- [ ] Write the spec and helpers; run Chromium locally (scratch config with `executablePath: '/opt/pw-browsers/chromium'`), see the spec fail before Task 2's wiring would make it pass, then pass. WebKit runs in CI.
- [ ] Run the whole local e2e suite on Chromium to show nothing else broke.
- [ ] Commit `test(web): e2e for manifest, service worker, offline and update prompt`.

### Task 4: Pages deploy workflow and docs

**Files:**
- Create: `.github/workflows/deploy-pages.yml`
- Modify: `AGENTS.md` (a short "PWA and deploy" section and the command), `apps/web/test/pwa/deploy.test.ts` (new)

Workflow: `on: workflow_dispatch` only; `permissions: contents: read, pages: write, id-token: write`; `concurrency: pages`; job `build`: checkout, setup-node 24 with npm cache, `npm ci`, `npm test`, `npm run build` with `BASE_PATH: /${{ github.event.repository.name }}/`, `npm run check:bundle`, `actions/configure-pages`, `actions/upload-pages-artifact` from `apps/web/dist`; job `deploy` (needs build, environment `github-pages`) runs `actions/deploy-pages`.

Tests (deploy.test.ts, reading the YAML as text): the only trigger is `workflow_dispatch` (no `push`, `pull_request` or `schedule`), it sets `BASE_PATH`, uploads `apps/web/dist` and uses `actions/deploy-pages`.

- [ ] Write the test, see it fail, write the workflow, see it pass; `npm run lint`.
- [ ] Update AGENTS.md.
- [ ] Commit `ci: manual GitHub Pages deploy workflow`.

## As built (review changes to the tasks above)

- Task 1: icons are precached once through the globs (`includeManifestIcons: false`, no `includeAssets`); the plugin adds `manifest.webmanifest` itself, so the globs leave it out. The precache test runs workbox-build's `getManifest` on dummy files. Config imports carry `.ts` (`allowImportingTsExtensions` in `apps/web/tsconfig.json`) for Vite's native config loader.
- Task 2: `startPwa` watches `controllerchange` itself (workbox-window misses an update on a page loaded without a worker in charge), passes a no-op `onNeedReload` so the plugin never reloads an untapped tab, reloads 5 s after the tap if nothing takes over, waits at most 3 s for the save, treats a Shift-reloaded page with an active worker as controlled, and shows the prompt on `vite:preloadError`. The prompt sits in an always-present live region, 84 px up so the toast stays readable.
- Task 3: page warnings are forwarded to the test log; the update test counts takeovers; the builds run Vite's CLI with `process.execPath`.
- Task 4: the base path comes from `actions/configure-pages` (before the build), permissions are per job (`pages: write` and `id-token: write` only on deploy), and a run started off `main` fails at once instead of passing with nothing deployed.

## Finish

Whole-branch review, rebase onto `origin/main`, push `rebuild/stage-10-pwa`, open the PR, wait for green CI, rebase again if main moved, squash-merge, check CI on main, file leftover minor findings as `deferred-review` issues.
