import { describe, expect, it } from 'vitest';
import { aabb } from '../../src/canvas/geometry';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import { hoopById, type DesignObject } from '../../src/doc/model';
import { buildTemplate } from '../../src/templates/build';
import type { DraftText } from '../../src/templates/helpers';
import { WORK } from '../../src/templates/work';
import { checkExtremes } from './extremes';

const m: TextMeasurer = { width: (t) => t.length * 50 };
const RED: [number, number, number] = [200, 30, 40];
const tpl = (id: string) => WORK.find((t) => t.id === id)!;
const build = (id: string, v: Record<string, string> = {}, main = RED) =>
  buildTemplate(tpl(id), v, hoopById('medium'), main, m);
const box = (o: unknown) => aabb(o as DesignObject, m);

import { TEMPLATES } from '../../src/templates/build';
import { TPL_CATS } from '../../src/templates/helpers';

describe('work & school templates', () => {
  it('lists the four in legacy order, every one in Work & school', () => {
    expect(WORK.map((t) => t.id)).toEqual(['nurse', 'teacher', 'business', 'team']);
    expect(WORK.every((t) => t.cat === 'work')).toBe(true);
  });

  it('Team patch puts both texts inside the shield inner area', () => {
    const o = build('team');
    const [sh, a, b] = o.map(box) as number[][];
    const w = sh![2]! - sh![0]!;
    const h = sh![3]! - sh![1]!;
    // legacy's inner(shield, 18, 22, 82, 70) of the 10..90 x 4..96 drawing
    const x0 = sh![0]! + ((18 - 10) / 80) * w;
    const x1 = sh![0]! + ((82 - 10) / 80) * w;
    const y0 = sh![1]! + ((22 - 4) / 92) * h;
    const y1 = sh![1]! + ((70 - 4) / 92) * h;
    for (const t of [a!, b!]) {
      expect(t[0]).toBeGreaterThanOrEqual(x0 - 1e-6);
      expect(t[2]).toBeLessThanOrEqual(x1 + 1e-6);
      expect(t[1]).toBeGreaterThanOrEqual(y0 - 1e-6);
      expect(t[3]).toBeLessThanOrEqual(y1 + 1e-6);
    }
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
