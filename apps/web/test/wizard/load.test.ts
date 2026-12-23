import { afterEach, describe, expect, it, vi } from 'vitest';
import { blur3, detectBackdrop, rgbToLab } from '@em/engine';
import { backdropLab, computeMask, cutBackground, effectiveMask } from '../../src/wizard/mask';
import { loadPicture, WORK } from '../../src/wizard/load';

interface FakeBitmap {
  width: number;
  height: number;
  /** RGBA at the bitmap's own size. */
  rgba: Uint8ClampedArray;
  close(): void;
}

function bitmap(width: number, height: number, px: (x: number, y: number) => number[]): FakeBitmap {
  const rgba = new Uint8ClampedArray(4 * width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) rgba.set(px(x, y), 4 * (y * width + x));
  return { width, height, rgba, close() {} };
}

/** A 2D context that fills and draws like a real one: nearest-neighbour scaling, alpha over the fill. */
function stubCanvas(bmp: FakeBitmap): void {
  vi.stubGlobal('createImageBitmap', () => Promise.resolve(bmp));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    const buf = new Uint8ClampedArray(4 * this.width * this.height);
    return {
      fillStyle: '',
      fillRect() {
        buf.fill(255);
      },
      drawImage(b: FakeBitmap, _x: number, _y: number, dw: number, dh: number) {
        for (let y = 0; y < dh; y++)
          for (let x = 0; x < dw; x++) {
            const sx = Math.min(b.width - 1, Math.floor((x * b.width) / dw));
            const sy = Math.min(b.height - 1, Math.floor((y * b.height) / dh));
            const a = (b.rgba[4 * (sy * b.width + sx) + 3] as number) / 255;
            for (let c = 0; c < 3; c++) {
              const o = 4 * (y * dw + x) + c;
              buf[o] =
                (b.rgba[4 * (sy * b.width + sx) + c] as number) * a + (buf[o] as number) * (1 - a);
            }
          }
      },
      getImageData: () => ({ data: buf }),
    } as unknown as CanvasRenderingContext2D;
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const png = (name = 'a.png') => new File([new Uint8Array([1])], name, { type: 'image/png' });

describe('loadPicture', () => {
  it('scales the longest side down to WORK', async () => {
    stubCanvas(bitmap(1600, 800, () => [10, 20, 30, 255]));
    const p = await loadPicture(png());
    expect(WORK).toBe(800);
    expect([p.w, p.h]).toEqual([800, 400]);
    expect(p.rgb).toHaveLength(3 * 800 * 400);
    expect([...p.rgb.slice(0, 3)]).toEqual([10, 20, 30]);
  });

  it('does not scale a small picture up', async () => {
    stubCanvas(bitmap(30, 20, () => [0, 0, 0, 255]));
    const p = await loadPicture(png());
    expect([p.w, p.h]).toEqual([30, 20]);
  });

  it('lays a transparent pixel on white', async () => {
    stubCanvas(bitmap(2, 1, (x) => (x === 0 ? [0, 0, 0, 0] : [0, 0, 0, 255])));
    const p = await loadPicture(png());
    expect([...p.rgb]).toEqual([255, 255, 255, 0, 0, 0]);
  });

  it("rejects a file that isn't an image with 'not-image'", async () => {
    const f = new File(['hi'], 'a.txt', { type: 'text/plain' });
    await expect(loadPicture(f)).rejects.toBe('not-image');
  });

  it("rejects a picture that can't be decoded with 'cant-open'", async () => {
    vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('bad')));
    await expect(loadPicture(png('bad.png'))).rejects.toBe('cant-open');
  });
});

describe('computeMask and effectiveMask', () => {
  const W = 40;
  const H = 40;
  /** A red disc on a backdrop. */
  const disc = (bg = 255): Uint8ClampedArray => {
    const rgb = new Uint8ClampedArray(3 * W * H).fill(bg);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++)
        if (Math.hypot(x - 19.5, y - 19.5) < 10) rgb.set([220, 20, 20], 3 * (y * W + x));
    return rgb;
  };
  const base = {
    w: W,
    h: H,
    loop: null,
    whole: false,
    tighten: true,
    bg: null,
    bgMode: 'off' as const,
  };

  it('keeps the whole picture when the whole picture is chosen', () => {
    const m = computeMask({ ...base, rgb: disc(), whole: true });
    expect(m.every((v) => v === 1)).toBe(true);
  });

  it('finds a light backdrop (mode outside) and effectiveMask drops it', () => {
    const rgb = disc();
    const cut = { ...base, rgb, whole: true };
    const bg = cutBackground(cut);
    expect(bg.bg).not.toBeNull();
    expect(bg.bgMode).toBe('outside');
    const src = { ...cut, ...bg, mask: computeMask(cut) };
    const m = effectiveMask(src);
    expect(m[20 * W + 20]).toBe(1);
    expect(m[0]).toBe(0);
    expect(m[W * H - 1]).toBe(0);
    expect(effectiveMask({ ...src, bgMode: 'off' }).every((v) => v === 1)).toBe(true);
    // made once per cut and backdrop, not copied on every call (#110); the cut itself is untouched
    expect(effectiveMask({ ...src })).toBe(m);
    expect(src.mask.every((v) => v === 1)).toBe(true);
    expect(cutBackground({ ...cut })).toEqual(bg);
  });

  it("measures the photo's own backdrop from its mean Lab, any other colour from its own (#91)", () => {
    const rgb = disc();
    const cut = { ...base, rgb, whole: true };
    const bg = cutBackground(cut);
    const found = detectBackdrop(blur3(rgb, W, H, 2), W, H)!;
    expect(backdropLab({ ...cut, ...bg })).toEqual(found.lab);
    expect(backdropLab({ ...cut, bg: [10, 20, 30] })).toEqual(rgbToLab(10, 20, 30));
    expect(backdropLab({ ...cut, bg: null })).toBeNull();
  });

  it('finds a dark backdrop (mode everywhere)', () => {
    const rgb = disc(0);
    expect(cutBackground({ ...base, rgb, whole: true }).bgMode).toBe('everywhere');
  });

  it('has no backdrop when none is plain, or for a loop', () => {
    const rgb = new Uint8ClampedArray(3 * W * H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) rgb.set([x * 6, y * 6, (x + y) * 3], 3 * (y * W + x));
    expect(cutBackground({ ...base, rgb, whole: true })).toEqual({ bg: null, bgMode: 'off' });
    const loop: [number, number][] = [
      [5, 5],
      [35, 5],
      [35, 35],
    ];
    expect(cutBackground({ ...base, rgb: disc(), loop })).toEqual({ bg: null, bgMode: 'off' });
  });

  it('keeps what is inside a loop', () => {
    const loop: [number, number][] = [
      [5, 5],
      [35, 5],
      [35, 35],
      [5, 35],
    ];
    const m = computeMask({ ...base, rgb: disc(), loop, tighten: false });
    expect(m[20 * W + 20]).toBe(1);
    expect(m[6 * W + 6]).toBe(1);
    expect(m[2 * W + 2]).toBe(0);
  });

  it('keeps nothing when nothing is chosen', () => {
    expect(computeMask({ ...base, rgb: disc() }).every((v) => v === 0)).toBe(true);
  });
});
