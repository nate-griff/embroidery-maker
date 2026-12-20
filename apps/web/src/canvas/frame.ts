// Ported from legacy/Embroidery-Maker.html toLocal, toWorld (the original MVP, GPL-3.0-or-later)
// An object's own frame and hoop mm. In a module of their own so the picture code can use them
// without importing geometry.ts, which imports it (#89).

/** Anything placed on the hoop: a centre in hoop mm, a turn in degrees and a mirror. */
export interface Placed {
  x: number;
  y: number;
  rot?: number;
  flip?: boolean;
}

export function toLocal(o: Placed, x: number, y: number): [number, number] {
  const a = ((o.rot ?? 0) * Math.PI) / 180;
  const co = Math.cos(a);
  const si = Math.sin(a);
  const dx = x - o.x;
  const dy = y - o.y;
  let lx = dx * co + dy * si;
  const ly = -dx * si + dy * co;
  if (o.flip) lx = -lx;
  return [lx, ly];
}

export function toWorld(o: Placed, lx: number, ly: number): [number, number] {
  const a = ((o.rot ?? 0) * Math.PI) / 180;
  const co = Math.cos(a);
  const si = Math.sin(a);
  return [o.x + lx * co - ly * si, o.y + lx * si + ly * co];
}
