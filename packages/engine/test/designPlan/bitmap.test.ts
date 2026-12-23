import { beforeAll, describe, expect, it } from 'vitest';
import type { BitmapObject } from '../../src/design/types';
import { planBitmap } from '../../src/designPlan/bitmap';
import { combine, inkRegion } from '../../src/designPlan/geometry';
import type { ObjectContext } from '../../src/designPlan/types';
import { FABRICS } from '../../src/design/fabrics';
import { defaultShapeOutline, shapeFillRule } from '../../src/export/shapeOutline';
import { loadGeometry } from '../../src/geometry/geos';
import { loadOutlineLibs } from '../../src/outline';
import type { EngineElement } from '../../src/elements/sequence';
import type { RGB } from '../../src/plan/types';

const BLACK: RGB = [0, 0, 0];
const WHITE: RGB = [255, 255, 255];
let ctx: ObjectContext;
beforeAll(async () => {
  const geom = await loadGeometry();
  await loadOutlineLibs();
  ctx = { fabric: FABRICS.woven, geom, shapeOutline: defaultShapeOutline, fillRule: shapeFillRule };
}, 60_000);

/** Run-length labels `[value, count, ...]` of a w × h grid given by `f(px, py)`. */
const rle = (w: number, h: number, f: (x: number, y: number) => number): number[] => {
  const out: number[] = [];
  let cur = NaN;
  for (let i = 0; i < w * h; i++) {
    const v = f(i % w, Math.floor(i / w));
    if (v === cur) out[out.length - 1]!++;
    else {
      out.push(v, 1);
      cur = v;
    }
  }
  return out;
};
const pic = (
  f: (x: number, y: number) => number,
  extra: Partial<BitmapObject> = {},
): BitmapObject => ({
  id: 1,
  type: 'bitmap',
  x: 0,
  y: 0,
  rot: 0,
  w: 40,
  h: 40,
  palette: [WHITE, BLACK],
  labels: rle(40, 40, f),
  mmW: 40,
  ...extra,
});
const square = (x: number, y: number) => (x >= 5 && x < 35 && y >= 5 && y < 35 ? 1 : -1);
const stripe = (x: number, y: number) => (x >= 19 && x < 21 && y >= 5 && y < 35 ? 1 : -1);
const bounds = (es: EngineElement[]) => {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const e of es)
    for (const pl of e.kind === 'stroke' ? e.polylines : e.kind === 'fill' ? e.rings : [])
      for (const p of pl) {
        x0 = Math.min(x0, p.x);
        x1 = Math.max(x1, p.x);
        y0 = Math.min(y0, p.y);
        y1 = Math.max(y1, p.y);
      }
  return { x0, y0, x1, y1 };
};
const kinds = (es: EngineElement[]) => new Set(es.map((e) => e.kind));
/** The area, mm², that the elements' ink covers (inkRegion's union of their rings). */
const inkArea = (es: EngineElement[]): number => {
  const rings = inkRegion(es, ctx.geom);
  const h = combine(ctx.geom, rings, 'evenodd');
  try {
    return ctx.geom.area(h);
  } finally {
    ctx.geom.dispose(h);
  }
};

describe('planBitmap', () => {
  it('plans a 30 mm square as a fill in black whose ink covers about 900 mm²', () => {
    const p = planBitmap(pic(square), ctx);
    expect(p.warnings).toEqual([]);
    const fills = p.elements.filter((e) => e.kind === 'fill');
    expect(fills.length).toBeGreaterThan(0);
    expect(p.elements.every((e) => e.color.rgb.join() === '0,0,0')).toBe(true);
    // the area the fills cover (their rings' union), not their bounding box
    const a = inkArea(fills);
    expect(a).toBeGreaterThan(900 * 0.92);
    expect(a).toBeLessThan(900 * 1.08);
    // a ring with a hole covers less than its box: the ink is measured, not the box
    const hole = (x: number, y: number) => x >= 12 && x < 28 && y >= 12 && y < 28;
    const frame = planBitmap(
      pic((x, y) => (square(x, y) === 1 && !hole(x, y) ? 1 : -1)),
      ctx,
    );
    const ff = frame.elements.filter((e) => e.kind === 'fill');
    const fa = inkArea(ff);
    expect(fa).toBeGreaterThan((900 - 256) * 0.9);
    expect(fa).toBeLessThan((900 - 256) * 1.1);
    const box = bounds(ff);
    expect(fa).toBeLessThan((box.x1 - box.x0) * (box.y1 - box.y0) - 200);
  });

  it('stitches appliqué as auto, with no appliqué stops', () => {
    const auto = planBitmap(pic(square), ctx);
    const app = planBitmap(pic(square, { stitch: 'applique' }), ctx);
    expect(app.elements).toEqual(auto.elements);
    expect(app.stops).toEqual([]);
    const thin = planBitmap(pic(stripe, { stitch: 'applique' }), ctx);
    expect(thin.elements).toEqual(planBitmap(pic(stripe), ctx).elements);
  });

  it('orders the regions of one colour top first, then left first', () => {
    // three black squares: top right, top left, bottom left
    const three = (x: number, y: number) =>
      (y >= 2 && y < 12 && ((x >= 26 && x < 36) || (x >= 2 && x < 12))) ||
      (y >= 26 && y < 36 && x >= 2 && x < 12)
        ? 1
        : -1;
    const es = planBitmap(pic(three, { stitch: 'outline' }), ctx).elements;
    expect(es).toHaveLength(3);
    const centres = es.map((e) => {
      const b = bounds([e]);
      return [Math.round((b.x0 + b.x1) / 2), Math.round((b.y0 + b.y1) / 2)];
    });
    // the picture is 40 mm wide, centred on (0, 0): pixel 7 is at -13 mm, pixel 31 at 11 mm
    expect(centres).toEqual([
      [-13, -13],
      [11, -13],
      [-13, 11],
    ]);
  });

  it('plans a 2 mm stripe as satin; stitch fill forces fill', () => {
    expect(kinds(planBitmap(pic(stripe), ctx).elements).has('satin')).toBe(true);
    const f = planBitmap(pic(stripe, { stitch: 'fill' }), ctx).elements;
    expect(kinds(f).has('fill')).toBe(true);
    expect(kinds(f).has('satin')).toBe(false);
  });

  it('outline plans only strokes', () => {
    const es = planBitmap(pic(square, { stitch: 'outline' }), ctx).elements;
    expect(es.length).toBeGreaterThan(0);
    expect(kinds(es)).toEqual(new Set(['stroke']));
  });

  it('orders colours light first', () => {
    const two = (x: number, y: number) => (y < 20 ? 1 : 0);
    const es = planBitmap(pic(two, { stitch: 'outline' }), ctx).elements;
    expect(es.map((e) => e.color.rgb.join())).toEqual(['255,255,255', '0,0,0']);
  });

  it('moves and turns the picture with its object', () => {
    const base = bounds(planBitmap(pic(stripe, { stitch: 'outline' }), ctx).elements);
    const moved = bounds(
      planBitmap(pic(stripe, { stitch: 'outline', x: 10, rot: 90 }), ctx).elements,
    );
    // a tall stripe turned 90 degrees is wide, centred 10 mm to the right
    expect(moved.x1 - moved.x0).toBeCloseTo(base.y1 - base.y0, 0);
    expect(moved.y1 - moved.y0).toBeCloseTo(base.x1 - base.x0, 0);
    expect((moved.x0 + moved.x1) / 2).toBeCloseTo(10, 0);
  });

  it('mirrors a flipped picture', () => {
    const left = (x: number, y: number) => (x >= 5 && x < 15 && y >= 5 && y < 35 ? 1 : -1);
    const b = bounds(planBitmap(pic(left, { stitch: 'outline', flip: true }), ctx).elements);
    expect((b.x0 + b.x1) / 2).toBeGreaterThan(5);
  });

  it('plans an empty picture as nothing, with no warnings', () => {
    const p = planBitmap(
      pic(() => -1),
      ctx,
    );
    expect(p.elements).toEqual([]);
    expect(p.warnings).toEqual([]);
  });
});
