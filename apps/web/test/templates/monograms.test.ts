import { LETTER_HEIGHT_RATIO } from '@em/engine';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ensureFonts, inkFont } from '../../src/canvas/fonts';
import { aabb } from '../../src/canvas/geometry';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import { hoopById, type DesignObject, type HoopId } from '../../src/doc/model';
import { buildTemplate } from '../../src/templates/build';
import { minSize } from '../../src/templates/helpers';
import { tplColors, type DraftObject, type DraftText } from '../../src/templates/helpers';
import { MONOGRAMS } from '../../src/templates/monograms';
import { checkExtremes } from './extremes';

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
    // the proportions of a layout small enough that its Roman AGS letters are under the max, but
    // big enough that they stay in Roman AGS (smaller ones step down to another serif, #73)
    let ref: ReturnType<typeof stats> | undefined;
    for (let mm = 40; mm <= 200 && !ref; mm += 2) {
      const s = stats(T.build(vals, mm, tplColors(RED), m));
      if (s.texts.every((t) => t.font === 'roman_ags' && t._asked === undefined)) ref = s;
    }
    expect(ref).toBeDefined();
    expect(now.frameW / now.midH).toBeGreaterThan((ref!.frameW / ref!.midH) * 0.85);
    expect(now.frameW / now.midH).toBeLessThan((ref!.frameW / ref!.midH) * 1.15);
  });

  it('uses the Sews best fonts from R5, never one of the old screen fonts', () => {
    const fonts = new Set(MONOGRAMS.flatMap((t) => t.fonts));
    for (const old of ['cinzel', 'playfair-display', 'abril-fatface', 'pacifico'])
      expect(fonts.has(old)).toBe(false);
  });

  it.each(MONOGRAMS.map((t) => [t.id, t] as const))(
    '%s stays inside the extreme hoops with the extreme words, and empty fields add no letters (#75)',
    (_id, T) => checkExtremes(T),
  );

  it.each(MONOGRAMS.map((t) => [t.id, t] as const))(
    "%s with its default words on the Medium hoop sews every letter at or above its font's smallest size (#73)",
    (_id, T) => {
      const objs = buildTemplate(T, {}, hoopById('medium'), RED, m);
      for (const o of objs) {
        if (o.type !== 'text') continue;
        const meta = inkFont(o.font)!.meta;
        expect(
          (LETTER_HEIGHT_RATIO * o.size) / meta.sizeMM,
          `${T.id} "${o.text}" in ${o.font}`,
        ).toBeGreaterThanOrEqual(meta.minScale);
        expect(o.size).toBeGreaterThanOrEqual(minSize(o.font));
      }
    },
  );

  it('keeps the R5 fonts where they fit: Classic on Medium and Circle on Jumbo stay in Roman AGS (#73)', () => {
    const fonts = (id: string, h: HoopId) =>
      buildTemplate(tpl(id), {}, hoopById(h), RED, m)
        .filter((o): o is DraftText => o.type === 'text')
        .map((t) => t.font);
    expect(new Set(fonts('mono-classic', 'medium'))).toEqual(new Set(['roman_ags']));
    expect(new Set(fonts('mono-circle', 'jumbo'))).toEqual(new Set(['roman_ags']));
    // on Medium the Circle's letters step down together to one smaller-range serif
    expect(new Set(fonts('mono-circle', 'medium')).size).toBe(1);
    expect(fonts('mono-circle', 'medium')[0]).not.toBe('roman_ags');
  });

  it('Scallop on the oval hoop: the letter at its font max, the frame shrunk round it as on Medium (#81)', () => {
    const T = tpl('mono-scallop');
    const parts = (id: HoopId) => {
      const objs = buildTemplate(T, { L: 'm' }, hoopById(id), RED, m);
      const frame = objs.find((o) => o.type === 'shape')!;
      const letter = objs.find((o): o is DraftText => o.type === 'text')!;
      return { objs, frame, letter, f: edges(frame), l: edges(letter) };
    };
    const oval = parts('oval');
    const medium = parts('medium');
    inside(oval.objs, 'oval');
    expect(oval.letter.text).toBe('M');
    const meta = inkFont(oval.letter.font)!.meta;
    const max = (meta.maxScale * meta.sizeMM) / LETTER_HEIGHT_RATIO;
    expect(oval.letter.size).toBeGreaterThanOrEqual(max * 0.98);
    // built for the oval's full width the frame would be 90% of 145 mm; it follows the letter
    const hp = hoopById('oval');
    const raw = T.build({ L: 'M' }, Math.min(hp.w, hp.h) * 0.9, tplColors(RED), m);
    const rawW = (raw.find((o) => o.type === 'shape') as { w: number }).w;
    const fw = oval.f[2] - oval.f[0];
    expect(fw).toBeLessThan(rawW * 0.75);
    // a round frame, centred on the hoop, with the letter in its middle
    expect(fw).toBeCloseTo(oval.f[3] - oval.f[1], 6);
    expect((oval.f[0] + oval.f[2]) / 2).toBeCloseTo(0, 6);
    expect((oval.f[1] + oval.f[3]) / 2).toBeCloseTo(0, 6);
    const lx = (oval.l[0] + oval.l[2]) / 2 - oval.f[0];
    const ly = (oval.l[1] + oval.l[3]) / 2 - oval.f[1];
    for (const c of [lx / fw, ly / fw]) {
      expect(c).toBeGreaterThan(0.4);
      expect(c).toBeLessThan(0.6);
    }
    expect(oval.l[0]).toBeGreaterThan(oval.f[0] + fw * 0.28);
    expect(oval.l[2]).toBeLessThan(oval.f[0] + fw * 0.72);
    // the same proportions as on Medium, where the letter is held at the same size
    expect(oval.letter.font).toBe(medium.letter.font);
    expect(fw / oval.letter.size).toBeCloseTo((medium.f[2] - medium.f[0]) / medium.letter.size, 2);
  });

  it('an empty initial leaves only the frame or the other words (#75)', () => {
    const texts = (id: string, vals: Record<string, string>) =>
      buildTemplate(tpl(id), vals, hoopById('medium'), RED, m)
        .filter((o): o is DraftText => o.type === 'text')
        .map((t) => t.text);
    expect(texts('mono-scallop', { L: '' })).toEqual([]);
    expect(texts('mono-classic', { L: ' ' })).toEqual([]);
    expect(texts('mono-est', { L: '' })).toEqual(['THE MILLERS', 'EST. 2025']);
    expect(texts('mono-script', { L: '' })).toEqual(['ELIZABETH']);
  });

  it('a field never sews more letters than it takes: Script initial draws one Pacificlo capital (#109)', () => {
    // Pacificlo's capitals are script capitals, which in a row read as lowercase; the field takes
    // one letter, and a value that got past the input's limit (some phone keyboards) is cut to it
    const texts = (id: string, vals: Record<string, string>) =>
      buildTemplate(tpl(id), vals, hoopById('medium'), RED, m)
        .filter((o): o is DraftText => o.type === 'text')
        .map((t) => t.text);
    expect(texts('mono-script', { L: 'ab' })[0]).toBe('A');
    expect(texts('mono-classic', { L: 'abcd' })).toEqual(['A', 'B', 'C']);
  });
});
