// SVG transform lists as 2D affine matrices.

import { InvalidPathError } from '../errors';
import type { Pt } from './point';

/** [a, b, c, d, e, f] in SVG order: x' = a*x + c*y + e, y' = b*x + d*y + f. */
export type Matrix = [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** `m1 * m2`: the result applies `m2` first, then `m1`. */
export function multiply(m1: Matrix, m2: Matrix): Matrix {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

export function applyMatrix(m: Matrix, p: Pt): Pt {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

/**
 * One SVG number token (sticky: set `lastIndex`, then `exec`). Shared by the path and transform
 * parsers; each sets `lastIndex` before every use, so sharing the one object is safe.
 */
export const SVG_NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const NUM = SVG_NUMBER;
const rad = (deg: number) => (deg * Math.PI) / 180;

function parseArgs(name: string, text: string): number[] {
  const args: number[] = [];
  let i = 0;
  const n = text.length;
  for (;;) {
    while (i < n && /[\s,]/.test(text[i]!)) i++;
    if (i >= n) break;
    NUM.lastIndex = i;
    const m = NUM.exec(text);
    if (!m) throw new InvalidPathError(`bad number in ${name}() transform`);
    const v = Number(m[0]);
    if (!Number.isFinite(v)) throw new InvalidPathError(`non-finite number in ${name}()`);
    args.push(v);
    i = NUM.lastIndex;
  }
  return args;
}

function one(name: string, a: number[]): Matrix {
  const bad = () => new InvalidPathError(`wrong number of arguments for ${name}()`);
  switch (name) {
    case 'matrix':
      if (a.length !== 6) throw bad();
      return [a[0]!, a[1]!, a[2]!, a[3]!, a[4]!, a[5]!];
    case 'translate':
      if (a.length !== 1 && a.length !== 2) throw bad();
      return [1, 0, 0, 1, a[0]!, a[1] ?? 0];
    case 'scale':
      if (a.length !== 1 && a.length !== 2) throw bad();
      return [a[0]!, 0, 0, a[1] ?? a[0]!, 0, 0];
    case 'rotate': {
      if (a.length !== 1 && a.length !== 3) throw bad();
      const r = rad(a[0]!);
      const cos = Math.cos(r);
      const sin = Math.sin(r);
      const rot: Matrix = [cos, sin, -sin, cos, 0, 0];
      if (a.length === 1) return rot;
      const cx = a[1]!;
      const cy = a[2]!;
      return multiply(multiply([1, 0, 0, 1, cx, cy], rot), [1, 0, 0, 1, -cx, -cy]);
    }
    case 'skewX':
      if (a.length !== 1) throw bad();
      return [1, 0, Math.tan(rad(a[0]!)), 1, 0, 0];
    case 'skewY':
      if (a.length !== 1) throw bad();
      return [1, Math.tan(rad(a[0]!)), 0, 1, 0, 0];
    default:
      throw new InvalidPathError(`unknown transform "${name}"`);
  }
}

/** Parse an SVG `transform` attribute (a whitespace/comma separated list) into one matrix. */
export function parseTransform(s: string): Matrix {
  let m: Matrix = IDENTITY;
  const re = /([A-Za-z]+)\s*\(([^()]*)\)/y;
  let i = 0;
  const end = s.trimEnd().length;
  let first = true;
  while (true) {
    // SVG 1.1: transforms are separated by wsp* with at most one comma (comma-wsp); none before
    // the first.
    let commas = 0;
    while (i < end && /[\s,]/.test(s[i]!)) {
      if (s[i] === ',' && ++commas > (first ? 0 : 1)) {
        throw new InvalidPathError(`bad transform: unexpected "," at offset ${i}`);
      }
      i++;
    }
    if (i >= end) {
      if (commas > 0) throw new InvalidPathError('bad transform: trailing ","');
      break;
    }
    first = false;
    re.lastIndex = i;
    const t = re.exec(s);
    if (!t) throw new InvalidPathError(`bad transform: "${s.slice(i, i + 20)}"`);
    m = multiply(m, one(t[1]!, parseArgs(t[1]!, t[2]!)));
    i = re.lastIndex;
  }
  return m;
}
