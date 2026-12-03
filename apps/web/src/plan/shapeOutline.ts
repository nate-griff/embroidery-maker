// Shape outlines and fill rules for the planner, with the web app's library shapes (SH). No DOM:
// the planner worker imports this.
import { parsePath, type ShapeFillRule, type ShapeOutline } from '@em/engine';
import type { ShapeObject } from '../doc/model';
import { codeFillRule, isCodeShape, libMap, SH, shapePath } from '../canvas/shapes';

export const webShapeOutline: ShapeOutline = (o, sink) => {
  if (isCodeShape(o.kind)) {
    shapePath(o, sink);
    return true;
  }
  const lib = SH[o.kind];
  if (lib === undefined) return false;
  const m = libMap(o.kind, o.w, o.h);
  const X = (x: number) => m.sx * x + m.tx;
  const Y = (y: number) => m.sy * y + m.ty;
  for (const sp of parsePath(lib.d)) {
    sink.moveTo(X(sp.start.x), Y(sp.start.y));
    for (const s of sp.segments) {
      if (s.kind === 'line') sink.lineTo(X(s.to.x), Y(s.to.y));
      else sink.bezierCurveTo(X(s.c1.x), Y(s.c1.y), X(s.c2.x), Y(s.c2.y), X(s.to.x), Y(s.to.y));
    }
    if (sp.closed) sink.closePath();
  }
  return true;
};

export function webShapeFillRule(o: ShapeObject): ShapeFillRule {
  const lib = isCodeShape(o.kind) ? undefined : SH[o.kind];
  if (lib === undefined) return codeFillRule(o);
  // Overlapping parts drawn one by one on the canvas (nonzero) are a union to the planner.
  return lib.rule === 'evenodd' ? 'evenodd' : 'union';
}
