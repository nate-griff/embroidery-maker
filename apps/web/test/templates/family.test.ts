import { describe, expect, it } from 'vitest';
import { aabb } from '../../src/canvas/geometry';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import { hoopById, type DesignObject } from '../../src/doc/model';
import { buildTemplate } from '../../src/templates/build';
import type { DraftText } from '../../src/templates/helpers';
import { FAMILY } from '../../src/templates/family';
import { checkExtremes } from './extremes';

const m: TextMeasurer = { width: (t) => t.length * 50 };
const RED: [number, number, number] = [200, 30, 40];
const tpl = (id: string) => FAMILY.find((t) => t.id === id)!;
const build = (id: string, v: Record<string, string> = {}, main = RED) =>
  buildTemplate(tpl(id), v, hoopById('medium'), main, m);
const box = (o: unknown) => aabb(o as DesignObject, m);

describe('family & gift templates', () => {
  it('lists the five in legacy order, every one in Family & gifts', () => {
    expect(FAMILY.map((t) => t.id)).toEqual(['mr-mrs', 'baby', 'est', 'pet', 'home']);
    expect(FAMILY.every((t) => t.cat === 'family')).toBe(true);
  });

  it('keeps legacy fonts', () => {
    expect(FAMILY.flatMap((t) => t.fonts).sort()).toEqual(
      expect.arrayContaining(['great-vibes', 'cinzel', 'pacifico', 'quicksand', 'luckiest']),
    );
  });

  it('Mr & Mrs is the two words with a heart between them, the date underneath', () => {
    const o = build('mr-mrs');
    expect(o.map((x) => (x.type === 'text' ? x.text : (x as { kind: string }).kind))).toEqual([
      'Mr',
      'heart',
      'Mrs',
      '06.14.2025',
    ]);
    const [a, h, b, d] = o.map(box) as number[][];
    expect(a![2]).toBeLessThanOrEqual(h![0]! + 1e-6);
    expect(h![2]).toBeLessThanOrEqual(b![0]! + 1e-6);
    expect(d![1]).toBeGreaterThan(a![3]!);
  });

  it('Mr & Mrs leaves the heart out unless there are two words to part', () => {
    const one = build('mr-mrs', { a: '', b: 'Mrs', date: '' });
    expect(one.filter((x) => x.type === 'shape')).toEqual([]);
  });

  it('Mr & Mrs with only a date centres the date in the hoop (#75)', () => {
    const o = build('mr-mrs', { a: '', b: '', date: '06.14.2025' });
    expect(o.map((x) => x.type)).toEqual(['text']);
    const [x0, y0, x1, y1] = box(o[0]);
    expect((x0! + x1!) / 2).toBeCloseTo(0, 6);
    expect((y0! + y1!) / 2).toBeCloseTo(0, 6);
  });

  it('Baby name has the moon and sparkle above the name above the small line', () => {
    const o = build('baby');
    expect(o.map((x) => (x.type === 'shape' ? x.kind : x.text))).toEqual([
      'moon',
      'sparkle',
      'Noah',
      '3.12.2025 · 7 lb 4 oz',
    ]);
    const [moon, , nm, inf] = o.map(box) as number[][];
    expect(moon![3]).toBeLessThanOrEqual(nm![1]! + 1e-6);
    expect(nm![3]).toBeLessThanOrEqual(inf![1]! + 1e-6);
  });

  it('Grandma est. puts a rule on each side of the small line, and none without it', () => {
    const o = build('est');
    const lines = o.filter((x) => x.type === 'shape');
    expect(lines).toHaveLength(2);
    expect(lines[0]!.x).toBeLessThan(0);
    expect(lines[1]!.x).toBeGreaterThan(0);
    expect(build('est', { name: 'Gran', est: '' }).filter((x) => x.type === 'shape')).toEqual([]);
  });

  it('Pet name arches the name over a paw with a bone under it', () => {
    const o = build('pet');
    expect(o.map((x) => x.type === 'shape' && x.kind)).toEqual(['paw', false, 'bone']);
    expect((o[1] as DraftText).arch).toBeGreaterThan(0);
  });

  it('Home sweet home stacks the house over the words', () => {
    const o = build('home');
    expect(o[0]).toMatchObject({ kind: 'house' });
    expect(box(o[0])[3]).toBeLessThanOrEqual(box(o[1])[1] + 1e-6);
  });

  it.each(FAMILY.map((t) => [t.id, t] as const))(
    '%s stays inside the hoop with empty, default and very long words',
    (_id, T) => checkExtremes(T),
  );
});
