import { beforeAll, describe, expect, it } from 'vitest';
import { FABRICS } from '../../src/design/fabrics';
import type { ShapeObject } from '../../src/design/types';
import { inkRegion, shapeRings } from '../../src/designPlan/geometry';
import { planShape, windForNonzero } from '../../src/designPlan/shape';
import type { ObjectContext } from '../../src/designPlan/types';
import type { EngineElement } from '../../src/elements/sequence';
import { defaultShapeOutline } from '../../src/export/shapeOutline';
import { loadGeometry, type Geom } from '../../src/geometry/geos';
import { loadOutlineLibs, outlineToElements } from '../../src/outline';

let g: Geom;
let ctx: ObjectContext;
beforeAll(async () => {
  g = await loadGeometry();
  await loadOutlineLibs();
  ctx = { fabric: FABRICS.woven, geom: g, shapeOutline: defaultShapeOutline };
}, 60_000);

const shape = (over: Partial<ShapeObject>): ShapeObject => ({
  id: 7,
  type: 'shape',
  kind: 'square',
  x: 0,
  y: 0,
  rot: 0,
  w: 10,
  h: 10,
  color: [10, 20, 30],
  filled: true,
  outline: false,
  outlineColor: [200, 0, 0],
  outlineW: 1.5,
  ...over,
});
const kinds = (es: EngineElement[]) => es.map((e) => e.kind);
/** A heart as a smooth custom shape. */
const heart = (over: Partial<ShapeObject> = {}) =>
  shape({
    kind: 'custom',
    w: 30,
    h: 28,
    smooth: true,
    pts: [
      [0, 0.4],
      [-0.25, 0.5],
      [-0.5, 0.2],
      [-0.4, -0.2],
      [-0.2, -0.5],
      [0, -0.3],
      [0.2, -0.5],
      [0.4, -0.2],
      [0.5, 0.2],
      [0.25, 0.5],
    ],
    ...over,
  });

describe('planShape', () => {
  it('a 4 x 40 mm bar on auto is satin only', () => {
    const p = planShape(shape({ w: 40, h: 4 }), ctx);
    expect(p.elements.length).toBeGreaterThan(0);
    expect(new Set(kinds(p.elements))).toEqual(new Set(['satin']));
    expect(p.objectId).toBe(7);
  });

  it('a 40 mm square on auto has fill', () => {
    const p = planShape(shape({ w: 40, h: 40 }), ctx);
    expect(kinds(p.elements)).toContain('fill');
  });

  it('stitch satin gives what mode satin gives', () => {
    const auto = planShape(shape({ w: 40, h: 12 }), ctx);
    const sat = planShape(shape({ w: 40, h: 12, stitch: 'satin' }), ctx);
    const rings = shapeRings(shape({ w: 40, h: 12 }), defaultShapeOutline, g)!;
    const direct = outlineToElements(
      windForNonzero(rings),
      { fabric: FABRICS.woven, color: { rgb: [10, 20, 30], name: '#0a141e' }, mode: 'satin' },
      g,
    ).elements;
    expect(sat.elements).toEqual(direct);
    expect(sat.elements).not.toEqual(auto.elements);
  });

  it('stitch fill gives fill only', () => {
    const p = planShape(shape({ w: 4, h: 40, stitch: 'fill' }), ctx);
    expect(new Set(kinds(p.elements))).toEqual(new Set(['fill']));
  });

  it('outline gives one bean stroke per ring, no fill and no border', () => {
    const p = planShape(
      shape({ kind: 'band', w: 30, h: 30, stitch: 'outline', outline: true }),
      ctx,
    );
    expect(p.elements).toHaveLength(2);
    for (const e of p.elements) {
      expect(e.kind).toBe('stroke');
      if (e.kind === 'stroke') {
        expect(e.params.beanRepeats).toEqual([1]);
        expect(e.params.stitchLengthMM).toEqual([2.5]);
        expect(e.color.rgb).toEqual([10, 20, 30]);
      }
    }
  });

  it('applique: run, run, satin edge with two stops, 3 mm wide', () => {
    const p = planShape(heart({ stitch: 'applique' }), ctx);
    expect(kinds(p.elements).slice(0, 2)).toEqual(['stroke', 'stroke']);
    expect(kinds(p.elements).slice(2).length).toBeGreaterThan(0);
    expect(new Set(kinds(p.elements).slice(2))).toEqual(new Set(['satin']));
    expect(p.stops).toEqual([
      { kind: 'applique-placement', afterElement: 0 },
      { kind: 'applique-tackdown', afterElement: 1 },
    ]);
    const first = p.elements[0]!;
    if (first.kind !== 'stroke') throw new Error('stroke expected');
    expect(first.params.stitchLengthMM).toEqual([2.5]);
    const perim = first.polylines[0]!.reduce(
      (s, a, i, l) =>
        s + Math.hypot(l[(i + 1) % l.length]!.x - a.x, l[(i + 1) % l.length]!.y - a.y),
      0,
    );
    const rings = inkRegion(p.elements.slice(2), g);
    let area = 0;
    for (const r of rings) {
      let a = 0;
      r.forEach((q, i) => {
        const n = r[(i + 1) % r.length]!;
        a += q.x * n.y - n.x * q.y;
      });
      area += a / 2;
    }
    // the edge's net area over the ring's length is its width
    expect(Math.abs(area) / perim).toBeGreaterThan(2.4);
    expect(Math.abs(area) / perim).toBeLessThan(3.6);
  });

  it('a border adds satin in the outline colour after the fill', () => {
    const p = planShape(shape({ w: 30, h: 30, outline: true, outlineW: 1.5 }), ctx);
    const border = p.elements.filter((e) => e.color.rgb[0] === 200);
    expect(border.length).toBeGreaterThan(0);
    expect(new Set(kinds(border))).toEqual(new Set(['satin']));
    const firstBorder = p.elements.findIndex((e) => e.color.rgb[0] === 200);
    const lastFill = p.elements.map((e) => e.kind).lastIndexOf('fill');
    expect(firstBorder).toBeGreaterThan(lastFill);
  });

  it('filled false sews the border only', () => {
    const p = planShape(shape({ w: 30, h: 30, filled: false, outline: true }), ctx);
    expect(p.elements.length).toBeGreaterThan(0);
    expect(p.elements.every((e) => e.color.rgb[0] === 200)).toBe(true);
  });

  it('an unknown kind gives a warning and nothing else', () => {
    const p = planShape(shape({ kind: 'star' }), ctx);
    expect(p.elements).toEqual([]);
    expect(p.warnings).toEqual([{ code: 'shape-outline-unknown', objectId: 7 }]);
  });

  it('a known kind with no area gives nothing and no warning', () => {
    const p = planShape(shape({ w: 0, h: 0 }), ctx);
    expect(p.elements).toEqual([]);
    expect(p.warnings).toEqual([]);
  });
});
