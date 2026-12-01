// Regenerates test/formats/golden/* from the current writers.
//   npm run goldens -w @em/engine -- --yes
// Refuses to run without --yes. Prints which golden files changed, were added or are unchanged,
// with byte-size deltas. Run as plain Node (type stripping); the TS engine sources are loaded
// through Vite's SSR loader, which Vitest already brings in.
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
