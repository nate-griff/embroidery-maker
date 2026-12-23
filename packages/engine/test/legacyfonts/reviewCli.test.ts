// The review CLI (Stage 5b, Task 10): `node scripts/review-fonts.ts` writes one SVG per font and a
// stats.csv with one row per glyph per font.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../../scripts/review-fonts.ts', import.meta.url));
const out = mkdtempSync(join(tmpdir(), 'review-fonts-'));
afterAll(() => rmSync(out, { recursive: true, force: true }));

const HEADER = 'font,cat,glyph,parts,satin,fill,run,fallbacks,iou_min,stitches,ms,min_size_woven';

describe('review:fonts CLI', () => {
  it('writes an SVG per font and a CSV row per glyph per font', () => {
    const r = spawnSync(
      process.execPath,
      [script, '--fonts', 'fredoka,anton', '--text', 'Hen', '--size', '20', '--out', out],
      { encoding: 'utf8', timeout: 240_000 },
    );
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(readdirSync(out).sort()).toEqual(['anton.svg', 'fredoka.svg', 'stats.csv']);
    for (const id of ['fredoka', 'anton']) {
      const svg = readFileSync(join(out, `${id}.svg`), 'utf8');
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg).toContain('data-pane="outline"');
      expect(svg).toContain('data-pane="skeleton"');
      expect(svg).toContain('>skeleton (planned pieces)</text>');
      expect(svg).toContain('data-pane="stitches"');
    }
    const lines = readFileSync(join(out, 'stats.csv'), 'utf8').trimEnd().split('\n');
    expect(lines[0]).toBe(HEADER);
    expect(lines).toHaveLength(1 + 2 * 3);
    const rows = lines.slice(1).map((l) => l.split(','));
    expect(rows.map((c) => `${c[0]}:${c[2]}`)).toEqual([
      'fredoka:H',
      'fredoka:e',
      'fredoka:n',
      'anton:H',
      'anton:e',
      'anton:n',
    ]);
    for (const c of rows) {
      expect(c).toHaveLength(12);
      expect(Number(c[9])).toBeGreaterThan(0); // stitches
      expect(Number(c[11])).toBeGreaterThan(0); // min_size_woven
    }
  }, 300_000);

  it('rejects an unknown font id', () => {
    const r = spawnSync(process.execPath, [script, '--fonts', 'nope', '--out', out], {
      encoding: 'utf8',
    });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('unknown font');
  });
});
