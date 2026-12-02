import { describe, expect, it } from 'vitest';
import type { StitchesObject } from '../../src/design/types';
import { stitchesGroups } from '../../src/designPlan/stitchFile';
import { countCommands } from '../../src/plan/stats';
import { assemblePlanDetailed } from '../../src/stitchPlan/assemble';
import type { StitchGroup } from '../../src/stitchPlan/types';

const RED: [number, number, number] = [200, 0, 0];
const BLUE: [number, number, number] = [0, 0, 200];

// prettier-ignore
/**
 * Two colours, 0.1 mm units, x -100..100 and y -50..50 (20 × 10 mm). Colour 0: a jump, 3 stitches,
 * a trim, a jump and 2 stitches. Colour 1: a stitch with no stitch before it (a jump, as legacy
 * reads it), 2 stitches, a jump in mid-run and 2 stitches. 9 stitches, 4 jumps, 1 trim.
 */
const DATA = [
  -100, -50, 1,   -50, -50, 0,   0, -50, 0,   50, -50, 0,
  0, 0, 2,
  -100, 0, 1,   -50, 0, 0,   0, 0, 0,
  0, 0, 3,
  0, 50, 0,   50, 50, 0,   100, 50, 0,
  100, 0, 1,   100, -50, 0,   50, -50, 0,
];

const file = (over: Partial<StitchesObject> = {}): StitchesObject => ({
  id: 4,
  type: 'stitches',
  x: 5,
  y: -3,
  rot: 0,
  data: DATA,
  colors: [RED, BLUE],
  baseW: 20,
  baseH: 10,
  scale: 1,
  ...over,
});

const bounds = (gs: StitchGroup[]): [number, number, number, number] => {
  const ps = gs.flatMap((g) => g.stitches);
  const xs = ps.map((p) => p.x);
  const ys = ps.map((p) => p.y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
/** Stitches that sew: every point of a group but the one it jumps to. */
const sewn = (gs: StitchGroup[]): number => gs.reduce((n, g) => n + g.stitches.length - 1, 0);
const colours = (gs: StitchGroup[]): string[] => [...new Set(gs.map((g) => g.color.rgb.join(',')))];

describe('stitchesGroups', () => {
  it('keeps the stitches, colours, jumps and trims at scale 1', () => {
    const gs = stitchesGroups(file());
    expect(sewn(gs)).toBe(9);
    // each jump starts a group; the trim and the mid-run jump end one
    expect(gs).toHaveLength(4);
    expect(gs.filter((g) => g.trimAfter)).toHaveLength(1);
    expect(gs.filter((g) => g.jumpAfter)).toHaveLength(1);
    expect(colours(gs)).toEqual([RED.join(','), BLUE.join(',')]);
    // R9: no lock stitches
    for (const g of gs) expect([g.lockStart, g.lockEnd, g.asIs]).toEqual([null, null, true]);
    // centred on the file's stitch bounds, moved to (x, y)
    const [x0, y0, x1, y1] = bounds(gs);
    expect([x0, y0, x1, y1].map((v) => +v.toFixed(9))).toEqual([-5, -8, 15, 2]);
  });

  it('scales 2 and rotates 90 degrees: same counts, bounds turned and doubled', () => {
    const plain = stitchesGroups(file());
    const gs = stitchesGroups(file({ scale: 2, rot: 90 }));
    expect(sewn(gs)).toBe(sewn(plain));
    expect(gs).toHaveLength(plain.length);
    expect(colours(gs)).toEqual(colours(plain));
    expect(gs.map((g) => [!!g.trimAfter, !!g.jumpAfter])).toEqual(
      plain.map((g) => [!!g.trimAfter, !!g.jumpAfter]),
    );
    const [x0, y0, x1, y1] = bounds(gs);
    // 10 mm tall becomes 20 mm wide, 20 mm wide becomes 40 mm tall, about (5, -3)
    expect([x0, y0, x1, y1].map((v) => +v.toFixed(9))).toEqual([-5, -23, 15, 17]);
    // the first stitch (-10, -5) mm at scale 2 is (-20, -10); turned 90° clockwise, (10, -20)
    expect(gs[0]!.stitches[0]!.x).toBeCloseTo(5 + 10, 9);
    expect(gs[0]!.stitches[0]!.y).toBeCloseTo(-3 - 20, 9);
  });

  it('mirrors left to right when flipped', () => {
    const gs = stitchesGroups(file({ flip: true, x: 0, y: 0 }));
    expect(gs[0]!.stitches[0]!.x).toBeCloseTo(10, 9);
    expect(gs[0]!.stitches[0]!.y).toBeCloseTo(-5, 9);
  });

  it('assembles into jumps, a trim and a colour change, with no lock stitches', () => {
    const { plan, ties, asIs } = assemblePlanDetailed(stitchesGroups(file({ scale: 2, rot: 90 })));
    const c = countCommands(plan);
    expect(c.jump).toBe(4);
    expect(c.trim).toBe(1);
    expect(c.color).toBe(1);
    expect(ties.every((t) => !t)).toBe(true);
    expect(plan.threads.map((t) => t.rgb)).toEqual([RED, BLUE]);
    // each jump lands on its run's first point, so the plan has the file's 9 stitches exactly
    expect(c.stitch).toBe(9);
    expect(asIs).toEqual(plan.records.map((q) => q.cmd === 'stitch'));
  });

  it('drops a jump at the very end, which goes nowhere', () => {
    const gs = stitchesGroups(file({ data: [...DATA, 0, 0, 1] }));
    expect(gs).toHaveLength(4);
    expect(gs.at(-1)!.jumpAfter).toBeUndefined();
  });

  it('moves a trim after a jump that sewed nothing onto the run before the jump', () => {
    // prettier-ignore
    const data = [0, 0, 1, 10, 0, 0, 20, 0, 0,   50, 0, 1,   0, 0, 2,   60, 0, 1, 70, 0, 0];
    const gs = stitchesGroups(file({ data }));
    expect(gs.map((g) => [g.stitches.length, !!g.trimAfter, !!g.jumpAfter])).toEqual([
      [3, true, false],
      [2, false, false],
    ]);
  });

  it('gives nothing for an empty file and survives a missing colour', () => {
    expect(stitchesGroups(file({ data: [] }))).toEqual([]);
    const gs = stitchesGroups(file({ colors: [RED] }));
    expect(gs.at(-1)!.color.rgb).toEqual([0, 0, 0]);
  });
});
