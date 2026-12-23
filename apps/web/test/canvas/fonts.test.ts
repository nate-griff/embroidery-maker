import { legacyFont, type LoadedFont } from '@em/engine';
import { describe, expect, it, vi } from 'vitest';
import { ensureFont, ensureFonts, fontCSS, FONTS_STAGE7, inkFont } from '../../src/canvas/fonts';
import { cachedLayout, type TextMeasurer } from '../../src/canvas/textLayout';

const loadMock = vi.hoisted(() => ({ loadInkstitchFont: vi.fn() }));
vi.mock('../../src/fonts/load', () => loadMock);

describe('fontCSS', () => {
  it('uses the catalog weight and family for a legacy font', () => {
    const e = legacyFont('anton')!;
    expect(fontCSS('anton')).toBe(`${e.weight} 100px "EM anton", "Arial Black", Arial, sans-serif`);
  });

  it('keeps the Fredoka string for Fredoka and for an Ink/Stitch id', () => {
    expect(fontCSS('fredoka')).toBe('700 100px "EM fredoka", "Arial Black", Arial, sans-serif');
    expect(fontCSS('caffeine_KOR')).toBe(fontCSS('fredoka'));
  });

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

describe('ensureFont for Ink/Stitch and legacy ids', () => {
  const textObj = (font: string) => ({
    id: 1,
    type: 'text' as const,
    x: 0,
    y: 0,
    rot: 0,
    text: 'A',
    font,
    size: 10,
    color: [0, 0, 0] as [number, number, number],
    arch: 0,
    filled: true,
    outline: false,
    outlineColor: [0, 0, 0] as [number, number, number],
    outlineW: 1,
    shadow: false,
    shadowColor: [0, 0, 0] as [number, number, number],
  });

  it('loads an Ink/Stitch font, makes inkFont defined and bumps the epoch', async () => {
    const fake = { meta: {} } as unknown as LoadedFont;
    loadMock.loadInkstitchFont.mockResolvedValueOnce(fake);
    let widths = 0;
    const m: TextMeasurer = { width: (t) => (widths++, t.length) };
    const o = textObj('caffeine_KOR');
    expect(inkFont('caffeine_KOR')).toBeUndefined();
    cachedLayout(o, m);
    const n = widths;
    await ensureFont('caffeine_KOR');
    expect(loadMock.loadInkstitchFont).toHaveBeenCalledWith('caffeine_KOR');
    expect(inkFont('caffeine_KOR')).toBe(fake);
    cachedLayout(o, m);
    expect(widths).toBeGreaterThan(n);
  });

  it('a failing load resolves, leaves inkFont undefined and ensureFonts says false', async () => {
    loadMock.loadInkstitchFont.mockRejectedValue(new Error('404'));
    await expect(ensureFont('amitaclo')).resolves.toBeUndefined();
    expect(inkFont('amitaclo')).toBeUndefined();
    await expect(ensureFonts(['amitaclo'])).resolves.toBe(false);
    loadMock.loadInkstitchFont.mockReset();
  });

  it('a legacy font registers a FontFace from its catalog file', async () => {
    const made: unknown[][] = [];
    vi.stubGlobal(
      'FontFace',
      class {
        constructor(...a: unknown[]) {
          made.push(a);
        }
        load() {
          return Promise.resolve(this);
        }
      },
    );
    Object.defineProperty(document, 'fonts', { value: { add: () => {} }, configurable: true });
    const e = legacyFont('anton')!;
    await expect(ensureFonts(['anton'])).resolves.toBe(true);
    expect(made[0]![0]).toBe('EM anton');
    expect(String(made[0]![1])).toContain(e.file);
    expect(made[0]![2]).toEqual({ weight: String(e.weight) });
    vi.unstubAllGlobals();
  });

  it('a legacy font that fails to load is taken out of document.fonts and retried cleanly (#72)', async () => {
    let fail = true;
    vi.stubGlobal(
      'FontFace',
      class {
        load() {
          return fail ? Promise.reject(new Error('offline')) : Promise.resolve(this);
        }
      },
    );
    const set = new Set<unknown>();
    Object.defineProperty(document, 'fonts', {
      value: { add: (f: unknown) => set.add(f), delete: (f: unknown) => set.delete(f) },
      configurable: true,
    });
    await expect(ensureFonts(['oswald'])).resolves.toBe(false);
    expect(set.size).toBe(0); // the failed face doesn't stay registered
    fail = false;
    await expect(ensureFonts(['oswald'])).resolves.toBe(true);
    expect(set.size).toBe(1); // the retry adds one face, not a second copy
    vi.unstubAllGlobals();
  });
});
