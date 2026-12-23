import { afterEach, describe, expect, it, vi } from 'vitest';
import { blurR, boundaryMask, dilate } from '@em/engine';
import {
  coloringLines,
  coloringSteps,
  designColors,
  pngDataUrl,
  printColoring,
  readPixels,
  writePixels,
} from '../../src/export/coloring';
import { resetEditor, useEditor } from '../../src/state/store';
import { strings } from '../../src/strings';
import { docOf, square, words } from '../plan/fixtures';

type RGB = [number, number, number];

const gate = vi.hoisted(() => ({ release: () => {}, p: Promise.resolve() }));
vi.mock('../../src/canvas/fonts', () => ({ ensureFonts: () => gate.p }));

const RED: [number, number, number] = [200, 30, 40];
const BLUE: [number, number, number] = [50, 100, 200];

function image(w: number, h: number, at: (x: number) => [number, number, number]) {
  const a = new Uint8ClampedArray(4 * w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x);
      a.set([...at(x), 255], i);
    }
  return a;
}

describe('coloringLines', () => {
  it('draws dark lines only within 2 columns of the red/blue edge and leaves the rest white', async () => {
    const out = await coloringLines(
      image(20, 20, (x) => (x < 10 ? RED : BLUE)),
      20,
      20,
      [RED, BLUE],
    );
    let dark = 0;
    for (let y = 0; y < 20; y++)
      for (let x = 0; x < 20; x++) {
        const v = out[4 * (y * 20 + x)] as number;
        expect(out[4 * (y * 20 + x) + 3]).toBe(255);
        if (v < 128) {
          dark++;
          expect(Math.abs(x - 9.5)).toBeLessThanOrEqual(2.5); // the edge sits between columns 9 and 10
        }
        if (Math.abs(x - 10) > 6) expect(v).toBe(255);
      }
    expect(dark).toBeGreaterThan(0);
  });

  it('gives an all-white page for one colour everywhere', async () => {
    const out = await coloringLines(
      image(20, 20, () => RED),
      20,
      20,
      [RED, BLUE],
    );
    for (let i = 0; i < 400; i++) expect(out[4 * i]).toBe(255);
  });
});

/** The page as it was made before #95: blow the picture up first, then quantise every pixel. */
function reference(rgba: Uint8ClampedArray, w: number, h: number, colors: RGB[], k: number) {
  const W = w * k;
  const H = h * k;
  const pal: RGB[] = [...colors, [255, 255, 255]];
  const labels = new Int32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const s = 4 * (Math.floor(y / k) * w + Math.floor(x / k));
      let best = colors.length;
      let bd = Infinity;
      pal.forEach((p, i) => {
        const d =
          ((rgba[s] as number) - p[0]) ** 2 +
          ((rgba[s + 1] as number) - p[1]) ** 2 +
          ((rgba[s + 2] as number) - p[2]) ** 2;
        if (d < bd) {
          bd = d;
          best = i;
        }
      });
      labels[y * W + x] = best;
    }
  const soft = blurR(Float32Array.from(dilate(boundaryMask(labels, W, H), W, H, 1)), W, H, 1);
  const out = new Uint8ClampedArray(4 * W * H);
  for (let i = 0; i < W * H; i++) {
    const v = 255 * (1 - Math.min(1, (soft[i] as number) * 1.8));
    out[4 * i] = out[4 * i + 1] = out[4 * i + 2] = v;
    out[4 * i + 3] = 255;
  }
  return out;
}

describe('coloringLines in chunks (#95)', () => {
  // a big page of random blobs in four colours with anti-aliased greys between them
  const w = 640;
  const h = 480;
  const colors: RGB[] = [RED, BLUE, [20, 160, 60], [240, 200, 40]];
  let seed = 5;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const rgba = new Uint8ClampedArray(4 * w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = colors[(Math.floor(x / 37) + Math.floor(y / 29)) % 4] as RGB;
      const grey = rnd() < 0.05 ? Math.floor(rnd() * 255) : -1;
      rgba.set(grey >= 0 ? [grey, grey, grey, 255] : [...c, 255], 4 * (y * w + x));
    }

  it('pauses within every pass, not just between them', async () => {
    const wait = vi.fn(() => Promise.resolve());
    // sliceMs 0: pause at every stop the steps offer
    await coloringLines(rgba, w, h, colors, 1, wait, 0);
    // 307200 pixels in 65536-pixel slices: 5 per pass, and the blur alone is six passes
    expect(wait.mock.calls.length).toBeGreaterThanOrEqual(5 * 10);
  });

  it('never runs a slice of more than about 65536 pixels between stops', () => {
    // 1024 x 1024: each pass stops at least 16 times
    const W = 1024;
    const big = new Uint8ClampedArray(4 * W * W).fill(255);
    const steps = coloringSteps(big, W, W, colors, 2);
    let stops = 0;
    while (!steps.next().done) stops++;
    // quantise 16, blow up to 2048 x 2048: 64 each for blow-up, mask, dilate x 2, blur x 6, write
    expect(stops).toBeGreaterThanOrEqual(16 + 64 * 11);
  });

  it('writes a tall page in bands, giving the same pixels as one write', async () => {
    const W = 600;
    const H = 1000;
    const img = { width: W, height: H, data: new Uint8ClampedArray(4 * W * H) } as ImageData;
    const putImageData = vi.fn();
    const wait = vi.fn(() => Promise.resolve());
    await writePixels({ putImageData } as never, img, wait);
    const bands = putImageData.mock.calls.map((c) => [c[4], c[6]] as [number, number]);
    expect(bands.length).toBeGreaterThan(1);
    // the bands cover every row once, in order
    let y = 0;
    for (const [y0, n] of bands) {
      expect(y0).toBe(y);
      y += n;
    }
    expect(y).toBe(H);
    expect(wait).toHaveBeenCalledTimes(bands.length - 1);
  });

  for (const k of [1, 2]) {
    it(`makes the same page as blowing it up first and quantising every pixel (k = ${k})`, async () => {
      const got = await coloringLines(rgba, w, h, colors, k, () => Promise.resolve());
      expect(got).toEqual(reference(rgba, w, h, colors, k));
    });
  }
});

describe('readPixels and pngDataUrl (#126)', () => {
  it('reads a tall canvas in bands with pauses, giving the same pixels as one read', async () => {
    const w = 600;
    const h = 1000;
    const all = new Uint8ClampedArray(4 * w * h).map((_, i) => (i * 7) % 251);
    const getImageData = vi.fn((x: number, y: number, ww: number, hh: number) => ({
      data: all.slice(4 * (y * w + x), 4 * ((y + hh) * w)),
    }));
    const wait = vi.fn(() => Promise.resolve());
    const got = await readPixels({ getImageData } as never, w, h, wait);
    expect(got).toEqual(all);
    expect(getImageData.mock.calls.length).toBeGreaterThan(1);
    expect(wait).toHaveBeenCalledTimes(getImageData.mock.calls.length - 1);
  });

  it('reads a small canvas in one go', async () => {
    const getImageData = vi.fn(() => ({ data: new Uint8ClampedArray(16) }));
    await readPixels({ getImageData } as never, 2, 2, () => Promise.resolve());
    expect(getImageData).toHaveBeenCalledTimes(1);
  });

  it('encodes through toBlob, and falls back to toDataURL when there is no blob', async () => {
    const cv = {
      toBlob: (cb: (b: Blob | null) => void) => cb(new Blob(['png'], { type: 'image/png' })),
      toDataURL: () => 'data:fallback',
    } as unknown as HTMLCanvasElement;
    expect(await pngDataUrl(cv)).toMatch(/^data:image\/png;base64,/);
    const none = { toBlob: (cb: (b: null) => void) => cb(null), toDataURL: () => 'data:x' };
    expect(await pngDataUrl(none as unknown as HTMLCanvasElement)).toBe('data:x');
  });
});

describe('designColors', () => {
  it('skips the colour of an unfilled shape but keeps its outline colour', () => {
    const o = {
      ...square(),
      filled: false,
      outline: true,
      color: RED,
      outlineColor: BLUE,
    };
    expect(designColors(docOf([o]))).toEqual([BLUE]);
    expect(designColors(docOf([{ ...o, filled: true }]))).toEqual([RED, BLUE]);
  });
});

describe('designColors for words', () => {
  it('keeps the letter colour of a text with no filled field, as the board draws it', () => {
    const o = { ...words(), color: RED, outline: false, shadow: false };
    delete (o as { filled?: boolean }).filled;
    expect(designColors(docOf([o]))).toEqual([RED]);
    expect(designColors(docOf([{ ...o, filled: false }]))).toEqual([]);
  });
});

describe('printColoring', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetEditor();
  });

  const popup = () => {
    const write = vi.fn();
    const close = vi.fn();
    const open = vi
      .spyOn(window, 'open')
      .mockReturnValue({ document: { write, close: vi.fn() }, close } as unknown as Window);
    return { open, write, close };
  };

  it('opens the window in the tap, before the fonts load (iPhone pop-up blocker, #84)', async () => {
    gate.p = new Promise<void>((r) => (gate.release = r));
    const { open } = popup();
    const ctx = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const done = printColoring(docOf([square()]));
    // synchronous with the call: nothing has been awaited yet
    expect(open).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(ctx).not.toHaveBeenCalled();
    gate.release();
    expect(await done).toBe(false);
    expect(ctx).toHaveBeenCalled();
  });

  it('closes the window and toasts when no canvas can be made', async () => {
    gate.p = Promise.resolve();
    const { write, close } = popup();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(await printColoring(docOf([square()]))).toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
    expect(useEditor.getState().toast?.text).toBe(strings.print.failed);
  });

  it('does no work when the pop-up is blocked', async () => {
    gate.p = Promise.resolve();
    vi.spyOn(window, 'open').mockReturnValue(null);
    const ctx = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
    expect(await printColoring(docOf([square()]))).toBe(false);
    expect(ctx).not.toHaveBeenCalled();
    expect(useEditor.getState().toast?.text).toBe(strings.print.popupBlocked);
  });
});
