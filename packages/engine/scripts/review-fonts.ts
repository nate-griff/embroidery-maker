// Writes the review pictures and stats of legacy fonts (Stage 5b, Task 10):
//   npm run review:fonts -w @em/engine -- [--fonts a,b] [--text "Hen 123"] [--size mm] [--fabric woven] [--out dir]
// For each font, <out>/<font>.svg holds the outline, the skeleton and the stitches side by side, and
// <out>/stats.csv has one row per glyph (columns font, cat, glyph, parts, satin, fill, run,
// fallbacks, iou_min, stitches, ms, min_size_woven). Defaults: every font, text "Hen 123", the
// font's own woven minimum size (rounded up to 0.1 mm), fabric woven, out = <repo>/tmp/review-fonts
// (gitignored). A font at a large minimum size can take minutes. Run as plain Node (type
// stripping); the TS engine sources are loaded through Vite's SSR loader, as in legacy-metrics.ts.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

function fail(msg: string): never {
  console.error(`review-fonts: ${msg}`);
  process.exit(1);
}

const argv = process.argv.slice(2);
const flags = new Map<string, string>();
for (let i = 0; i < argv.length; i += 2) {
  const k = argv[i]!;
  const v = argv[i + 1];
  if (!k.startsWith('--') || v === undefined) fail(`bad arguments near "${k}"`);
  flags.set(k.slice(2), v);
}
for (const k of flags.keys()) {
  if (!['fonts', 'text', 'size', 'fabric', 'out'].includes(k)) fail(`unknown option --${k}`);
}

const root = fileURLToPath(new URL('..', import.meta.url));
const publicDir = join(root, '../../apps/web/public');
const outDir = resolve(flags.get('out') ?? join(root, '../../tmp/review-fonts'));
const text = flags.get('text') ?? 'Hen 123';
const sizeFlag = flags.get('size');
const fixedSize = sizeFlag === undefined ? undefined : Number(sizeFlag);
if (fixedSize !== undefined && !(fixedSize > 0)) fail(`--size must be a positive number`);
const fabricId = flags.get('fabric') ?? 'woven';

const server = await createServer({
  root,
  configFile: false,
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
});

try {
  const load = <T>(p: string) => server.ssrLoadModule(p) as Promise<T>;
  const geos = await load<typeof import('../src/geometry/geos')>('/src/geometry/geos.ts');
  const outline = await load<typeof import('../src/outline/index')>('/src/outline/index.ts');
  const glyphSource = await load<typeof import('../src/legacyfonts/glyphSource')>(
    '/src/legacyfonts/glyphSource.ts',
  );
  const catalog = await load<typeof import('../src/legacyfonts/catalog')>(
    '/src/legacyfonts/catalog.ts',
  );
  const minSize = await load<typeof import('../src/legacyfonts/minSize')>(
    '/src/legacyfonts/minSize.ts',
  );
  const review = await load<typeof import('../src/legacyfonts/review')>(
    '/src/legacyfonts/review.ts',
  );
  const fabrics = await load<typeof import('../src/design/fabrics')>('/src/design/fabrics.ts');

  const fabric = (fabrics.FABRICS as Record<string, (typeof fabrics.FABRICS)['woven']>)[fabricId];
  if (fabric === undefined) fail(`unknown fabric "${fabricId}"`);
  const wanted = flags.get('fonts')?.split(',').filter(Boolean);
  const entries =
    wanted === undefined
      ? [...catalog.LEGACY_FONTS]
      : wanted.map((id) => catalog.legacyFont(id) ?? fail(`unknown font "${id}"`));

  const geom = await geos.loadGeometry();
  await outline.loadOutlineLibs();
  mkdirSync(outDir, { recursive: true });
  const rows: string[] = [review.CSV_HEADER];
  const clock = () => performance.now();
  for (const entry of entries) {
    const t0 = performance.now();
    const font = await glyphSource.loadLegacyFont(
      entry.id,
      new Uint8Array(readFileSync(join(publicDir, entry.file))),
    );
    const minWoven = minSize.legacyMinSizeMM(entry.id, fabrics.FABRICS.woven);
    const own = minSize.legacyMinSizeMM(entry.id, fabric);
    const sizeMM = fixedSize ?? (own === null ? 30 : Math.ceil(own * 10) / 10);
    const opts = { sizeMM, fabric };
    // glyph stats first: they time the stitching, which the word's render then finds cached
    const glyphs = review.reviewGlyphs(font, text, opts, geom, clock);
    const view = review.reviewWord(font, text, opts, geom, clock);
    writeFileSync(join(outDir, `${entry.id}.svg`), review.reviewSvg(view));
    for (const g of glyphs) rows.push(review.csvRow(entry.id, entry.cat, g, minWoven));
    console.log(
      `${entry.id.padEnd(24)} ${sizeMM} mm  ${((performance.now() - t0) / 1000).toFixed(1)} s`,
    );
  }
  writeFileSync(join(outDir, 'stats.csv'), `${rows.join('\n')}\n`);
  console.log(`wrote ${entries.length} SVGs and stats.csv to ${outDir}`);
} finally {
  await server.close();
}
