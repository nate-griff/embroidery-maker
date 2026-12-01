// Playwright global setup: two production builds for pwa.spec.ts, served under the Pages project
// path. They differ only in their build ID, so v2 is "a new version" of v1. Both are E2E=1 builds,
// which add the GEOS smoke page (e2e/geos.html), so the specs can load GEOS offline.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const app = fileURLToPath(new URL('..', import.meta.url));
// Under node_modules/.cache so git, ESLint and Prettier ignore it.
const out = join(app, '../../node_modules/.cache/em-pwa-e2e');

export const PWA_BUILDS = { v1: join(out, 'v1'), v2: join(out, 'v2') } as const;

export default function buildPwaFixtures(): void {
  for (const [id, dir] of Object.entries(PWA_BUILDS)) {
    execFileSync('npx', ['vite', 'build', '--outDir', dir, '--emptyOutDir', '--logLevel', 'warn'], {
      cwd: app,
      stdio: 'inherit',
      env: { ...process.env, E2E: '1', BASE_PATH: '/embroidery-maker/', EM_BUILD_ID: id },
    });
  }
}
