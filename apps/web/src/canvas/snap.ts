// Ported from legacy/Embroidery-Maker.html pointermove (move snapping) and rotate snapping (the original MVP, GPL-3.0-or-later)
import type { DesignObject, Hoop } from '../doc/model';
import type { Guide } from './draw';
import { aabb, unionBox } from './geometry';
import type { TextMeasurer } from './textLayout';
import type { View } from './view';

/** How close (screen px) a box line must come to a target line before it snaps. */
const SNAP_PX = 7;

interface Best {
  d: number;
  at: number;
}

const nearest = (vals: number[], cands: number[], thr: number): Best | null => {
  let best: Best | null = null;
  for (const v of vals)
    for (const c of cands) {
      const d = c - v;
      if (Math.abs(d) < thr && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: c };
    }
  return best;
};

/**
 * Snap a move. `o` is what is being moved (one object or a group) at its position when the drag
 * began; (dx, dy) is the drag so far in mm. The box's left, centre and right (and top, centre,
 * bottom) are pulled to the hoop's centre and edges and to the visible `others`' edges and
 * centres when within 7 screen px. Returns the snapped drag (dx, dy, not an absolute position)
 * and one guide for the lines it snapped to (none when nothing snapped).
 */
export function snapMove(
  o: DesignObject | readonly DesignObject[],
  dx: number,
  dy: number,
  others: readonly DesignObject[],
  hoop: Hoop,
  v: View,
  m: TextMeasurer,
): { x: number; y: number; guides: Guide[] } {
  const thr = SNAP_PX / v.s;
  const xs = [0, -hoop.w / 2, hoop.w / 2];
  const ys = [0, -hoop.h / 2, hoop.h / 2];
  for (const q of others) {
    if ((q as { hidden?: boolean }).hidden) continue;
    const b = aabb(q, m);
    xs.push(b[0], (b[0] + b[2]) / 2, b[2]);
    ys.push(b[1], (b[1] + b[3]) / 2, b[3]);
  }
  const B = unionBox(Array.isArray(o) ? [...o] : [o as DesignObject], m);
  const sx = nearest([B[0] + dx, (B[0] + B[2]) / 2 + dx, B[2] + dx], xs, thr);
  const sy = nearest([B[1] + dy, (B[1] + B[3]) / 2 + dy, B[3] + dy], ys, thr);
  const guides: Guide[] = sx || sy ? [{ x: sx ? sx.at : null, y: sy ? sy.at : null }] : [];
  return { x: sx ? dx + sx.d : dx, y: sy ? dy + sy.d : dy, guides };
}

/** Snap an angle in degrees (−180..180) to −180, −90, 0, 90 or 180 when within 5°. */
export function snapAngle(deg: number): number {
  for (const a of [-180, -90, 0, 90, 180]) if (Math.abs(deg - a) < 5) return a;
  return deg;
}
