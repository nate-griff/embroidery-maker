import { describe, expect, it } from 'vitest';
import {
  blockCount,
  countCommands,
  maxStitchLength,
  planBounds,
  threadLengthsMM,
} from '../../src/plan/stats';
import type { Command, StitchPlan, StitchRecord } from '../../src/plan/types';

const rec = (cmd: Command, x: number, y: number): StitchRecord => ({ x, y, cmd });

// trim/color/end carry the needle position (30,40) and (100,10) but have no position meaning.
const fixture: StitchPlan = {
  records: [
    rec('stitch', 0, 0),
    rec('stitch', 30, 40),
    rec('trim', 30, 40),
    rec('color', 30, 40),
    rec('jump', 100, 0),
    rec('stitch', 100, 10),
    rec('end', 100, 10),
  ],
  threads: [
    { rgb: [0, 0, 0], name: 'a' },
    { rgb: [255, 0, 0], name: 'b' },
  ],
};

describe('plan stats', () => {
  it('countCommands tallies every command', () => {
    expect(countCommands(fixture)).toEqual({
      stitch: 3,
      jump: 1,
      trim: 1,
      color: 1,
      stop: 0,
      end: 1,
    });
  });

  it('planBounds covers stitch and jump records only', () => {
    expect(planBounds(fixture)).toEqual([0, 0, 100, 40]);
  });

  it('planBounds ignores the position carried by non-positioned records', () => {
    const plan: StitchPlan = {
      records: [rec('stitch', 0, 0), rec('trim', 9999, -9999), rec('end', 9999, -9999)],
      threads: [],
    };
    expect(planBounds(plan)).toEqual([0, 0, 0, 0]);
  });

  it('planBounds is null with no positioned records', () => {
    expect(planBounds({ records: [], threads: [] })).toBeNull();
    expect(planBounds({ records: [rec('end', 5, 5)], threads: [] })).toBeNull();
  });

  it('maxStitchLength measures from the previous positioned record and skips jumps', () => {
    expect(maxStitchLength(fixture)).toBe(50);
  });

  it('maxStitchLength measures a stitch following a jump from the jump target', () => {
    const plan: StitchPlan = {
      records: [rec('stitch', 0, 0), rec('jump', 1000, 0), rec('stitch', 1030, 40)],
      threads: [],
    };
    expect(maxStitchLength(plan)).toBe(50);
  });

  it('maxStitchLength is 0 for an empty plan', () => {
    expect(maxStitchLength({ records: [], threads: [] })).toBe(0);
  });

  it('threadLengthsMM sums stitch distances per block in mm', () => {
    expect(threadLengthsMM(fixture)).toEqual([5, 1]);
  });

  it('blockCount is 1 + color records, or 0 with no stitches', () => {
    expect(blockCount(fixture)).toBe(2);
    expect(blockCount({ records: [], threads: [] })).toBe(0);
    expect(blockCount({ records: [rec('end', 0, 0)], threads: [] })).toBe(0);
  });
});
