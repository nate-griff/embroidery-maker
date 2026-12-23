import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

  describe('appliqué round holes (#65)', () => {
    /** A square ring of side `s` centred on (cx, cy), counter-clockwise from its bottom-left. */
    const sq = (s: number, cx = 0, cy = 0): [number, number][] => [
      [cx - s / 2, cy - s / 2],
      [cx + s / 2, cy - s / 2],
      [cx + s / 2, cy + s / 2],
      [cx - s / 2, cy + s / 2],
    ];
    /** A 32-gon of diameter `d` centred on (cx, 0). */
    const round = (d: number, cx = 0): [number, number][] =>
      Array.from({ length: 32 }, (_, k) => [
        cx + (d / 2) * Math.cos((k * Math.PI) / 16),
        (d / 2) * Math.sin((k * Math.PI) / 16),
      ]);
    const strokes = (es: EngineElement[]) =>
      es.map((e) => {
        if (e.kind !== 'stroke') throw new Error('stroke expected');
        return e.polylines[0]!;
      });
    /** Largest distance from the shape's centre (0, 0) over a polyline. */
    const radius = (l: { x: number; y: number }[]) =>
      Math.max(...l.map((q) => Math.hypot(q.x, q.y)));
    /** `es`'s ink, built once per element list (rebuilding it for every probe point was slow). */
    const inkOf = new Map<EngineElement[], ReturnType<typeof g.emptyCollection>>();
    afterAll(() => {
      for (const acc of inkOf.values()) g.dispose(acc);
    });
    /** Whether the union of `es`'s ink covers point (x, y). */
    const covers = (es: EngineElement[], x: number, y: number) => {
      let acc = inkOf.get(es);
      if (!acc) {
        const polys = inkRegion(es, g).map((r) => g.polygon(r));
        acc = g.emptyCollection();
        for (const q of polys) {
          const n = g.symDifference(acc, q);
          g.dispose(acc, q);
          acc = n;
        }
        inkOf.set(es, acc);
      }
      const pt = g.point({ x, y });
      const d = g.distance(acc, pt);
      g.dispose(pt);
      return d < 1e-9;
    };

    it('a band gets placement, tack-down and satin on both its rings, still two stops', () => {
      const R = 30;
      const inner = 0.75;
      const p = planShape(
        shape({ kind: 'band', w: 2 * R, h: 2 * R, inner, stitch: 'applique' }),
        ctx,
      );
      expect(kinds(p.elements).slice(0, 4)).toEqual(['stroke', 'stroke', 'stroke', 'stroke']);
      expect(new Set(kinds(p.elements).slice(4))).toEqual(new Set(['satin']));
      expect(p.stops).toEqual([
        { kind: 'applique-placement', afterElement: 1 },
        { kind: 'applique-tackdown', afterElement: 3 },
      ]);
      const [p1, p2, t1, t2] = strokes(p.elements.slice(0, 4));
      // placement: outer ring, then the hole's
      expect(radius(p1!)).toBeCloseTo(R, 1);
      expect(radius(p2!)).toBeCloseTo(R * inner, 1);
      // tack-down: from the hole, where placement ended, back out to the outer ring
      expect(radius(t1!)).toBeCloseTo(R * inner, 1);
      expect(radius(t2!)).toBeCloseTo(R, 1);
      expect(t1![0]).toEqual(p2![p2!.length - 1]);
      // every run is closed and at 2.5 mm
      for (const e of p.elements.slice(0, 4)) {
        if (e.kind !== 'stroke') continue;
        expect(e.params.stitchLengthMM).toEqual([2.5]);
        expect(e.params.beanRepeats).toEqual([0]);
        expect(e.polylines[0]![0]).toEqual(e.polylines[0]![e.polylines[0]!.length - 1]);
      }
      // the satin edge (3 mm on woven) covers both rings all the way round, and not the hole
      const satin = p.elements.slice(4);
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4;
        expect(covers(satin, R * Math.cos(a), R * Math.sin(a))).toBe(true);
        expect(covers(satin, R * inner * Math.cos(a), R * inner * Math.sin(a))).toBe(true);
        // mid-way across the band and well inside the hole stay bare
        const mid = (R * (1 + inner)) / 2;
        expect(covers(satin, mid * Math.cos(a), mid * Math.sin(a))).toBe(false);
      }
      expect(covers(satin, 0, 0)).toBe(false);
    });

    it('holes are placed nearest first, each from its vertex nearest the needle', () => {
      // a 60 mm disc with three 6 mm holes along y = 0, listed right, left, middle
      const s = 60;
      const ring = (pts: [number, number][]) =>
        pts.map(([x, y]) => [x / s, y / s] as [number, number]);
      const o = shape({
        kind: 'custom',
        w: s,
        h: s,
        rings: [ring(round(60)), ring(round(6, 20)), ring(round(6, -20)), ring(round(6, 0))],
        stitch: 'applique',
      });
      const p = planShape(o, ctx);
      expect(p.stops.map((q) => q.afterElement)).toEqual([3, 7]);
      const runs = strokes(p.elements.slice(0, 8));
      // a ring's centre in x, by its extent
      const cx = (l: { x: number }[]) =>
        Math.round((Math.min(...l.map((q) => q.x)) + Math.max(...l.map((q) => q.x))) / 2) + 0;
      const placement = runs.slice(0, 4);
      const tackdown = runs.slice(4);
      // the outer ring first; then the hole nearest its start, the middle one, the far one
      expect(radius(placement[0]!)).toBeGreaterThan(29);
      const near = placement[0]![0]!.x < 0 ? -20 : 20;
      const order = [near, 0, -near];
      expect(placement.slice(1).map((l) => cx(l))).toEqual(order);
      // tack-down comes back the other way, from where placement ended
      expect(tackdown.slice(0, 3).map((l) => cx(l))).toEqual([...order].reverse());
      expect(radius(tackdown[3]!)).toBeGreaterThan(29);
      expect(tackdown[0]![0]).toEqual(placement[3]![placement[3]!.length - 1]);
      // each later ring starts at its vertex nearest the end of the one before
      const seq = [...placement, ...tackdown];
      for (let i = 1; i < seq.length; i++) {
        if (i === 4) continue; // the stop: tack-down starts where placement ended
        const at = seq[i - 1]![seq[i - 1]!.length - 1]!;
        const d = (q: { x: number; y: number }) => Math.hypot(q.x - at.x, q.y - at.y);
        const start = d(seq[i]![0]!);
        for (const q of seq[i]!) expect(start).toBeLessThanOrEqual(d(q) + 1e-9);
      }
      // the satin edge goes round every hole
      const satin = p.elements.slice(8);
      expect(new Set(kinds(satin))).toEqual(new Set(['satin']));
      for (const x of [-20, 0, 20]) expect(covers(satin, x + 3, 0)).toBe(true);
    });

    it('a shape with no holes sews exactly as before: the same rings both times, as given', () => {
      // two separate pieces, no holes: the rings and their order are left alone
      const o = shape({
        kind: 'custom',
        w: 60,
        h: 60,
        rings: [sq(0.2, 0.3), sq(0.2, -0.3)],
        stitch: 'applique',
      });
      for (const one of [heart({ stitch: 'applique' }), o]) {
        const rings = shapeRings(one, defaultShapeOutline, g)!;
        const p = planShape(one, ctx);
        const n = rings.length;
        const closed = (r: { x: number; y: number }[]) => [...r, r[0]!];
        expect(strokes(p.elements.slice(0, n))).toEqual(rings.map(closed));
        expect(strokes(p.elements.slice(n, 2 * n))).toEqual(rings.map(closed));
        expect(p.stops).toEqual([
          { kind: 'applique-placement', afterElement: n - 1 },
          { kind: 'applique-tackdown', afterElement: 2 * n - 1 },
        ]);
      }
    });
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
