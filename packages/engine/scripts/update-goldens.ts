// Regenerates test/formats/golden/* from the current writers, then legacy font goldens
// (test/legacyfonts/goldens.json: the golden counts and the fallback ratchet).
//   npm run goldens -w @em/engine -- --yes             formats, and the legacy app's default subset
//   npm run goldens -w @em/engine -- --yes --legacy-full  formats, and the legacy app's full matrix (hours)
//   npm run goldens -w @em/engine -- --yes --skip-legacy  formats only
// Refuses to run without --yes. Prints which golden files changed, were added or are unchanged,
// with byte-size deltas, and every ratchet entry that changed. Run as plain Node (type stripping);
// the TS engine sources are loaded through Vite's SSR loader, which Vitest already brings in.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

if (!process.argv.includes('--yes')) {
  console.error('This overwrites the committed golden files. Re-run with --yes to confirm.');
  process.exit(1);
}

const root = fileURLToPath(new URL('..', import.meta.url));
const server = await createServer({
  root,
  configFile: false,
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
});

try {
  const engine = (await server.ssrLoadModule('/src/index.ts')) as typeof import('../src/index');
  const fixtures = (await server.ssrLoadModule(
    '/test/formats/fixtures.ts',
  )) as typeof import('../test/formats/fixtures');
  const spec = (await server.ssrLoadModule(
    '/test/formats/goldenSpec.ts',
  )) as typeof import('../test/formats/goldenSpec');

  mkdirSync(spec.GOLDEN_DIR, { recursive: true });
  const rows: string[] = [];
  const counts = { changed: 0, added: 0, unchanged: 0 };
  for (const name of spec.GOLDEN_FIXTURES) {
    for (const fmt of spec.GOLDEN_FORMATS) {
      const ext = engine.FORMATS[fmt].ext;
      const file = spec.goldenFile(name, ext);
      const bytes = engine.writeEmbroidery(fmt, fixtures.buildFixture(name));
      const label = `${name}.${ext}`.padEnd(24);
      if (!existsSync(file)) {
        counts.added++;
        rows.push(`  added      ${label} ${bytes.length} bytes`);
      } else {
        const old = readFileSync(file);
        if (Buffer.compare(old, bytes) === 0) {
          counts.unchanged++;
          rows.push(`  unchanged  ${label} ${bytes.length} bytes`);
        } else {
          counts.changed++;
          const delta = bytes.length - old.length;
          rows.push(
            `  changed    ${label} ${old.length} -> ${bytes.length} bytes (${delta >= 0 ? '+' : ''}${delta})`,
          );
        }
      }
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    }
  }
  console.log(rows.join('\n'));
  console.log(`${counts.added} added, ${counts.changed} changed, ${counts.unchanged} unchanged`);
} finally {
  await server.close();
}

if (!process.argv.includes('--skip-legacy'))
  updateLegacyGoldens(process.argv.includes('--legacy-full'));

/**
 * the legacy app's goldens: the corpus suite in write mode (test/legacyfonts/corpus.test.ts), which records the
 * golden counts and, for every font × config it runs, the fallback count. The invariants still
 * have to hold; a failing run writes nothing and exits non-zero.
 */
function updateLegacyGoldens(full: boolean): void {
  const file = fileURLToPath(new URL('../test/legacyfonts/goldens.json', import.meta.url));
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '{}';
  console.log(`legacy goldens: running the ${full ? 'full matrix' : 'default subset'}...`);
  // the full matrix runs in parallel shards (scripts/legacy-corpus.ts merges their goldens)
  const res = full
    ? spawnSync('node', ['scripts/legacy-corpus.ts'], {
        cwd: root,
        stdio: 'inherit',
        env: { ...process.env, LEGACY_GOLDENS: 'write' },
      })
    : spawnSync('npx', ['vitest', 'run', 'test/legacyfonts/corpus.test.ts'], {
        cwd: root,
        stdio: 'inherit',
        env: { ...process.env, LEGACY_GOLDENS: 'write' },
      });
  if (res.status !== 0) {
    writeFileSync(file, before);
    console.error('legacy goldens: the corpus suite failed; goldens.json left unchanged.');
    process.exit(1);
  }
  type Goldens = {
    counts: Record<string, unknown>;
    fallbacks: Record<string, Record<string, number>>;
  };
  const old = JSON.parse(before) as Partial<Goldens>;
  const now = JSON.parse(readFileSync(file, 'utf8')) as Goldens;
  const rows: string[] = [];
  for (const [font, byConfig] of Object.entries(now.fallbacks)) {
    for (const [config, n] of Object.entries(byConfig)) {
      const was = old.fallbacks?.[font]?.[config];
      if (was !== n) rows.push(`  fallbacks  ${font} ${config}: ${was ?? '(new)'} -> ${n}`);
    }
  }
  for (const [font, c] of Object.entries(now.counts)) {
    if (JSON.stringify(old.counts?.[font]) !== JSON.stringify(c)) {
      rows.push(
        `  counts     ${font}: ${JSON.stringify(old.counts?.[font] ?? null)} -> ${JSON.stringify(c)}`,
      );
    }
  }
  console.log(rows.length > 0 ? rows.join('\n') : '  legacy goldens unchanged');
}
