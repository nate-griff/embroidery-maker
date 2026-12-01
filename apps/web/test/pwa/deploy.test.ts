import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const yml = readFileSync(
  join(process.cwd(), '../../.github/workflows/deploy-pages.yml'),
  'utf8',
).replace(/\r\n/g, '\n');
/** The workflow's top-level `on:` block. */
const onBlock = yml.match(/^on:\n((?:[ \t]+.*\n|\n)*)/m)?.[1] ?? '';
/** A job's block, from its `<name>:` line to the next job or the end. */
const job = (name: string) =>
  yml.match(new RegExp(`^  ${name}:\\n((?:    .*\\n|\\n)*)`, 'm'))?.[1] ?? '';

describe('GitHub Pages deploy workflow', () => {
  it('runs only when started by hand (Nathan decides when it goes live)', () => {
    expect(onBlock.trim()).toBe('workflow_dispatch:');
    expect(yml).not.toMatch(/^\s*(push|pull_request|pull_request_target|schedule|release):/m);
  });

  it('builds on Node 24 for the Pages path, after the tests, and checks the bundle', () => {
    const build = job('build');
    expect(build).toMatch(/node-version: 24/);
    expect(build).toMatch(/run: npm test/);
    expect(build).toMatch(
      /run: npm run build\n\s+env:\n\s+BASE_PATH: \$\{\{ steps\.pages\.outputs\.base_path \}\}\//,
    );
    expect(build.indexOf('id: pages')).toBeLessThan(build.indexOf('npm run build'));
    expect(build).toMatch(/run: npm run check:bundle/);
    expect(build).not.toMatch(/pages: write|id-token: write/);
  });

  it('uploads the built app and deploys it from main with the Pages actions', () => {
    expect(job('build')).toMatch(
      /uses: actions\/upload-pages-artifact@v\d+\n\s+with:\n\s+path: apps\/web\/dist/,
    );
    const deploy = job('deploy');
    expect(deploy).toMatch(/uses: actions\/deploy-pages@v\d+/);
    expect(deploy).toMatch(/pages: write/);
    expect(deploy).toMatch(/id-token: write/);
    expect(deploy).toMatch(/name: github-pages/);
    expect(deploy).toMatch(/if: github\.ref == 'refs\/heads\/main'/);
    // Started from another branch, the run fails instead of passing with nothing deployed.
    expect(job('build')).toMatch(
      /if: github\.ref != 'refs\/heads\/main'\n\s+run: \|\n.*\n\s+exit 1/,
    );
    expect(yml).toMatch(/concurrency:\n\s+group: pages\n\s+cancel-in-progress: false/);
  });
});
