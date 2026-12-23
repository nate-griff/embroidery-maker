// Small 2D vector helpers. Points are plain {x, y} objects in float millimetres, y down.

export type Pt = { x: number; y: number };

export const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (p: Pt, k: number): Pt => ({ x: p.x * k, y: p.y * k });
export const dot = (a: Pt, b: Pt): number => a.x * b.x + a.y * b.y;
export const cross = (a: Pt, b: Pt): number => a.x * b.y - a.y * b.x;
export const len = (p: Pt): number => Math.hypot(p.x, p.y);
export const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);
/** Unit vector; the zero vector stays zero. */
export const unit = (p: Pt): Pt => {
  const l = len(p);
  return l === 0 ? { x: 0, y: 0 } : { x: p.x / l, y: p.y / l };
};
/** Direction in radians, `atan2(y, x)`. */
export const angle = (p: Pt): number => Math.atan2(p.y, p.x);
/**
 * Append every item of `items` to `out`. `out.push(...items)` passes each item as an argument and
 * throws a plain RangeError once a list runs to about 100k items (fewer on WebKit worker stacks);
 * this never does (#18).
 */
export function pushAll<T>(out: T[], items: readonly T[]): void {
  for (const item of items) out.push(item);
}
export const lerp = (a: Pt, b: Pt, t: number): Pt => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});
