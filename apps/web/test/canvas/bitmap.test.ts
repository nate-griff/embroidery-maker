import { afterEach, describe, expect, it, vi } from 'vitest';
import { bitmapPixel, decoded, drawBitmap, labelCanvas, usedColors } from '../../src/canvas/bitmap';
import { hit } from '../../src/canvas/geometry';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import { bitmapObj } from './bitmapObj';
import { recordingContext } from './recordingContext';

const measure: TextMeasurer = { width: (t) => t.length * 50 };

/** Stand in for the browser's canvas: record each canvas made and the pixels put into it. */
function stubCanvas() {
  const made: { w: number; h: number; data: Uint8ClampedArray | null }[] = [];
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    const c = {
      width: 0,
      height: 0,
      tag,
      getContext: () => ({
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: (img: { data: Uint8ClampedArray }) => {
          rec.data = img.data;
        },
      }),
    };
    const rec = { w: 0, h: 0, data: null as Uint8ClampedArray | null };
    Object.defineProperties(rec, {
      w: { get: () => c.width },
      h: { get: () => c.height },
    });
    made.push(rec);
    return Object.assign(c, { rec });
  }) as unknown as typeof document.createElement);
  return made;
}

afterEach(() => vi.restoreAllMocks());

// 2 x 2: top-left red (0), top-right blue (1), bottom-left empty, bottom-right blue
const quad = () => bitmapObj(2, 2, [0, 1, -1, 1], { mmW: 2 });

describe('decoded', () => {
  it('gives the label of every pixel as an Int32Array, -1 for empty, cached by the labels array', () => {
    const o = quad();
    const d = decoded(o);
    expect(d).toBeInstanceOf(Int32Array);
    expect([...d]).toEqual([0, 1, -1, 1]);
    expect(decoded({ ...o })).toBe(d);
  });

  it('usedColors lists the palette indexes in use, ascending', () => {
    expect(usedColors(bitmapObj(2, 2, [1, 1, -1, 1]))).toEqual([1]);
    expect(usedColors(quad())).toEqual([0, 1]);
  });
});

describe('labelCanvas', () => {
  it('makes one RGBA pixel per label, empty ones transparent', () => {
    const made = stubCanvas();
    labelCanvas(quad());
    expect(made).toHaveLength(1);
    expect([made[0]!.w, made[0]!.h]).toEqual([2, 2]);
    expect([...made[0]!.data!]).toEqual([
      200, 30, 40, 255, 10, 20, 30, 255, 0, 0, 0, 0, 10, 20, 30, 255,
    ]);
  });

  it('is built once per labels array and palette', () => {
    const made = stubCanvas();
    const o = quad();
    expect(labelCanvas(o)).toBe(labelCanvas({ ...o }));
    expect(made).toHaveLength(1);
    labelCanvas({ ...o, palette: [[1, 2, 3], o.palette[1]!] });
    expect(made).toHaveLength(2);
  });

  it('draws knocked-out pixels transparent and does not cache them', () => {
    const made = stubCanvas();
    const o = quad();
    labelCanvas(o, Uint8Array.from([1, 0, 0, 0]));
    expect([...made[0]!.data!.slice(0, 4)]).toEqual([0, 0, 0, 0]);
    expect([...made[0]!.data!.slice(4, 8)]).toEqual([10, 20, 30, 255]);
    labelCanvas(o);
    expect(made).toHaveLength(2);
    expect([...made[1]!.data!.slice(0, 4)]).toEqual([200, 30, 40, 255]);
    labelCanvas(o);
    expect(made).toHaveLength(2); // the plain one is cached, the knocked one never was
  });
});

describe('drawBitmap', () => {
  it('draws the label canvas mmW x mmH, centred, smoothed', () => {
    stubCanvas();
    const r = recordingContext(measure);
    drawBitmap(r.ctx, bitmapObj(10, 5, new Array(50).fill(0), { mmW: 30 }));
    const d = r.of('drawImage');
    expect(d).toHaveLength(1);
    expect(d[0]!.args.slice(1)).toEqual([-15, -7.5, 30, 15]);
    expect((r.ctx as unknown as Record<string, unknown>).imageSmoothingEnabled).toBe(true);
  });

  it('builds the label canvas once for two draws', () => {
    const made = stubCanvas();
    const o = bitmapObj(2, 2, [0, 0, 0, 0]);
    const r = recordingContext(measure);
    drawBitmap(r.ctx, o);
    drawBitmap(r.ctx, o);
    expect(made).toHaveLength(1);
    expect(r.of('drawImage')).toHaveLength(2);
  });
});

describe('bitmapPixel', () => {
  it('gives the label per quadrant and -1 outside', () => {
    const o = quad();
    expect(bitmapPixel(o, -0.5, -0.5)).toBe(0);
    expect(bitmapPixel(o, 0.5, -0.5)).toBe(1);
    expect(bitmapPixel(o, -0.5, 0.5)).toBe(-1);
    expect(bitmapPixel(o, 0.5, 0.5)).toBe(1);
    expect(bitmapPixel(o, 1.5, 0)).toBe(-1);
    expect(bitmapPixel(o, 0, -1.5)).toBe(-1);
    expect(bitmapPixel(o, -1.01, 0)).toBe(-1);
  });

  it('follows the picture placement, turn and flip', () => {
    const o = { ...quad(), x: 10, y: 5, rot: 90 }; // turned clockwise: its top-left sits top-right
    expect(bitmapPixel(o, 10.5, 4.5)).toBe(0);
    expect(bitmapPixel({ ...quad(), x: 10, flip: true }, 10.5, -0.5)).toBe(0);
  });
});

describe('hit on a picture', () => {
  // 20 x 20 px, 20 mm wide (1 px per mm): only the top-left 4 x 4 px are painted
  const px = new Array(400).fill(-1);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) px[y * 20 + x] = 0;
  const o = bitmapObj(20, 20, px, { mmW: 20 });

  it('is true on a painted pixel and false on an empty one beyond the radius', () => {
    expect(hit(o, -9, -9, measure, 0)).toBe(true);
    expect(hit(o, 8, 8, measure, 0)).toBe(false);
  });

  it('is true on an empty pixel within the radius of paint', () => {
    expect(hit(o, -4.5, -9, measure, 0)).toBe(true); // 1.5 px past the paint, radius is 2 px
    expect(hit(o, -2.5, -9, measure, 0)).toBe(false);
  });

  it('is false outside the picture box', () => {
    expect(hit(o, -30, -9, measure, 0)).toBe(false);
  });

  it('tests a rotated picture in its turned frame', () => {
    const turned = { ...o, rot: 90 }; // the painted corner (top-left) now sits top-right
    expect(hit(turned, 9, -9, measure, 0)).toBe(true);
    expect(hit(turned, -9, -9, measure, 0)).toBe(false);
  });
});
