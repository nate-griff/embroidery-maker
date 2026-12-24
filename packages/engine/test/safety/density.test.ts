// #35: stitch density maps, needle holes per grid cell of a finished plan.
import { describe, expect, it } from 'vitest';
import type { StitchPlan, StitchRecord } from '../../src/plan/types';
import { findDenseSpots } from '../../src/safety/checks';
import { densityDifference, densityMap, densityPeakPerMM2 } from '../../src/safety/density';

const r = (cmd: StitchRecord['cmd'], x: number, y: number): StitchRecord => ({ cmd, x, y });
const plan = (records: StitchRecord[]): StitchPlan => ({
  threads: [{ rgb: [0, 0, 0], name: 'black' }],
  records,
});

describe('densityMap', () => {
  it('counts the stitch records in each cell, not jumps, trims or colour changes', () => {
    // 0.1 mm units: three holes in cell (0, 0), one in (1, 0) and one in (-1, -1) at 1 mm
    const m = densityMap(
      plan([
        r('jump', 5, 5),
        r('stitch', 1, 1),
        r('stitch', 9, 9),
        r('stitch', 0, 0),
        r('trim', 5, 5),
        r('stitch', 10, 0),
        r('color', 5, 5),
        r('stitch', -0.5, -9),
        r('end', 0, 0),
      ]),
    );
    expect(m.cellMM).toBe(1);
    expect(m.holes).toBe(5);
    expect(m.peak).toBe(3);
    expect(m.cells.get('0,0')).toEqual({ ix: 0, iy: 0, holes: 3 });
    expect(m.cells.get('1,0')?.holes).toBe(1);
    expect(m.cells.get('-1,-1')?.holes).toBe(1);
    expect(m.cells.size).toBe(3);
    expect(densityPeakPerMM2(m)).toBe(3);
    // 2 mm cells: cell (0, 0) runs from 0 to 2 mm, so it holds the first two
    const coarse = densityMap(
      plan([r('stitch', 1, 1), r('stitch', 19, 19), r('stitch', 20, 0)]),
      2,
    );
    expect(coarse.cells.get('0,0')?.holes).toBe(2);
    expect(coarse.cells.get('1,0')?.holes).toBe(1);
    expect(densityPeakPerMM2(coarse)).toBe(0.5);
  });

  it('refuses a cell that is not a positive finite size', () => {
    for (const bad of [0, -1, NaN, Infinity])
      expect(() => densityMap(plan([]), bad)).toThrow(RangeError);
  });

  it('gives findDenseSpots its cells (a 46-hole pile is a spot, 45 is not)', () => {
    const pile = (n: number) => Array.from({ length: n }, () => r('stitch', 15, 25));
    expect(findDenseSpots(plan(pile(46)))).toEqual({
      hot: 1,
      worst: 46,
      spots: [{ x: 1.5, y: 2.5, count: 46 }],
    });
    expect(findDenseSpots(plan(pile(45)))).toEqual({ hot: 0, worst: 45, spots: [] });
  });
});

describe('densityDifference', () => {
  const a = densityMap(plan([r('stitch', 1, 1), r('stitch', 2, 2), r('stitch', 15, 1)]));
  const b = densityMap(plan([r('stitch', 1, 1), r('stitch', 25, 1)]));

  it('is the holes that differ cell by cell over all the holes', () => {
    // cell (0,0): 2 against 1, (1,0): 1 against 0, (2,0): 0 against 1: 3 of 5 holes differ
    expect(densityDifference(a, b)).toBeCloseTo(3 / 5, 12);
    expect(densityDifference(b, a)).toBeCloseTo(3 / 5, 12);
    expect(densityDifference(a, a)).toBe(0);
    expect(densityDifference(densityMap(plan([])), densityMap(plan([])))).toBe(0);
    expect(densityDifference(a, densityMap(plan([])))).toBe(1);
  });

  it('refuses maps of different cell sizes', () => {
    expect(() => densityDifference(a, densityMap(plan([]), 2))).toThrow(RangeError);
  });
});
