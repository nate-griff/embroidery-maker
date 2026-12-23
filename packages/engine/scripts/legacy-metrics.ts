// Measures the stroke widths of the 76 legacy fonts (K§4.2) and writes them into
// packages/engine/src/legacyfonts/catalog.json as `metrics: { thinEm, medEm, thickEm }`.
//   npm run legacy-metrics -w @em/engine
// For each font, glyphs A-Z a-z 0-9 at a 50 mm size go through analyseOutline (K§3.4 steps 1-6) with
// densifyMaxMM 0.25. Every real limb (spurs excluded) contributes its median chord width, weighted
// by its length; thinEm, medEm and thickEm are the weighted p10, p50 and p90 divided by 50, rounded
// to 4 decimals. Known limit (#60): where a hairline joins a thick stroke the skeleton can run one
// limb through the join, so the two widths are measured as one. That is why some fonts differ from
// the research's figures (thickEm of bungee-shade is 0.0146 against 0.084); only thinEm feeds the
// minimum size. A glyph the font lacks, or one analyseOutline throws on, is skipped and counted.
// Every other catalog field is kept. Run as plain Node (type stripping); the TS engine sources are
// loaded through Vite's SSR loader, as in update-goldens.ts. Local use only: the output is committed.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const SIZE_MM = 50;
const DENSIFY_MAX_MM = 0.25;
const GLYPHS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', ...'abcdefghijklmnopqrstuvwxyz', ...'0123456789'];

// Optional arguments: font ids to measure (default all; only those entries are rewritten), and
// --verbose to log each glyph before it is analysed (to find a slow one).
const args = process.argv.slice(2);
const verbose = args.includes('--verbose');
const only = new Set(args.filter((a) => !a.startsWith('--')));

const root = fileURLToPath(new URL('..', import.meta.url));
const publicDir = join(root, '../../apps/web/public');
const catalogPath = join(root, 'src/legacyfonts/catalog.json');

/** Length-weighted percentile: the first value (ascending) where the running weight reaches q × total. */
function weightedPercentile(items: { v: number; w: number }[], q: number): number {
  const sorted = [...items].sort((a, b) => a.v - b.v);
  const total = sorted.reduce((s, x) => s + x.w, 0);
  let acc = 0;
  for (const x of sorted) {
    acc += x.w;
    if (acc >= q * total) return x.v;
  }
  return sorted.at(-1)!.v;
}

function signedArea(r: { x: number; y: number }[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!;
    const b = r[(i + 1) % r.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

/** The ring scaled from em to mm at SIZE_MM, turned so its signed area has the given sign. */
function oriented(r: { x: number; y: number }[], sign: 1 | -1): { x: number; y: number }[] {
  const out = r.map((q) => ({ x: q.x * SIZE_MM, y: q.y * SIZE_MM }));
  return Math.sign(signedArea(out)) === -sign ? out.reverse() : out;
}

const round4 = (v: number) => Math.round(v * 1e4) / 1e4;

const server = await createServer({
  root,
  configFile: false,
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
});

try {
  const geos = (await server.ssrLoadModule(
    '/src/geometry/geos.ts',
  )) as typeof import('../src/geometry/geos');
  const outline = (await server.ssrLoadModule(
    '/src/outline/index.ts',
  )) as typeof import('../src/outline/index');
  const glyphSource = (await server.ssrLoadModule(
    '/src/legacyfonts/glyphSource.ts',
  )) as typeof import('../src/legacyfonts/glyphSource');

  const geom = await geos.loadGeometry();
  await outline.loadOutlineLibs();

  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')) as {
    cats: unknown[];
    fonts: { id: string; file: string; metrics: unknown }[];
  };
  const t0 = performance.now();
  const rows: string[] = [];
  for (const entry of catalog.fonts) {
    if (only.size > 0 && !only.has(entry.id)) continue;
    const tf = performance.now();
    const font = await glyphSource.loadLegacyFont(
      entry.id,
      new Uint8Array(readFileSync(join(publicDir, entry.file))),
    );
    const limbs: { v: number; w: number }[] = [];
    let missing = 0;
    let failed = 0;
    for (const ch of GLYPHS) {
      const run = font.layoutRun(ch, { liga: false });
      const g = run.length === 1 ? run[0]! : undefined;
      if (g === undefined || g.glyphId < 0) {
        missing++;
        continue;
      }
      if (verbose) console.log(`  ${entry.id} '${ch}'`);
      try {
        // Shells counter-clockwise and holes clockwise (signed area), so the nonzero union inside
        // analyseOutline keeps the holes, as render.ts orientedRings does.
        const rings = font
          .glyphPolygons(g.glyphId, geom)
          .flatMap((p) => [oriented(p.shell, 1), ...p.holes.map((h) => oriented(h, -1))]);
        const sk = outline.analyseOutline(rings, geom, { densifyMaxMM: DENSIFY_MAX_MM });
        for (const part of sk.parts) {
          for (const l of part.limbs) {
            if (!l.spur && l.lengthMM > 0) limbs.push({ v: l.medianWidthMM, w: l.lengthMM });
          }
        }
      } catch (e) {
        failed++;
        console.error(`  ${entry.id} '${ch}': ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (limbs.length === 0) throw new Error(`${entry.id}: no limbs measured`);
    const metrics = {
      thinEm: round4(weightedPercentile(limbs, 0.1) / SIZE_MM),
      medEm: round4(weightedPercentile(limbs, 0.5) / SIZE_MM),
      thickEm: round4(weightedPercentile(limbs, 0.9) / SIZE_MM),
    };
    entry.metrics = metrics;
    const secs = ((performance.now() - tf) / 1000).toFixed(1);
    rows.push(
      `${entry.id.padEnd(24)} thin ${metrics.thinEm.toFixed(4)}  med ${metrics.medEm.toFixed(4)}  ` +
        `thick ${metrics.thickEm.toFixed(4)}  limbs ${String(limbs.length).padStart(4)}  ` +
        `missing ${missing}  failed ${failed}  ${secs}s`,
    );
    console.log(rows.at(-1));
  }
  writeFileSync(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`);
  console.log(
    `${rows.length} of ${catalog.fonts.length} fonts measured in ${((performance.now() - t0) / 1000).toFixed(1)} s; wrote ${catalogPath}`,
  );
} finally {
  await server.close();
}
