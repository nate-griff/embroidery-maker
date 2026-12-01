// Not upstream: bounding boxes and a grid of them, used to skip GEOS calls whose answer cannot
// matter (speed only; every caller gets the same answer as measuring everything).

import type { Pt } from '../geometry/point';

/** `[minx, miny, maxx, maxy]`. */
export type Box = [number, number, number, number];

export function boxOf(line: readonly Pt[]): Box {
  let minx = Infinity;
  let miny = Infinity;
  let maxx = -Infinity;
  let maxy = -Infinity;
  for (const q of line) {
    if (q.x < minx) minx = q.x;
    if (q.x > maxx) maxx = q.x;
    if (q.y < miny) miny = q.y;
    if (q.y > maxy) maxy = q.y;
  }
  return [minx, miny, maxx, maxy];
}

export const boxesTouch = (a: Box, b: Box): boolean =>
  a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/** The gap between two boxes (0 when they touch): a lower bound on the distance between anything in them. */
export function boxGap(a: Box, b: Box): number {
  const dx = Math.max(b[0] - a[2], 0, a[0] - b[2]);
  const dy = Math.max(b[1] - a[3], 0, a[1] - b[3]);
  return Math.sqrt(dx * dx + dy * dy);
}

/** Slack on a box gap for its rounding (a few ulps): it only lets more parts be measured. */
const slack = (d: number): number => d + 1e-9 * Math.max(1, d);

/**
 * Parts (outlines, rings) by the grid cells their boxes cover, to find the part nearest a query
 * without measuring every part. `nearest` gives the same answer as measuring all of them.
 */
export class NearestParts {
  private readonly cells = new Map<number, number[]>();
  private readonly cell: number;
  private readonly all: Box;
  private readonly area: Float64Array;
  private readonly stamp: Int32Array;
  private query = 0;

  constructor(private readonly boxes: readonly Box[]) {
    const n = boxes.length;
    this.stamp = new Int32Array(n);
    this.area = new Float64Array(n);
    const all: Box = [Infinity, Infinity, -Infinity, -Infinity];
    boxes.forEach((b, i) => {
      all[0] = Math.min(all[0], b[0]);
      all[1] = Math.min(all[1], b[1]);
      all[2] = Math.max(all[2], b[2]);
      all[3] = Math.max(all[3], b[3]);
      this.area[i] = (b[2] - b[0]) * (b[3] - b[1]);
    });
    this.all = all;
    const span = Math.max(all[2] - all[0], all[3] - all[1]);
    this.cell = span > 0 && Number.isFinite(span) ? span / Math.max(1, Math.ceil(Math.sqrt(n))) : 1;
    boxes.forEach((b, i) => {
      this.visit(b, 0, (c) => {
        let list = this.cells.get(c);
        if (list === undefined) this.cells.set(c, (list = []));
        list.push(i);
      });
    });
  }

  private visit(b: Box, r: number, f: (cell: number) => void): void {
    const s = this.cell;
    // clamp to the grid's extent so a huge reach visits no more cells than there are
    const x0 = Math.floor((Math.max(b[0] - r, this.all[0]) - this.all[0]) / s);
    const y0 = Math.floor((Math.max(b[1] - r, this.all[1]) - this.all[1]) / s);
    const x1 = Math.floor((Math.min(b[2] + r, this.all[2]) - this.all[0]) / s);
    const y1 = Math.floor((Math.min(b[3] + r, this.all[3]) - this.all[1]) / s);
    for (let cx = x0 - 1; cx <= x1 + 1; cx++) {
      for (let cy = y0 - 1; cy <= y1 + 1; cy++) f(cx * 1048576 + cy);
    }
  }

  /** The parts whose boxes come within `r` of `b` on each axis (a superset of those within `r`), by index. */
  private near(b: Box, r: number): number[] {
    const tag = ++this.query;
    const out: number[] = [];
    this.visit(b, r, (c) => {
      for (const i of this.cells.get(c) ?? []) {
        if (this.stamp[i] === tag) continue;
        this.stamp[i] = tag;
        out.push(i);
      }
    });
    return out;
  }

  /**
   * The part nearest `b` by `dist` (which must never be less than the box gap) and its distance;
   * the lowest index on a tie, as Python's `min`. Only parts whose box gap could reach the
   * nearest distance are measured.
   */
  nearest(b: Box, dist: (i: number) => number): [number, number] {
    const n = this.boxes.length;
    let r = this.cell;
    const huge =
      2 * (this.all[2] - this.all[0] + this.all[3] - this.all[1]) + Math.abs(b[0]) + Math.abs(b[1]);
    for (;;) {
      const cand = r >= huge ? [...Array(n).keys()] : this.near(b, r);
      if (cand.length === 0) {
        r *= 2;
        continue;
      }
      const gap = cand.map((i) => boxGap(b, this.boxes[i]!));
      // any seed gives the same answer; the tightest small box usually measures fewest others
      let s = 0;
      for (let k = 1; k < cand.length; k++) {
        if (gap[k]! < gap[s]! || (gap[k] === gap[s] && this.area[cand[k]!]! < this.area[cand[s]!]!))
          s = k;
      }
      const seed = cand[s]!;
      const seedD = dist(seed);
      if (slack(seedD) > r && r < huge) {
        // the candidates may miss a part nearer than the seed: widen to the seed's distance
        r = Math.max(slack(seedD), r * 2);
        continue;
      }
      let best = seed;
      let bestD = seedD;
      const order = cand.map((i, k) => [i, gap[k]!] as const).sort((p, q) => p[0] - q[0]);
      for (const [i, g] of order) {
        if (i === seed || g > slack(bestD)) continue;
        const d = dist(i);
        if (d < bestD || (d === bestD && i < best)) {
          best = i;
          bestD = d;
        }
      }
      return [best, bestD];
    }
  }
}
