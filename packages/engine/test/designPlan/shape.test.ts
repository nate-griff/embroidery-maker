import { beforeAll, describe, expect, it } from 'vitest';
import { FABRICS } from '../../src/design/fabrics';
import { tunedFabric } from '../../src/design/tuning';
import type { ShapeObject } from '../../src/design/types';
import { inkRegion, shapeRings } from '../../src/designPlan/geometry';
import { heldRegion, region, windForNonzero } from '../../src/designPlan/parts';
import { planShape } from '../../src/designPlan/shape';
import type { ObjectContext } from '../../src/designPlan/types';
import type { EngineElement } from '../../src/elements/sequence';
import { defaultShapeOutline } from '../../src/export/shapeOutline';
import { classifySatin } from '../../src/satin/rails';
import { flattenedSections } from '../../src/satin/sections';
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

/** The length of a closed polyline. */
const lengthOf = (l: { x: number; y: number }[]) =>
  l.reduce((s, a, i) => (i === 0 ? 0 : s + Math.hypot(a.x - l[i - 1]!.x, a.y - l[i - 1]!.y)), 0);

describe('holding line (fabric edgeRun, legacy planEmbroidery)', () => {
  const knit = () => ({ ...ctx, fabric: FABRICS.knit });
  // the Dial-in switch: knit with its holding line turned off
  const knitOff = () => ({ ...ctx, fabric: tunedFabric('knit', { knit: { edgeRun: false } }) });
  const expectHoldingLine = (e: EngineElement | undefined, rgb: number[]) => {
    expect(e?.kind).toBe('stroke');
    if (e?.kind !== 'stroke') return;
    expect(e.params.stitchLengthMM).toEqual([2.5]);
    expect(e.params.beanRepeats).toEqual([0]);
    expect(e.color.rgb).toEqual(rgb);
  };

  it('knit runs a 2.5 mm line round a filled region first, then stitches it as before', () => {
    const on = planShape(shape({ w: 30, h: 30 }), knit());
    const off = planShape(shape({ w: 30, h: 30 }), knitOff());
    expectHoldingLine(on.elements[0], [10, 20, 30]);
    const line = on.elements[0]!;
    if (line.kind === 'stroke') expect(lengthOf(line.polylines[0]!)).toBeCloseTo(120, 1);
    expect(on.elements.slice(1)).toEqual(off.elements);
    expect(kinds(off.elements)).not.toContain('stroke');
  });

  it('runs round each piece of a region just before that piece, as legacy does (#67)', () => {
    const sq = (x: number): { x: number; y: number }[] => [
      { x, y: 0 },
      { x: x + 20, y: 0 },
      { x: x + 20, y: 20 },
      { x, y: 20 },
    ];
    const rings = [sq(0), sq(40), sq(80)];
    const rgb: [number, number, number] = [10, 20, 30];
    const off = region(rings, 'auto', rgb, {}, knit());
    const on = heldRegion(rings, 'auto', rgb, {}, knit());
    // the region's own elements keep their order, with three lines among them
    expect(on.filter((e) => e.kind !== 'stroke')).toEqual(off);
    expect(on.filter((e) => e.kind === 'stroke')).toHaveLength(3);
    expect(on[0]?.kind).toBe('stroke');
    // each line comes right before the first element in its square, and goes round that square
    const xOf = (e: EngineElement): number =>
      e.kind === 'stroke'
        ? e.polylines[0]![0]!.x
        : e.kind === 'fill'
          ? e.rings[0]![0]!.x
          : e.subpaths[0]!.start.x;
    on.forEach((e, i) => {
      if (e.kind !== 'stroke') return;
      expectHoldingLine(e, rgb);
      const next = on[i + 1]!;
      expect(next.kind).not.toBe('stroke');
      expect(Math.floor(xOf(next) / 40)).toBe(Math.floor(xOf(e) / 40));
    });
    // and no square is sewn before its line
    const seen = new Set<number>();
    for (const e of on) {
      const sqIndex = Math.floor(xOf(e) / 40);
      if (e.kind === 'stroke') seen.add(sqIndex);
      else expect(seen.has(sqIndex)).toBe(true);
    }
  });

  it('woven has no holding line', () => {
    expect(kinds(planShape(shape({ w: 30, h: 30 }), ctx).elements)).not.toContain('stroke');
  });

  it('goes round every ring of the region, holes too', () => {
    const on = planShape(shape({ kind: 'band', w: 30, h: 30 }), knit());
    const off = planShape(shape({ kind: 'band', w: 30, h: 30 }), knitOff());
    expectHoldingLine(on.elements[0], [10, 20, 30]);
    expectHoldingLine(on.elements[1], [10, 20, 30]);
    expect(on.elements.slice(2)).toEqual(off.elements);
  });

  it('runs round the border band too, in its colour, right before it', () => {
    const o = shape({ w: 30, h: 30, outline: true, outlineW: 2 });
    const on = planShape(o, knit());
    const off = planShape(o, knitOff());
    const firstBorder = on.elements.findIndex((e) => e.color.rgb[0] === 200);
    // the band's outer and inner rings
    expectHoldingLine(on.elements[firstBorder], [200, 0, 0]);
    expectHoldingLine(on.elements[firstBorder + 1], [200, 0, 0]);
    expect(on.elements[firstBorder + 2]?.kind).toBe('satin');
    expect(on.elements.filter((e) => e.kind === 'stroke')).toHaveLength(3);
    expect(on.elements.filter((e) => e.kind !== 'stroke')).toEqual(off.elements);
  });

  it('skips a region under 6 mm²', () => {
    const o = shape({ w: 2, h: 2.5 });
    expect(planShape(o, knit()).elements).toEqual(planShape(o, knitOff()).elements);
    expect(kinds(planShape(shape({ w: 2.5, h: 2.5 }), knit()).elements)[0]).toBe('stroke');
  });

  it('adds nothing to outline or appliqué, which run round the edge already', () => {
    for (const stitch of ['outline', 'applique'] as const) {
      const o = heart({ stitch });
      expect(planShape(o, knit()).elements).toEqual(planShape(o, knitOff()).elements);
    }
  });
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
    // no satin stitch is longer than satMax plus both pulls and the slack (K§5.1 item 6)
    const limit = FABRICS.woven.satMax + 2 * (FABRICS.woven.pull + 0.05) + 0.1;
    // and a bar, which is all satin, so there is satin to check (#65: the square alone is all
    // fill, and the loop checked nothing)
    const bar = planShape(shape({ w: 40, h: 4 }), ctx);
    let checked = 0;
    for (const e of [...p.elements, ...bar.elements]) {
      if (e.kind !== 'satin') continue;
      const { rails, rungs } = classifySatin(e.subpaths, e.params);
      expect(rails).not.toBeNull();
      if (!rails) continue;
      for (const [a, b] of flattenedSections(rails, rungs, e.params.pushCompMM)) {
        for (let i = 0; i < Math.min(a.length, b.length); i++) {
          expect(Math.hypot(a[i]!.x - b[i]!.x, a[i]!.y - b[i]!.y)).toBeLessThanOrEqual(limit);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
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

  it('windForNonzero winds a shell and its hole opposite ways', () => {
    const rect = (x0: number, y0: number, x1: number, y1: number, ccw: boolean) => {
      const r = [
        { x: x0, y: y0 },
        { x: x1, y: y0 },
        { x: x1, y: y1 },
        { x: x0, y: y1 },
      ];
      return ccw ? r : [...r].reverse();
    };
    const area = (r: { x: number; y: number }[]) =>
      r.reduce(
        (a, p, i) => a + (p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y),
        0,
      );
    // both inputs wound the same way, in either order: the hole comes out opposite
    for (const flipped of [false, true]) {
      const [shell, hole] = windForNonzero([
        rect(0, 0, 10, 10, flipped),
        rect(3, 3, 7, 7, flipped),
      ]);
      expect(Math.sign(area(shell!))).toBe(-Math.sign(area(hole!)));
      expect(Math.sign(area(shell!))).toBe(Math.sign(area(rect(0, 0, 10, 10, true))));
    }
    // a hole that touches its shell at a vertex (#65): the probe is the middle of the hole's
    // longest edge, (5, 5), well inside, not the touching vertex (0, 5) on the shell's edge
    const touching = [
      { x: 0, y: 5 },
      { x: 5, y: 2 },
      { x: 5, y: 8 },
    ];
    for (const r of [touching, [...touching].reverse()]) {
      const [shell, hole] = windForNonzero([rect(0, 0, 10, 10, true), r]);
      expect(Math.sign(area(hole!))).toBe(-Math.sign(area(shell!)));
    }
  });

  it.each(['auto', 'fill'] as const)('a band on %s keeps its hole empty', (stitch) => {
    const p = planShape(shape({ kind: 'band', w: 40, h: 40, stitch }), ctx);
    expect(p.elements.length).toBeGreaterThan(0);
    const rings = inkRegion(p.elements, g);
    const polys = rings.map((r) => g.polygon(r));
    let acc = g.emptyCollection();
    for (const q of polys) {
      const n = g.symDifference(acc, q);
      g.dispose(acc, q);
      acc = n;
    }
    const covered = g.area(acc);
    const hole = g.point({ x: 0, y: 0 });
    const holeCovered = g.distance(acc, hole) < 1e-9;
    g.dispose(acc, hole);
    const R = 20;
    const r = 15;
    expect(covered).toBeGreaterThan(Math.PI * (R * R - r * r) * 0.8);
    expect(covered).toBeLessThan(Math.PI * (R * R - r * r) * 1.25);
    expect(holeCovered).toBe(false);
  });
});
