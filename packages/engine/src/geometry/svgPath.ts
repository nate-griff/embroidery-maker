// SVG path data parser (SVG 1.1 grammar). Output is absolute lines and cubics only: quadratics
// are degree-elevated and arcs are cut into cubics as inkex 1.4 does (`arcToCubics`).

import { InvalidPathError, InvalidPlanError } from '../errors';
import type { Pt } from './point';
import { applyMatrix, SVG_NUMBER, type Matrix } from './transform';

export type Segment = { kind: 'line'; to: Pt } | { kind: 'cubic'; c1: Pt; c2: Pt; to: Pt };

export interface Subpath {
  start: Pt;
  segments: Segment[];
  closed: boolean;
}

const NUM = SVG_NUMBER;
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

/**
 * Convert an SVG endpoint arc to cubic segments, ported from inkex 1.4 `arc_to_path`
 * (inkex/paths/arc.py, GPL-2.0-or-later), which Ink/Stitch flattens every path through: the
 * ellipse is mapped to a unit circle, the centre found from the chord, and the sweep cut into
 * `int(|dθ| · 2 / π) + 1` equal sectors (a quarter circle gets 2 cubics, a semicircle 3), each a
 * cubic with handles `4/3 · tan(dθ / 4)` long. #23 (formerly deviation R20).
 *
 * Kept from SVG 1.1 rather than inkex, because inkex does not handle them (each changes no arc
 * with valid radii): negative radii are taken as their absolute values (F.6.6; inkex would flip
 * the sweep), and radii too small to reach the end point are scaled up (F.6.6; inkex draws a
 * unit-circle arc that misses the end point). The last cubic ends exactly on the end point (inkex's
 * is recomputed through the matrices and lands within a few ulps of it), and an angle ratio an ulp
 * past ±1 is clamped where Python's `acos` would raise.
 */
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

  const teta = (rotDeg * Math.PI) / 180;
  const cosT = Math.cos(teta);
  const sinT = Math.sin(teta);

  // SVG 1.1 F.6.6 step 3: scale radii that cannot span the chord (not in inkex; see above).
  {
    const dx = (p0.x - p1.x) / 2;
    const dy = (p0.y - p1.y) / 2;
    const x1p = cosT * dx + sinT * dy;
    const y1p = -sinT * dx + cosT * dy;
    const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lambda > 1) {
      const k = Math.sqrt(lambda);
      rx *= k;
      ry *= k;
    }
  }

  // inkex: mat = rotmat(teta) · diag(1/rx, 1/ry) · rotmat(-teta), applied to A and B.
  const toUnit = matprod([
    rotmat(cosT, sinT),
    [
      [1 / rx, 0],
      [0, 1 / ry],
    ],
    rotmat(cosT, -sinT),
  ]);
  const A = applymat(toUnit, p0);
  const B = applymat(toUnit, p1);

  const k0 = -(B[1] - A[1]);
  const k1 = B[0] - A[0];
  let d = k0 * k0 + k1 * k1;
  const kx = k0 / Math.sqrt(d);
  const ky = k1 / Math.sqrt(d);
  d = Math.sqrt(Math.max(0, 1 - d / 4.0));
  if (large === sweep) d *= -1;

  const O = [(B[0] + A[0]) / 2.0 + d * kx, (B[1] + A[1]) / 2.0 + d * ky] as const;
  const OA = [A[0] - O[0], A[1] - O[1]] as const;
  const OB = [B[0] - O[0], B[1] - O[1]] as const;
  let start = acos(OA[0] / norm(OA));
  if (OA[1] < 0) start *= -1;
  let end = acos(OB[0] / norm(OB));
  if (OB[1] < 0) end *= -1;
  if (sweep && start > end) end += 2 * Math.PI;
  if (!sweep && start < end) end -= 2 * Math.PI;

  if (![O[0], O[1], start, end].every(Number.isFinite)) {
    throw new InvalidPathError('arc is too large to convert');
  }
  // Python's int() truncates toward zero; the operand is never negative.
  const nbSectors = Math.trunc((Math.abs(start - end) * 2) / Math.PI) + 1;
  const dTeta = (end - start) / nbSectors;
  const v = (4 * Math.tan(dTeta / 4.0)) / 3.0;

  // Nodes [handle before, point, handle after] on the unit circle, then back to the ellipse.
  const back = matprod([
    rotmat(cosT, sinT),
    [
      [rx, 0],
      [0, ry],
    ],
    rotmat(cosT, -sinT),
  ]);
  const nodes: [Pt, Pt, Pt][] = [];
  for (let i = 0; i <= nbSectors; i++) {
    const angle = start + i * dTeta;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const v1: Vec = [O[0] + c - -v * s, O[1] + s + -v * c];
    const pt: Vec = [O[0] + c, O[1] + s];
    const v2: Vec = [O[0] + c - v * s, O[1] + s + v * c];
    nodes.push([toPt(applymat(back, v1)), toPt(applymat(back, pt)), toPt(applymat(back, v2))]);
  }

  const out: Segment[] = [];
  for (let i = 1; i <= nbSectors; i++) {
    out.push({
      kind: 'cubic',
      c1: nodes[i - 1]![2],
      c2: nodes[i]![0],
      to: i === nbSectors ? { x: p1.x, y: p1.y } : nodes[i]![1],
    });
  }
  return out;
}

type Vec = readonly [number, number];
type Mat = readonly [readonly [number, number], readonly [number, number]];

/** inkex `rotmat`, from cos and sin of the angle. */
const rotmat = (cos: number, sin: number): Mat => [
  [cos, -sin],
  [sin, cos],
];

/** inkex `matprod`: the product of the matrices, left to right. */
function matprod(mlist: readonly Mat[]): Mat {
  let prod = mlist[0]!;
  for (const mat of mlist.slice(1)) {
    const a00 = prod[0][0] * mat[0][0] + prod[0][1] * mat[1][0];
    const a01 = prod[0][0] * mat[0][1] + prod[0][1] * mat[1][1];
    const a10 = prod[1][0] * mat[0][0] + prod[1][1] * mat[1][0];
    const a11 = prod[1][0] * mat[0][1] + prod[1][1] * mat[1][1];
    prod = [
      [a00, a01],
      [a10, a11],
    ];
  }
  return prod;
}

/** inkex `applymat` (without the in-place update). */
const applymat = (mat: Mat, p: Pt | Vec): Vec => {
  const x = 'x' in p ? p.x : p[0];
  const y = 'x' in p ? p.y : p[1];
  return [mat[0][0] * x + mat[0][1] * y, mat[1][0] * x + mat[1][1] * y];
};

const toPt = (v: Vec): Pt => ({ x: v[0], y: v[1] });

/** inkex `norm`: sqrt(x² + y²), not `Math.hypot`, so the angles round as inkex's do. */
const norm = (v: Vec): number => Math.sqrt(v[0] * v[0] + v[1] * v[1]);

/** `Math.acos` with its argument clamped to [-1, 1]: a ratio an ulp past 1 is NaN (Python's `acos` raises). */
const acos = (c: number): number => Math.acos(Math.min(1, Math.max(-1, c)));

/**
 * Parse SVG path data into subpaths of absolute lines and cubics. Subpaths with no segments (a lone
 * `M`, or `M 5 5 z`) are dropped: they have nothing to stitch. A command after `z` starts from the
 * closed subpath's start point.
 */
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
    if (!allFinite(s)) throw new InvalidPathError('path coordinates overflow');
  }
  return result;
}

/** cmath.isclose on two points as complex numbers (inkex's Vector2d isclose). */
function isClose(a: Pt, b: Pt, relTol: number, absTol: number): boolean {
  const d = Math.hypot(a.x - b.x, a.y - b.y);
  return d <= Math.max(relTol * Math.max(Math.hypot(a.x, a.y), Math.hypot(b.x, b.y)), absTol);
}

/** inkex `CubicSuperPath.is_on`: `a` collinear with `b`, `c` and between them on one axis. */
function isOn(a: Pt, b: Pt, c: Pt, tol: number): boolean {
  const collinear = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) < tol;
  const within = (v: number, lo: number, hi: number): boolean =>
    (lo <= v && v <= hi) || (hi <= v && v <= lo);
  return collinear && (Math.abs(a.x - b.x) > 1e-13 ? within(a.x, b.x, c.x) : within(a.y, b.y, c.y));
}

/**
 * Ink/Stitch's `parse_path` (element.py:534, `apply_transforms`) runs every element's path
 * through inkex 1.4's `CubicSuperPath.transform`, which writes the superpath back to path data
 * (`to_segments`) first: a cubic that `is_line` (path.py, rtol 1e-5, atol 1e-8) becomes a line.
 * `is_line` is true when both handles are retracted, or when `is_on(c2, to, c1)` and
 * `is_on(c1, from, c2)`, which also holds for a cubic whose two handles coincide at a point on
 * the far side of both (`C 83 -17 83 -17 81 -17` from `83 -15`: a rounded corner drawn as a
 * straight line upstream). Taken on the untransformed path, as upstream does (#111).
 */
export function inkexLines(sp: readonly Subpath[]): Subpath[] {
  return sp.map((s) => {
    let from = s.start;
    const segments = s.segments.map((g): Segment => {
      const start = from;
      from = g.to;
      if (g.kind === 'line') return g;
      const retracted = isClose(start, g.c1, 1e-5, 1e-8) && isClose(g.c2, g.to, 1e-5, 1e-8);
      if (retracted || (isOn(g.c2, g.to, g.c1, 1e-8) && isOn(g.c1, start, g.c2, 1e-8))) {
        return { kind: 'line', to: g.to };
      }
      return g;
    });
    return { start: s.start, closed: s.closed, segments };
  });
}

/**
 * Apply an affine matrix to every point (including cubic control points). Throws InvalidPlanError
 * when the matrix is not finite or a transformed point overflows (`scale(1e308)`): the path parsed,
 * so the numbers it is placed with are at fault, and the planners downstream already report such
 * overflow as InvalidPlanError.
 */
export function transformSubpaths(sp: Subpath[], m: Matrix): Subpath[] {
  if (!m.every(Number.isFinite)) throw new InvalidPlanError('transform matrix is not finite');
  const out = sp.map((s) => ({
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
  for (const s of out) {
    if (!allFinite(s)) throw new InvalidPlanError('transformed path coordinates overflow');
  }
  return out;
}

/** Whether every point of a subpath (control points included) is finite. */
function allFinite(s: Subpath): boolean {
  const ok = (q: Pt) => Number.isFinite(q.x) && Number.isFinite(q.y);
  if (!ok(s.start)) return false;
  for (const g of s.segments) {
    if (!ok(g.to)) return false;
    if (g.kind === 'cubic' && !(ok(g.c1) && ok(g.c2))) return false;
  }
  return true;
}
