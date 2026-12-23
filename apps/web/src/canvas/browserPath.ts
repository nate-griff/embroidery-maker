// The browser's PathFactory for drawScene (original code). Its own leaf module, so a panel, the
// picture wizard and the saved pictures can draw without importing the board's Editor (#109).
import type { PathFactory } from './draw';

/**
 * The browser PathFactory for `drawScene`. A library shape's path is written in its own box; `map`
 * (x' = sx * x + tx, y' = sy * y + ty) fits it onto the shape's w by h, so it is applied here as a
 * matrix: `Path2D(d)` added into a fresh Path2D through `DOMMatrix([sx, 0, 0, sy, tx, ty])`.
 */
export const browserPath: PathFactory = (d, map) => {
  const p = new Path2D(d);
  if (!map) return p;
  const out = new Path2D();
  out.addPath(p, new DOMMatrix([map.sx, 0, 0, map.sy, map.tx, map.ty]));
  return out;
};
