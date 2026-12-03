import { describe, expect, it, vi } from 'vitest';
import { bitmapObj } from '../canvas/bitmapObj';
import { planKey } from '../../src/plan/key';
import { docOf, square, words } from './fixtures';

describe('planKey', () => {
  it('is the same for the same design under another name', () => {
    expect(planKey(docOf([square(), words()], { name: 'Towel' }))).toBe(
      planKey(docOf([square(), words()], { name: 'Pillow' })),
    );
  });

  it('changes when an object moves', () => {
    expect(planKey(docOf([square({ x: 1 })]))).not.toBe(planKey(docOf([square({ x: 2 })])));
  });

  it('changes with the hoop and the fabric', () => {
    const base = planKey(docOf([square()]));
    expect(planKey(docOf([square()], { hoop: 'jumbo' }))).not.toBe(base);
    expect(planKey(docOf([square()], { fabric: 'knit' }))).not.toBe(base);
  });

  it('ignores runtime keys starting with _ (the fit size)', () => {
    expect(planKey(docOf([words({ _fit: 31 })]))).toBe(planKey(docOf([words()])));
  });

  it("changes with the fabric's tuning, for that fabric only", () => {
    const woven = docOf([square()]);
    const knit = docOf([square()], { fabric: 'knit' });
    expect(planKey(woven, { woven: { pull: 0.35 } })).not.toBe(planKey(woven));
    expect(planKey(knit, { woven: { pull: 0.35 } })).toBe(planKey(knit));
  });

  it('treats a value equal to the preset as no tuning', () => {
    const woven = docOf([square()]);
    expect(planKey(woven, { woven: { pull: 0.25 } })).toBe(planKey(woven));
  });

  it('is a string', () => {
    expect(typeof planKey(docOf([]))).toBe('string');
  });
});

describe('planKey of a picture', () => {
  const pic = (pixels: number[]) => bitmapObj(2, 2, pixels);

  it('changes when one label changes', () => {
    expect(planKey(docOf([pic([0, 1, -1, 1])]))).not.toBe(planKey(docOf([pic([0, 1, -1, 0])])));
    expect(planKey(docOf([pic([0, 1, -1, 1])]))).toBe(planKey(docOf([pic([0, 1, -1, 1])])));
  });

  it('stringifies a labels array once, however often it is keyed', () => {
    const o = pic([0, 1, -1, 1]);
    const spy = vi.spyOn(JSON, 'stringify');
    planKey(docOf([o]));
    planKey(docOf([{ ...o, x: 5 }]));
    const labelCalls = spy.mock.calls.filter((c) => c[0] === o.labels).length;
    spy.mockRestore();
    expect(labelCalls).toBe(1);
  });
});
