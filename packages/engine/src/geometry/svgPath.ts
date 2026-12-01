// SVG path data parser (SVG 1.1 grammar). Output is absolute lines and cubics only: quadratics
// are degree-elevated and arcs are converted with the endpoint-to-centre method (<= 90 degrees
// per cubic).

import { InvalidPathError } from '../errors';
import type { Pt } from './point';
import { applyMatrix, type Matrix } from './transform';

export type Segment = { kind: 'line'; to: Pt } | { kind: 'cubic'; c1: Pt; c2: Pt; to: Pt };

export interface Subpath {
  start: Pt;
  segments: Segment[];
  closed: boolean;
}

const NUM = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const ARGC: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

class Reader {
  i = 0;
  constructor(readonly s: string) {}

  skipSep(): void {
    const s = this.s;
    while (this.i < s.length) {
      const c = s.charCodeAt(this.i);
      // whitespace (space, tab, LF, FF, CR) and comma
      if (c === 32 || c === 44 || (c >= 9 && c <= 13)) this.i++;
      else break;
    }
  }

  atEnd(): boolean {
    this.skipSep();
    return this.i >= this.s.length;
  }

  /** True when the next token starts a number. */
  atNumber(): boolean {
    this.skipSep();
    const c = this.s[this.i];
    return c !== undefined && /[0-9.+-]/.test(c);
  }

  number(): number {
    this.skipSep();
    NUM.lastIndex = this.i;
    const m = NUM.exec(this.s);
    if (!m) throw new InvalidPathError(`expected a number at offset ${this.i}`);
    this.i = NUM.lastIndex;
    const v = Number(m[0]);
    if (!Number.isFinite(v)) throw new InvalidPathError(`non-finite number at offset ${this.i}`);
    return v;
  }

  /** An arc flag: a single 0 or 1 character, possibly with no separator after it. */
  flag(): boolean {
    this.skipSep();
    const c = this.s[this.i];
    if (c !== '0' && c !== '1') throw new InvalidPathError(`expected arc flag at offset ${this.i}`);
    this.i++;
    return c === '1';
  }
}

/** Convert an SVG endpoint arc to cubic segments (SVG 1.1 implementation notes F.6.5). */
function arcToCubics(
  p0: Pt,
  rxIn: number,
  ryIn: number,
  rotDeg: number,
  large: boolean,
  sweep: boolean,
  p1: Pt,
): Segment[] {
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (p0.x === p1.x && p0.y === p1.y) return [];
  if (rx === 0 || ry === 0) return [{ kind: 'line', to: p1 }];

  const phi = (rotDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const dx = (p0.x - p1.x) / 2;
  const dy = (p0.y - p1.y) / 2;
  const x1p = cosPhi * dx + sinPhi * dy;
  const y1p = -sinPhi * dx + cosPhi * dy;

  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const k = Math.sqrt(lambda);
    rx *= k;
    ry *= k;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const num = rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p;
  const den = rx2 * y1p * y1p + ry2 * x1p * x1p;
  let coef = den === 0 ? 0 : Math.sqrt(Math.max(0, num / den));
  if (large === sweep) coef = -coef;
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cosPhi * cxp - sinPhi * cyp + (p0.x + p1.x) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (p0.y + p1.y) / 2;

  const theta1 = Math.atan2((y1p - cyp) / ry, (x1p - cxp) / rx);
  const theta2 = Math.atan2((-y1p - cyp) / ry, (-x1p - cxp) / rx);
  let dTheta = theta2 - theta1;
  if (sweep && dTheta < 0) dTheta += 2 * Math.PI;
  else if (!sweep && dTheta > 0) dTheta -= 2 * Math.PI;

  if (![cx, cy, theta1, dTheta].every(Number.isFinite)) {
    throw new InvalidPathError('arc is too large to convert');
  }
  const n = Math.max(1, Math.ceil(Math.abs(dTheta) / (Math.PI / 2) - 1e-9));
  const delta = dTheta / n;
  const k = (4 / 3) * Math.tan(delta / 4);
  const pointAt = (t: number): Pt => {
    const ct = Math.cos(t);
    const st = Math.sin(t);
    return {
      x: cx + rx * ct * cosPhi - ry * st * sinPhi,
      y: cy + rx * ct * sinPhi + ry * st * cosPhi,
    };
  };
  const derivAt = (t: number): Pt => {
    const ct = Math.cos(t);
    const st = Math.sin(t);
    return { x: -rx * st * cosPhi - ry * ct * sinPhi, y: -rx * st * sinPhi + ry * ct * cosPhi };
  };

  const out: Segment[] = [];
  for (let i = 0; i < n; i++) {
    const ta = theta1 + i * delta;
    const tb = ta + delta;
    const a = pointAt(ta);
    const b = i === n - 1 ? p1 : pointAt(tb);
    const da = derivAt(ta);
    const db = derivAt(tb);
    out.push({
      kind: 'cubic',
      c1: { x: a.x + k * da.x, y: a.y + k * da.y },
      c2: { x: b.x - k * db.x, y: b.y - k * db.y },
      to: b,
    });
  }
  return out;
}

/** Parse SVG path data into subpaths of absolute lines and cubics. Subpaths with no segments are dropped. */
export function parsePath(d: string): Subpath[] {
  const r = new Reader(d);
  const result: Subpath[] = [];
  let cur: Pt = { x: 0, y: 0 };
  let start: Pt = { x: 0, y: 0 };
  let sp: Subpath | null = null;
  let prevCmd = '';
  let lastCubicC2: Pt | null = null; // for S
  let lastQuadC: Pt | null = null; // for T
  let haveStart = false;

  const flush = () => {
    if (sp && sp.segments.length > 0) result.push(sp);
    sp = null;
  };
  const ensure = (): Subpath => {
    if (!sp) sp = { start: { ...cur }, segments: [], closed: false };
    return sp;
  };

  while (!r.atEnd()) {
    let cmd = r.s[r.i]!;
    if (/[A-Za-z]/.test(cmd) && cmd.toLowerCase() in ARGC) {
      r.i++;
    } else if (prevCmd && prevCmd.toLowerCase() !== 'z' && r.atNumber()) {
      cmd = prevCmd === 'M' ? 'L' : prevCmd === 'm' ? 'l' : prevCmd;
    } else {
      throw new InvalidPathError(`unexpected "${cmd}" at offset ${r.i}`);
    }
    const lower = cmd.toLowerCase();
    const rel = cmd !== cmd.toUpperCase();
    if (!haveStart && lower !== 'm') throw new InvalidPathError('path must start with M');

    if (lower === 'z') {
      if (sp) {
        const s: Subpath = sp;
        s.closed = true;
        flush();
      }
      cur = { ...start };
      prevCmd = cmd;
      lastCubicC2 = lastQuadC = null;
      continue;
    }

    // At least one full argument set is required; repeats are consumed by the outer loop only
    // when the next token is a number, so read exactly one set here.
    const n = ARGC[lower]!;
    const a: number[] = [];
    if (lower === 'a') {
      for (let k = 0; k < 7; k++) a.push(k === 3 || k === 4 ? (r.flag() ? 1 : 0) : r.number());
    } else {
      for (let k = 0; k < n; k++) a.push(r.number());
    }

    const ox = rel ? cur.x : 0;
    const oy = rel ? cur.y : 0;
    let nextCubicC2: Pt | null = null;
    let nextQuadC: Pt | null = null;

    switch (lower) {
      case 'm': {
        flush();
        cur = { x: a[0]! + ox, y: a[1]! + oy };
        start = { ...cur };
        haveStart = true;
        sp = { start: { ...cur }, segments: [], closed: false };
        break;
      }
      case 'l': {
        const to = { x: a[0]! + ox, y: a[1]! + oy };
        ensure().segments.push({ kind: 'line', to });
        cur = to;
        break;
      }
      case 'h': {
        const to = { x: a[0]! + ox, y: cur.y };
        ensure().segments.push({ kind: 'line', to });
        cur = to;
        break;
      }
      case 'v': {
        const to = { x: cur.x, y: a[0]! + oy };
        ensure().segments.push({ kind: 'line', to });
        cur = to;
        break;
      }
      case 'c': {
        const c1 = { x: a[0]! + ox, y: a[1]! + oy };
        const c2 = { x: a[2]! + ox, y: a[3]! + oy };
        const to = { x: a[4]! + ox, y: a[5]! + oy };
        ensure().segments.push({ kind: 'cubic', c1, c2, to });
        nextCubicC2 = c2;
        cur = to;
        break;
      }
      case 's': {
        const c1 = lastCubicC2
          ? { x: 2 * cur.x - lastCubicC2.x, y: 2 * cur.y - lastCubicC2.y }
          : { ...cur };
        const c2 = { x: a[0]! + ox, y: a[1]! + oy };
        const to = { x: a[2]! + ox, y: a[3]! + oy };
        ensure().segments.push({ kind: 'cubic', c1, c2, to });
        nextCubicC2 = c2;
        cur = to;
        break;
      }
      case 'q':
      case 't': {
        let q: Pt;
        let to: Pt;
        if (lower === 'q') {
          q = { x: a[0]! + ox, y: a[1]! + oy };
          to = { x: a[2]! + ox, y: a[3]! + oy };
        } else {
          q = lastQuadC ? { x: 2 * cur.x - lastQuadC.x, y: 2 * cur.y - lastQuadC.y } : { ...cur };
          to = { x: a[0]! + ox, y: a[1]! + oy };
        }
        ensure().segments.push({
          kind: 'cubic',
          c1: { x: cur.x + (2 / 3) * (q.x - cur.x), y: cur.y + (2 / 3) * (q.y - cur.y) },
          c2: { x: to.x + (2 / 3) * (q.x - to.x), y: to.y + (2 / 3) * (q.y - to.y) },
          to,
        });
        nextQuadC = q;
        cur = to;
        break;
      }
      case 'a': {
        const to = { x: a[5]! + ox, y: a[6]! + oy };
        const segs = arcToCubics(cur, a[0]!, a[1]!, a[2]!, a[3] === 1, a[4] === 1, to);
        const s = ensure();
        for (const seg of segs) s.segments.push(seg);
        cur = to;
        break;
      }
    }
    lastCubicC2 = nextCubicC2;
    lastQuadC = nextQuadC;
    prevCmd = cmd;
  }
  flush();
  for (const s of result) {
    const pts = [
      s.start,
      ...s.segments.flatMap((g) => (g.kind === 'line' ? [g.to] : [g.c1, g.c2, g.to])),
    ];
    if (!pts.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y))) {
      throw new InvalidPathError('path coordinates overflow');
    }
  }
  return result;
}

/** Apply an affine matrix to every point (including cubic control points). */
export function transformSubpaths(sp: Subpath[], m: Matrix): Subpath[] {
  return sp.map((s) => ({
    start: applyMatrix(m, s.start),
    closed: s.closed,
    segments: s.segments.map((g): Segment =>
      g.kind === 'line'
        ? { kind: 'line', to: applyMatrix(m, g.to) }
        : {
            kind: 'cubic',
            c1: applyMatrix(m, g.c1),
            c2: applyMatrix(m, g.c2),
            to: applyMatrix(m, g.to),
          },
    ),
  }));
}
