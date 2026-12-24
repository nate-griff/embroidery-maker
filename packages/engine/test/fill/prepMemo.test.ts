// #112: the grating rows and travel grid a tatami pass shares with the next pass over the same
// shape. Kept or not, the stitches are the same, number for number.
import { beforeEach, describe, expect, it } from 'vitest';
import { stitchFill } from '../../src/elements/fill';
import { fillParamsFor } from '../../src/design/fabric-map';
import { FABRICS } from '../../src/design/fabrics';
import {
  FILL_PREP_MEMO_SIZE,
  FillPassMemo,
  fillPrepMemoClear,
  fillPrepMemoStats,
  memoFillPrep,
} from '../../src/fill/prepMemo';
import {
  FILL_WORK_BUDGET,
  FillWorkLedger,
  tatamiFill,
  type TatamiArgs,
} from '../../src/fill/tatami';
import { DEFAULT_FRAME, PIXELS_PER_MM as MM } from '../../src/fill/types';
import type { Geom } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import { useCountingGeom } from '../helpers/countingGeom';

const counter = useCountingGeom();
const geom = (): Geom => counter.geom();

const ring = (cx: number, cy: number, r: number, n = 40): Pt[] =>
  Array.from({ length: n }, (_, i) => ({
    x: cx + r * Math.cos((2 * Math.PI * i) / n),
    y: cy + r * Math.sin((2 * Math.PI * i) / n),
  }));
const square = (x0: number, y0: number, s: number): Pt[] => [
  { x: x0, y: y0 },
  { x: x0 + s, y: y0 },
  { x: x0 + s, y: y0 + s },
  { x: x0, y: y0 + s },
];

beforeEach(() => fillPrepMemoClear());

describe('memoFillPrep', () => {
  it('hands the same value back for the same shape and question, and computes anew otherwise', () => {
    const g = geom();
    const a = g.polygon(square(0, 0, 10));
    const b = g.polygon(square(0, 0, 10));
    const c = g.polygon(square(0, 0, 10.000000001));
    try {
      let runs = 0;
      const value = () => ({ run: ++runs });
      const first = memoFillPrep(g, a, 'q', value);
      expect(memoFillPrep(g, b, 'q', value)).toBe(first);
      expect(memoFillPrep(g, b, 'other', value)).not.toBe(first);
      expect(memoFillPrep(g, c, 'q', value)).not.toBe(first);
      expect(runs).toBe(3);
      expect(fillPrepMemoStats()).toMatchObject({ hits: 1, misses: 3 });
    } finally {
      g.dispose(a, b, c);
    }
  });

  it('tells a polygon with a hole from two polygons with the same rings', () => {
    const g = geom();
    const holed = g.polygon(square(0, 0, 10), [square(3, 3, 2)]);
    const two = g.multiPolygon([
      { shell: square(0, 0, 10), holes: [] },
      { shell: square(3, 3, 2), holes: [] },
    ]);
    try {
      const v1 = memoFillPrep(g, holed, 'q', () => 1);
      const v2 = memoFillPrep(g, two, 'q', () => 2);
      expect([v1, v2]).toEqual([1, 2]);
    } finally {
      g.dispose(holed, two);
    }
  });

  it('keeps nothing a compute threw, and at most FILL_PREP_MEMO_SIZE values', () => {
    const g = geom();
    const shapes = Array.from({ length: FILL_PREP_MEMO_SIZE + 3 }, (_, i) =>
      g.polygon(square(i * 20, 0, 10)),
    );
    try {
      expect(() =>
        memoFillPrep(g, shapes[0]!, 'q', () => {
          throw new Error('no');
        }),
      ).toThrow('no');
      expect(fillPrepMemoStats().size).toBe(0);
      for (const s of shapes) memoFillPrep(g, s, 'q', () => 0);
      expect(fillPrepMemoStats().size).toBe(FILL_PREP_MEMO_SIZE);
    } finally {
      g.dispose(...shapes);
    }
  });
});

describe('a fill stitched twice with other contexts (the check, then the plan)', () => {
  it('reuses the rows and travel grid and gives the stitches it gives with nothing kept', () => {
    const g = geom();
    // a disc with a hole: underlay, pull compensation and underpathing travel all run
    const rings = [ring(10, 10, 9), ring(12, 9, 3).reverse()];
    const params = fillParamsFor(FABRICS.woven, 'normal');
    const color = { rgb: [0, 0, 0] as [number, number, number], name: 'black' };
    const contexts = [
      { frame: DEFAULT_FRAME },
      {
        frame: DEFAULT_FRAME,
        previousStitch: { x: -5, y: 3 },
        next: { kind: 'point' as const, point: { x: 30, y: 25 } },
      },
    ];
    const fresh = contexts.map((ctx) => {
      fillPrepMemoClear();
      return stitchFill(rings, params, color, g, ctx).groups;
    });
    fillPrepMemoClear();
    const kept = contexts.map((ctx) => stitchFill(rings, params, color, g, ctx).groups);
    expect(kept).toEqual(fresh);
    expect(fresh[0]).not.toEqual(fresh[1]);
    expect(fillPrepMemoStats().hits).toBeGreaterThan(0);
  });
});

describe('FillPassMemo (#112: a replan keeps the passes whose shape and context did not change)', () => {
  const rings = [ring(10, 10, 9), ring(12, 9, 3).reverse()];
  const params = fillParamsFor(FABRICS.woven, 'normal');
  const color = { rgb: [0, 0, 0] as [number, number, number], name: 'black' };
  const inContext = {
    frame: DEFAULT_FRAME,
    previousStitch: { x: -5, y: 3 },
    next: { kind: 'point' as const, point: { x: 30, y: 25 } },
  };

  it('hands a pass back for the same shape and context, and stitches another context anew', () => {
    const g = geom();
    const want = stitchFill(rings, params, color, g, inContext).groups;
    const other = stitchFill(rings, params, color, g, { frame: DEFAULT_FRAME }).groups;
    const passes = new FillPassMemo();
    const first = stitchFill(rings, params, color, g, { ...inContext, passes }).groups;
    const { misses } = passes.stats();
    expect(misses).toBeGreaterThan(1); // underlay and top
    const again = stitchFill(rings, params, color, g, { ...inContext, passes }).groups;
    expect(passes.stats()).toMatchObject({ hits: misses, misses });
    expect(first).toEqual(want);
    expect(again).toEqual(want);
    // the stitches handed back are copies: changing them changes nothing kept
    again[0]!.stitches[0]!.x = 1e6;
    expect(stitchFill(rings, params, color, g, { ...inContext, passes }).groups).toEqual(want);
    // another start: every pass is stitched again
    expect(stitchFill(rings, params, color, g, { frame: DEFAULT_FRAME, passes }).groups).toEqual(
      other,
    );
    expect(passes.stats().misses).toBe(2 * misses);
  });

  it("charges a kept pass's work again, so a ledger throws where the pass would", () => {
    const g = geom();
    // a 20 mm comb of 5 teeth whose sides carry 200 vertices each: 5 runs a row over the teeth,
    // which the pass charges its ledger with (as in tatami.test.ts)
    const side = (x: number, y0: number, y1: number): Pt[] =>
      Array.from({ length: 200 }, (_, k) => ({ x: x * MM, y: (y0 + ((y1 - y0) * k) / 200) * MM }));
    const comb: Pt[] = [{ x: 0, y: 0 }];
    for (let i = 0; i < 5; i++) {
      comb.push(...side(i * 4, 0, 20), ...side(i * 4 + 2, 20, 2));
      if (i === 4) comb.push(...side(i * 4 + 2, 2, 0));
      else comb.push({ x: (i * 4 + 4) * MM, y: 2 * MM });
    }
    comb.push({ x: 0, y: 0 });
    const shape = g.polygon(comb.reverse());
    try {
      const args: TatamiArgs = {
        angle: 0,
        rowSpacing: 0.25 * MM,
        endRowSpacing: null,
        maxStitchLength: 4 * MM,
        runningStitchLength: 2.5 * MM,
        runningStitchTolerance: 0.2 * MM,
        staggers: 4,
        skipLast: false,
        underpath: false,
        gapFillRows: 0,
        pullCompPx: [0, 0],
        pullCompPercent: [0, 0],
        start: { x: 0, y: 0 },
      };
      const fresh = new FillWorkLedger(0, 1);
      const want = tatamiFill(g, shape, args, fresh);
      expect(fresh.work).toBeGreaterThan(0);
      const passes = new FillPassMemo();
      expect(tatamiFill(g, shape, args, new FillWorkLedger(0, 1), undefined, passes)).toEqual(want);
      const kept = new FillWorkLedger(0, 1);
      expect(tatamiFill(g, shape, args, kept, undefined, passes)).toEqual(want);
      expect(passes.stats().hits).toBe(1);
      expect(kept.work).toBe(fresh.work);
      // a ledger the pass takes over the budget throws the same with the pass kept or not
      const full = (): FillWorkLedger => new FillWorkLedger(FILL_WORK_BUDGET - fresh.work / 2, 1);
      let message = '';
      try {
        tatamiFill(g, shape, args, full());
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message).toMatch(/^fill too large: work .* over 1 pass/);
      expect(() => tatamiFill(g, shape, args, full(), undefined, passes)).toThrow(message);
    } finally {
      g.dispose(shape);
    }
  });
});
