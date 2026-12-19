import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGACY_FONTS } from '@em/engine';

const fonts = vi.hoisted(() => ({ ok: [] as boolean[], calls: 0 }));
vi.mock('../../src/canvas/fonts', async (orig) => ({
  ...(await orig<typeof import('../../src/canvas/fonts')>()),
  ensureFonts: async () => {
    fonts.calls++;
    return fonts.ok.shift() ?? true;
  },
}));

// A canvas whose letters are all blank: the table comes out empty, which is enough to count builds.
const blank = () =>
  ({
    clearRect() {},
    fillText() {},
    getImageData: (_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(4 * w * h),
    }),
  }) as unknown as CanvasRenderingContext2D;

let glyphs: typeof import('../../src/wizard/glyphs');
beforeEach(async () => {
  vi.resetModules();
  fonts.ok = [];
  fonts.calls = 0;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(blank as never);
  glyphs = await import('../../src/wizard/glyphs');
});
afterEach(() => vi.restoreAllMocks());

describe('buildGlyphDB (#87)', () => {
  it('keeps the table for the session once every font loaded', async () => {
    await glyphs.buildGlyphDB(() => {});
    expect(glyphs.glyphsBuilt()).toBe(true);
    await glyphs.buildGlyphDB(() => {});
    expect(fonts.calls).toBe(1);
  });

  it('builds again next time when a font failed to load', async () => {
    fonts.ok = [false];
    await glyphs.buildGlyphDB(() => {});
    expect(glyphs.glyphsBuilt()).toBe(false);
    await glyphs.buildGlyphDB(() => {});
    expect(fonts.calls).toBe(2);
    expect(glyphs.glyphsBuilt()).toBe(true);
  });

  it('a second caller during the build waits for the same build and hears its progress', async () => {
    const a: number[] = [];
    const b: number[] = [];
    const first = glyphs.buildGlyphDB((d) => a.push(d));
    const second = glyphs.buildGlyphDB((d) => b.push(d));
    expect(await second).toBe(await first);
    expect(fonts.calls).toBe(1);
    expect(b.at(-1)).toBe(LEGACY_FONTS.length);
    expect(b.length).toBeGreaterThan(1);
  });
});
