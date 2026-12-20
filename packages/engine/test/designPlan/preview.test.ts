// elementsPreview: engine elements as drawable areas and lines, for the canvas (Stage 8a, R4).
import { describe, expect, it } from 'vitest';
import { elementsPreview } from '../../src/designPlan/preview';
import type { EngineElement } from '../../src/elements/sequence';
import { DEFAULT_STROKE } from '../../src/elements/stroke';
import { DEFAULT_FILL } from '../../src/fill/types';
import type { Pt } from '../../src/geometry/point';
import type { Subpath } from '../../src/geometry/svgPath';
import type { RGB } from '../../src/plan/types';
import { DEFAULT_SATIN } from '../../src/satin/types';

const RGB_A: RGB = [10, 20, 30];
const RGB_B: RGB = [200, 100, 0];
const RGB_C: RGB = [0, 150, 75];
const thread = (rgb: RGB) => ({ rgb, name: 'x' });

const square = (x0: number, y0: number, s: number): Pt[] => [
  { x: x0, y: y0 },
  { x: x0 + s, y: y0 },
  { x: x0 + s, y: y0 + s },
  { x: x0, y: y0 + s },
];
const line = (a: Pt, b: Pt): Subpath => ({
  start: a,
  segments: [{ kind: 'line', to: b }],
  closed: false,
});

const fill: EngineElement = {
  kind: 'fill',
  rings: [square(0, 0, 10), square(3, 3, 4)],
  params: { ...DEFAULT_FILL },
  color: thread(RGB_A),
};
const satin: EngineElement = {
  kind: 'satin',
  subpaths: [
    line({ x: 0, y: 0 }, { x: 10, y: 0 }),
    line({ x: 0, y: 2 }, { x: 10, y: 2 }),
    line({ x: 5, y: -0.5 }, { x: 5, y: 2.5 }),
  ],
  params: { ...DEFAULT_SATIN },
  color: thread(RGB_B),
};
const stroke: EngineElement = {
  kind: 'stroke',
  polylines: [
    [
      { x: 0, y: 0 },
      { x: 5, y: 5 },
    ],
  ],
  params: { ...DEFAULT_STROKE },
  color: thread(RGB_C),
};

describe('elementsPreview', () => {
  it('gives a fill one evenodd area with the same rings, so a hole stays open', () => {
    const parts = elementsPreview([fill]);
    expect(parts).toEqual([{ kind: 'area', rings: fill.rings, rgb: RGB_A, fillRule: 'evenodd' }]);
  });

  it('gives a two-rail satin with rungs one nonzero area between its rails', () => {
    const parts = elementsPreview([satin]);
    expect(parts).toHaveLength(1);
    const p = parts[0]!;
    expect(p.kind).toBe('area');
    if (p.kind !== 'area') return;
    expect(p.fillRule).toBe('nonzero');
    expect(p.rings).toHaveLength(1);
    const ring = p.rings[0]!;
    expect(ring[0]!.x).toBeCloseTo(0, 6);
    expect(ring[0]!.y).toBeCloseTo(0, 6);
    expect(ring[ring.length - 1]!.x).toBeCloseTo(0, 6);
    expect(ring[ring.length - 1]!.y).toBeCloseTo(2, 6);
    // rail 0 runs out along y = 0, rail 1 comes back along y = 2
    expect(ring.some((q) => Math.abs(q.x - 10) < 1e-6 && Math.abs(q.y) < 1e-6)).toBe(true);
    expect(ring.some((q) => Math.abs(q.x - 10) < 1e-6 && Math.abs(q.y - 2) < 1e-6)).toBe(true);
  });

  it("draws a satin that doesn't classify as a line of its subpaths", () => {
    const one: EngineElement = { ...satin, subpaths: [line({ x: 0, y: 0 }, { x: 4, y: 0 })] };
    expect(elementsPreview([one])).toEqual([
      {
        kind: 'line',
        lines: [
          [
            { x: 0, y: 0 },
            { x: 4, y: 0 },
          ],
        ],
        rgb: RGB_B,
        from: 'satin',
      },
    ]);
  });

  it('gives a stroke one line', () => {
    expect(elementsPreview([stroke])).toEqual([
      { kind: 'line', lines: stroke.polylines, rgb: RGB_C, from: 'stroke' },
    ]);
  });

  it("carries each element's colour, in order", () => {
    expect(elementsPreview([fill, satin, stroke]).map((p) => p.rgb)).toEqual([RGB_A, RGB_B, RGB_C]);
  });

  it('gives [] for no elements', () => {
    expect(elementsPreview([])).toEqual([]);
  });
});
