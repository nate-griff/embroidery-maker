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
import type { Geom } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import { useCountingGeom } from '../helpers/countingGeom';

// every test is leak-checked (test/helpers/countingGeom.ts), so the error paths below prove that
// a GEOS failure frees what was made (#65)
const counter = useCountingGeom();
let g: Geom;
beforeAll(() => {
  g = counter.geom();
});

/** `g` with one operation failing on its `n`-th call (1-based), as a GEOS failure would. */
function failing(op: keyof Geom, n = 1): Geom {
  let calls = 0;
  return new Proxy(g, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver) as unknown;
      if (prop !== op || typeof v !== 'function') return v;
      return (...args: unknown[]) => {
        if (++calls === n) throw new Error(`GEOS ${String(op)} failed`);
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}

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
      const prep = g.prepare(h);
      const inside = g.preparedContains(prep, pt);
      g.disposePrepared(prep);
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
    const [outer, hole] = [...r].sort((a, b) => shoelace(b) - shoelace(a));
    const rr = R * 0.5;
    // each ring is its circle (flattened to 0.05 mm), centred on the shape
    expect(Math.abs(shoelace(outer!) / (Math.PI * R * R) - 1)).toBeLessThan(0.01);
    expect(Math.abs(shoelace(hole!) / (Math.PI * rr * rr) - 1)).toBeLessThan(0.01);
    for (const p of outer!) expect(Math.abs(Math.hypot(p.x, p.y) - R)).toBeLessThan(0.06);
    for (const p of hole!) expect(Math.abs(Math.hypot(p.x, p.y) - rr)).toBeLessThan(0.06);
    // read evenodd, the inner ring is a hole: the region is the annulus
    expect(Math.abs(area(r) / (Math.PI * (R * R - rr * rr)) - 1)).toBeLessThan(0.01);
  });

  it('nonzero: an opposite-winding inner ring is a hole, a same-winding one is solid', () => {
    const outer: [number, number][] = [
      [-0.5, -0.5],
      [0.5, -0.5],
      [0.5, 0.5],
      [-0.5, 0.5],
    ];
    const inner: [number, number][] = [
      [-0.25, -0.25],
      [0.25, -0.25],
      [0.25, 0.25],
      [-0.25, 0.25],
    ];
    const base = shape({ kind: 'custom', w: 20, h: 20, rings: [outer, inner] });
    // evenodd is implied by `rings`, so draw the rings through a plain outline to test nonzero
    const draw = (rs: [number, number][][]) =>
      shapeRings(
        { ...base, rings: undefined },
        (o, sink) => {
          for (const ring of rs) {
            ring.forEach(([x, y], i) =>
              i ? sink.lineTo(x * o.w, y * o.h) : sink.moveTo(x * o.w, y * o.h),
            );
            sink.closePath();
          }
          return true;
        },
        g,
      )!;
    const reversed = [...inner].reverse();
    const holed = draw([outer, reversed]);
    expect(holed).toHaveLength(2);
    expect(area(holed)).toBeCloseTo(400 - 100, 6);
    const solid = draw([outer, inner]);
    expect(solid).toHaveLength(1);
    expect(area(solid)).toBeCloseTo(400, 6);
  });

  it('nonzero fills a self-intersecting ring by winding (a figure eight keeps both lobes)', () => {
    const r = shapeRings(
      shape({ kind: 'x', w: 10, h: 10 }),
      (o, sink) => {
        sink.moveTo(0, 0);
        sink.lineTo(o.w, o.h);
        sink.lineTo(o.w, 0);
        sink.lineTo(0, o.h);
        sink.closePath();
        return true;
      },
      g,
    )!;
    // two triangles of 25 mm² touching at the crossing
    expect(area(r)).toBeCloseTo(50, 6);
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
    // a 22 mm square less an 18 mm one, both centred on the square
    expect(band).toHaveLength(2);
    const [outer, inner] = [...band].sort((a, b) => shoelace(b) - shoelace(a));
    expect(shoelace(outer!)).toBeCloseTo(22 * 22, 6);
    expect(shoelace(inner!)).toBeCloseTo(18 * 18, 6);
    [-9, -9, 9, 9].forEach((v, i) => expect(bounds([inner!])[i]).toBeCloseTo(v, 6));
    expect(area(band)).toBeCloseTo(160, 6);
  });
  it('has mitre corners: the outer boundary reaches the corner of the square', () => {
    const r = shapeRings(shape({ w: 20, h: 20 }), defaultShapeOutline, g)!;
    const band = borderRegion(r, 2, g);
    const b = bounds(band);
    [-11, -11, 11, 11].forEach((v, i) => expect(b[i]).toBeCloseTo(v, 6));
    expect(Math.abs(area(band) / 160 - 1)).toBeLessThan(0.005);
  });
  it('a band with a hole gets a border on both edges (#65)', () => {
    const r = shapeRings(shape({ kind: 'square', w: 20, h: 20 }), defaultShapeOutline, g)!;
    const hole = [
      { x: -5, y: -5 },
      { x: 5, y: -5 },
      { x: 5, y: 5 },
      { x: -5, y: 5 },
    ];
    const band = borderRegion([...r, hole], 2, g);
    // the outer square's band (160 mm²) plus the hole's (12² - 8² = 80 mm²)
    expect(area(band)).toBeCloseTo(240, 6);
    const b = bounds(band);
    [-11, -11, 11, 11].forEach((v, i) => expect(b[i]).toBeCloseTo(v, 6));
    // four rings: 22, 18, 12 and 8 mm squares, all centred on the shape
    expect(band).toHaveLength(4);
    const sides = band.map((q) => {
      const [x0, y0, x1, y1] = bounds([q]);
      expect(x0! + x1!).toBeCloseTo(0, 6);
      expect(y0! + y1!).toBeCloseTo(0, 6);
      expect(x1! - x0!).toBeCloseTo(y1! - y0!, 6);
      return Math.round((x1! - x0!) * 1e6) / 1e6;
    });
    expect(sides.sort((a, b) => b - a)).toEqual([22, 18, 12, 8]);
  });

  it('a shape thinner than the width is all band, and grown by half the width (#65)', () => {
    // a 20 x 1 mm strip with a 2 mm border: nothing is left inside, the band is the strip grown by 1
    const strip = [
      [
        { x: -10, y: -0.5 },
        { x: 10, y: -0.5 },
        { x: 10, y: 0.5 },
        { x: -10, y: 0.5 },
      ],
    ];
    const band = borderRegion(strip, 2, g);
    expect(area(band)).toBeCloseTo(22 * 3, 6);
    expect(band).toHaveLength(1); // no hole: the inner buffer is empty
  });

  it('frees every handle when GEOS fails part way (#65)', () => {
    const r = shapeRings(shape({ w: 20, h: 20 }), defaultShapeOutline, g)!;
    expect(() => borderRegion(r, 2, failing('buffer', 2))).toThrow('GEOS buffer failed');
    expect(() => borderRegion(r, 2, failing('difference'))).toThrow('GEOS difference failed');
    expect(() => borderRegion([...r, ...r], 2, failing('symDifference', 2))).toThrow();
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
  it('is empty for no elements (#65)', () => {
    expect(inkRegion([], g)).toEqual([]);
  });

  it('frees every handle when GEOS fails part way, in each kind of element (#65)', () => {
    const stroke: EngineElement = {
      kind: 'stroke',
      polylines: [
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
        [
          { x: 0, y: 5 },
          { x: 10, y: 5 },
        ],
      ],
      params: { ...DEFAULT_STROKE },
      color: { rgb: [0, 0, 0], name: 'k' },
    };
    expect(() => inkRegion([stroke], failing('buffer', 2))).toThrow('GEOS buffer failed');
    expect(() => inkRegion([satin, stroke], failing('union', 2))).toThrow('GEOS union failed');
    expect(() => inkRegion([satin], failing('isValid'))).toThrow('GEOS isValid failed');
  });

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

  it('flip plus rotation: mirror first, then turn (#65)', () => {
    const fill: EngineElement = {
      kind: 'fill',
      rings: [
        [
          { x: 1, y: 0 },
          { x: 2, y: 0 },
          { x: 2, y: 1 },
        ],
      ],
      params: { ...DEFAULT_FILL, angleDeg: 30, underlayAnglesDeg: [30, 120] },
      color: { rgb: [0, 0, 0], name: 'k' },
      gridOriginMM: { x: 1, y: 0 },
    };
    const m = objectMatrix({ id: 1, x: 10, y: 0, rot: 90, flip: true });
    const [out] = transformElements([fill], m) as [Extract<EngineElement, { kind: 'fill' }>];
    // flipped, 30 becomes 150; turned by 90, 150 becomes 60; every underlay angle the same way
    expect(out.params.angleDeg).toBeCloseTo(60, 9);
    expect(out.params.underlayAnglesDeg![0]).toBeCloseTo(60, 9);
    expect(out.params.underlayAnglesDeg![1]).toBeCloseTo(330, 9);
    // the grid origin moves with the points
    expect(out.gridOriginMM).toEqual(out.rings[0]![0]);
  });

  it('moves strokes and satins, their command points included (#65)', () => {
    const m = objectMatrix({ id: 1, x: 10, y: 5, rot: 90 });
    const at = (p: Pt): Pt => {
      const [q] = transformElements(
        [
          {
            kind: 'stroke',
            polylines: [[p, p]],
            params: { ...DEFAULT_STROKE },
            color: { rgb: [0, 0, 0], name: 'k' },
          },
        ],
        m,
      ) as [Extract<EngineElement, { kind: 'stroke' }>];
      return q.polylines[0]![0]!;
    };
    const s = at({ x: 1, y: 0 });
    expect(s.x).toBeCloseTo(10, 9);
    expect(s.y).toBeCloseTo(6, 9);
    const satin: EngineElement = {
      kind: 'satin',
      subpaths: [
        { start: { x: 1, y: 0 }, segments: [{ kind: 'line', to: { x: 2, y: 0 } }], closed: false },
        { start: { x: 1, y: 1 }, segments: [{ kind: 'line', to: { x: 2, y: 1 } }], closed: false },
      ],
      params: { ...DEFAULT_SATIN },
      color: { rgb: [0, 0, 0], name: 'k' },
      startCommandPoint: { x: 1, y: 0 },
      endCommandPoint: { x: 2, y: 1 },
    };
    const [sat] = transformElements([satin], m) as [Extract<EngineElement, { kind: 'satin' }>];
    expect(sat.subpaths[0]!.start.x).toBeCloseTo(s.x, 9);
    expect(sat.subpaths[0]!.start.y).toBeCloseTo(s.y, 9);
    expect(sat.startCommandPoint!.x).toBeCloseTo(s.x, 9);
    expect(sat.startCommandPoint!.y).toBeCloseTo(s.y, 9);
    const e = at({ x: 2, y: 1 });
    expect(sat.endCommandPoint!.x).toBeCloseTo(e.x, 9);
    expect(sat.endCommandPoint!.y).toBeCloseTo(e.y, 9);
    // the input is left alone
    expect(satin.subpaths[0]!.start).toEqual({ x: 1, y: 0 });
  });
});
