// Ported from legacy/Embroidery-Maker.html objBox, toLocal, toWorld, aabb, unionBox, hit, topHit (the original MVP, GPL-3.0-or-later)
import type { DesignObject } from '../doc/model';
import { isBitmap, isShape, isStitches, isText } from '../doc/model';
import { bitmapHit } from './bitmap';
import { toLocal, toWorld } from './frame';
import { fontFamilyOf } from '@em/engine';
import { inkFont } from './fonts';
import { inkTextShape } from './inkText';
import { cachedLayout, type TextMeasurer } from './textLayout';

export { toLocal, toWorld };

export interface ObjBox {
  w: number;
  h: number;
  /** Centre of the box in the object's local frame (circle text; 0 otherwise). */
  cx?: number;
  cy?: number;
}

export type Rect = [number, number, number, number];

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function objBox(o: DesignObject, m: TextMeasurer): ObjBox {
  if (isShape(o)) {
    const p = o.outline ? o.outlineW / 2 : 0;
    return { w: o.w + 2 * p, h: o.h + 2 * p };
  }
  if (isText(o)) {
    const font = fontFamilyOf(o.font) === 'inkstitch' ? inkFont(o.font) : undefined;
    if (font !== undefined) {
      const { w, h, cx, cy } = inkTextShape(o, font);
      return { w, h, cx, cy };
    }
    const L = cachedLayout(o, m);
    return { w: L.w, h: L.h, cx: L.cx || 0, cy: L.cy || 0 };
  }
  if (isStitches(o)) return { w: num(o.baseW) * num(o.scale), h: num(o.baseH) * num(o.scale) };
  // a picture (every other kind is handled above)
  const w = num(o.w);
  return { w: num(o.mmW), h: w ? (num(o.mmW) * num(o.h)) / w : 0 };
}

/** The engine's shadow offset, × size (SHADOW_DX / SHADOW_DY in designPlan/text, not exported). */
export const SHADOW_DX = 0.056;
export const SHADOW_DY = 0.08;

/**
 * The box the selection is drawn round and hit-tested on: `objBox`, and for "Sews best" words
 * also their outline band (outlineW / 2 past the letters) and their shadow (moved down-right by
 * the engine's offset), as the board draws them. A legacy word's box already holds both (#125).
 */
export function selectionBox(o: DesignObject, m: TextMeasurer): ObjBox {
  const b = objBox(o, m);
  if (!isText(o) || fontFamilyOf(o.font) !== 'inkstitch' || b.w === 0) return b;
  const pad = o.outline ? o.outlineW / 2 : 0;
  const sx = o.shadow ? SHADOW_DX * o.size : 0;
  const sy = o.shadow ? SHADOW_DY * o.size : 0;
  return {
    w: b.w + 2 * pad + sx,
    h: b.h + 2 * pad + sy,
    cx: (b.cx || 0) + sx / 2,
    cy: (b.cy || 0) + sy / 2,
  };
}

export function aabb(o: DesignObject, m: TextMeasurer): Rect {
  const b = objBox(o, m);
  const ox = b.cx || 0;
  const oy = b.cy || 0;
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [lx, ly] of [
    [-b.w / 2, -b.h / 2],
    [b.w / 2, -b.h / 2],
    [b.w / 2, b.h / 2],
    [-b.w / 2, b.h / 2],
  ] as const) {
    const [x, y] = toWorld(o, lx + ox, ly + oy);
    xs.push(x);
    ys.push(y);
  }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export function unionBox(list: DesignObject[], m: TextMeasurer): Rect {
  const bs = list.map((o) => aabb(o, m));
  return [
    Math.min(...bs.map((b) => b[0])),
    Math.min(...bs.map((b) => b[1])),
    Math.max(...bs.map((b) => b[2])),
    Math.max(...bs.map((b) => b[3])),
  ];
}

/**
 * Is the world point (x, y) on this object? Legacy tests the object's local box plus a margin;
 * `pad` is that margin in mm (legacy: 5 screen px, 10 on touch, divided by the view scale, which
 * only the gesture code knows). A picture is then also tested pixel by pixel (`bitmapHit`),
 * unless `loose`: the Paint bucket finds the Drawing by its bounds, not by what is painted.
 */
export function hit(
  o: DesignObject,
  x: number,
  y: number,
  m: TextMeasurer,
  pad = 0,
  loose = false,
): boolean {
  if (!isShape(o) && !isText(o) && !isStitches(o) && !isBitmap(o)) return false;
  const [lx, ly] = toLocal(o, x, y);
  const b = selectionBox(o, m);
  if (Math.abs(lx - (b.cx || 0)) > b.w / 2 + pad || Math.abs(ly - (b.cy || 0)) > b.h / 2 + pad)
    return false;
  return isBitmap(o) && !loose ? bitmapHit(o, lx, ly, pad) : true;
}

/** The front-most visible object under the point, or null. `objects` is back to front. */
export function topHit(
  objects: readonly DesignObject[],
  x: number,
  y: number,
  m: TextMeasurer,
  pad = 0,
): DesignObject | null {
  for (let i = objects.length - 1; i >= 0; i--) {
    const o = objects[i]!;
    if (!o.hidden && !(o as { locked?: boolean }).locked && hit(o, x, y, m, pad)) return o;
  }
  return null;
}
