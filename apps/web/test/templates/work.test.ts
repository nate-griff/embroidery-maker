import { describe, expect, it } from 'vitest';
import { aabb } from '../../src/canvas/geometry';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import { fontCSS } from '../../src/canvas/fonts';
import { hoopById, type DesignObject, type HoopId } from '../../src/doc/model';
import { buildTemplate, TEMPLATES } from '../../src/templates/build';
import { TPL_CATS } from '../../src/templates/helpers';
import { WORK } from '../../src/templates/work';
import { checkExtremes, extremesMeasurer, loadLegacy } from './extremes';

const m: TextMeasurer = { width: (t) => t.length * 50 };
const RED: [number, number, number] = [200, 30, 40];
const tpl = (id: string) => WORK.find((t) => t.id === id)!;
const build = (id: string, v: Record<string, string> = {}, main = RED) =>
  buildTemplate(tpl(id), v, hoopById('medium'), main, m);
const box = (o: unknown) => aabb(o as DesignObject, m);

describe('work & school templates', () => {
  it('lists the four in legacy order, every one in Work & school', () => {
    expect(WORK.map((t) => t.id)).toEqual(['nurse', 'teacher', 'business', 'team']);
    expect(WORK.every((t) => t.cat === 'work')).toBe(true);
  });

  // #75: on every hoop, with the default, short and long words, measured with real widths. #118:
  // words that reach fitT's 3 mm floor (a long small line on the Small hoop, or 30 W's anywhere)
  // grow the shield, so they stay inside it too.
  const long = { name: 'Mountain Lions', sub: 'Varsity softball 2025' };
  const full = { name: 'W'.repeat(30), sub: 'W'.repeat(30) };
  it.each(
    (['small', 'medium', 'jumbo', '200x300'] as HoopId[]).flatMap((hp) =>
      (
        [{}, { name: 'Al', sub: 'U9' }, long, full, { sub: 'W'.repeat(30) }] as Record<
          string,
          string
        >[]
      ).map((v) => [hp, JSON.stringify(v), v] as const),
    ),
  )('Team patch puts both texts inside the shield inner area (%s, %s)', async (hp, _w, v) => {
    const T = tpl('team');
    await loadLegacy(T);
    const meas = extremesMeasurer;
    const o = buildTemplate(T, v, hoopById(hp), RED, meas);
    const [sh, a, b] = o.map((x) => aabb(x as DesignObject, meas));
    const w = sh![2]! - sh![0]!;
    const h = sh![3]! - sh![1]!;
    // legacy's inner(shield, 18, 22, 82, 70) of the 10..90 x 4..96 drawing
    const x0 = sh![0]! + ((18 - 10) / 80) * w;
    const x1 = sh![0]! + ((82 - 10) / 80) * w;
    const y0 = sh![1]! + ((22 - 4) / 92) * h;
    const y1 = sh![1]! + ((70 - 4) / 92) * h;
    // The letters sit inside; an outline (which keeps its width on a small hoop) may lap by its width.
    for (const [i, t] of [a!, b!].entries()) {
      const tx = o[i + 1]!;
      const lap = (tx.type === 'text' && tx.outline ? tx.outlineW : 0) + 1e-6;
      expect(t[0]).toBeGreaterThanOrEqual(x0 - lap);
      expect(t[2]).toBeLessThanOrEqual(x1 + lap);
      expect(t[1]).toBeGreaterThanOrEqual(y0 - lap);
      expect(t[3]).toBeLessThanOrEqual(y1 + lap);
    }
  });

  it('the extremes checks measure legacy-font words with their real widths (#75)', async () => {
    await loadLegacy(tpl('team'));
    const w = (t: string) => extremesMeasurer.width(t, fontCSS('graduate'));
    expect(w('WWWW')).toBeGreaterThan(w('iiii') * 1.5);
  });

  it('Business logo has a rule between the name and the tagline, only with both', () => {
    expect(build('business').filter((x) => x.type === 'shape')).toHaveLength(1);
    expect(build('business', { name: 'Acme', tag: '' }).filter((x) => x.type === 'shape')).toEqual(
      [],
    );
  });

  it('Nurse and Teacher stack their picture over the words', () => {
    for (const id of ['nurse', 'teacher']) {
      const o = build(id);
      expect(o[0]!.type).toBe('shape');
      expect(box(o[0])[3]).toBeLessThanOrEqual(box(o[1])[1] + 1e-6);
    }
  });

  it.each(WORK.map((t) => [t.id, t] as const))(
    '%s stays inside the hoop with empty, default and very long words',
    (_id, T) => checkExtremes(T),
  );
});

describe('every template', () => {
  it('TEMPLATES is every list in category order, and no category is empty', () => {
    const order = TEMPLATES.map((t) => TPL_CATS.indexOf(t.cat));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    for (const c of TPL_CATS)
      expect(
        TEMPLATES.some((t) => t.cat === c),
        c,
      ).toBe(true);
    expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(TEMPLATES.length);
    expect(TEMPLATES).toHaveLength(39);
  });
});
