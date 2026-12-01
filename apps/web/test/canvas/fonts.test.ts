import { describe, expect, it, vi } from 'vitest';
import { ensureFont, fontCSS, FONTS_STAGE7 } from '../../src/canvas/fonts';
import { cachedLayout, type TextMeasurer } from '../../src/canvas/textLayout';

describe('fontCSS', () => {
  it('names the Fredoka face', () => {
    expect(fontCSS('fredoka')).toContain(`"${FONTS_STAGE7.fredoka.fam}"`);
  });

  it('unknown ids and prototype keys fall back to Fredoka', () => {
    for (const id of ['nope', 'constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(fontCSS(id)).toBe(fontCSS('fredoka'));
    }
  });
});

describe('ensureFont', () => {
  it('bumps the layout epoch once the font has loaded', async () => {
    let loaded = 0;
    vi.stubGlobal(
      'FontFace',
      class {
        load() {
          loaded++;
          return Promise.resolve(this);
        }
      },
    );
    Object.defineProperty(document, 'fonts', { value: { add: () => {} }, configurable: true });
    let widths = 0;
    const m: TextMeasurer = {
      width: (t) => {
        widths++;
        return t.length;
      },
    };
    const o = {
      id: 1,
      type: 'text' as const,
      x: 0,
      y: 0,
      rot: 0,
      text: 'A',
      font: 'constructor',
      size: 10,
      color: [0, 0, 0] as [number, number, number],
      arch: 0,
      filled: true,
      outline: false,
      outlineColor: [0, 0, 0] as [number, number, number],
      outlineW: 1,
      shadow: false,
      shadowColor: [0, 0, 0] as [number, number, number],
    };
    cachedLayout(o, m);
    const n = widths;
    await ensureFont('constructor'); // a prototype key loads the Fredoka file
    expect(loaded).toBe(1);
    cachedLayout(o, m);
    expect(widths).toBeGreaterThan(n);
    vi.unstubAllGlobals();
  });
});
