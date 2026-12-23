// Builds the lettering font bundle from the installed Ink/Stitch v3.3.0 fonts and verifies every
// shipped variant against Ink/Stitch's own loader (tools/inkstitch/lettering/dump_glyphs.py).
//   npm run build-fonts -w @em/engine -- --yes [--font <id>...]
//   npm run build-fonts -w @em/engine -- --yes --check <id>...
//   npm run build-fonts -w @em/engine -- --yes --catalog
// Refuses to run without --yes. `--check` builds and verifies any installed font (curated or
// not, for instance a candidate) and writes nothing. `--catalog` builds no font and only rewrites
// catalog.json from the committed font files (no Ink/Stitch or Python needed). Local use only: Python, xz and Ink/Stitch never run in CI or
// `npm test`; the outputs are committed and never edited by hand.
//
// Reads /opt/inkstitch/fonts/src/<id> (INKSTITCH_FONTS to override) and runs `python3 -I`
// (PYTHON to override; the setup is the trace oracle's, see AGENTS.md). Writes, only when every
// selected font builds and verifies:
//   apps/web/public/fonts/inkstitch/<id>/{font.json,glyphs.json,LICENSE} for CURATED, and
//   catalog.json (an entry not rebuilt in this run is read back from its committed files; each
//   entry's `hash` is the content hash of its font.json and glyphs.json, scripts/fonts/hash.ts);
//   packages/engine/test/corpus/text-fonts/<id>/... for TEST_FONTS, pruned to their glyphs.
// Then prints a size table. A full run (no --font) also removes folders no longer listed.
//
// Run as plain Node (type stripping); the TS sources are loaded through Vite's SSR loader, as
// scripts/update-goldens.ts does, because src imports are extensionless.
import { execFile } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { createServer } from 'vite';
import type { BuiltFont } from './fonts/buildFont';
import type { GlyphDump, VerifyCounts } from './fonts/verify';
import type {
  Catalog,
  CatalogEntry,
  FontGroup,
  FontMeta,
  GlyphsFile,
} from '../src/lettering/bundle';

const args = process.argv.slice(2);
if (!args.includes('--yes')) {
  console.error('This overwrites the committed font bundle. Re-run with --yes to confirm.');
  process.exit(1);
}
const selected: string[] = [];
const checks: string[] = [];
let catalogOnly = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--check') {
    const id = args[++i];
    if (id === undefined || id.startsWith('--')) {
      console.error('--check needs a font id');
      process.exit(1);
    }
    checks.push(id);
  } else if (args[i] === '--font') {
    const id = args[++i];
    if (id === undefined || id.startsWith('--')) {
      console.error('--font needs a font id');
      process.exit(1);
    }
    selected.push(id);
  } else if (args[i] === '--catalog') {
    catalogOnly = true;
  } else if (args[i] !== '--yes') {
    console.error(`unknown argument ${args[i]}`);
    process.exit(1);
  }
}

const engine = fileURLToPath(new URL('..', import.meta.url));
const repo = join(engine, '../..');
const fontsSrc = process.env.INKSTITCH_FONTS ?? '/opt/inkstitch/fonts/src';
const python = process.env.PYTHON ?? 'python3';
const dumpScript = join(repo, 'tools/inkstitch/lettering/dump_glyphs.py');
const bundleDir = join(repo, 'apps/web/public/fonts/inkstitch');
const testFontsDir = join(engine, 'test/corpus/text-fonts');

if (catalogOnly && (selected.length > 0 || checks.length > 0)) {
  console.error('--catalog builds no font: leave out --font and --check');
  process.exit(1);
}
if (!catalogOnly && !existsSync(fontsSrc)) {
  console.error(
    `Ink/Stitch fonts not found at ${fontsSrc}. Install v3.3.0 (see AGENTS.md) or set INKSTITCH_FONTS.`,
  );
  process.exit(1);
}

const server = await createServer({
  root: engine,
  configFile: false,
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
});

interface Job {
  id: string;
  group?: FontGroup;
  onlyGlyphs?: string;
  outDir: string;
}

interface Done {
  job: Job;
  built: BuiltFont;
  counts: VerifyCounts;
}

const execFileAsync = promisify(execFile);

/** Runs `fn` over `items` with at most `limit` in flight, keeping the order of results. */
async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

const kb = (n: number): string => (n / 1024).toFixed(1);

try {
  const { buildFont } = (await server.ssrLoadModule(
    '/scripts/fonts/buildFont.ts',
  )) as typeof import('./fonts/buildFont');
  const { verifyVariant, verifyFontMeta } = (await server.ssrLoadModule(
    '/scripts/fonts/verify.ts',
  )) as typeof import('./fonts/verify');
  const { CURATED, TEST_FONTS, DEFAULT_FONT_ID } = (await server.ssrLoadModule(
    '/scripts/fonts/curated.ts',
  )) as typeof import('./fonts/curated');
  const { fontContentHash } = (await server.ssrLoadModule(
    '/scripts/fonts/hash.ts',
  )) as typeof import('./fonts/hash');
  const { FONT_BUNDLE_VERSION, PERSONAL_USE_TAG } = (await server.ssrLoadModule(
    '/src/lettering/bundle.ts',
  )) as typeof import('../src/lettering/bundle');
  const { fontColors } = (await server.ssrLoadModule(
    '/src/lettering/fontColors.ts',
  )) as typeof import('../src/lettering/fontColors');

  const all: Job[] = [
    ...CURATED.map((c) => ({ id: c.id, group: c.group, outDir: bundleDir })),
    ...TEST_FONTS.map((t) => ({ id: t.id, onlyGlyphs: t.glyphs, outDir: testFontsDir })),
  ];
  for (const id of selected) {
    if (!all.some((j) => j.id === id))
      throw new Error(`unknown font "${id}" (not in CURATED or TEST_FONTS)`);
  }
  if (checks.length > 0 && selected.length > 0) throw new Error('use either --check or --font');
  const jobs = catalogOnly
    ? []
    : checks.length > 0
      ? checks.map((id) => all.find((j) => j.id === id) ?? { id, outDir: '' })
      : selected.length > 0
        ? all.filter((j) => selected.includes(j.id))
        : all;

  // 1. Build every font (TypeScript only).
  const failures: string[] = [];
  const failed = new Set<string>();
  const builtJobs: { job: Job; built: BuiltFont }[] = [];
  for (const job of jobs) {
    try {
      builtJobs.push({
        job,
        built: buildFont(join(fontsSrc, job.id), job.id, { onlyGlyphs: job.onlyGlyphs }),
      });
    } catch (e) {
      failed.add(job.id);
      failures.push(`${job.id}: build failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 2. Dump every shipped variant with Ink/Stitch's loader, in parallel.
  const tmp = mkdtempSync(join(tmpdir(), 'build-fonts-'));
  const dumpJobs = builtJobs.flatMap(({ job, built }) =>
    (Object.keys(built.glyphs.variants) as ('ltr' | 'rtl')[]).map((variant) => ({ job, variant })),
  );
  const dumps = new Map<string, GlyphDump>();
  try {
    await pool(dumpJobs, Math.max(1, availableParallelism() - 1), async ({ job, variant }) => {
      const out = join(tmp, `${job.id}-${variant}.json`);
      try {
        await execFileAsync(
          python,
          ['-I', dumpScript, '--yes', join(fontsSrc, job.id), variant, out],
          {
            cwd: tmp,
            maxBuffer: 1 << 26,
          },
        );
        dumps.set(`${job.id} ${variant}`, JSON.parse(readFileSync(out, 'utf8')) as GlyphDump);
      } catch (e) {
        failed.add(job.id);
        failures.push(
          `${job.id} ${variant}: dump_glyphs.py failed: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  // 3. Verify.
  const done: Done[] = [];
  for (const { job, built } of builtJobs) {
    const counts: VerifyCounts = { glyphs: 0, elements: 0, points: 0, commands: 0 };
    const keep = (name: string): boolean =>
      job.onlyGlyphs === undefined ||
      name === built.meta.defaultGlyph ||
      [...name].every((c) => job.onlyGlyphs!.includes(c));
    const metaDumps: { dump: GlyphDump; shipped: string[] }[] = [];
    const mismatches: string[] = [];
    for (const [variant, glyphs] of Object.entries(built.glyphs.variants)) {
      const dump = dumps.get(`${job.id} ${variant}`);
      if (!dump) continue; // its dump failure is already listed
      const r = verifyVariant(job.id, variant, glyphs, dump, keep);
      mismatches.push(...r.mismatches);
      for (const k of Object.keys(counts) as (keyof VerifyCounts)[]) counts[k] += r.counts[k];
      metaDumps.push({ dump, shipped: glyphs.map((g) => g.name) });
    }
    mismatches.push(...verifyFontMeta(built.meta, metaDumps));
    if (mismatches.length > 0) {
      failed.add(job.id);
      failures.push(
        `${job.id}: ${mismatches.length} verification mismatches:\n    ` +
          mismatches.slice(0, 20).join('\n    ') +
          (mismatches.length > 20 ? `\n    ... ${mismatches.length - 20} more` : ''),
      );
    }
    done.push({ job, built, counts });
  }

  if (checks.length > 0) {
    for (const { job, built, counts } of done) {
      if (failed.has(job.id)) continue;
      const v = Object.entries(built.glyphs.variants)
        .map(([k, g]) => `${k} ${g.length}`)
        .join(', ');
      console.log(
        `${job.id}: verified (${v} glyphs, ${counts.elements} elements, ${counts.points} points, ${counts.commands} command points)`,
      );
    }
  }
  if (failures.length > 0) {
    console.error(`\nNothing written: ${failures.length} problem(s).\n`);
    for (const f of failures) console.error(`- ${f}`);
    process.exitCode = 1;
  } else if (checks.length > 0) {
    console.log('\n--check: nothing written.');
  } else {
    // 4. Write.
    const files = (job: Job) => join(job.outDir, job.id);
    for (const { job, built } of done) {
      mkdirSync(files(job), { recursive: true });
      writeFileSync(join(files(job), 'font.json'), JSON.stringify(built.meta, null, 2) + '\n');
      writeFileSync(join(files(job), 'glyphs.json'), JSON.stringify(built.glyphs));
      writeFileSync(join(files(job), 'LICENSE'), built.licenseText);
    }
    if (selected.length === 0 && !catalogOnly) {
      const keepDirs = (dir: string, ids: string[]) => {
        for (const d of readdirSync(dir)) {
          if (d !== 'catalog.json' && !ids.includes(d)) rmSync(join(dir, d), { recursive: true });
        }
      };
      keepDirs(
        bundleDir,
        CURATED.map((c) => c.id),
      );
      keepDirs(
        testFontsDir,
        TEST_FONTS.map((t) => t.id),
      );
    }
    const entries: CatalogEntry[] = CURATED.map(({ id, group }) => {
      const dir = join(bundleDir, id);
      const meta = JSON.parse(readFileSync(join(dir, 'font.json'), 'utf8')) as FontMeta;
      const glyphs = JSON.parse(readFileSync(join(dir, 'glyphs.json'), 'utf8')) as GlyphsFile;
      // #68: a font really made in several colours lists them, colour 1 first
      const colors = fontColors(glyphs.variants.ltr);
      return {
        id,
        name: meta.name,
        group,
        license: meta.license,
        commercialUse: meta.commercialUse,
        tag: meta.commercialUse ? null : PERSONAL_USE_TAG,
        sizeMM: meta.sizeMM,
        minScale: meta.minScale,
        maxScale: meta.maxScale,
        letterCase: meta.letterCase,
        reversible: meta.reversible,
        glyphCount: glyphs.variants.ltr.length,
        bytes: statSync(join(dir, 'glyphs.json')).size,
        hash: fontContentHash(dir),
        ...(colors.multicolor ? { colors: colors.colors } : {}),
      };
    });
    const catalog: Catalog = {
      bundleVersion: FONT_BUNDLE_VERSION,
      inkstitchVersion: '3.3.0',
      defaultFont: DEFAULT_FONT_ID,
      fonts: entries,
    };
    const catalogText = JSON.stringify(catalog, null, 2) + '\n';
    writeFileSync(join(bundleDir, 'catalog.json'), catalogText);
    // The engine imports its own copy (design/fontIds.ts); a test keeps the two identical. It is
    // not prettier-ignored, so it is written as Prettier formats it (#68's colour lists).
    const enginePath = join(repo, 'packages/engine/src/lettering/catalog.json');
    const prettier = await import('prettier');
    const options = (await prettier.resolveConfig(enginePath)) ?? {};
    writeFileSync(
      enginePath,
      await prettier.format(catalogText, { ...options, filepath: enginePath }),
    );

    // 5. Size table.
    const rows = done.map(({ job, built, counts }) => {
      const json = JSON.stringify(built.glyphs);
      const ltr = built.glyphs.variants.ltr.length;
      const rtl = built.glyphs.variants.rtl?.length;
      return {
        id: job.id + (job.onlyGlyphs !== undefined ? ' (test)' : ''),
        glyphs: rtl === undefined ? `${ltr}` : `${ltr}+${rtl}`,
        elements: counts.elements,
        kerning: Object.keys(built.meta.kerning).length,
        bytes: Buffer.byteLength(json),
        gzip: gzipSync(json).length,
        points: counts.points,
        commands: counts.commands,
      };
    });
    const header = [
      'font',
      'glyphs',
      'elements',
      'kerning',
      'glyphs.json KiB',
      'gzip KiB',
      'points',
      'cmd pts',
    ];
    console.log(`| ${header.join(' | ')} |`);
    console.log(`|${header.map(() => '---').join('|')}|`);
    for (const r of rows) {
      console.log(
        `| ${r.id} | ${r.glyphs} | ${r.elements} | ${r.kerning} | ${kb(r.bytes)} | ${kb(r.gzip)} | ${r.points} | ${r.commands} |`,
      );
    }
    const curatedRows = rows.filter((r) => !r.id.endsWith('(test)'));
    const sum = (k: 'bytes' | 'gzip' | 'elements' | 'points') =>
      curatedRows.reduce((a, r) => a + r[k], 0);
    console.log(
      `| total (${curatedRows.length} curated) | | ${sum('elements')} | | ${kb(sum('bytes'))} | ${kb(sum('gzip'))} | ${sum('points')} | |`,
    );
    console.log(`\nVerified and wrote ${done.length} font(s).`);
  }
} finally {
  await server.close();
}
