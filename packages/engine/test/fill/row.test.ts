import { describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import { adjustStagger, stitchRow } from '../../src/fill/row';
import type { Pt } from '../../src/geometry/point';
import { loadTrace, toPt } from './traceFixtures';

const p = (x: number, y: number): Pt => ({ x, y });

function row(
  beg: Pt,
  end: Pt,
  angle: number,
  spacing: number,
  max: number,
  staggers: number,
  skipLast: boolean,
): Pt[] {
  const out: Pt[] = [];
  stitchRow(out, beg, end, angle, spacing, max, staggers, skipLast);
  return out;
}

describe('stitchRow against the heart trace (ruling R2)', () => {
  const t = loadTrace('heart');
  const { angle, row_spacing, max_stitch_length, staggers, skip_last } = t.input.params;
  const entries = t.rowStitches!;

  it('covers the first 20 segment edges of the path', () => {
    expect(entries).toHaveLength(20);
    for (const e of entries) expect(t.path!.filled[e.edge]![0].startsWith('segment')).toBe(true);
  });

  for (const [n, e] of entries.entries()) {
    it(`reproduces row ${n} (path edge ${e.edge})`, () => {
      const [, u, v] = t.path!.filled[e.edge]!;
      const out = row(toPt(u), toPt(v), angle, row_spacing, max_stitch_length, staggers, skip_last);
      expect(out.length).toBe(e.stitches.length);
      for (let i = 0; i < out.length; i++) {
        expect(Math.abs(out[i]!.x - e.stitches[i]![0])).toBeLessThanOrEqual(1e-9);
        expect(Math.abs(out[i]!.y - e.stitches[i]![1])).toBeLessThanOrEqual(1e-9);
      }
    });
  }
});

// Expected values are upstream stitch_row output (lib/stitches/fill.py) for the same arguments.
describe('stitchRow', () => {
  it('starts with beg twice, staggers by row, and ends on end', () => {
    expect(row(p(1, 0), p(10, 0), 0, 1, 4, 4, false)).toEqual([
      p(1, 0),
      p(1, 0),
      p(4, 0),
      p(8, 0),
      p(10, 0),
    ]);
    // row 3 of 4: phase 0.75, so the grid is offset by 3 px
    expect(row(p(10, 3), p(1, 3), 0, 1, 4, 4, false)).toEqual([
      p(10, 3),
      p(10, 3),
      p(7, 3),
      p(3, 3),
      p(1, 3),
    ]);
  });

  it('omits the end with skipLast', () => {
    expect(row(p(10, 3), p(1, 3), 0, 1, 4, 4, true)).toEqual([
      p(10, 3),
      p(10, 3),
      p(7, 3),
      p(3, 3),
    ]);
  });

  it('omits an end within 0.1 mm of the last stitch', () => {
    expect(row(p(1, 2), p(9, 2), 0.3, 1, 4, 1, false)).toEqual([
      p(1, 2),
      p(1, 2),
      p(4.653561133793573, 2),
      p(8.653561133793573, 2),
    ]);
  });

  it('appends one stitch when beg == end', () => {
    expect(row(p(2, 2), p(2, 2), 0.3, 1, 4, 4, false)).toEqual([p(2, 2)]);
    expect(row(p(0, 2), p(-0, 2), 0.3, 1, 4, 4, false)).toHaveLength(1);
  });

  it('treats staggers = 0 as 1', () => {
    expect(row(p(1, 2), p(9, 2), 0.3, 1, 4, 0, false)).toEqual(
      row(p(1, 2), p(9, 2), 0.3, 1, 4, 1, false),
    );
    expect(adjustStagger(p(5.5, 7.25), 0.4, 0.9, 3, 0)).toEqual(
      adjustStagger(p(5.5, 7.25), 0.4, 0.9, 3, 1),
    );
  });
});

describe('stitchRow guards', () => {
  it('throws InvalidPlanError for a stitch length that cannot advance', () => {
    expect(() => row(p(0, 0), p(5, 0), 0, 1, 0, 4, false)).toThrow(InvalidPlanError);
    expect(() => row(p(0, 0), p(5, 0), 0, 1, NaN, 4, false)).toThrow(InvalidPlanError);
  });

  it('throws InvalidPlanError for a row spacing that is not positive and finite (#33)', () => {
    for (const spacing of [0, -1, NaN, Infinity]) {
      expect(() => row(p(0, 0), p(5, 0), 0, spacing, 3, 4, false)).toThrow(InvalidPlanError);
      expect(() => adjustStagger(p(1, 1), 0, spacing, 3, 4)).toThrow(InvalidPlanError);
    }
  });
});
