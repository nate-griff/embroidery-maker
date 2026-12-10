// Ported from legacy/Embroidery-Maker.html newText, newShape, fitText, finishPen (the original MVP, GPL-3.0-or-later)
import { fontFamilyOf, INKSTITCH_CATALOG } from '@em/engine';
import type { Hoop, RGB, ShapeObject, TextObject } from '../doc/model';
import { strings } from '../strings';
import { inkFont } from './fonts';
import { objBox } from './geometry';
import { libBox, SH } from './shapes';
import { cachedLayout, type TextMeasurer } from './textLayout';

/** Shrink freshly typed words so they fit across the hoop (until the user sizes them). */
export function fitText(o: TextObject, hoop: Hoop, m: TextMeasurer): TextObject {
  if (!o._fit) return o;
  const max = hoop.w * 0.85;
  o.size = o._fit;
  if (fontFamilyOf(o.font) === 'inkstitch' && inkFont(o.font) !== undefined) {
    // Ink/Stitch letters are measured by their real box, not by a text measurer.
    const w = objBox(o, m).w;
    if (w > max) o.size = Math.max(5, Math.floor((o._fit * max) / w));
    while (o.size > 5 && objBox(o, m).w > max) o.size -= 1;
    return o;
  }
  const L = cachedLayout(o, m);
  if (L.w > max) o.size = Math.max(5, Math.floor((o._fit * max) / L.w));
  return o;
}

export function newText(hoop: Hoop, color: RGB, m: TextMeasurer): Omit<TextObject, 'id'> {
  const size = Math.round(Math.min(hoop.w, hoop.h) * 0.2);
  const o: Omit<TextObject, 'id'> = {
    type: 'text',
    x: 0,
    y: 0,
    rot: 0,
    flip: false,
    text: strings.newWords,
    font: INKSTITCH_CATALOG.defaultFont,
    size,
    color: [...color],
    arch: 0,
    filled: true,
    outline: false,
    outlineColor: [20, 20, 20],
    outlineW: 1.5,
    shadow: false,
    shadowColor: [20, 20, 20],
    clearUnder: 'box',
    _fit: size,
  };
  fitText(o as TextObject, hoop, m);
  return o;
}

export function newShape(kind: string, hoop: Hoop, color: RGB): Omit<ShapeObject, 'id'> {
  const m = Math.round(Math.min(hoop.w, hoop.h) * 0.5);
  let w = kind === 'banner' ? Math.round(m * 1.6) : m;
  let h = kind === 'banner' ? Math.round(m * 0.45) : m;
  if (SH[kind]) {
    const [x0, y0, x1, y1] = libBox(kind);
    const a = (x1 - x0) / (y1 - y0);
    if (a >= 1) h = Math.round(m / a);
    else w = Math.round(m * a);
  }
  return {
    type: 'shape',
    x: 0,
    y: 0,
    rot: 0,
    flip: false,
    kind,
    w,
    h,
    color: [...color],
    filled: true,
    outline: false,
    outlineColor: [20, 20, 20],
    outlineW: 2,
  };
}

/** The finished pen drawing as a custom shape, or null while it has fewer than 3 points. */
export function finishPen(
  pts: readonly [number, number][],
  smooth: boolean,
  color: RGB,
): Omit<ShapeObject, 'id'> | null {
  if (pts.length < 3) return null;
  const xs = pts.map((q) => q[0]);
  const ys = pts.map((q) => q[1]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const w = Math.max(2, x1 - x0);
  const h = Math.max(2, y1 - y0);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return {
    type: 'shape',
    kind: 'custom',
    pts: pts.map(([x, y]): [number, number] => [(x - cx) / w, (y - cy) / h]),
    smooth,
    w,
    h,
    x: cx,
    y: cy,
    rot: 0,
    flip: false,
    color: [...color],
    filled: true,
    outline: false,
    outlineColor: [20, 20, 20],
    outlineW: 2,
  };
}
