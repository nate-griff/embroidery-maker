// Outlines of the shapes whose geometry is data, not library art (ported from
// legacy/Embroidery-Maker.html shapePath, customPath, bandPath; the original MVP, GPL-3.0-or-later, as the
// web app's apps/web/src/canvas/shapes.ts also ports them). Centred on the origin, w by h mm, in the
// object's own frame. The library shapes (hearts, stars, frames...) live in the web app; a caller
// passes them in as a ShapeOutline.
import type { ShapeObject } from '../design/types';
import type { PathSink } from './pathBuilder';

/** Draws a shape's outline into `sink` and returns true, or returns false for a kind it doesn't know. */
export type ShapeOutline = (o: ShapeObject, sink: PathSink) => boolean;

/** Whether a shape is drawn evenodd (traced rings and bands have holes). */
export const shapeFillRule = (o: ShapeObject): 'evenodd' | 'nonzero' =>
  o.rings || o.kind === 'band' ? 'evenodd' : 'nonzero';

/** Legacy's band hole when `inner` is missing. */
export const BAND_INNER = 0.75;

// A pen-drawn or traced ring: points from -0.5..0.5, optionally smoothed (legacy customPath).
function customRing(o: ShapeObject, src: readonly (readonly [number, number])[], p: PathSink) {
  const pts = src.map(([x, y]): [number, number] => [x * o.w, y * o.h]);
  const n = pts.length;
  if (!n) return;
  if (!o.smooth || n < 3) {
    pts.forEach((q, i) => (i ? p.lineTo(q[0], q[1]) : p.moveTo(q[0], q[1])));
    p.closePath();
    return;
  }
  const at = (i: number) => pts[((i % n) + n) % n]!;
  p.moveTo(pts[0]![0], pts[0]![1]);
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    p.bezierCurveTo(
      p1[0] + (p2[0] - p0[0]) / 6,
      p1[1] + (p2[1] - p0[1]) / 6,
      p2[0] - (p3[0] - p1[0]) / 6,
      p2[1] - (p3[1] - p1[1]) / 6,
      p2[0],
      p2[1],
    );
  }
  p.closePath();
}

/** `custom` (pen and traced), `band`, `circle` and `square`; any other kind returns false. */
export const defaultShapeOutline: ShapeOutline = (o, c) => {
  const { w, h } = o;
  switch (o.kind) {
    case 'custom':
      if (o.rings) o.rings.forEach((ring) => customRing(o, ring, c));
      else customRing(o, o.pts ?? [], c);
      return true;
    case 'band': {
      const r = o.inner || BAND_INNER;
      c.moveTo(w / 2, 0);
      c.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
      c.moveTo((w / 2) * r, 0);
      c.ellipse(0, 0, (w / 2) * r, (h / 2) * r, 0, 0, Math.PI * 2);
      return true;
    }
    case 'circle':
      c.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
      c.closePath();
      return true;
    case 'square':
      c.rect(-w / 2, -h / 2, w, h);
      return true;
    default:
      return false;
  }
};
