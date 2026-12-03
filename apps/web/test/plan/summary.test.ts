import type { PlanStats } from '@em/engine';
import { describe, expect, it } from 'vitest';
import { totalYards, yards, yardsOf } from '../../src/plan/summary';

describe('yards', () => {
  it('converts mm to yards', () => expect(yardsOf(914.4)).toBe(1));
  it('adds 25% and rounds up', () => expect(yards(914.4)).toBe(2));
  it('is at least 1', () => expect(yards(1)).toBe(1));
  it('totals per colour, each rounded', () => {
    const stats = {
      threads: [{ lengthMM: 914.4 }, { lengthMM: 1 }, { lengthMM: 1828.8 }],
    } as unknown as PlanStats;
    expect(totalYards(stats)).toBe(2 + 1 + 3);
  });
});
