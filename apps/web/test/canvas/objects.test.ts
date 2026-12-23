import { describe, expect, it, vi } from 'vitest';
import { drawScene } from '../../src/canvas/draw';
import { ensureFonts } from '../../src/canvas/fonts';
import { objBox } from '../../src/canvas/geometry';
import { diskFetch } from '../plan/diskFetch';
import { recordingContext } from './recordingContext';
import { finishPen, fitText, newShape, newText } from '../../src/canvas/objects';
import { libBox } from '../../src/canvas/shapes';
import { textLayout, type TextMeasurer } from '../../src/canvas/textLayout';
import { strings } from '../../src/strings';
import { INKSTITCH_CATALOG } from '@em/engine';
import { emptyDoc, hoopById, type TextObject } from '../../src/doc/model';

vi.mock('../../src/fonts/load', async (orig) => {
  const m = await orig<typeof import('../../src/fonts/load')>();
  return { ...m, loadInkstitchFont: (id: string) => m.loadInkstitchFont(id, diskFetch) };
});

const medium = hoopById('medium'); // 100 x 130
const narrow: TextMeasurer = { width: (t) => t.length * 10 };
const wide: TextMeasurer = { width: (t) => t.length * 50 };

describe('newText', () => {
  it('clears the picture behind it by default (legacy mkText)', () => {
    expect(newText(medium, [1, 2, 3], narrow).clearUnder).toBe('box');
  });

  it('sizes to round(min(100, 130) * 0.2) = 20 in the default font (Caffeine, not yet loaded)', () => {
    const t = newText(medium, [1, 2, 3], narrow);
    expect(t.size).toBe(20);
    expect(t.font).toBe(INKSTITCH_CATALOG.defaultFont);
    expect(t.font).toBe('caffeine_KOR');
    expect(t.text).toBe(strings.newWords);
    expect(t.color).toEqual([1, 2, 3]);
    expect(t).toMatchObject({ x: 0, y: 0, rot: 0, flip: false, arch: 0, filled: true, _fit: 20 });
  });

  it('copies the colour', () => {
    const c: [number, number, number] = [9, 9, 9];
    const t = newText(medium, c, narrow);
    c[0] = 0;
    expect(t.color).toEqual([9, 9, 9]);
  });

  it('a long text shrinks to fit 85% of the hoop width', () => {
    // "Your words" at 100px is 500 wide with the wide measurer: w = 500 * 0.2 + 1 = 101 > 85.
    const t = newText(medium, [0, 0, 0], wide);
    expect(t.size).toBe(Math.floor((20 * 85) / 101));
    expect(t.size).toBeLessThan(20);
    expect(textLayout({ ...t, id: 1 } as TextObject, wide).w).toBeLessThanOrEqual(85);
  });

  it('never shrinks below 5', () => {
    const huge: TextMeasurer = { width: (t) => t.length * 5000 };
    expect(newText(medium, [0, 0, 0], huge).size).toBe(5);
  });
});

describe('newText with Caffeine loaded', () => {
  it('fits the real letters inside 85% of the Medium hoop', async () => {
    expect(await ensureFonts(['caffeine_KOR'])).toBe(true);
    const t = newText(medium, [0, 0, 0], narrow);
    expect(t.font).toBe('caffeine_KOR');
    expect(objBox({ ...t, id: 1 } as TextObject, narrow).w).toBeLessThanOrEqual(85);
  });
});

describe('newShape', () => {
  it('banner on the medium hoop is 80 wide and round(50 * 0.45) tall', () => {
    const s = newShape('banner', medium, [1, 2, 3]);
    expect(s.w).toBe(80);
    expect(s.h).toBe(23); // legacy rounds 22.5 up
    expect(s).toMatchObject({ type: 'shape', kind: 'banner', x: 0, y: 0, rot: 0, flip: false });
    expect(s.color).toEqual([1, 2, 3]);
  });

  it('plain shapes are m x m (m = 50 on medium)', () => {
    const s = newShape('circle', medium, [0, 0, 0]);
    expect([s.w, s.h]).toEqual([50, 50]);
  });

  it('library shapes keep their box aspect', () => {
    const [x0, y0, x1, y1] = libBox('candycane');
    const a = (x1 - x0) / (y1 - y0);
    const s = newShape('candycane', medium, [0, 0, 0]);
    expect(a).toBeLessThan(1);
    expect(s.h).toBe(50);
    expect(s.w).toBe(Math.round(50 * a));
    const wideShape = newShape('semicircle', medium, [0, 0, 0]);
    expect(wideShape.w).toBe(50);
    expect(wideShape.h).toBeLessThan(50);
  });

  it('uses the smaller hoop side', () => {
    const s = newShape('circle', hoopById('small'), [0, 0, 0]); // 50 x 72 -> m = 25
    expect([s.w, s.h]).toEqual([25, 25]);
  });
});

describe('finishPen', () => {
  const pts: [number, number][] = [
    [0, 0],
    [10, 0],
    [10, 20],
    [0, 20],
  ];

  it('makes a custom shape normalised around its centre', () => {
    const s = finishPen(pts, true, [4, 5, 6])!;
    expect(s).toMatchObject({ kind: 'custom', w: 10, h: 20, x: 5, y: 10, smooth: true });
    expect(s.pts).toEqual([
      [-0.5, -0.5],
      [0.5, -0.5],
      [0.5, 0.5],
      [-0.5, 0.5],
    ]);
    expect(s.color).toEqual([4, 5, 6]);
  });

  it('keeps a minimum size of 2 mm', () => {
    const s = finishPen(
      [
        [1, 1],
        [1, 1],
        [1, 1],
      ],
      false,
      [0, 0, 0],
    )!;
    expect([s.w, s.h]).toEqual([2, 2]);
    // all the points sit at the centre, which is where they were drawn (#28)
    expect([s.x, s.y]).toEqual([1, 1]);
    expect(s.pts).toEqual([
      [0, 0],
      [0, 0],
      [0, 0],
    ]);
    // a flat line keeps its length and gets the 2 mm only across
    const line = finishPen(
      [
        [0, 5],
        [10, 5],
        [20, 5],
      ],
      false,
      [0, 0, 0],
    )!;
    expect([line.w, line.h, line.x, line.y]).toEqual([20, 2, 10, 5]);
    expect(line.pts).toEqual([
      [-0.5, 0],
      [0, 0],
      [0.5, 0],
    ]);
  });

  it('needs at least 3 points', () => {
    expect(
      finishPen(
        [
          [0, 0],
          [1, 1],
        ],
        true,
        [0, 0, 0],
      ),
    ).toBeNull();
  });
});

describe('fitText with Ink/Stitch letters', () => {
  const ink = (over: Partial<TextObject>): TextObject =>
    ({ ...newText(medium, [0, 0, 0], narrow), id: 1, ...over }) as TextObject;

  it('measures the real box: "Your words" in caffeine_KOR at 60 fits 85% of the Small hoop', async () => {
    expect(await ensureFonts(['caffeine_KOR'])).toBe(true);
    const small = hoopById('small');
    const o = ink({ font: 'caffeine_KOR', _fit: 60 });
    fitText(o, small, narrow);
    expect(objBox(o, narrow).w).toBeLessThanOrEqual(small.w * 0.85);
    expect(o.size).toBeLessThan(60);
  });

  it('José 💖 and josé have finite boxes and draw without throwing', async () => {
    expect(await ensureFonts(['caffeine_KOR', 'emilio_20'])).toBe(true);
    for (const [text, font] of [
      ['José 💖', 'caffeine_KOR'],
      ['josé', 'emilio_20'],
    ] as const) {
      const o = ink({ text, font, _fit: 40 });
      fitText(o, medium, narrow);
      const b = objBox(o, narrow);
      expect(Number.isFinite(b.w) && b.w > 0, text).toBe(true);
      expect(Number.isFinite(b.h) && b.h > 0, text).toBe(true);
      const r = recordingContext(narrow);
      const view = { w: 800, h: 600, s: 1, ox: 400, oy: 300, zoom: 1, panX: 0, panY: 0 };
      expect(() =>
        drawScene(
          r.ctx,
          view as never,
          {
            doc: { ...emptyDoc(), objects: [o] },
            sel: null,
            multi: [],
            grid: false,
            pen: [],
            guides: [],
          },
          { measure: narrow, path: () => ({}) as Path2D },
        ),
      ).not.toThrow();
    }
  });
});
