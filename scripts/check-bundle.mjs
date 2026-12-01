// Bundle guard, run after `npm run build`: every JS chunk except the lazy GEOS one must stay
// within 1 MiB gzipped, and the GEOS chunk must not be loaded eagerly from index.html.
import { readdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const LIMIT = 1_048_576;
const dist = fileURLToPath(new URL('../apps/web/dist/', import.meta.url));
const assets = join(dist, 'assets');
const errors = [];

const files = readdirSync(assets).filter((f) => f.endsWith('.js'));
if (files.length === 0) errors.push('no JS assets found: run `npm run build` first');

let geosChunk;
for (const f of files) {
  const src = readFileSync(join(assets, f));
  const gz = gzipSync(src).length;
  const isGeos = src.includes('GEOSversion');
  if (isGeos) geosChunk = f;
  console.log(`${isGeos ? 'GEOS ' : 'app  '} ${f}: ${gz} bytes gzipped`);
  if (!isGeos && gz > LIMIT) errors.push(`${f} is ${gz} bytes gzipped (limit ${LIMIT})`);
}
// The app does not import the geometry loader yet (Stage 7 wires it in), so no GEOS chunk is fine.
// Set REQUIRE_GEOS=1 (as the E2E build check does) to insist it exists.
if (geosChunk === undefined) {
  if (process.env.REQUIRE_GEOS) errors.push('GEOS chunk not found (no chunk contains GEOSversion)');
  else console.log('check-bundle: no GEOS chunk in this build (app does not use it yet)');
}

const html = readFileSync(join(dist, 'index.html'), 'utf8');
if (geosChunk !== undefined && html.includes(geosChunk)) {
  errors.push(`index.html references the GEOS chunk ${geosChunk} directly: it must be lazy`);
}

if (errors.length > 0) {
  for (const e of errors) console.error(`check-bundle: ${e}`);
  process.exit(1);
}
console.log('check-bundle: ok');
