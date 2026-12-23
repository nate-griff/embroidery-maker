// Two production builds for pwa.spec.ts, served under the Pages project path, made by the
// pwa-build project (pwa.setup.ts). They differ only in their build ID, so v2 is "a new version"
// of v1. Both are E2E=1 builds, which add the GEOS smoke page (e2e/geos.html), so the specs can
// load GEOS offline.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const app = fileURLToPath(new URL('..', import.meta.url));
// Under node_modules/.cache so git, ESLint and Prettier ignore it.
const out = join(app, '../../node_modules/.cache/em-pwa-e2e');

// Vite's CLI, run with this Node (no npx).
const vite = join(
  dirname(createRequire(import.meta.url).resolve('vite/package.json')),
  'bin/vite.js',
);

export const PWA_BUILDS = { v1: join(out, 'v1'), v2: join(out, 'v2') } as const;

export default function buildPwaFixtures(): void {
  for (const [id, dir] of Object.entries(PWA_BUILDS)) {
    execFileSync(
      process.execPath,
      [vite, 'build', '--outDir', dir, '--emptyOutDir', '--logLevel', 'warn'],
      {
        cwd: app,
        stdio: 'inherit',
        env: { ...process.env, E2E: '1', BASE_PATH: '/embroidery-maker/', EM_BUILD_ID: id },
      },
    );
  }
}
