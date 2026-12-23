import { describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import type { Pt } from '../../src/geometry/point';
import type { Thread } from '../../src/plan/types';
import {
  DEFAULT_STROKE,
  estimateStrokeStitches,
  MAX_RUNNING_STITCHES,
  stitchStroke,
  strokeParamsFromAttributes,
  type StrokeParams,
} from '../../src/elements/stroke';
import { DEFAULT_LOCK } from '../../src/stitchPlan/types';
import { beanStitch, evenRunningStitch } from '../../src/stitches/runningStitch';

const P = (x: number, y: number): Pt => ({ x, y });
const color: Thread = { rgb: [10, 20, 30], name: 'test' };
const line = [P(0, 0), P(10, 0)];
const run = (polys: Pt[][], over: Partial<StrokeParams> = {}) =>
  stitchStroke(polys, { ...DEFAULT_STROKE, ...over }, color);

describe('stitchStroke running', () => {
  it('10 mm line with defaults: one group of 5 stitches with default locks', () => {
    const g = run([line]);
    expect(g).toHaveLength(1);
    expect(g[0]!.stitches).toHaveLength(5);
    expect(g[0]!.lockStart).toEqual(DEFAULT_LOCK);
    expect(g[0]!.lockEnd).toEqual(DEFAULT_LOCK);
    expect(g[0]!.color).toBe(color);
    expect(g[0]!.forceLock).toBe(false);
  });
  it('repeats: 3 gives 3 x 5 stitches', () => {
    expect(run([line], { repeats: 3 })[0]!.stitches).toHaveLength(15);
  });
  it('repeats < 1 behaves as 1; fractional is floored', () => {
    expect(run([line], { repeats: 0 })[0]!.stitches).toHaveLength(5);
    expect(run([line], { repeats: 2.9 })[0]!.stitches).toHaveLength(10);
  });
  it('beanRepeats [1] triples the pattern', () => {
    const base = evenRunningStitch(line, [2.5], 0.2);
    expect(run([line], { beanRepeats: [1] })[0]!.stitches).toEqual(beanStitch(base, [1]));
    expect(run([line], { beanRepeats: [1] })[0]!.stitches).toHaveLength(1 + 4 * 3);
  });
  it('two polylines give two groups', () => {
    expect(run([line, [P(0, 5), P(10, 5)]])).toHaveLength(2);
  });
  it('passes minJumpLengthMM and forceLock through', () => {
    const g = run([line], { minJumpLengthMM: 3, forceLock: true })[0]!;
    expect(g.minJumpLengthMM).toBe(3);
    expect(run([line], { minStitchLengthMM: 0.5 })[0]!.minStitchLengthMM).toBe(0.5);
    expect('minStitchLengthMM' in run([line])[0]!).toBe(false);
    expect(g.forceLock).toBe(true);
  });
});

describe('stitchStroke manual', () => {
  const pts = [P(0, 0), P(1, 1), P(5, 0)];
  it('stitches equal the input points, locks null', () => {
    const g = run([pts], { method: 'manual' })[0]!;
    expect(g.stitches).toEqual(pts);
    expect(g.lockStart).toBeNull();
    expect(g.lockEnd).toBeNull();
  });
  it('forceLock keeps the locks', () => {
    const g = run([pts], { method: 'manual', forceLock: true })[0]!;
    expect(g.lockStart).toEqual(DEFAULT_LOCK);
    expect(g.lockEnd).toEqual(DEFAULT_LOCK);
    expect(g.forceLock).toBe(true);
  });
  it('bean repeats still apply', () => {
    expect(run([pts], { method: 'manual', beanRepeats: [1] })[0]!.stitches).toEqual(
      beanStitch(pts, [1]),
    );
  });
});

describe('degenerate input', () => {
  const p = P(3, 3);
  it.each([
    ['empty polyline', [[]]],
    ['single point', [[p]]],
    ['repeated point', [[p, p, p]]],
    ['near duplicate', [[p, P(3 + 1e-12, 3)]]],
    ['no polylines', []],
  ])('%s gives no group', (_n, polys) => {
    expect(run(polys as Pt[][])).toEqual([]);
    expect(run(polys as Pt[][], { method: 'manual' })).toEqual([]);
  });
  it('mixed input keeps only the valid group', () => {
    const g = run([[p], line, [p, p]]);
    expect(g).toHaveLength(1);
    expect(g[0]!.stitches).toHaveLength(5);
  });
});

describe('validation', () => {
  it.each([[[NaN]], [[Infinity]], [[]], [[0]], [[-1]]])('rejects stitchLengthMM %j', (l) => {
    expect(() => run([line], { stitchLengthMM: l })).toThrow(InvalidPlanError);
  });
  it('rejects stitchLengthMM even for manual', () => {
    expect(() => run([line], { method: 'manual', stitchLengthMM: [NaN] })).toThrow(
      InvalidPlanError,
    );
  });
  it('accepts a stitch length <= 0 in manual mode, which never reads it (#14, decided)', () => {
    // Ink/Stitch sews a manual stroke's own points whatever its running_stitch_length_mm says
    for (const l of [0, -1]) {
      expect(run([line], { method: 'manual', stitchLengthMM: [l] })[0]!.stitches).toEqual(line);
    }
  });
  it.each([NaN, Infinity, -Infinity])('rejects repeats %s', (r) => {
    expect(() => run([line], { repeats: r })).toThrow(InvalidPlanError);
  });
  it('rejects non-finite tolerance', () => {
    expect(() => run([line], { toleranceMM: NaN })).toThrow(InvalidPlanError);
  });
  it('rejects non-finite polyline coordinates', () => {
    expect(() => run([[P(0, 0), P(NaN, 1)]])).toThrow(InvalidPlanError);
    expect(() => run([[P(0, 0), P(Infinity, 1)]], { method: 'manual' })).toThrow(InvalidPlanError);
  });
  it('rejects bad bean repeats', () => {
    expect(() => run([line], { beanRepeats: [-1] })).toThrow(InvalidPlanError);
  });
});

describe('strokeParamsFromAttributes', () => {
  const attrs = (o: Record<string, string>) =>
    strokeParamsFromAttributes(
      Object.fromEntries(Object.entries(o).map(([k, v]) => [`inkstitch:${k}`, v])),
    );
  it('no attributes is DEFAULT_STROKE', () => {
    expect(strokeParamsFromAttributes({})).toEqual(DEFAULT_STROKE);
  });
  it('ties drop the locks', () => {
    const none = attrs({ ties: '3' });
    expect(none.lockStart).toBeNull();
    expect(none.lockEnd).toBeNull();
    expect(attrs({ ties: '2' }).lockStart).toBeNull();
    expect(attrs({ ties: '2' }).lockEnd).not.toBeNull();
    const forced = attrs({ ties: '1', force_lock_stitches: 'true' });
    expect(forced.lockStart).not.toBeNull();
    expect(forced.lockEnd).not.toBeNull();
    expect(forced.forceLock).toBe(true);
  });
  it('lists, repeats, tolerance and min jump', () => {
    expect(attrs({ running_stitch_length_mm: '2 3' }).stitchLengthMM).toEqual([2, 3]);
    expect(attrs({ bean_stitch_repeats: '1 2' }).beanRepeats).toEqual([1, 2]);
    expect(attrs({ repeats: '2.7' }).repeats).toBe(2);
    expect(attrs({ repeats: '0' }).repeats).toBe(1);
    expect(attrs({ running_stitch_tolerance_mm: '0.4' }).toleranceMM).toBe(0.4);
    expect(attrs({ min_jump_stitch_length_mm: '3' }).minJumpLengthMM).toBe(3);
    expect(attrs({ min_stitch_length_mm: '0.5' }).minStitchLengthMM).toBe(0.5);
    expect('minStitchLengthMM' in attrs({ min_stitch_length_mm: '' })).toBe(false);
    expect(attrs({ stroke_method: 'manual_stitch' }).method).toBe('manual');
  });
  it('invalid numbers fall back to defaults', () => {
    expect(attrs({ running_stitch_length_mm: 'x' }).stitchLengthMM).toEqual([2.5]);
  });
  it('an unsupported method throws InvalidPlanError', () => {
    expect(() => attrs({ stroke_method: 'ripple_stitch' })).toThrow(InvalidPlanError);
  });
});

describe('stitchStroke work budget (#48)', () => {
  it('the estimate is an upper bound on the stitches made, with repeats and bean repeats', () => {
    const wiggle = Array.from({ length: 200 }, (_, i) => P(i * 0.7, Math.sin(i / 3) * 4));
    for (const over of [
      {},
      { repeats: 3 },
      { beanRepeats: [0, 2] },
      { stitchLengthMM: [1, 3] },
      { method: 'manual' as const, beanRepeats: [1] },
    ]) {
      const params = { ...DEFAULT_STROKE, ...over };
      const made = run([wiggle, line], over).reduce((n, g) => n + g.stitches.length, 0);
      expect(estimateStrokeStitches([wiggle, line], params)).toBeGreaterThanOrEqual(made);
    }
  });
  it('a hoop-sized outline is far under the budget', () => {
    const square = [P(0, 0), P(400, 0), P(400, 400), P(0, 400), P(0, 0)];
    const p = { ...DEFAULT_STROKE, stitchLengthMM: [1], repeats: 3, beanRepeats: [2] };
    expect(estimateStrokeStitches([square], p)).toBeLessThan(MAX_RUNNING_STITCHES / 10);
  });
  it('refuses a huge running stitch before stitching it', () => {
    // 10 km at 1 mm: about 10 million stitches
    const huge = [P(0, 0), P(1e7, 0)];
    expect(() => run([huge], { stitchLengthMM: [1] })).toThrow(InvalidPlanError);
    expect(() => run([huge], { stitchLengthMM: [1] })).toThrow(/^running stitch: too much work:/);
  });
  it('counts every polyline of the element, repeats and bean repeats together', () => {
    const km = [P(0, 0), P(1e6, 0)]; // about 400 000 stitches at 2.5 mm each, by the estimate 800 000
    expect(() => run([km])).not.toThrow();
    expect(() => run([km, km, km])).toThrow(/^running stitch: too much work:/);
    expect(() => run([km], { repeats: 3 })).toThrow(/^running stitch: too much work:/);
    expect(() => run([km], { beanRepeats: [1] })).toThrow(/^running stitch: too much work:/);
  });
  it('refuses absurd lengths (Infinity) as over the budget', () => {
    const far = [P(-1.7e308, 0), P(1.7e308, 0)];
    expect(() => run([far])).toThrow(/^running stitch: too much work: about unbounded/);
  });
  it('still names a bad stitch length or bean repeat first', () => {
    expect(() => run([[P(0, 0), P(1e7, 0)]], { stitchLengthMM: [0] })).toThrow(
      /invalid stitch length/,
    );
    expect(() => run([[P(0, 0), P(1e7, 0)]], { beanRepeats: [-1] })).toThrow(
      /invalid bean stitch repeat/,
    );
  });
});
