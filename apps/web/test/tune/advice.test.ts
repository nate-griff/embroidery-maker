import { FABRICS } from '@em/engine';
import { describe, expect, it } from 'vitest';
import { strings } from '../../src/strings';
import { PROBLEMS, testChanges, testQuestions } from '../../src/tune/advice';
import { INCH } from '../../src/templates/testers';

describe('testQuestions', () => {
  it('builds the fleece list with rings and no circle', () => {
    expect(testQuestions('fleece').qs.map((q) => q.k)).toEqual([
      'bars',
      'gap',
      'pucker',
      'rings',
      'dens',
      'letters',
      'back',
      'nest',
    ]);
  });
  it('gives knit a circle with two number boxes and no rings', () => {
    const { qs } = testQuestions('knit');
    const c = qs.find((q) => q.k === 'circle');
    expect(c?.nums?.map((n) => n[0])).toEqual(['cw', 'ch']);
    expect(qs.some((q) => q.k === 'rings')).toBe(false);
    expect(c?.q).toBe('Gold circle: measure it (it should be 26 mm both ways).');
    expect(qs.find((q) => q.k === 'dens')?.q).toContain('Purple squares');
  });
  it('lists woven bar widths then All look good', () => {
    const bars = testQuestions('woven').qs[0]!;
    expect(bars.opts?.map((o) => o[1])).toEqual([
      '1.5 mm',
      '2.5 mm',
      '4 mm',
      '6 mm',
      '8 mm',
      'All look good',
    ]);
    expect(testQuestions('woven').qs.find((q) => q.k === 'dens')?.opts?.[0]).toEqual([
      'light',
      'Light',
    ]);
  });
});

describe('testChanges', () => {
  const w = FABRICS.woven;
  it('reads bars and gap', () => {
    const r = testChanges('woven', w, { bars: '4', gap: 'gap' });
    expect(Object.keys(r.changes)).toEqual(['satMax', 'pull']);
    expect(r.changes.satMax).toBe(4.5);
    expect(r.changes.pull).toBeCloseTo(0.35);
    expect(r.tips).toEqual([]);
    expect(testChanges('woven', w, { bars: 'all' }).changes.satMax).toBe(9);
  });
  it('handles puckering, with and without a density answer', () => {
    const lots = testChanges('woven', w, { pucker: 'lots' });
    expect(lots.changes.ul).toBe(16);
    expect(lots.changes.dens).toBeCloseTo(1.07);
    expect(lots.tips).toEqual(['pucker']);
    const some = testChanges('woven', w, { pucker: 'some', dens: 'dense' });
    expect(some.changes.ul).toBe(18);
    expect(some.changes.dens).toBeCloseTo(0.8);
  });
  it('reads the knit circle', () => {
    const k = FABRICS.knit;
    const a = testChanges('knit', k, { cw: '24', ch: '26' });
    expect(a.changes.pull).toBeCloseTo(0.5);
    expect(a.tips).toEqual(['stretch']);
    const b = testChanges('knit', k, { cw: '24', ch: '25.5' });
    expect(b.changes.pull).toBeCloseTo(0.5);
    expect(b.tips).toEqual([]);
  });
  it('reads the rings', () => {
    const r = testChanges('fleece', FABRICS.fleece, { rings: 'neither' });
    expect(r.changes.edgeRun).toBe(true);
    expect(r.changes.satUl).toBe(10);
    expect(r.tips).toEqual(['thinLine']);
  });
  it('reads letters', () => {
    const { spec } = testQuestions('woven');
    expect(testChanges('woven', w, { letters: 'none' }).changes.minLetter).toBeCloseTo(
      INCH[spec.letters[0]!] * 1.15,
    );
    expect(testChanges('woven', w, { letters: spec.letters[1] }).changes.minLetter).toBe(
      INCH[spec.letters[1]!],
    );
  });
  it('turns back and nest answers into tips only', () => {
    expect(testChanges('woven', w, { back: 'front', nest: 'yes' })).toEqual({
      changes: {},
      tips: ['topTight', 'nest'],
    });
    expect(testChanges('woven', w, { back: 'none' }).tips).toEqual(['topLoose']);
  });
});

describe('PROBLEMS', () => {
  it('lists the twelve in order', () => {
    expect(PROBLEMS.map((p) => p.k)).toEqual([
      'gap',
      'fat',
      'thin',
      'stiff',
      'pucker',
      'loopy',
      'blocky',
      'sink',
      'letters',
      'nest',
      'front',
      'back',
    ]);
  });
  it('nudges one step', () => {
    const stiff = PROBLEMS.find((p) => p.k === 'stiff')!;
    const r = stiff.fix!(FABRICS.woven);
    expect(r.ul).toBe(22);
    expect(r.dens).toBeCloseTo(1.06);
  });
  it('leaves machine problems to a tip', () => {
    for (const [k, tip] of [
      ['nest', 'nest'],
      ['front', 'topTight'],
      ['back', 'topLoose'],
    ] as const) {
      const p = PROBLEMS.find((x) => x.k === k)!;
      expect(p.fix).toBeNull();
      expect(p.tip).toBe(tip);
    }
  });
  it('has no markup in any advice string', () => {
    const all: string[] = [...Object.values(strings.tune.tips), ...PROBLEMS.map((p) => p.label)];
    for (const [k, q] of testQuestions('knit').qs.entries()) {
      void k;
      all.push(q.q, ...(q.opts ?? []).map((o) => o[1]), ...(q.nums ?? []).map((o) => o[1]));
    }
    for (const t of ['woven', 'fleece', 'towel'] as const)
      for (const q of testQuestions(t).qs) all.push(q.q);
    for (const s of all) expect(s).not.toContain('<');
  });
});
