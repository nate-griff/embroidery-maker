import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const yml = readFileSync(join(process.cwd(), '../../.github/workflows/deploy-pages.yml'), 'utf8');
/** The workflow's top-level `on:` block. */
const onBlock = yml.match(/^on:\n((?:[ \t]+.*\n|\n)*)/m)?.[1] ?? '';

describe('GitHub Pages deploy workflow', () => {
  it('runs only when started by hand (Nathan decides when it goes live)', () => {
    expect(onBlock.trim()).toBe('workflow_dispatch:');
    expect(yml).not.toMatch(/^\s*(push|pull_request|pull_request_target|schedule|release):/m);
  });

  it('builds for the Pages project path and checks the bundle', () => {
    expect(yml).toContain('BASE_PATH: /${{ github.event.repository.name }}/');
    expect(yml).toMatch(/npm run build/);
    expect(yml).toMatch(/npm run check:bundle/);
    expect(yml).toMatch(/npm test/);
  });

  it('uploads the built app and deploys it with the Pages actions', () => {
    expect(yml).toMatch(/uses: actions\/upload-pages-artifact@v\d+/);
    expect(yml).toMatch(/path: apps\/web\/dist/);
    expect(yml).toMatch(/uses: actions\/deploy-pages@v\d+/);
    expect(yml).toMatch(/pages: write/);
    expect(yml).toMatch(/id-token: write/);
  });
});
