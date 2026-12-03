import { LETTER_HEIGHT_RATIO } from '@em/engine';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ensureFonts, inkFont } from '../../src/canvas/fonts';
import { aabb } from '../../src/canvas/geometry';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import { hoopById, type DesignObject, type HoopId } from '../../src/doc/model';
import { buildTemplate } from '../../src/templates/build';
import { tplColors, type DraftObject, type DraftText } from '../../src/templates/helpers';
import { MONOGRAMS } from '../../src/templates/monograms';

vi.mock('../../src/fonts/load', async (orig) => {
  const { diskFonts } = await import('./fontsFromDisk');
  return diskFonts(await orig());
});

const m: TextMeasurer = { width: (t) => t.length * 50 };
const edges = (o: DraftObject) => aabb(o as DesignObject, m);
const RED: [number, number, number] = [200, 30, 40];
const tpl = (id: string) => MONOGRAMS.find((t) => t.id === id)!;

beforeAll(async () => {
  expect(await ensureFonts([...new Set(MONOGRAMS.flatMap((t) => t.fonts))])).toBe(true);
});

const inside = (objs: DraftObject[], id: HoopId) => {
  const hp = hoopById(id);
  for (const o of objs) {
    const [x0, y0, x1, y1] = edges(o);
    expect(x0).toBeGreaterThanOrEqual(-hp.w / 2 - 1e-6);
    expect(x1).toBeLessThanOrEqual(hp.w / 2 + 1e-6);
    expect(y0).toBeGreaterThanOrEqual(-hp.h / 2 - 1e-6);
    expect(y1).toBeLessThanOrEqual(hp.h / 2 + 1e-6);
  }
};

describe('monogram templates', () => {
  it('lists the seven monograms, every one in the Monograms category', () => {
    expect(MONOGRAMS.map((t) => t.id)).toEqual([
      'mono-classic',
      'mono-circle',
      'mono-scallop',
      'mono-diamond',
      'mono-heart',
      'mono-est',
      'mono-script',
    ]);
    expect(MONOGRAMS.every((t) => t.cat === 'mono')).toBe(true);
  });

  it('Classic with "ajb" on the medium hoop: A, J, B in Roman AGS, the middle tallest', () => {
    const objs = buildTemplate(tpl('mono-classic'), { L: 'ajb' }, hoopById('medium'), RED, m);
    expect(objs).toHaveLength(3);
    const texts = objs.filter((o): o is DraftText => o.type === 'text');
    expect(texts.map((t) => t.text)).toEqual(['A', 'J', 'B']);
    expect(texts.every((t) => t.font === 'roman_ags')).toBe(true);
    const e = texts.map(edges);
    const h = e.map((b) => b[3] - b[1]);
    expect(h[1]).toBeGreaterThan(h[0]!);
    expect(h[1]).toBeGreaterThan(h[2]!);
    expect(e[0]![2]).toBeLessThanOrEqual(e[1]![0] + 1e-6);
    expect(e[1]![2]).toBeLessThanOrEqual(e[2]![0] + 1e-6);
    inside(objs, 'medium');
  });

  it('Classic with two letters makes one text', () => {
    const objs = buildTemplate(tpl('mono-classic'), { L: 'ab' }, hoopById('medium'), RED, m);
    expect(objs).toHaveLength(1);
    expect(objs[0]).toMatchObject({ type: 'text', text: 'AB', font: 'roman_ags' });
  });

  it.each(MONOGRAMS.map((t) => [t.id, t] as const))(
    "%s fits the small, medium, oval and jumbo hoops within its fonts' max size",
    (_id, T) => {
      for (const id of ['small', 'medium', 'oval', 'jumbo'] as const) {
        const objs = buildTemplate(T, {}, hoopById(id), RED, m);
        expect(objs.length).toBeGreaterThan(0);
        inside(objs, id);
        for (const o of objs) {
          if (o.type !== 'text') continue;
          expect(T.fonts).toContain(o.font);
          const meta = inkFont(o.font)!.meta;
          expect((LETTER_HEIGHT_RATIO * o.size) / meta.sizeMM).toBeLessThanOrEqual(
            meta.maxScale + 1e-9,
          );
        }
      }
    },
  );

  it('Circle with "ajb" on the jumbo hoop: letters stay at the font max, the frame shrinks with them (R12)', () => {
    const T = tpl('mono-circle');
    const hp = hoopById('jumbo');
    const vals = { L: 'ajb' };
    const meta = inkFont('roman_ags')!.meta;
    const max = (meta.maxScale * meta.sizeMM) / LETTER_HEIGHT_RATIO;
    const stats = (objs: DraftObject[]) => {
      const texts = objs.filter((o): o is DraftText => o.type === 'text');
      const frame = objs.find((o) => o.type === 'shape')!;
      const mid = edges(texts[1]!);
      return {
        top: Math.max(...texts.map((t) => t.size)),
        frameW: edges(frame)[2] - edges(frame)[0],
        midH: mid[3] - mid[1],
        texts,
      };
    };
    const now = stats(buildTemplate(T, vals, hp, RED, m));
    expect(now.top).toBeGreaterThanOrEqual(max * 0.98);
    // the same template at the full m, before the frame follows the letters
    const old = T.build({ L: 'ajb' }, Math.min(hp.w, hp.h) * 0.9, tplColors(RED), m);
    const oldFrame = edges(old.find((o) => o.type === 'shape')!);
    expect(now.frameW).toBeLessThan((oldFrame[2] - oldFrame[0]) * 0.95);
    const small = stats(buildTemplate(T, vals, hoopById('small'), RED, m));
    expect(small.texts.every((t) => !('_asked' in t))).toBe(true);
    expect(now.frameW / now.midH).toBeGreaterThan((small.frameW / small.midH) * 0.85);
    expect(now.frameW / now.midH).toBeLessThan((small.frameW / small.midH) * 1.15);
  });

  it('uses the Sews best fonts from R5, never one of the old screen fonts', () => {
    const fonts = new Set(MONOGRAMS.flatMap((t) => t.fonts));
    for (const old of ['cinzel', 'playfair-display', 'abril-fatface', 'pacifico'])
      expect(fonts.has(old)).toBe(false);
  });
});
