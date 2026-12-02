// Synthetic outlines with known skeletons (K§5.1), in mm, y down. Shared by the outline tests
// (Stage 5b Tasks 4-6). Rings are open (no closing repeat); orientation varies on purpose.
import type { Pt } from '../../src/geometry/point';

const p = (x: number, y: number): Pt => ({ x, y });

export function rect(x0: number, y0: number, w: number, h: number): Pt[] {
  return [p(x0, y0), p(x0 + w, y0), p(x0 + w, y0 + h), p(x0, y0 + h)];
}

/** Circle polygon with `n` vertices, counter-clockwise on screen when `ccw`. */
export function circle(cx: number, cy: number, r: number, n: number, ccw = true): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = ((ccw ? 1 : -1) * 2 * Math.PI * i) / n;
    out.push(p(cx + r * Math.cos(a), cy + r * Math.sin(a)));
  }
  return out;
}

/** A bar of width `w` from `a` to `b`, with square ends. */
export function barBetween(a: Pt, b: Pt, w: number): Pt[] {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const nx = (-(b.y - a.y) / len) * (w / 2);
  const ny = ((b.x - a.x) / len) * (w / 2);
  return [
    p(a.x + nx, a.y + ny),
    p(b.x + nx, b.y + ny),
    p(b.x - nx, b.y - ny),
    p(a.x - nx, a.y - ny),
  ];
}

/** The polygon around a centre polyline `c` with half-widths `half[i]` at each vertex (square ends). */
function strokeOf(c: Pt[], half: (i: number) => number): Pt[] {
  const left: Pt[] = [];
  const right: Pt[] = [];
  for (let i = 0; i < c.length; i++) {
    const prev = c[Math.max(0, i - 1)]!;
    const next = c[Math.min(c.length - 1, i + 1)]!;
    const len = Math.hypot(next.x - prev.x, next.y - prev.y);
    const nx = -(next.y - prev.y) / len;
    const ny = (next.x - prev.x) / len;
    const h = half(i);
    left.push(p(c[i]!.x + nx * h, c[i]!.y + ny * h));
    right.push(p(c[i]!.x - nx * h, c[i]!.y - ny * h));
  }
  return [...left, ...right.reverse()];
}

/** Bar 2 × 20 (K§5.1). */
export const BAR: Pt[][] = [rect(0, 0, 20, 2)];

/** Ring: centre radius 10, width 2 (outer r 11, inner r 9 as an opposite-direction hole). */
export const RING: Pt[][] = [circle(0, 0, 11, 360, true), circle(0, 0, 9, 300, false)];

/** `T`: crossbar 20 × 2 over a 2-wide stem 18 long, as two overlapping bars. */
export const T_SHAPE: Pt[][] = [rect(0, 0, 20, 2), rect(9, 0, 2, 20)];

/** `X`: two 2-wide, 20-long diagonals crossing at their middles at 90°. */
export const X_SHAPE: Pt[][] = [
  barBetween(p(0, 0), p(14.142, 14.142), 2),
  barBetween(p(14.142, 0), p(0, 14.142), 2),
];

/** `Y`: two 2-wide arms meeting a stem at a fork. */
export const Y_SHAPE: Pt[][] = [
  barBetween(p(0, 0), p(6, 9), 2),
  barBetween(p(12, 0), p(6, 9), 2),
  barBetween(p(6, 8), p(6, 20), 2),
];

/** S-curve, width 1.5: two half circles of centre radius 5, joined. */
export const S_CURVE: Pt[][] = (() => {
  const c: Pt[] = [];
  const n = 90;
  for (let i = 0; i <= n; i++) {
    const a = Math.PI - (Math.PI * i) / n; // top half of the circle round (5, 0), left to right
    c.push(p(5 + 5 * Math.cos(a), -5 * Math.sin(a)));
  }
  for (let i = 1; i <= n; i++) {
    const a = Math.PI + (Math.PI * i) / n; // bottom half round (15, 0), left to right
    c.push(p(15 + 5 * Math.cos(a), -5 * Math.sin(a)));
  }
  return [strokeOf(c, () => 0.75)];
})();

/** Taper from width 3 at x 0 to width 0.3 at x 20 (square ends). */
export const TAPER: Pt[][] = [[p(0, -1.5), p(20, -0.15), p(20, 0.15), p(0, 1.5)]];

/** Square 10 × 10. */
export const SQUARE: Pt[][] = [rect(0, 0, 10, 10)];

/** Sliver 10 × 0.2. */
export const SLIVER: Pt[][] = [rect(0, 0, 10, 0.2)];

/** Square 10 × 10 with a 4 × 4 hole in the middle (hole in the opposite direction). */
export const SQUARE_WITH_HOLE: Pt[][] = [rect(0, 0, 10, 10), rect(3, 3, 4, 4).reverse()];

/** `I` with square ends: a 3 × 24 upright stem (a stem plus four corner spurs, K§3.4 step 4). */
export const I_SHAPE: Pt[][] = [rect(0, 0, 3, 24)];

/** A dot of area 0.05 mm² (under minPartAreaMM2 0.09). */
export const DOT: Pt[][] = [rect(0, 0, Math.sqrt(0.05), Math.sqrt(0.05))];

/** Circle r 5 with vertices every ~0.25 mm (126), for the ear-hug rule. */
export const CIRCLE_R5: Pt[][] = [circle(0, 0, 5, Math.ceil((2 * Math.PI * 5) / 0.25))];

/** A polygon with `n` vertices (a circle of radius 100), for the point budget. */
export function manyVertices(n: number): Pt[][] {
  return [circle(0, 0, 100, n)];
}
