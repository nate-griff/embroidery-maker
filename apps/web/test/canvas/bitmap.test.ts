import { afterEach, describe, expect, it, vi } from 'vitest';
import { bitmapPixel, decoded, drawBitmap, labelCanvas, usedColors } from '../../src/canvas/bitmap';
import {
  knockedPixels,
  knockersAbove,
  pictureUnder,
  setUnplannedFonts,
  setUnplannedWords,
} from '../../src/canvas/knock';
import { objBox } from '../../src/canvas/geometry';
import type { DesignObject, TextObject } from '../../src/doc/model';
import { shapeObj, textObj } from '../panels/helpers';
import { hit } from '../../src/canvas/geometry';
import { bumpFontEpoch, fontEpoch, type TextMeasurer } from '../../src/canvas/textLayout';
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

  it('usedColors is worked out once per labels array, and still right after a recolour (#89)', () => {
    const o = quad();
    const first = usedColors(o);
    expect(usedColors({ ...o })).toBe(first);
    const recoloured = { ...o, palette: [[1, 2, 3] as [number, number, number], o.palette[1]!] };
    expect(usedColors(recoloured)).toBe(first);
    expect(usedColors(recoloured)).toEqual([0, 1]);
    // new labels (a paint stroke) are scanned again
    expect(usedColors(bitmapObj(2, 2, [1, 1, 1, 1]))).toEqual([1]);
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

describe('words that clear a picture', () => {
  // 50 x 50 px, 50 mm wide: 1 px per mm, all painted with label 0
  const pic = () => bitmapObj(50, 50, new Array(2500).fill(0), { mmW: 50 });
  const text = (over: Partial<TextObject> = {}, id = 2): TextObject =>
    ({ ...textObj({ text: 'Hi', size: 10, clearUnder: 'box', ...over }), id }) as TextObject;

  it('knockersAbove lists the visible, non-empty words above that clear: a missing clearUnder clears nothing', () => {
    const objs: DesignObject[] = [
      pic(),
      text({}, 2),
      text({ clearUnder: 'letters' }, 3),
      text({ clearUnder: 'keep' }, 4),
      text({ clearUnder: undefined }, 5),
      text({ hidden: true }, 6),
      text({ text: '  ' }, 7),
    ];
    expect(knockersAbove(objs, 0).map((t) => t.id)).toEqual([2, 3]);
    expect(knockersAbove(objs, 2).map((t) => t.id)).toEqual([]);
    expect(knockersAbove(objs, 1).map((t) => t.id)).toEqual([3]);
  });

  it('words in a letter style the planner could not load clear nothing, as in the stitch file (#90)', () => {
    const lost = text({ font: 'pacificlo' }, 2);
    const kept = text({ clearUnder: 'letters' }, 3);
    const objs: DesignObject[] = [pic(), lost, kept];
    expect(knockersAbove(objs, 0, measure).map((t) => t.id)).toEqual([2, 3]);
    try {
      expect(setUnplannedFonts(['pacificlo'])).toBe(true);
      expect(setUnplannedFonts(['pacificlo'])).toBe(false); // the same set: no redraw needed
      expect(knockersAbove(objs, 0, measure).map((t) => t.id)).toEqual([3]);
      // alone, the box knocker whose font failed clears no pixel
      expect(knockedPixels(pic(), knockersAbove([pic(), lost], 0, measure), measure)).toBeNull();
    } finally {
      // once a plan loads the font again, its box clears again
      expect(setUnplannedFonts([])).toBe(true);
    }
    expect(knockersAbove(objs, 0, measure).map((t) => t.id)).toEqual([2, 3]);
  });

  it('words the planner could not plan clear nothing, as in the stitch file (#90)', () => {
    const lost = text({}, 2);
    const kept = text({ clearUnder: 'letters' }, 3);
    const objs: DesignObject[] = [pic(), lost, kept];
    expect(knockersAbove(objs, 0, measure).map((t) => t.id)).toEqual([2, 3]);
    try {
      expect(setUnplannedWords([2])).toBe(true);
      expect(setUnplannedWords([2])).toBe(false); // the same set: no redraw needed
      expect(knockersAbove(objs, 0, measure).map((t) => t.id)).toEqual([3]);
      // alone, the box knocker that wasn't planned clears no pixel
      expect(knockedPixels(pic(), knockersAbove([pic(), lost], 0, measure), measure)).toBeNull();
    } finally {
      // once a plan plans the words, their box clears again
      expect(setUnplannedWords([])).toBe(true);
    }
    expect(knockersAbove(objs, 0, measure).map((t) => t.id)).toEqual([2, 3]);
  });

  it('pictureUnder is true only for a visible picture or traced shape that overlaps the words', () => {
    const t = text({ x: 0, y: 0 });
    const traced = { ...shapeObj({ traced: true, w: 10, h: 10 }), id: 9 } as DesignObject;
    const plain = { ...shapeObj({ w: 10, h: 10 }), id: 8 } as DesignObject;
    expect(pictureUnder([pic(), t], 1, measure)).toBe(true);
    expect(pictureUnder([traced, t], 1, measure)).toBe(true);
    expect(pictureUnder([plain, t], 1, measure)).toBe(false);
    expect(pictureUnder([{ ...pic(), hidden: true }, t], 1, measure)).toBe(false);
    expect(pictureUnder([{ ...pic(), x: 200 }, t], 1, measure)).toBe(false);
    expect(pictureUnder([t, pic()], 0, measure)).toBe(false);
  });

  it('a box knocker marks the pixels inside its padded box and nothing far from it', () => {
    const o = pic();
    const t = text();
    const b = objBox(t, measure);
    const pad = Math.max(0.8, b.h * 0.12);
    const m = knockedPixels(o, [t], measure)!;
    expect(m).toBeInstanceOf(Uint8Array);
    expect(m).toHaveLength(2500);
    const at = (x: number, y: number) => m[(Math.floor(y) + 25) * 50 + Math.floor(x) + 25];
    expect(at(0, 0)).toBe(1);
    expect(at(b.w / 2 + pad - 1, 0)).toBe(1);
    expect(at(b.w / 2 + pad + 2, 0)).toBe(0);
    expect(at(-24, -24)).toBe(0);
  });

  it('moves with the picture and the words', () => {
    const o = { ...pic(), x: 10 };
    const m = knockedPixels(o, [text({ x: 10 })], measure)!;
    expect(m[25 * 50 + 25]).toBe(1);
    expect(m[25 * 50 + 5]).toBe(0);
  });

  it('follows a turned or flipped picture and words, as the planner does (#90)', () => {
    const wide = (over: Partial<TextObject> = {}) => text({ text: 'Hiiiii', size: 8, ...over });
    const flat = knockedPixels(pic(), [wide()], measure)!;
    const diff = (a: Uint8Array, b: (i: number) => number) =>
      a.reduce((n, v, i) => n + (v !== b(i) ? 1 : 0), 0);
    const cleared = flat.reduce((n, v) => n + v, 0);
    expect(cleared).toBeGreaterThan(50);
    // both turned (or both mirrored) together: the same pixels of the picture
    for (const [p, t] of [
      [{ rot: 90 }, { rot: 90 }],
      [{ rot: 37 }, { rot: 37 }],
      [{ flip: true }, { flip: true }],
    ] as const) {
      const m = knockedPixels({ ...pic(), ...p }, [wide(t)], measure)!;
      expect(diff(m, (i) => flat[i]!)).toBeLessThanOrEqual(cleared * 0.02);
    }
    // only the picture turned a quarter: the box lies across its columns instead of its rows.
    // Its pixel (px, py) sits where the flat picture's pixel (49 - py, px) does.
    const turned = knockedPixels({ ...pic(), rot: 90 }, [wide()], measure)!;
    const at = (i: number) => flat[(i % 50) * 50 + (49 - Math.floor(i / 50))]!;
    expect(diff(turned, at)).toBeLessThanOrEqual(cleared * 0.02);
    expect(diff(turned, (i) => flat[i]!)).toBeGreaterThan(cleared * 0.3);
    // only the words mirrored: the box is symmetric about their place, so the same pixels
    const mirrored = knockedPixels(pic(), [wide({ flip: true })], measure)!;
    expect(diff(mirrored, (i) => flat[i]!)).toBeLessThanOrEqual(cleared * 0.02);
  });

  it('is null for keep, and for no words', () => {
    expect(knockedPixels(pic(), [text({ clearUnder: 'keep' })], measure)).toBeNull();
    expect(knockedPixels(pic(), [], measure)).toBeNull();
  });

  it('is cached until the words or the picture move, even across a palette change', () => {
    const o = pic();
    const t = text();
    const m = knockedPixels(o, [t], measure);
    expect(
      knockedPixels(
        {
          ...o,
          palette: [
            [1, 2, 3],
            [4, 5, 6],
          ],
        },
        [{ ...t }],
        measure,
      ),
    ).toBe(m);
    expect(knockedPixels(o, [text({ text: 'Hello' })], measure)).not.toBe(m);
    expect(knockedPixels({ ...o, x: 5 }, [t], measure)).not.toBe(m);
  });

  it('is rebuilt when a font finishes loading (M1)', () => {
    const o = pic();
    const t = text();
    const m = knockedPixels(o, [t], measure);
    const e = fontEpoch();
    bumpFontEpoch();
    expect(fontEpoch()).toBe(e + 1);
    const again = knockedPixels(o, [{ ...t }], measure);
    expect(again).not.toBe(m);
    expect(Array.from(again!)).toEqual(Array.from(m!));
  });

  it('ignores words whose box does not meet the picture (M3)', () => {
    const o = pic();
    const far = text({ x: 200, y: 0 });
    expect(knockedPixels(o, [far], measure)).toBeNull();
    // a far word beside a near one changes nothing
    expect(Array.from(knockedPixels(o, [far, text({}, 3)], measure)!)).toEqual(
      Array.from(knockedPixels(o, [text({}, 3)], measure)!),
    );
    // knockersAbove drops them too when given a measurer
    const objs: DesignObject[] = [o, far, text({}, 3)];
    expect(knockersAbove(objs, 0).map((t) => t.id)).toEqual([2, 3]);
    expect(knockersAbove(objs, 0, measure).map((t) => t.id)).toEqual([3]);
  });

  it('drawBitmap leaves the cleared pixels out, and builds the knocked canvas once', () => {
    const made = stubCanvas();
    const o = pic();
    const t = text();
    const r = recordingContext(measure);
    const m = knockedPixels(o, [t], measure)!;
    drawBitmap(r.ctx, o, m);
    drawBitmap(r.ctx, o, knockedPixels(o, [{ ...t }], measure));
    expect(made).toHaveLength(1);
    const data = made[0]!.data!;
    expect(data[4 * (25 * 50 + 25) + 3]).toBe(0);
    expect(data[3]).toBe(255);
    expect(m[25 * 50 + 25]).toBe(1);
    expect(r.of('drawImage')).toHaveLength(2);
  });
});
