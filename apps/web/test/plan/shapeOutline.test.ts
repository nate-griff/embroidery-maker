import { beforeAll, describe, expect, it } from 'vitest';
import {
  DESIGN_APP,
  DESIGN_VERSION,
  loadGeometry,
  loadOutlineLibs,
  planDesign,
  type DesignDoc,
} from '@em/engine';
import { SH } from '../../src/canvas/shapes';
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
    expect(Math.abs((x0 + x1) / 2)).toBeLessThan(0.5);
    expect(Math.abs((y0 + y1) / 2)).toBeLessThan(0.5);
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
