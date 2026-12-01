# Embroidery Maker

A friendly, browser-based embroidery design tool: add words, shapes or a picture, then save a file for your embroidery machine.

`legacy/Embroidery-Maker.html` is the original single-file MVP, kept as the reference for look and behavior while the app is rebuilt.

## Development

Requires Node 24 and npm.

```sh
npm install
npm run dev        # start the web app
npm test           # vitest in every workspace
npm run typecheck  # tsc -b
npm run lint       # eslint + prettier check
npm run build      # production build of the web app
```

Workspaces: `@em/engine` (pure-TypeScript stitch engine, `packages/engine`) and `@em/web` (React PWA, `apps/web`).

## Credits and license

Original app by Ken. Released under the GNU General Public License v3.0 or later; see `LICENSE`.

The embroidery file formats in `packages/engine/src/formats` are ported from [pyembroidery](https://github.com/EmbroidePy/pyembroidery) 1.5.1, used under the MIT License; its copyright and permission notice is in `LICENSES/pyembroidery-MIT.txt`.

Geometry operations use [geos-wasm](https://github.com/chrispahm/geos-wasm) (a WebAssembly build of [GEOS](https://libgeos.org)), loaded lazily as a separate file. geos-wasm declares LGPL-3.0-or-later and GEOS is LGPL-2.1; the notice and license text are in `LICENSES/geos-wasm-LGPL.txt`.
