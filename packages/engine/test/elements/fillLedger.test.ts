// Issue #37: stitchFill hands every tatami pass of an element one work ledger, loaded with all the
// passes' estimates (after pull compensation) before the first pass runs.
import { describe, expect, it, vi } from 'vitest';
import { stitchFill } from '../../src/elements/fill';
import * as tatami from '../../src/fill/tatami';
import { DEFAULT_FILL } from '../../src/fill/types';
import type { Pt } from '../../src/geometry/point';
import { useCountingGeom } from '../helpers/countingGeom';

vi.mock('../../src/fill/tatami', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/fill/tatami')>();
  return { ...real, tatamiFill: vi.fn(real.tatamiFill) };
});

const counter = useCountingGeom();
const P = (x: number, y: number): Pt => ({ x, y });
const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [
  P(x0, y0),
  P(x1, y0),
  P(x1, y1),
  P(x0, y1),
  P(x0, y0),
];

describe('the element work ledger', () => {
  it('is one ledger for every pass, loaded before the first, charged as they run', () => {
    const spy = vi.mocked(tatami.tatamiFill);
    const real = spy.getMockImplementation()!;
    const calls: { ledger: tatami.FillWorkLedger | undefined; work: number }[] = [];
    spy.mockImplementation((...a) => {
      calls.push({ ledger: a[3], work: a[3]?.work ?? NaN });
      return real(...a);
    });
    const r = stitchFill(
      [rect(0, 0, 10, 10), rect(20, 0, 30, 10)],
      { ...DEFAULT_FILL, pullCompMM: [0.3, 0.3] },
      { rgb: [0, 0, 0], name: 'black' },
      counter.geom(),
    );
    expect(r.groups).toHaveLength(4);
    expect(calls).toHaveLength(4);
    const ledger = calls[0]!.ledger!;
    expect(ledger).toBeInstanceOf(tatami.FillWorkLedger);
    expect(ledger.passes).toBe(4);
    for (const c of calls) expect(c.ledger).toBe(ledger);
    // loaded with every pass's estimate before the first runs, then only added to
    expect(calls[0]!.work).toBeGreaterThan(0);
    for (let i = 1; i < calls.length; i++) {
      expect(calls[i]!.work).toBeGreaterThanOrEqual(calls[i - 1]!.work);
    }
    expect(ledger.work).toBeGreaterThanOrEqual(calls[3]!.work);
  });
});
