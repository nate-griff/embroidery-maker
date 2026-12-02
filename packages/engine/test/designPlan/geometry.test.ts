import { beforeAll, describe, expect, it } from 'vitest';
import type { ShapeObject } from '../../src/design/types';
import { DEFAULT_FILL } from '../../src/fill/types';
import { DEFAULT_SATIN } from '../../src/satin/types';
import { DEFAULT_STROKE } from '../../src/elements/stroke';
import type { EngineElement } from '../../src/elements/sequence';
import {
  borderRegion,
  inkRegion,
  objectMatrix,
  shapeRings,
  transformElements,
} from '../../src/designPlan/geometry';
import { defaultShapeOutline } from '../../src/export/shapeOutline';
import { loadGeometry, type Geom } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';

let g: Geom;
beforeAll(async () => {
  g = await loadGeometry();
}, 30_000);

const shape = (over: Partial<ShapeObject>): ShapeObject => ({
  id: 1,
  type: 'shape',
  kind: 'square',
  x: 0,
  y: 0,
  rot: 0,
  w: 10,
  h: 10,
  color: [0, 0, 0],
  filled: true,
  outline: false,
  outlineColor: [0, 0, 0],
  outlineW: 1,
  ...over,
});

const bounds = (rings: Pt[][]): number[] => {
  const xs = rings.flat().map((p) => p.x);
  const ys = rings.flat().map((p) => p.y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const shoelace = (r: Pt[]): number => {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!;
    const q = r[(i + 1) % r.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
};
/** Area of the region the rings bound (evenodd), through GEOS. */
function area(rings: Pt[][]): number {
  const polys = rings.map((r) => g.polygon(r));
  let acc = g.emptyCollection();
  for (const p of polys) {
    const n = g.symDifference(acc, p);
    g.dispose(acc, p);
    acc = n;
  }
  const a = g.area(acc);
  g.dispose(acc);
  return a;
}

describe('objectMatrix', () => {
  it('translates, rotates and flips', () => {
    const m = objectMatrix({ id: 1, x: 5, y: 5, rot: 90, flip: true });
    // flip: (1,0) -> (-1,0); rotate 90 cw (y down): (-1,0) -> (0,-1); move
    expect(m[0] * 1 + m[4]).toBeCloseTo(5, 9);
    expect(m[1] * 1 + m[5]).toBeCloseTo(4, 9);
  });
});

describe('shapeRings', () => {
  it('places a rotated 20x10 rectangle in hoop mm', () => {
    const r = shapeRings(shape({ w: 20, h: 10, x: 5, y: 5, rot: 90 }), defaultShapeOutline, g)!;
    const b = bounds(r);
    [0, -5, 10, 15].forEach((v, i) => expect(b[i]).toBeCloseTo(v, 6));
  });

  it('flip mirrors x about the centre', () => {
    const pts: [number, number][] = [
      [-0.5, -0.5],
      [0.5, -0.5],
      [-0.5, 0.5],
    ];
    const base = shape({ kind: 'custom', pts, x: 20, w: 10, h: 10 });
    const a = bounds(shapeRings(base, defaultShapeOutline, g)!);
    const f = bounds(shapeRings({ ...base, flip: true }, defaultShapeOutline, g)!);
    // mirrored about x = 20, the bounds are the same box
    expect(f[0]).toBeCloseTo(a[0]!, 6);
    expect(f[2]).toBeCloseTo(a[2]!, 6);
    const triangleAt = (r: Pt[][], x: number, y: number) => {
      const h = g.polygon(r[0]!);
      const pt = g.point({ x, y });
      const inside = g.preparedContains(g.prepare(h), pt);
      g.dispose(h, pt);
      return inside;
    };
    // the triangle's right angle is at the bottom-left; flipped it is at the bottom-right
    expect(triangleAt(shapeRings(base, defaultShapeOutline, g)!, 15.5, 4)).toBe(true);
    expect(triangleAt(shapeRings(base, defaultShapeOutline, g)!, 24.5, 4)).toBe(false);
    expect(triangleAt(shapeRings({ ...base, flip: true }, defaultShapeOutline, g)!, 24.5, 4)).toBe(
      true,
    );
  });

  it('a band has one hole', () => {
    const R = 10;
    const r = shapeRings(
      shape({ kind: 'band', w: 2 * R, h: 2 * R, inner: 0.5 }),
      defaultShapeOutline,
      g,
    )!;
    expect(r).toHaveLength(2);
    const [big, small] = r.map(shoelace).sort((a, b) => b - a);
    const rr = R * 0.5;
    expect((big! - small!) / (Math.PI * (R * R - rr * rr))).toBeCloseTo(1, 1);
    expect(Math.abs((big! - small!) / (Math.PI * (R * R - rr * rr)) - 1)).toBeLessThan(0.01);
    expect(area(r)).toBeGreaterThan(0);
  });

  it('is null for an unknown kind and for a speck', () => {
    expect(shapeRings(shape({ kind: 'heart' }), defaultShapeOutline, g)).toBeNull();
    expect(shapeRings(shape({ w: 0.05, h: 0.05 }), defaultShapeOutline, g)).toBeNull();
  });
});

describe('borderRegion', () => {
  it('is the band around a 20 mm square', () => {
    const r = shapeRings(shape({ w: 20, h: 20 }), defaultShapeOutline, g)!;
    const band = borderRegion(r, 2, g);
    expect(Math.abs(area(band) / 160 - 1)).toBeLessThan(0.01);
  });
  it('is empty for no width', () => {
    expect(
      borderRegion(
        [
          [
            { x: 0, y: 0 },
            { x: 1, y: 0 },
            { x: 1, y: 1 },
          ],
        ],
        0,
        g,
      ),
    ).toEqual([]);
  });
});

describe('inkRegion', () => {
  const line = (
    y: number,
  ): { start: Pt; segments: { kind: 'line'; to: Pt }[]; closed: boolean } => ({
    start: { x: 0, y },
    segments: [{ kind: 'line', to: { x: 10, y } }],
    closed: false,
  });
  const satin: EngineElement = {
    kind: 'satin',
    subpaths: [line(0), line(2)],
    params: { ...DEFAULT_SATIN },
    color: { rgb: [0, 0, 0], name: 'k' },
  };
  it('covers a satin between its rails', () => {
    expect(Math.abs(area(inkRegion([satin], g)) / 20 - 1)).toBeLessThan(0.01);
  });
  it('covers a fill and a stroke', () => {
    const sq = [
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 4, y: 4 },
      { x: 0, y: 4 },
      { x: 0, y: 0 },
    ];
    const fill: EngineElement = {
      kind: 'fill',
      rings: [sq],
      params: { ...DEFAULT_FILL },
      color: { rgb: [0, 0, 0], name: 'k' },
    };
    expect(area(inkRegion([fill], g))).toBeCloseTo(16, 6);
    const stroke: EngineElement = {
      kind: 'stroke',
      polylines: [
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
      ],
      params: { ...DEFAULT_STROKE },
      color: { rgb: [0, 0, 0], name: 'k' },
    };
    const a = area(inkRegion([stroke], g));
    expect(a).toBeGreaterThan(10 * 0.4 * 0.98);
    expect(a).toBeLessThan(10 * 0.4 + 0.2);
  });
});

describe('transformElements', () => {
  it('moves points and turns fill angles', () => {
    const fill: EngineElement = {
      kind: 'fill',
      rings: [
        [
          { x: 1, y: 0 },
          { x: 2, y: 0 },
          { x: 2, y: 1 },
        ],
      ],
      params: { ...DEFAULT_FILL, angleDeg: 30 },
      color: { rgb: [0, 0, 0], name: 'k' },
    };
    const [out] = transformElements([fill], objectMatrix({ id: 1, x: 10, y: 0, rot: 90 })) as [
      Extract<EngineElement, { kind: 'fill' }>,
    ];
    expect(out.rings[0]![0]!.x).toBeCloseTo(10, 9);
    expect(out.rings[0]![0]!.y).toBeCloseTo(1, 9);
    expect(out.params.angleDeg).toBeCloseTo(300, 9);
    expect(fill.rings[0]![0]!.x).toBe(1);
    const [fl] = transformElements(
      [fill],
      objectMatrix({ id: 1, x: 0, y: 0, rot: 0, flip: true }),
    ) as [Extract<EngineElement, { kind: 'fill' }>];
    expect(fl.params.angleDeg).toBeCloseTo(150, 9);
  });
});
