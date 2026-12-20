import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ensureFonts } from '../../src/canvas/fonts';
import { aabb, objBox } from '../../src/canvas/geometry';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import type { DesignObject, HoopId } from '../../src/doc/model';
import { hoopById } from '../../src/doc/model';
import { buildTemplate, TEMPLATES } from '../../src/templates/build';
import { minSize } from '../../src/templates/helpers';
import type { DraftObject, DraftShape, DraftText } from '../../src/templates/helpers';
import { INCH, TESTER_TEMPLATES } from '../../src/templates/testers';
import { strings } from '../../src/strings';

vi.mock('../../src/fonts/load', async (orig) => {
  const { diskFonts } = await import('./fontsFromDisk');
  return diskFonts(await orig());
});

const m: TextMeasurer = { width: (t) => t.length * 50 };
const RED: [number, number, number] = [200, 30, 40];
const edges = (o: DraftObject) => aabb(o as DesignObject, m);
const ids = ['sampler', 'test-knit', 'test-fleece', 'test-towel'];
const tpl = (id: string) => TESTER_TEMPLATES.find((t) => t.id === id)!;

beforeAll(async () => {
  expect(await ensureFonts([...new Set(TESTER_TEMPLATES.flatMap((t) => t.fonts))])).toBe(true);
});

describe('test sew-out templates', () => {
  it('are the first four templates, fixed, with a fabric, a note and no fields', () => {
    expect(TESTER_TEMPLATES.map((t) => t.id)).toEqual(ids);
    expect(TEMPLATES.slice(0, 4)).toEqual(TESTER_TEMPLATES);
    expect(TESTER_TEMPLATES.map((t) => t.fabric)).toEqual(['woven', 'knit', 'fleece', 'towel']);
    for (const t of TESTER_TEMPLATES) {
      expect(t).toMatchObject({ cat: 'test', fixed: true, fields: [] });
      expect(t.note).toBe(
        strings.tpl.testNote(strings.tpl.testWhat[t.id as keyof typeof strings.tpl.testWhat]),
      );
      expect(t.fonts).toEqual([
        'caffeine_KOR',
        'caffeine_tiny',
        'excalibur_KOR',
        'excalibur_small',
      ]);
    }
    expect(tpl('sampler').note).toMatch(/Print the setup sheet first/);
    expect(tpl('sampler').note).toContain(`**${strings.tpl.testWhat.sampler}**`);
  });

  it.each(ids)('%s on Medium is unscaled, inside the hoop, red and green touching', (id) => {
    const objs = buildTemplate(tpl(id), {}, hoopById('medium'), RED, m);
    const hp = hoopById('medium');
    for (const o of objs) {
      const [x0, y0, x1, y1] = edges(o);
      expect(x0).toBeGreaterThanOrEqual(-hp.w / 2);
      expect(x1).toBeLessThanOrEqual(hp.w / 2);
      expect(y0).toBeGreaterThanOrEqual(-hp.h / 2);
      expect(y1).toBeLessThanOrEqual(hp.h / 2);
    }
    const shapes = objs.filter((o): o is DraftShape => o.type === 'shape');
    const reds = shapes.filter((s) => s.color[0] === 200 && s.color[1] === 30);
    const greens = shapes.filter((s) => s.color[0] === 45 && s.color[1] === 140);
    expect(reds).toHaveLength(1);
    expect(greens).toHaveLength(1);
    expect(edges(reds[0]!)[2]).toBeCloseTo(edges(greens[0]!)[0], 6);
    // the same objects on a bigger hoop are the same size
    const big = buildTemplate(tpl(id), {}, hoopById('jumbo' as HoopId), RED, m);
    expect(big.map((o) => (o.type === 'shape' ? [o.w, o.h] : o.size))).toEqual(
      objs.map((o) => (o.type === 'shape' ? [o.w, o.h] : o.size)),
    );
  });

  it('sampler: first satin bar is exactly 1.5 x 22 mm; the letter rows are 12.7, 9.5, 6.35 mm', () => {
    const objs = buildTemplate(tpl('sampler'), {}, hoopById('medium'), RED, m);
    expect(objs[0]).toMatchObject({
      type: 'shape',
      kind: 'square',
      w: 1.5,
      h: 22,
      stitch: 'satin',
    });
    const texts = objs.filter((o): o is DraftText => o.type === 'text');
    expect(texts).toHaveLength(3);
    const hs = texts.map((t) => objBox(t as unknown as DesignObject, m).h);
    [INCH['½'], INCH['⅜'], INCH['¼']].forEach((want, i) => {
      expect(Math.abs(hs[i]! - want) / want).toBeLessThan(0.05);
    });
    // #109: Caffeine has no digitised size for half-inch letters (tiny stops at 8.9 mm, KOR starts
    // at 13 mm), so that row is set in Excalibur, which is
    expect(texts.map((t) => t.font)).toEqual(['excalibur_KOR', 'caffeine_tiny', 'caffeine_tiny']);
    for (const t of texts) expect(t.size).toBeGreaterThanOrEqual(minSize(t.font));
    expect(texts.every((t) => t.text === 'Abc 123')).toBe(true);
  });

  it.each(ids)('%s: every letter row is at most 92 mm wide in the font it sews in (#75)', (id) => {
    const texts = buildTemplate(tpl(id), {}, hoopById('jumbo'), RED, m).filter(
      (o): o is DraftText => o.type === 'text',
    );
    expect(texts.length).toBeGreaterThan(0);
    for (const t of texts) {
      const { w } = objBox(t as unknown as DesignObject, m);
      expect(w, `${t.font} at ${t.size}`).toBeLessThanOrEqual(92 + 1e-6);
    }
  });
});
