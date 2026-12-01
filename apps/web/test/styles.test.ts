import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = (f: string) => readFileSync(join(process.cwd(), 'src/styles', f), 'utf8');

describe('styles', () => {
  it('tokens.css keeps the legacy variables', () => {
    const t = css('tokens.css');
    for (const d of [
      '--bg: #f6f1ea;',
      '--card: #fff;',
      '--ink: #2b2522;',
      '--soft: #6b615b;',
      '--accent: #b5476b;',
      '--accent-dark: #8f3354;',
      '--accent-soft: #fbeef2;',
      '--line: #e6ddd3;',
      '--warn-bg: #fff4dc;',
      '--warn-ink: #7a4b00;',
      '--danger: #b3261e;',
    ]) {
      expect(t).toContain(d);
    }
  });

  it('app.css keeps both legacy breakpoints', () => {
    const a = css('app.css');
    expect(a).toContain('@media (max-width: 980px)');
    expect(a).toContain('@media (max-width: 680px)');
  });

  it('the board stops touch drags from scrolling the page', () => {
    const a = css('app.css');
    const rule = /#board\s*\{([^}]*)\}/.exec(a)?.[1] ?? '';
    expect(rule).toContain('touch-action: none');
    expect(rule).toContain('position: absolute');
    expect(rule).toContain('inset: 0');
  });
});
