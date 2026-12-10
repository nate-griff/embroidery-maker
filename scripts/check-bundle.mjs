// Bundle guard, run after `npm run build`: every JS chunk except the lazy GEOS one must stay
// within 1 MiB gzipped, and the GEOS chunk must only ever be reached through a dynamic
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
for (const [f, src] of sizes) {
  const gz = gzipSync(src).length;
  const isGeos = f === geosChunk;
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
// those import statically (`from"./x.js"` or `import"./x.js"`, not `import("./x.js")`).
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
  const text = sizes.get(f).toString('utf8');
  for (const m of text.matchAll(/(?:from|import)\s*["']\.\/([^"']+\.js)["']/g)) queue.push(m[1]);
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
