import { LETTER_HEIGHT_RATIO } from '@em/engine';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ensureFonts, inkFont } from '../../src/canvas/fonts';
import { aabb, objBox } from '../../src/canvas/geometry';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import type { DesignObject } from '../../src/doc/model';
import {
  arcT,
  clampToFont,
  covering,
  fitInChain,
  fitT,
  fontForSize,
  mkShape,
  mkText,
  minSize,
  pickFromChain,
  rowH,
  SMALL_SIBLING,
  tplColors,
  withSiblings,
  type DraftObject,
} from '../../src/templates/helpers';

vi.mock('../../src/fonts/load', async (orig) => {
  const { diskFonts } = await import('./fontsFromDisk');
  return diskFonts(await orig());
});

// Every template font is an Ink/Stitch one, measured from its letters; this is only a fallback.
const m: TextMeasurer = { width: (t) => t.length * 50 };
const box = (o: DraftObject) => objBox(o as DesignObject, m);
const edges = (o: DraftObject) => aabb(o as DesignObject, m);
const LUM = (c: number[]) => 0.299 * c[0]! + 0.587 * c[1]! + 0.114 * c[2]!;

beforeAll(async () => {
  expect(
    await ensureFonts(['roman_ags', 'violin_serif', 'pacificlo', 'emilio_20_simple_small']),
  ).toBe(true);
});

describe('template helpers', () => {
  it('fitT fits the letters inside maxW x maxH with one side within 1%', () => {
    for (const [font, text] of [
      ['roman_ags', 'Hello'],
      ['violin_serif', 'M'],
      ['pacificlo', 'Emma'],
    ] as const) {
      for (const [maxW, maxH] of [
        [80, 20],
        [20, 80],
        [50, 50],
      ] as const) {
        const b = box(fitT(mkText(text, font, 20, [0, 0, 0]), maxW, maxH, m));
        expect(b.w).toBeLessThanOrEqual(maxW * 1.001);
        expect(b.h).toBeLessThanOrEqual(maxH * 1.001);
        expect(Math.max(b.w / maxW, b.h / maxH)).toBeGreaterThan(0.99);
      }
    }
  });

  it('rowH lines three boxes up with equal gaps, the total centred on x0', () => {
    const items: DraftObject[] = [
      mkShape('square', 10, 10, [0, 0, 0]),
      fitT(mkText('J', 'roman_ags', 20, [0, 0, 0]), 30, 30, m),
      mkShape('circle', 30, 12, [0, 0, 0]),
    ];
    const total = rowH(items, 5, m, 7);
    const e = items.map(edges);
    const widths = items.map((o) => box(o).w);
    expect(total).toBeCloseTo(widths[0]! + widths[1]! + widths[2]! + 10, 9);
    expect(e[1]![0] - e[0]![2]).toBeCloseTo(5, 9);
    expect(e[2]![0] - e[1]![2]).toBeCloseTo(5, 9);
    expect((e[0]![0] + e[2]![2]) / 2).toBeCloseTo(7, 9);
  });

  it('clampToFont leaves a size in range alone and shrinks one above maxScale to it', () => {
    const meta = inkFont('roman_ags')!.meta;
    const scale = (size: number) => (LETTER_HEIGHT_RATIO * size) / meta.sizeMM;
    const inRange = mkText('A', 'roman_ags', 30, [0, 0, 0]);
    expect(scale(30)).toBeGreaterThan(meta.minScale);
    expect(scale(30)).toBeLessThan(meta.maxScale);
    expect(clampToFont(inRange).size).toBe(30);
    const big = clampToFont(mkText('A', 'roman_ags', 100, [0, 0, 0]));
    expect(scale(big.size)).toBeCloseTo(meta.maxScale, 9);
    // below minScale it keeps its size (the planner warns)
    expect(clampToFont(mkText('A', 'roman_ags', 5, [0, 0, 0])).size).toBe(5);
  });

  it('tplColors: light contrast on a dark main, dark contrast on a light one', () => {
    expect(LUM(tplColors([20, 20, 20]).con)).toBeGreaterThan(200);
    expect(LUM(tplColors([250, 250, 250]).con)).toBeLessThan(60);
    expect(tplColors([20, 20, 20]).main).toEqual([20, 20, 20]);
  });

  it('arcT puts words on a circle, no taller than maxCap and no wider than the arc', () => {
    const o = arcT(
      mkText('THE MILLERS', 'roman_ags', 20, [0, 0, 0], { spacing: 6 }),
      30,
      'top',
      140,
      6,
      m,
    );
    expect(o).toMatchObject({ radius: 30, arch: 1 });
    const flat = box({ ...o, arch: 0, radius: undefined } as DraftObject);
    expect(flat.h).toBeLessThanOrEqual(6 * 1.001);
    expect(flat.w).toBeLessThanOrEqual(((30 * 140 * Math.PI) / 180) * 1.001);
    expect(arcT(mkText('EST', 'roman_ags', 20, [0, 0, 0]), 30, 'bottom', 100, 6, m).arch).toBe(-1);
  });

  it('fontForSize swaps to the small sibling when its range is nearer the letter height', () => {
    // 6.35 mm letters (size 9.07): caffeine_KOR starts at 12.96 mm, caffeine_tiny covers them
    expect(fontForSize('caffeine_KOR', 9.07)).toBe('caffeine_tiny');
    expect(fontForSize('caffeine_KOR', 30)).toBe('caffeine_KOR');
    expect(fontForSize('roman_ags', 5)).toBe('roman_ags');
    expect(fontForSize('fredoka', 5)).toBe('fredoka');
    // every pair maps and swaps at a small enough size
    for (const [base, sib] of Object.entries(SMALL_SIBLING)) {
      expect(fontForSize(base, 3)).toBe(sib);
      expect(fontForSize(base, 60)).toBe(base);
    }
  });

  it('pickFromChain keeps the first font that its letters suit, else the one they come nearest (#73)', () => {
    const chain = ['roman_ags', 'dejavufont', 'apex_simple_small_AGS'];
    // the same size in every font: big letters keep Roman AGS (over its max is held to it)
    expect(pickFromChain(chain, () => [60])).toBe('roman_ags');
    expect(pickFromChain(chain, () => [minSize('roman_ags')])).toBe('roman_ags');
    expect(pickFromChain(chain, () => [minSize('roman_ags') * 0.9])).toBe('dejavufont');
    expect(pickFromChain(chain, () => [12])).toBe('apex_simple_small_AGS');
    // too small for all three: the nearest to its smallest size
    expect(pickFromChain(chain, () => [5])).toBe('apex_simple_small_AGS');
    // every letter counts: one small letter moves them all
    expect(pickFromChain(chain, () => [40, 25])).toBe('dejavufont');
    // sizes depend on the font (a narrower font fits bigger)
    expect(pickFromChain(chain, (f) => (f === 'dejavufont' ? [20] : [8]))).toBe('dejavufont');
  });

  it('fitInChain tries its roomier layouts only when the plain pick misses (#125)', () => {
    const chain = ['pacificlo', 'pacificlo_tiny'];
    const lo = minSize('pacificlo');
    const word = (size: number) => (font: string) => mkText('Ava', font, size, [0, 0, 0]);
    // the plain layout suits Pacificlo: the nudges are never asked for
    const asked: number[] = [];
    const kept = fitInChain(
      chain,
      (f, n) => {
        asked.push(n);
        return word(n ? lo * 2 : lo * 1.1)(f);
      },
      2,
    );
    expect([kept.font, kept.size, Math.max(...asked)]).toEqual(['pacificlo', lo * 1.1, 0]);
    // a near miss in Pacificlo: its first roomier layout that reaches the range wins over the step down
    const near = fitInChain(chain, (f, n) => word(lo * (0.96 + 0.03 * n))(f), 2);
    expect(near.font).toBe('pacificlo');
    expect(near.size).toBeCloseTo(lo * 1.02, 9);
    // no layout reaches Pacificlo: the plain step down, as with no nudges
    const far = fitInChain(chain, (f, n) => word(lo * (0.5 + 0.01 * n))(f), 2);
    const plain = fitInChain(chain, (f) => word(lo * 0.5)(f));
    expect([far.font, far.size]).toEqual([plain.font, plain.size]);
    expect(far.font).toBe('pacificlo_tiny');
  });

  it('covering drops a step-down font that lacks a letter, never the first (#125)', () => {
    const chain = ['tt_masters', 'emilio_20_simple_small', 'excalibur_small'];
    expect(covering(chain, 'JACKSON 23')).toEqual(chain);
    // Emilio 20 Simple Small has capitals and digits only
    expect(covering(chain, "O'NEIL")).toEqual(['tt_masters', 'excalibur_small']);
    expect(covering(chain, 'Jack')).toEqual(['tt_masters', 'excalibur_small']);
  });

  it("withSiblings adds each font's small sibling once", () => {
    expect(withSiblings(['caffeine_KOR', 'roman_ags', 'caffeine_KOR'])).toEqual([
      'caffeine_KOR',
      'caffeine_tiny',
      'roman_ags',
    ]);
  });

  it('clampToFont records the size asked for (_asked) only when it lowers the size', () => {
    const meta = inkFont('roman_ags')!.meta;
    const max = (meta.maxScale * meta.sizeMM) / LETTER_HEIGHT_RATIO;
    const big = clampToFont(mkText('A', 'roman_ags', 80, [0, 0, 0]));
    expect(big._asked).toBe(80);
    expect(big.size).toBeCloseTo(max, 9);
    expect('_asked' in clampToFont(mkText('A', 'roman_ags', 10, [0, 0, 0]))).toBe(false);
  });

  it("clampToFont swaps a small letter to its sibling, then holds it to that font's max", () => {
    expect(clampToFont(mkText('A', 'caffeine_KOR', 9.07, [0, 0, 0])).font).toBe('caffeine_tiny');
    const big = clampToFont(mkText('A', 'caffeine_KOR', 100, [0, 0, 0]));
    expect(big.font).toBe('caffeine_KOR');
    expect(big.size).toBeCloseTo((2 * 16.2) / LETTER_HEIGHT_RATIO, 9);
    // a font that has not loaded is clamped from the catalog all the same
    expect(inkFont('apex_simple_AGS')).toBeUndefined();
    expect(clampToFont(mkText('A', 'apex_simple_AGS', 200, [0, 0, 0])).size).toBeCloseTo(
      (1.3 * 33.6) / LETTER_HEIGHT_RATIO,
      9,
    );
  });
});
