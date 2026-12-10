# Embroidery Maker

A friendly, browser-based embroidery design tool: add words, shapes or a picture, then save a file for your embroidery machine.

`legacy/Embroidery-Maker.html` is the original single-file MVP, whose look, wording and behaviour this rebuild keeps. It stays in the repo as the reference while the app is rebuilt. Where the rebuild deliberately differs, `docs/ui-changes-from-legacy.md` says what and why.

## Development

Requires Node 24 and npm.

```sh
npm install
npm run dev        # start the web app
npm test           # vitest in every workspace
npm run typecheck  # tsc -b
npm run lint       # eslint + prettier check
npm run build      # production build of the web app
npm run e2e -w @em/web  # Playwright specs (run in CI; needs `npx playwright install chromium webkit`)
```

Workspaces: `@em/engine` (pure-TypeScript stitch engine, `packages/engine`) and `@em/web` (React PWA, `apps/web`).

## Credits and license

Based on the original single-file Embroidery Maker app (`legacy/Embroidery-Maker.html`), by its original authors. Released under the GNU General Public License v3.0 or later; see `LICENSE`.

The embroidery file formats in `packages/engine/src/formats` are ported from [pyembroidery](https://github.com/EmbroidePy/pyembroidery) 1.5.1, used under the MIT License; its copyright and permission notice is in `LICENSES/pyembroidery-MIT.txt`.

Geometry operations use [geos-wasm](https://github.com/chrispahm/geos-wasm) (a WebAssembly build of [GEOS](https://libgeos.org)), loaded lazily as a separate file. geos-wasm declares LGPL-3.0-or-later and GEOS is LGPL-2.1; the notice and license text are in `LICENSES/geos-wasm-LGPL.txt`.

Legacy fonts are read with [fontkit](https://github.com/foliojs/fontkit) (MIT, with its MIT dependencies; its WOFF2 decoder includes Apache-2.0 code from Google's brotli), and outlines are triangulated with [delaunator](https://github.com/mapbox/delaunator) (ISC), [constrainautor](https://github.com/kninnug/Constrainautor) (ISC) and [robust-predicates](https://github.com/mourner/robust-predicates) (Unlicense), all loaded lazily as separate files. Their notices are in `LICENSES/fontkit-MIT.txt`, `LICENSES/delaunator-ISC.txt`, `LICENSES/constrainautor-ISC.txt` and `LICENSES/robust-predicates-Unlicense.txt`.
