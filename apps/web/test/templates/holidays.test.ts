import { describe, expect, it } from 'vitest';
import { aabb } from '../../src/canvas/geometry';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import { hoopById, type DesignObject } from '../../src/doc/model';
import { buildTemplate } from '../../src/templates/build';
import { HOLIDAYS } from '../../src/templates/holidays';
import { checkExtremes } from './extremes';

const m: TextMeasurer = { width: (t) => t.length * 50 };
const RED: [number, number, number] = [200, 30, 40];
const tpl = (id: string) => HOLIDAYS.find((t) => t.id === id)!;
const build = (id: string, v: Record<string, string> = {}, main = RED) =>
  buildTemplate(tpl(id), v, hoopById('medium'), main, m);
const box = (o: unknown) => aabb(o as DesignObject, m);

describe('holiday templates', () => {
  it('lists the five in legacy order, every one in Holidays', () => {
    expect(HOLIDAYS.map((t) => t.id)).toEqual(['xmas', 'merry', 'boo', 'egg', 'valentine']);
    expect(HOLIDAYS.every((t) => t.cat === 'holiday')).toBe(true);
  });

  it('Christmas name is a green tree, a gold star above it and the name in Mountains of Christmas', () => {
    const o = build('xmas', { name: 'Noelle' }, [20, 20, 200]);
    expect(o[0]).toMatchObject({ kind: 'tree', color: [45, 140, 60] });
    expect(o[1]).toMatchObject({ kind: 'star', color: [205, 160, 40] });
    expect(o[2]).toMatchObject({ text: 'Noelle', font: 'mountains-of-christmas' });
    const [tree, star, nm] = o.map(box) as number[][];
    expect(star![1]).toBeLessThan(tree![1]!);
    expect(tree![3]).toBeLessThanOrEqual(nm![1]! + 1e-6);
    // #75: the star sits on the tip: it laps over the tree's top edge, centred on the tree, and
    // stays clear of the name
    expect(star![3]).toBeGreaterThan(tree![1]!);
    expect((star![0]! + star![2]!) / 2).toBeCloseTo((tree![0]! + tree![2]!) / 2, 6);
    expect(star![3]).toBeLessThan(nm![1]!);
  });

  it('Merry & Bright has a snowflake on each side of the two lines', () => {
    const o = build('merry');
    const flakes = o.filter((x) => x.type === 'shape');
    expect(flakes).toHaveLength(2);
    const texts = o.filter((x) => x.type === 'text').map(box) as number[][];
    const left = Math.min(...texts.map((b) => b[0]!));
    const right = Math.max(...texts.map((b) => b[2]!));
    expect(box(flakes[0])[2]).toBeLessThanOrEqual(left + 1e-6);
    expect(box(flakes[1])[0]).toBeGreaterThanOrEqual(right - 1e-6);
    expect(build('merry', { a: '', b: '' }).filter((x) => x.type === 'shape')).toEqual([]);
  });

  it('Boo keeps its white ghost and orange words whatever the main colour', () => {
    for (const main of [RED, [250, 250, 250], [10, 10, 10]] as [number, number, number][]) {
      const o = build('boo', {}, main);
      expect(o[0]).toMatchObject({
        kind: 'ghost',
        color: [250, 250, 250],
        outline: true,
        outlineColor: [35, 35, 35],
      });
      expect(o[1]).toMatchObject({ text: 'Boo!', color: [240, 130, 30], font: 'creepster' });
    }
  });

  it('Easter egg puts the name inside the egg', () => {
    const o = build('egg');
    const [e, t] = o.map(box) as number[][];
    expect(t![0]).toBeGreaterThanOrEqual(e![0]!);
    expect(t![2]).toBeLessThanOrEqual(e![2]!);
    expect(t![1]).toBeGreaterThanOrEqual(e![1]!);
    expect(t![3]).toBeLessThanOrEqual(e![3]!);
  });

  it('Heart message puts the words inside the heart', () => {
    const o = build('valentine');
    const [h, t] = o.map(box) as number[][];
    expect(t![0]).toBeGreaterThanOrEqual(h![0]!);
    expect(t![2]).toBeLessThanOrEqual(h![2]!);
    expect(t![3]).toBeLessThanOrEqual(h![3]!);
  });

  it.each(HOLIDAYS.map((t) => [t.id, t] as const))(
    '%s stays inside the hoop with empty, default and very long words',
    (_id, T) => checkExtremes(T),
  );
});
