import { describe, expect, it } from 'vitest';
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
