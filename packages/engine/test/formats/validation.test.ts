import { describe, expect, it } from 'vitest';
import { pythonSetOrder } from '../../src/formats/pecPalette';
import {
  FORMATS,
  InvalidPlanError,
  readEmbroidery,
  writeEmbroidery,
  type FormatId,
  type RGB,
  type StitchPlan,
} from '../../src/index';

const FORMAT_IDS = Object.keys(FORMATS) as FormatId[];

/** A two-stitch plan with one coordinate of the second stitch replaced by `v`. */
function planWith(axis: 'x' | 'y', v: number): StitchPlan {
  const second = { x: 10, y: 10, cmd: 'stitch' as const };
  second[axis] = v;
  return {
    records: [{ x: 0, y: 0, cmd: 'stitch' }, second, { x: 10, y: 10, cmd: 'end' }],
    threads: [{ rgb: [10, 20, 30], name: 'a' }],
  };
}

const twoColors = (a: RGB, b: RGB): StitchPlan => ({
  records: [
    { x: 0, y: 0, cmd: 'stitch' },
    { x: 20, y: 0, cmd: 'stitch' },
    { x: 20, y: 0, cmd: 'color' },
    { x: 20, y: 20, cmd: 'stitch' },
    { x: 20, y: 20, cmd: 'end' },
  ],
  threads: [
    { rgb: a, name: 'a' },
    { rgb: b, name: 'b' },
  ],
});

describe('plan validation at the writer boundary', () => {
  for (const fmt of FORMAT_IDS) {
    describe(fmt, () => {
      for (const axis of ['x', 'y'] as const) {
        for (const v of [NaN, Infinity, -Infinity]) {
          it(`rejects ${axis} = ${v} with InvalidPlanError`, () => {
            expect(() => writeEmbroidery(fmt, planWith(axis, v))).toThrow(InvalidPlanError);
          });
        }
      }

      it('rejects a non-finite coordinate on a command record too', () => {
        const plan = planWith('x', 10);
        plan.records.splice(2, 0, { x: NaN, y: 0, cmd: 'trim' });
        expect(() => writeEmbroidery(fmt, plan)).toThrow(InvalidPlanError);
      });

      it('rejects a null or non-object record with InvalidPlanError, not a TypeError', () => {
        for (const bad of [null, undefined, 7, 'stitch']) {
          const plan = planWith('x', 10);
          (plan.records as unknown[])[1] = bad;
          expect(() => writeEmbroidery(fmt, plan), String(bad)).toThrow(InvalidPlanError);
        }
      });

      it('rejects an unknown command', () => {
        const plan = planWith('x', 10);
        (plan.records[1] as { cmd: string }).cmd = 'sequin';
        expect(() => writeEmbroidery(fmt, plan)).toThrow(InvalidPlanError);
      });

      for (const bad of [NaN, Infinity, -Infinity]) {
        it(`rejects a thread component of ${bad}`, () => {
          expect(() => writeEmbroidery(fmt, twoColors([10, 20, 30], [bad, 0, 0]))).toThrow(
            InvalidPlanError,
          );
        });
      }

      it('rounds (half to even) and clamps out-of-range thread components', () => {
        // Negative, above 255 and fractional components must terminate and be written as the
        // rounded, clamped color (never wrapped).
        const plan = twoColors([300, -5, 127.5], [-0.4, 255.6, 2.5]);
        const bytes = writeEmbroidery(fmt, plan);
        const back = readEmbroidery(`a.${FORMATS[fmt].ext}`, bytes);
        expect(back.threads).toHaveLength(2);
        const same = writeEmbroidery(fmt, twoColors([255, 0, 128], [0, 255, 2]));
        expect(bytes).toEqual(same);
      });
    });
  }

  it('keeps a typed error that names the bad record', () => {
    try {
      writeEmbroidery('dst', planWith('y', NaN));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(InvalidPlanError);
      expect((e as Error).name).toBe('InvalidPlanError');
      expect((e as Error).message).toMatch(/record 1/);
    }
  });

  it('terminates writePES for the 12-thread brute-force case with negative colors', () => {
    const records: StitchPlan['records'] = [];
    const threads: StitchPlan['threads'] = [];
    for (let i = 0; i < 12; i++) {
      if (i > 0) records.push({ x: i * 10, y: 0, cmd: 'color' });
      records.push({ x: i * 10, y: 0, cmd: 'stitch' }, { x: i * 10 + 5, y: 0, cmd: 'stitch' });
      threads.push({ rgb: [-i * 2, -1, -100], name: `t${i}` });
    }
    records.push({ x: 115, y: 0, cmd: 'end' });
    expect(() => writeEmbroidery('pes', { records, threads })).not.toThrow();
  });
});

describe('pythonSetOrder', () => {
  it('terminates and keeps every distinct item when hashes are negative', () => {
    // A negative hash used to settle perturb at -1 and cycle on even slots forever.
    const items = Array.from({ length: 12 }, (_, i) => ({
      hash: -2 * (i + 1),
      key: `k${i}`,
    }));
    const out = pythonSetOrder(items);
    expect(out).toHaveLength(12);
    expect(new Set(out.map((o) => o.key)).size).toBe(12);
  });
});
