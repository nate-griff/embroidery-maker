// Issue #19: nearestPoints, intersectionPoints and intersects use a segment index for long
// inputs. Their results must be identical to the old O(n*m) scans, kept here verbatim as the
// reference (same pair and tie rule, same points in the same order, same booleans).
import { describe, expect, it } from 'vitest';
import { dist, type Pt } from '../../src/geometry/point';
import { intersectionPoints, intersects, nearestPoints } from '../../src/geometry/polyline';

// ---- reference: the pre-#19 implementations, copied from src/geometry/polyline.ts ----

function alongSegment(q: Pt, a: Pt, b: Pt, len: number): number {
  if (len === 0) return 0;
  const s = ((q.x - a.x) * (b.x - a.x) + (q.y - a.y) * (b.y - a.y)) / len;
  return Math.min(len, Math.max(0, s));
}

function closestOnSegment(q: Pt, a: Pt, b: Pt): Pt {
  const len = dist(a, b);
  if (len === 0) return { ...a };
  const s = alongSegment(q, a, b, len);
  if (s === 0) return { ...a };
  if (s === len) return { ...b };
  return { x: a.x + ((b.x - a.x) * s) / len, y: a.y + ((b.y - a.y) * s) / len };
}

const cross2 = (ax: number, ay: number, bx: number, by: number): number => ax * by - ay * bx;

function segIntersect(a0: Pt, a1: Pt, b0: Pt, b1: Pt, eps: number): Pt[] {
  const rx = a1.x - a0.x;
  const ry = a1.y - a0.y;
  const sx = b1.x - b0.x;
  const sy = b1.y - b0.y;
  const lr = Math.hypot(rx, ry);
  const ls = Math.hypot(sx, sy);
  const onSeg = (q: Pt, a: Pt, b: Pt): boolean => dist(q, closestOnSegment(q, a, b)) <= eps;
  if (lr === 0 || ls === 0) {
    if (lr === 0 && onSeg(a0, b0, b1)) return [a0];
    if (ls === 0 && onSeg(b0, a0, a1)) return [b0];
    return [];
  }
  const rs = cross2(rx, ry, sx, sy);
  const qx = b0.x - a0.x;
  const qy = b0.y - a0.y;
  if (Math.abs(rs) <= 1e-12 * lr * ls) {
    if (Math.abs(cross2(qx, qy, rx, ry)) / lr > eps) return [];
    const cands: Pt[] = [];
    if (onSeg(a0, b0, b1)) cands.push(a0);
    if (onSeg(a1, b0, b1)) cands.push(a1);
    if (onSeg(b0, a0, a1)) cands.push(b0);
    if (onSeg(b1, a0, a1)) cands.push(b1);
    if (cands.length === 0) return [];
    const key = (q: Pt): number => (q.x - a0.x) * rx + (q.y - a0.y) * ry;
    cands.sort((u, v) => key(u) - key(v));
    const first = cands[0]!;
    const last = cands[cands.length - 1]!;
    return dist(first, last) <= eps ? [first] : [first, last];
  }
  const t = cross2(qx, qy, sx, sy) / rs;
  const u = cross2(qx, qy, rx, ry) / rs;
  const tolA = eps / lr;
  const tolB = eps / ls;
  if (t < -tolA || t > 1 + tolA || u < -tolB || u > 1 + tolB) return [];
  if (Math.abs(t) <= tolA) return [a0];
  if (Math.abs(t - 1) <= tolA) return [a1];
  if (Math.abs(u) <= tolB) return [b0];
  if (Math.abs(u - 1) <= tolB) return [b1];
  return [{ x: a0.x + rx * t, y: a0.y + ry * t }];
}

function refNearestPoints(a: readonly Pt[], b: readonly Pt[]): [Pt, Pt] {
  let best = Infinity;
  let pair: [Pt, Pt] = [{ ...a[0]! }, { ...b[0]! }];
  const consider = (pa: Pt, pb: Pt): void => {
    const d = (pa.x - pb.x) ** 2 + (pa.y - pb.y) ** 2;
    if (d < best) {
      best = d;
      pair = [pa, pb];
    }
  };
  const na = Math.max(1, a.length - 1);
  const nb = Math.max(1, b.length - 1);
  for (let i = 0; i < na; i++) {
    const a0 = a[i]!;
    const a1 = a[Math.min(i + 1, a.length - 1)]!;
    for (let j = 0; j < nb; j++) {
      const b0 = b[j]!;
      const b1 = b[Math.min(j + 1, b.length - 1)]!;
      const hit = segIntersect(a0, a1, b0, b1, 0)[0];
      if (hit) {
        consider({ ...hit }, { ...hit });
        if (best === 0) return pair;
        continue;
      }
      consider({ ...a0 }, closestOnSegment(a0, b0, b1));
      consider({ ...a1 }, closestOnSegment(a1, b0, b1));
      consider(closestOnSegment(b0, a0, a1), { ...b0 });
      consider(closestOnSegment(b1, a0, a1), { ...b1 });
    }
  }
  return pair;
}

function refIntersectionPoints(a: readonly Pt[], b: readonly Pt[], eps = 1e-9): Pt[] {
  const out: Pt[] = [];
  const add = (q: Pt): void => {
    if (!out.some((o) => dist(o, q) <= eps)) out.push({ ...q });
  };
  if (a.length === 1 || b.length === 1) {
    const [pa, pb] = refNearestPoints(a, b);
    if (dist(pa, pb) <= eps) add(pa);
    return out;
  }
  for (let i = 1; i < a.length; i++) {
    for (let j = 1; j < b.length; j++) {
      for (const q of segIntersect(a[i - 1]!, a[i]!, b[j - 1]!, b[j]!, eps)) add(q);
    }
  }
  return out;
}

function refIntersects(a: readonly Pt[], b: readonly Pt[]): boolean {
  if (a.length === 1 || b.length === 1) {
    const [pa, pb] = refNearestPoints(a, b);
    return dist(pa, pb) <= 1e-9;
  }
  for (let i = 1; i < a.length; i++) {
    for (let j = 1; j < b.length; j++) {
      if (segIntersect(a[i - 1]!, a[i]!, b[j - 1]!, b[j]!, 1e-9).length > 0) return true;
    }
  }
  return false;
}

// ---- generators ----

/** A seeded PRNG (mulberry32), so a failure reproduces. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rand = () => number;
const int = (r: Rand, n: number): number => Math.floor(r() * n);

/**
 * Points on a coarse lattice: duplicates, collinear overlaps, touching endpoints and crossings.
 * Small ones jump anywhere; long ones step to a neighbouring lattice point, so they stay local.
 */
function latticeLine(r: Rand, n: number, size: number): Pt[] {
  if (n <= 30) {
    return Array.from({ length: n }, () => ({
      x: int(r, size + 1) * 0.5,
      y: int(r, size + 1) * 0.5,
    }));
  }
  const out: Pt[] = [{ x: int(r, size + 1) * 0.5, y: int(r, size + 1) * 0.5 }];
  for (let i = 1; i < n; i++) {
    const last = out[i - 1]!;
    out.push({ x: last.x + (int(r, 3) - 1) * 0.5, y: last.y + (int(r, 3) - 1) * 0.5 });
  }
  return out;
}

/** A random walk with float steps, sometimes repeating a vertex. */
function walkLine(r: Rand, n: number, step: number): Pt[] {
  const out: Pt[] = [{ x: r() * 10, y: r() * 10 }];
  for (let i = 1; i < n; i++) {
    const last = out[i - 1]!;
    if (r() < 0.05) out.push({ ...last });
    else out.push({ x: last.x + (r() - 0.5) * step, y: last.y + (r() - 0.5) * step });
  }
  return out;
}

/** A long wavy rail with `n` vertices, offset by `dy`. */
function rail(n: number, dy: number, phase = 0): Pt[] {
  return Array.from({ length: n }, (_, i) => {
    const x = (i / Math.max(1, n - 1)) * 50;
    return { x, y: Math.sin(x / 3 + phase) * 2 + dy };
  });
}

/** A polyline made from some of `a`'s vertices (shared points, collinear pieces), maybe nudged. */
function derived(r: Rand, a: readonly Pt[], n: number): Pt[] {
  const nudge = [0, 0, 1e-10, -1e-10, 5e-10, 1e-8][int(r, 6)]!;
  const out: Pt[] = [];
  // walk over a's vertices so long results stay local (small ones jump anywhere)
  let at = int(r, a.length);
  for (let i = 0; i < n; i++) {
    at = n <= 30 ? int(r, a.length) : Math.min(a.length - 1, Math.max(0, at + int(r, 7) - 3));
    const q = a[at]!;
    const k = int(r, 3);
    if (k === 0) out.push({ x: q.x + nudge, y: q.y });
    else if (k === 1) out.push({ x: q.x, y: q.y - nudge });
    else {
      // a point on one of a's segments
      const s = Math.min(at, Math.max(0, a.length - 2));
      const p0 = a[s]!;
      const p1 = a[Math.min(s + 1, a.length - 1)]!;
      const t = [0, 0.5, 1, r()][int(r, 4)]!;
      out.push({ x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t + nudge });
    }
  }
  return out;
}

const fmt = (q: Pt): string => `(${q.x}, ${q.y})`;
/** Exact equality of point lists (Object.is on every coordinate, -0 included). */
function same(got: readonly Pt[], want: readonly Pt[]): boolean {
  return (
    got.length === want.length &&
    got.every((q, i) => Object.is(q.x, want[i]!.x) && Object.is(q.y, want[i]!.y))
  );
}

interface Case {
  name: string;
  a: Pt[];
  b: Pt[];
}

function cases(): Case[] {
  const out: Case[] = [];
  const r = rng(19);
  const sizes = [1, 2, 3, 5, 10, 30, 80, 200];
  for (let rep = 0; rep < 4; rep++) {
    for (const na of sizes) {
      for (const nb of sizes) {
        out.push({
          name: `lattice ${na}x${nb}`,
          a: latticeLine(r, na, 6),
          b: latticeLine(r, nb, 6),
        });
        out.push({ name: `walk ${na}x${nb}`, a: walkLine(r, na, 3), b: walkLine(r, nb, 3) });
        const a = rep % 2 ? latticeLine(r, na, 8) : walkLine(r, na, 2);
        out.push({ name: `derived ${na}x${nb}`, a, b: derived(r, a, nb) });
      }
    }
  }
  // long rails against each other and against short rungs
  for (const n of [100, 300, 800]) {
    out.push({ name: `parallel rails ${n}`, a: rail(n, 0), b: rail(n, 4) });
    out.push({ name: `crossing rails ${n}`, a: rail(n, 0), b: rail(n, 0.5, 1) });
    out.push({ name: `same rail ${n}`, a: rail(n, 0), b: rail(n, 0) });
    out.push({ name: `rail vs half-rate rail ${n}`, a: rail(n, 0), b: rail(Math.ceil(n / 2), 0) });
    out.push({ name: `reversed rail ${n}`, a: rail(n, 0), b: rail(n, 0).reverse() });
    for (const x of [0, 7.3, 25, 50]) {
      const rung = [
        { x, y: -3 },
        { x: x + 0.1, y: 7 },
      ];
      out.push({ name: `rung at ${x} vs rail ${n}`, a: rung, b: rail(n, 0) });
      out.push({ name: `rail ${n} vs rung at ${x}`, a: rail(n, 4), b: rung });
    }
    out.push({ name: `point vs rail ${n}`, a: [{ x: 10, y: 9 }], b: rail(n, 0) });
    out.push({ name: `rail ${n} vs vertex`, a: rail(n, 0), b: [{ ...rail(n, 0)[n >> 1]! }] });
  }
  return out;
}

/**
 * Near-parallel segment pairs that `segIntersect` reports as touching only through rounding: one
 * segment ends where the other starts (or overlaps its start), at an angle just above the 1e-12
 * parallel threshold, with a gap of up to 1e-3 of the lengths along the line, at any direction,
 * length ratio and magnitude. Kept only when the old scan finds a hit (at `eps`) although the two
 * boxes padded without the length term are apart: exactly the pairs the index's 1e-3 * length pad
 * exists for. Each pair is embedded in polylines of 17 segments each (repeated end points), so the
 * 289 pairs take the indexed path.
 */
function nearParallelCases(seed: number, want: number): (Case & { eps: number })[] {
  const r = rng(seed);
  const out: (Case & { eps: number })[] = [];
  const box = (p: Pt, q: Pt, pad: number): number[] => [
    Math.min(p.x, q.x) - pad,
    Math.min(p.y, q.y) - pad,
    Math.max(p.x, q.x) + pad,
    Math.max(p.y, q.y) + pad,
  ];
  // the index's padding without its length term
  const shortPad = (p: Pt, q: Pt, eps: number): number =>
    2 * Math.max(0, eps) +
    1e-9 * Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(q.x), Math.abs(q.y));
  for (let tries = 0; tries < 4_000_000 && out.length < want; tries++) {
    const alpha =
      r() < 0.6
        ? Math.PI / 4 + (r() - 0.5) * 0.2 + Math.floor(r() * 4) * (Math.PI / 2)
        : r() * 2 * Math.PI;
    const lr = 10 ** (r() * 5 - 3);
    const ls = lr * 10 ** (r() * 6 - 3);
    const theta = 1e-12 * (1 + r() * r() * 0.3) * (r() < 0.5 ? -1 : 1) + (r() < 0.5 ? Math.PI : 0);
    const mag = 10 ** (r() * 4 - 1);
    const a0 = { x: (r() - 0.5) * 2 * mag, y: (r() - 0.5) * 2 * mag };
    const c = Math.cos(alpha);
    const sn = Math.sin(alpha);
    const a1 = { x: a0.x + lr * c, y: a0.y + lr * sn };
    const gap = (r() - 0.2) * 1e-3 * (lr + ls) * r();
    const far = r() < 0.5;
    const atEnd = r() < 0.5;
    const anchor = atEnd ? a1 : a0;
    const dir = atEnd ? 1 : -1;
    const off = far ? gap + ls : gap;
    const b0 = { x: anchor.x + dir * off * c, y: anchor.y + dir * off * sn };
    const sg = far ? -dir : dir;
    const b1 = {
      x: b0.x + sg * ls * Math.cos(alpha + theta),
      y: b0.y + sg * ls * Math.sin(alpha + theta),
    };
    const eps = r() < 0.5 ? 0 : 1e-9;
    if (segIntersect(a0, a1, b0, b1, eps).length === 0) continue;
    const A = box(a0, a1, shortPad(a0, a1, eps));
    const B = box(b0, b1, shortPad(b0, b1, eps));
    const apart = A[0]! > B[2]! || B[0]! > A[2]! || A[1]! > B[3]! || B[1]! > A[3]!;
    if (!apart) continue;
    out.push({
      name: `near-parallel #${out.length} (try ${tries})`,
      a: [...Array.from({ length: 17 }, () => ({ ...a0 })), a1],
      b: [b0, ...Array.from({ length: 17 }, () => ({ ...b1 }))],
      eps,
    });
  }
  return out;
}

describe('polyline segment index (issue #19)', () => {
  const all = cases();

  it('nearestPoints matches the O(n*m) scan exactly', () => {
    const bad: string[] = [];
    for (const { name, a, b } of all) {
      for (const [x, y] of [
        [a, b],
        [b, a],
      ] as const) {
        const got = nearestPoints(x, y);
        const want = refNearestPoints(x, y);
        if (!same(got, want)) bad.push(`${name}: ${got.map(fmt)} != ${want.map(fmt)}`);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  }, 60_000);

  it('intersectionPoints matches the O(n*m) scan exactly (points, order, dedupe)', () => {
    const bad: string[] = [];
    for (const { name, a, b } of all) {
      for (const eps of [1e-9, 0, 0.3, -1e-9]) {
        for (const [x, y] of [
          [a, b],
          [b, a],
        ] as const) {
          const got = intersectionPoints(x, y, eps);
          const want = refIntersectionPoints(x, y, eps);
          if (!same(got, want)) {
            bad.push(`${name} eps ${eps}: ${got.length} points != ${want.length}`);
          }
        }
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  }, 60_000);

  it('intersects matches the O(n*m) scan exactly', () => {
    const bad: string[] = [];
    let hits = 0;
    for (const { name, a, b } of all) {
      for (const [x, y] of [
        [a, b],
        [b, a],
      ] as const) {
        const want = refIntersects(x, y);
        if (want) hits++;
        if (intersects(x, y) !== want) bad.push(`${name}: ${String(!want)} != ${String(want)}`);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
    // the cases cover both answers
    expect(hits).toBeGreaterThan(50);
    expect(hits).toBeLessThan(all.length * 2 - 50);
  }, 60_000);

  it('matches the scan on near-parallel pairs that touch only through rounding', () => {
    // these fail if the index's box padding loses its 1e-3 * length term
    const near = nearParallelCases(1919, 40);
    expect(near.length).toBe(40);
    const bad: string[] = [];
    for (const { name, a, b, eps } of near) {
      for (const [x, y] of [
        [a, b],
        [b, a],
      ] as const) {
        if (!same(nearestPoints(x, y), refNearestPoints(x, y))) bad.push(`${name}: nearestPoints`);
        if (!same(intersectionPoints(x, y, eps), refIntersectionPoints(x, y, eps))) {
          bad.push(`${name}: intersectionPoints eps ${eps}`);
        }
        if (intersects(x, y) !== refIntersects(x, y)) bad.push(`${name}: intersects`);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  }, 60_000);

  it('keeps the first-wins tie rule and the early exit on a crossing', () => {
    // a crosses b twice; the crossing found first in scan order wins
    const a = rail(600, 0);
    const b = [
      { x: 40, y: -5 },
      { x: 40, y: 5 },
      { x: 10, y: 5 },
      { x: 10, y: -5 },
    ];
    expect(same(nearestPoints(a, b), refNearestPoints(a, b))).toBe(true);
    expect(nearestPoints(a, b)[0].x).toBeCloseTo(10, 6);
    // equidistant parallel segments: the first pair in scan order wins
    const c = Array.from({ length: 500 }, (_, i) => ({ x: i, y: 0 }));
    const d = Array.from({ length: 500 }, (_, i) => ({ x: i, y: 2 }));
    expect(same(nearestPoints(c, d), refNearestPoints(c, d))).toBe(true);
    expect(nearestPoints(c, d)).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 2 },
    ]);
  });
});
