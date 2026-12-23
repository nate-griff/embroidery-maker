// #112: the grating rows and travel grid a tatami pass shares with the next pass over the same
// shape. Kept or not, the stitches are the same, number for number.
import { beforeEach, describe, expect, it } from 'vitest';
import { stitchFill } from '../../src/elements/fill';
import { fillParamsFor } from '../../src/design/fabric-map';
import { FABRICS } from '../../src/design/fabrics';
import {
  FILL_PREP_MEMO_SIZE,
  fillPrepMemoClear,
  fillPrepMemoStats,
  memoFillPrep,
} from '../../src/fill/prepMemo';
import { DEFAULT_FRAME } from '../../src/fill/types';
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
