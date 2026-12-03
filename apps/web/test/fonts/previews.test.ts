import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INKSTITCH_CATALOG } from '@em/engine';
import { previewText } from '../../src/fonts/catalog';
import { loadInkstitchFont } from '../../src/fonts/load';
import { previewSvg, previewUrl } from '../../src/fonts/preview';
import { diskFetch } from '../plan/diskFetch';

const DIR = join(process.cwd(), 'public', 'fonts', 'previews');
// The one font whose ABC is a dense flower pattern; kept at full 0.1 mm precision, so it gets its own
// ceiling (reported in the Task 4 review) rather than a coarser picture.
const BIG: Record<string, number> = { decadent_flowers_monogram: 256 };
const update = process.env['UPDATE_PREVIEWS'] === '1';

describe('Sews best preview pictures', () => {
  it('previewUrl points under fonts/previews', () => {
    expect(previewUrl('anton')).toMatch(/\/fonts\/previews\/anton\.svg$/);
  });

  it.each(INKSTITCH_CATALOG.fonts.map((e) => [e.id, e] as const))('%s', async (id, entry) => {
    const font = await loadInkstitchFont(id, diskFetch);
    const svg = previewSvg(font, previewText(entry));
    const file = join(DIR, `${id}.svg`);
    if (update) {
      mkdirSync(DIR, { recursive: true });
      writeFileSync(file, svg);
    }
    expect(existsSync(file), `${file} (UPDATE_PREVIEWS=1 writes it)`).toBe(true);
    const onDisk = readFileSync(file, 'utf8');
    expect(onDisk).toBe(svg);
    expect(Buffer.byteLength(onDisk)).toBeLessThan((BIG[id] ?? 80) * 1024);
    expect(onDisk).toContain('<path');
    const doc = new DOMParser().parseFromString(onDisk, 'image/svg+xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    expect(doc.documentElement.getAttribute('viewBox')).toBeTruthy();
    expect(doc.documentElement.hasAttribute('width')).toBe(false);
  });
});
