// Bundle guard, run after `npm run build`: every JS chunk except the lazy GEOS one (and any chunk
// split off it that only it imports) must stay within 1 MiB gzipped, and the GEOS chunk must only
// ever be reached through a dynamic
// `import(...)`: never from a built html file, a static import, or a `new URL(...)` / `new Worker(...)`
// (which is what Vite emits when it inlines GEOS into a worker entry, as the default
// `worker.format: 'iife'` does).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const LIMIT = 1_048_576;
const dist = fileURLToPath(new URL('../apps/web/dist/', import.meta.url));
const assets = join(dist, 'assets');
const errors = [];

if (!existsSync(assets)) {
  console.error(`check-bundle: ${assets} not found: run \`npm run build\` first`);
  process.exit(1);
}

function htmlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? htmlFiles(join(dir, e.name))
      : e.name.endsWith('.html')
        ? [join(dir, e.name)]
        : [],
  );
}

const files = readdirSync(assets).filter((f) => f.endsWith('.js'));
if (files.length === 0) errors.push('no JS assets found: run `npm run build` first');

// The GEOS chunk is the largest one that contains the module's `GEOSversion` export. (The smoke
// worker also mentions the name, so "contains" alone is not enough.)
const sizes = new Map(files.map((f) => [f, readFileSync(join(assets, f))]));
let geosChunk;
for (const [f, src] of sizes) {
  if (!src.includes('GEOSversion')) continue;
  if (geosChunk === undefined || src.length > sizes.get(geosChunk).length) geosChunk = f;
}
// The file names a chunk imports statically (`from"./x.js"`, `import"../assets/x.js"` or
// `from"/base/assets/x.js"`, not `import("./x.js")`). Every chunk sits in assets/, so a
// specifier's file name finds it (#62).
const STATIC_IMPORT = /(?:from|import)\s*["'](?:\.{1,2}\/|\/)(?:[^"']*\/)?([^/"']+\.js)["']/g;
const staticImports = (f) =>
  [...sizes.get(f).toString('utf8').matchAll(STATIC_IMPORT)]
    .map((m) => m[1])
    .filter((g) => sizes.has(g));
// GEOS may be split (#13): the chunks only the GEOS chunk's static imports reach (none imported
// by any other chunk) are GEOS too, so they are neither held to the app chunk limit nor allowed
// on the page's first load.
const geosChunks = new Set();
if (geosChunk !== undefined) {
  const importers = new Map();
  for (const f of sizes.keys())
    for (const g of staticImports(f)) importers.set(g, [...(importers.get(g) ?? []), f]);
  const queue = [geosChunk];
  while (queue.length > 0) {
    const f = queue.pop();
    if (geosChunks.has(f)) continue;
    geosChunks.add(f);
    for (const g of staticImports(f))
      if ((importers.get(g) ?? []).every((h) => h === f || geosChunks.has(h))) queue.push(g);
  }
}
for (const [f, src] of sizes) {
  const gz = gzipSync(src).length;
  const isGeos = geosChunks.has(f);
  console.log(`${isGeos ? 'GEOS ' : 'app  '} ${f}: ${gz} bytes gzipped`);
  if (!isGeos && gz > LIMIT) errors.push(`${f} is ${gz} bytes gzipped (limit ${LIMIT})`);
}
// The planner worker (Stage 8a) loads GEOS, so every app build has a GEOS chunk. Set REQUIRE_GEOS=1
// (CI does, on the normal build and on the `E2E=1` build) to fail when it is missing, which would
// mean GEOS was inlined somewhere or the worker no longer loads it.
if (geosChunk === undefined) {
  if (process.env.REQUIRE_GEOS) errors.push('GEOS chunk not found (no chunk contains GEOSversion)');
  else console.log('check-bundle: no GEOS chunk in this build');
}

// fontkit, delaunator and constrainautor load lazily (legacy fonts, stage 5b): none of their code may
// sit in an app chunk, which would put it on the first-load path. The markers are property names
// that survive minification (a string for fontkit's `create`, which tree-shaking keeps alone): fontkit's `registerFormat` and "Unknown font format", delaunator's `_hullPrev` and
// constrainautor's `intersectSegments`. (A lazy chunk that holds them is fine; the GEOS chunk
// never does.)
const LAZY_LIBS = [
  ['fontkit', 'registerFormat'],
  ['fontkit', 'Unknown font format'],
  ['delaunator', '_hullPrev'],
  ['constrainautor', 'intersectSegments'],
];
// The main chunks: every chunk a built html file loads (script or modulepreload), and everything
// those import statically (STATIC_IMPORT above).
const mainChunks = new Set();
const queue = [];
for (const html of htmlFiles(dist)) {
  const text = readFileSync(html, 'utf8');
  for (const m of text.matchAll(/(?:src|href)="[^"]*\/assets\/([^"]+\.js)"/g)) queue.push(m[1]);
}
while (queue.length > 0) {
  const f = queue.pop();
  if (mainChunks.has(f) || !sizes.has(f)) continue;
  mainChunks.add(f);
  queue.push(...staticImports(f));
}
// The page's first load, all main chunks together, gets the same 1 MiB gzipped cap as one chunk
// (#13: the per-chunk cap alone lets a split grow without bound).
let mainTotal = 0;
for (const f of mainChunks) mainTotal += gzipSync(sizes.get(f)).length;
console.log(`main chunks (${mainChunks.size}): ${mainTotal} bytes gzipped together`);
if (mainTotal > LIMIT) {
  errors.push(`the page's main chunks are ${mainTotal} bytes gzipped together (limit ${LIMIT})`);
}
for (const f of geosChunks) {
  if (mainChunks.has(f)) errors.push(`the GEOS chunk ${f} is loaded by the page: it must be lazy`);
}

// The e2e hooks (src/e2eHooks.ts, `window.__em`) ship only in an E2E=1 build, which is the one with
// the GEOS smoke page; a production build that carries them fails (#29).
const isE2EBuild = htmlFiles(dist).some((f) => f.endsWith('geos.html'));
if (!isE2EBuild) {
  for (const [f, src] of sizes) {
    if (/\.__em\s*=/.test(src.toString('utf8'))) {
      errors.push(`${f} sets window.__em: the e2e hooks must not ship in a production build`);
    }
  }
}
for (const [lib, marker] of LAZY_LIBS) {
  for (const f of mainChunks) {
    if (sizes.get(f)?.includes(marker)) {
      errors.push(
        `${f} (loaded by the page) contains ${lib} (marker ${marker}): ${lib} must stay lazy`,
      );
    }
  }
}

if (geosChunk !== undefined) {
  // Every file that mentions the GEOS chunk by name must do so inside `import("...<chunk>")`.
  const dynamicRef = new RegExp(
    `import\\(\\s*[\`'"][^\`'"]*${geosChunk.replace(/\./g, '\\.')}[\`'"]\\s*\\)`,
  );
  const referrers = [
    ...files.filter((f) => f !== geosChunk).map((f) => join(assets, f)),
    ...htmlFiles(dist),
  ];
  for (const path of referrers) {
    const text = readFileSync(path, 'utf8');
    if (!text.includes(geosChunk)) continue;
    const rest = text.split(dynamicRef).join('');
    const name = path.slice(dist.length);
    if (rest.includes(geosChunk)) {
      errors.push(
        `${name} references the GEOS chunk ${geosChunk} other than through a dynamic import(): it must be lazy (is a worker bundling it? set worker.format to 'es')`,
      );
    }
  }
}

if (errors.length > 0) {
  for (const e of errors) console.error(`check-bundle: ${e}`);
  process.exit(1);
}
console.log('check-bundle: ok');
