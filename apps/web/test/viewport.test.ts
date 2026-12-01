import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8');
const viewport = html.match(/<meta\s+name="viewport"\s+content="([^"]*)"/)?.[1];

describe('viewport', () => {
  it('fits the device width', () => {
    expect(viewport).toBe('width=device-width, initial-scale=1');
  });

  it('lets people pinch-zoom the page (deliberate change from legacy)', () => {
    expect(viewport).not.toMatch(/maximum-scale|user-scalable/);
  });
});
