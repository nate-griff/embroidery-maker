import { beforeAll, describe, expect, it } from 'vitest';
import {
  DESIGN_APP,
  DESIGN_VERSION,
  loadGeometry,
  loadOutlineLibs,
  planDesign,
  planDesignSvg,
  SubpathBuilder,
  type DesignDoc,
} from '@em/engine';
import { parsePath } from '@em/engine';
import { drawObject } from '../../src/canvas/draw';
import { libBox, SH, type PathMap } from '../../src/canvas/shapes';
import { recordingContext } from '../canvas/recordingContext';
import { webFonts } from '../../src/fonts/load';
import type { ShapeObject } from '../../src/doc/model';
import { webShapeFillRule, webShapeOutline } from '../../src/plan/shapeOutline';
import { diskFetch } from './diskFetch';

const TIMEOUT = 60_000;
beforeAll(async () => {
  await loadGeometry();
  await loadOutlineLibs();
}, TIMEOUT);

const shape = (kind: string, w = 40, h = 30): ShapeObject => ({
  id: 1,
  type: 'shape',
  kind,
  x: 0,
  y: 0,
  rot: 0,
  w,
  h,
  color: [200, 0, 0],
  filled: true,
  outline: false,
  outlineColor: [0, 0, 200],
  outlineW: 1.5,
});

/** Flattens the sink's calls to points: cubics sampled, so the box is the drawn one. */
function bounds(o: ShapeObject): [number, number, number, number] {
  const xs: number[] = [];
  const ys: number[] = [];
  let cx = 0;
  let cy = 0;
  const pt = (x: number, y: number) => {
    xs.push(x);
    ys.push(y);
    cx = x;
    cy = y;
  };
  const sink = {
    moveTo: pt,
    lineTo: pt,
    bezierCurveTo: (a: number, b: number, c: number, d: number, x: number, y: number) => {
      const [x0, y0] = [cx, cy];
      for (let i = 1; i <= 32; i++) {
        const t = i / 32;
        const u = 1 - t;
        pt(
          u * u * u * x0 + 3 * u * u * t * a + 3 * u * t * t * c + t * t * t * x,
          u * u * u * y0 + 3 * u * u * t * b + 3 * u * t * t * d + t * t * t * y,
        );
      }
    },
    closePath: () => undefined,
    arcTo: () => {
      throw new Error('arcTo');
    },
    ellipse: () => {
      throw new Error('ellipse');
    },
    rect: () => {
      throw new Error('rect');
    },
  };
  expect(webShapeOutline(o, sink)).toBe(true);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

describe('webShapeOutline', () => {
  it.each(Object.keys(SH))('%s fills its 40 x 30 box, centred', (kind) => {
    const [x0, y0, x1, y1] = bounds(shape(kind));
    // libBox is legacy's grid-sampled box (1.5-unit margin), so a size is only that close.
    expect(Math.abs(x1 - x0 - 40)).toBeLessThan(2);
    expect(Math.abs(y1 - y0 - 30)).toBeLessThan(2);
    // #72: so the centre is off by under one 1.5-unit grid step, in mm at this size, not a fixed
    // 0.5 mm (candycane's x, 0.48 mm, is under its 1.43; speech's y, 0.37 mm, under its 0.56)
    const [bx0, by0, bx1, by1] = libBox(kind);
    expect(Math.abs((x0 + x1) / 2)).toBeLessThan((1.5 * 40) / (bx1 - bx0));
    expect(Math.abs((y0 + y1) / 2)).toBeLessThan((1.5 * 30) / (by1 - by0));
  });

  // #72: the board draws a library shape as Path2D(d) through `map` (canvas/draw.ts, by way of
  // Editor's browserPath); the planner reads the same d through webShapeOutline. Same commands,
  // same points, and the board's fill matches the planner's fill rule.
  it.each(Object.keys(SH))('%s: the planner sews the outline the board draws', (kind) => {
    const made: { d: string; map: PathMap | undefined }[] = [];
    const rec = recordingContext({ width: () => 0 });
    const path = (d: string, map?: PathMap) => {
      made.push({ d, map });
      return { d } as unknown as Path2D;
    };
    drawObject(rec.ctx, shape(kind), { measure: { width: () => 0 }, path });
    const whole = made[0]!;
    expect(whole.d).toBe(SH[kind]!.d);
    const m = whole.map!;
    const board: string[] = [];
    const f = (x: number, y: number) =>
      `${(m.sx * x + m.tx).toFixed(9)},${(m.sy * y + m.ty).toFixed(9)}`;
    for (const sp of parsePath(whole.d)) {
      board.push(`M${f(sp.start.x, sp.start.y)}`);
      for (const seg of sp.segments)
        board.push(
          seg.kind === 'line'
            ? `L${f(seg.to.x, seg.to.y)}`
            : `C${f(seg.c1.x, seg.c1.y)} ${f(seg.c2.x, seg.c2.y)} ${f(seg.to.x, seg.to.y)}`,
        );
      if (sp.closed) board.push('Z');
    }
    const planner: string[] = [];
    const g = (x: number, y: number) => `${x.toFixed(9)},${y.toFixed(9)}`;
    webShapeOutline(shape(kind), {
      moveTo: (x: number, y: number) => planner.push(`M${g(x, y)}`),
      lineTo: (x: number, y: number) => planner.push(`L${g(x, y)}`),
      bezierCurveTo: (a: number, b: number, c: number, d: number, x: number, y: number) =>
        planner.push(`C${g(a, b)} ${g(c, d)} ${g(x, y)}`),
      closePath: () => planner.push('Z'),
    } as never);
    expect(planner).toEqual(board);

    const fills = rec.of('fill');
    if (SH[kind]!.rule === 'nonzero') {
      // each overlapping part filled on its own: their union
      expect(webShapeFillRule(shape(kind))).toBe('union');
      expect(fills.map((c) => (c.args[0] as { d: string }).d).join('')).toBe(SH[kind]!.d);
      for (const part of made.slice(1)) expect(part.map).toEqual(m);
    } else {
      expect(webShapeFillRule(shape(kind))).toBe('evenodd');
      expect(fills).toHaveLength(1);
      expect(fills[0]!.args).toEqual([{ d: SH[kind]!.d }, 'evenodd']);
    }
  });

  it('returns false for an unknown kind', () => {
    expect(webShapeOutline(shape('nope'), { moveTo() {} } as never)).toBe(false);
  });

  it(
    'plans a heart through planDesign',
    async () => {
      const doc: DesignDoc = {
        app: DESIGN_APP,
        v: DESIGN_VERSION,
        name: 't',
        hoop: 'medium',
        fabric: 'woven',
        objects: [shape('heart')],
      };
      const r = await planDesign(doc, {
        fonts: webFonts(diskFetch),
        shapeOutline: webShapeOutline,
        shapeFillRule: webShapeFillRule,
      });
      expect(r.stats.stitches).toBeGreaterThan(0);
      expect(r.warnings.some((w) => w.code === 'shape-outline-unknown')).toBe(false);
    },
    TIMEOUT,
  );
});

describe('a rounded rectangle (arcTo) through the export (#44)', () => {
  it('draws four quarter-circle corners with no zero-length pieces', () => {
    const b = new SubpathBuilder();
    expect(webShapeOutline(shape('rounded', 40, 30), b)).toBe(true);
    const [s, ...more] = b.result();
    expect(more).toEqual([]);
    expect(s!.closed).toBe(true);
    expect(s!.segments.filter((g) => g.kind === 'cubic')).toHaveLength(4);
    s!.segments.forEach((g, i) => {
      const from = i ? s!.segments[i - 1]!.to : s!.start;
      expect(Math.hypot(g.to.x - from.x, g.to.y - from.y)).toBeGreaterThan(1e-6);
    });
    // a corner of radius 0.2 x 30 = 6 mm: the curve ends 6 mm from the corner on both sides
    const r = 6;
    const corner = s!.segments.find((g) => g.kind === 'cubic')!;
    expect(corner.to.x).toBeCloseTo(20, 9);
    expect(corner.to.y).toBeCloseTo(-15 + r, 9);
  });

  it(
    'exports it as one fill that stitches, with the corners rounded',
    async () => {
      const doc: DesignDoc = {
        app: DESIGN_APP,
        v: DESIGN_VERSION,
        name: 't',
        hoop: 'medium',
        fabric: 'woven',
        objects: [shape('rounded')],
      };
      const opts = {
        fonts: webFonts(diskFetch),
        shapeOutline: webShapeOutline,
        shapeFillRule: webShapeFillRule,
      };
      const { svg, notes } = await planDesignSvg(doc, opts);
      expect(notes).toEqual([]);
      const ps = svg.match(/<path\b[^>]*\/>/g) ?? [];
      expect(ps).toHaveLength(1);
      expect(ps[0]).toContain('inkstitch:fill_method');
      // the hoop is 100 x 130 mm, so the shape's corner (20, -15) is at (70, 50) on the page; the
      // outline passes it at the 6 mm arc's middle, 6 (√2 - 1) mm away (a square would touch it)
      const pts = [...ps[0]!.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [+m[1]!, +m[2]!]);
      expect(pts.length).toBeGreaterThan(8);
      const nearest = Math.min(...pts.map(([x, y]) => Math.hypot(x! - 70, y! - 50)));
      expect(nearest).toBeCloseTo(6 * (Math.SQRT2 - 1), 1);
      const r = await planDesign(doc, opts);
      expect(r.stats.stitches).toBeGreaterThan(0);
    },
    TIMEOUT,
  );
});

describe('webShapeFillRule', () => {
  it('maps SH rules and code shapes', () => {
    const ev = Object.keys(SH).find((k) => SH[k]!.rule === 'evenodd');
    const nz = Object.keys(SH).find((k) => SH[k]!.rule === 'nonzero');
    expect(webShapeFillRule(shape('ring'))).toBe('evenodd');
    if (ev) expect(webShapeFillRule(shape(ev))).toBe('evenodd');
    expect(webShapeFillRule(shape(nz!))).toBe('union');
    expect(webShapeFillRule(shape('square'))).toBe('nonzero');
    expect(webShapeFillRule({ ...shape('custom'), rings: [[[0, 0]]] })).toBe('evenodd');
  });
});
