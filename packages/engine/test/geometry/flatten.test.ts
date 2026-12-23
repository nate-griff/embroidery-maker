import { describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import { flattenSubpath, flattenSubpaths } from '../../src/geometry/flatten';
import { parsePath, type Subpath } from '../../src/geometry/svgPath';
import type { Pt } from '../../src/geometry/point';

const segDist = (p: Pt, a: Pt, b: Pt): number => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};
const polyDist = (p: Pt, poly: Pt[]): number => {
  let best = Infinity;
  for (let i = 0; i + 1 < poly.length; i++)
    best = Math.min(best, segDist(p, poly[i]!, poly[i + 1]!));
  return best;
};

const sCurve: Subpath = {
  start: { x: 0, y: 0 },
  segments: [{ kind: 'cubic', c1: { x: 30, y: 0 }, c2: { x: -20, y: 40 }, to: { x: 10, y: 40 } }],
  closed: false,
};

describe('flattenSubpath', () => {
  it('returns exactly the vertices of a line subpath', () => {
    const [sp] = parsePath('M0 0 L10 0 L10 5');
    expect(flattenSubpath(sp!)).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 5 },
    ]);
  });

  it('keeps an S-curve within tolerance of the true curve', () => {
    const poly = flattenSubpath(sCurve, 0.05);
    const seg = sCurve.segments[0] as Extract<Subpath['segments'][0], { kind: 'cubic' }>;
    let worst = 0;
    for (let i = 0; i <= 1000; i++) {
      const t = i / 1000;
      const u = 1 - t;
      const f = (a: number, b: number, c: number, d: number) =>
        u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
      const p = {
        x: f(0, seg.c1.x, seg.c2.x, seg.to.x),
        y: f(0, seg.c1.y, seg.c2.y, seg.to.y),
      };
      worst = Math.max(worst, polyDist(p, poly));
    }
    expect(worst).toBeLessThanOrEqual(0.05);
    expect(poly[0]).toEqual({ x: 0, y: 0 });
    expect(poly[poly.length - 1]).toEqual({ x: 10, y: 40 });
  });

  it('closes a square with 5 points, last equal to first', () => {
    const [sp] = parsePath('M0 0 L10 0 L10 10 L0 10 Z');
    const poly = flattenSubpath(sp!);
    expect(poly).toHaveLength(5);
    expect(poly[4]).toEqual(poly[0]);
  });

  it('does not duplicate the start when the last segment already returns to it', () => {
    const [sp] = parsePath('M0 0 L10 0 L10 10 L0 0 Z');
    expect(flattenSubpath(sp!)).toHaveLength(4);
  });

  it('uses more points for a tighter tolerance', () => {
    expect(flattenSubpath(sCurve, 0.01).length).toBeGreaterThan(
      flattenSubpath(sCurve, 0.05).length,
    );
  });

  it('returns 2 points for a degenerate cubic', () => {
    const p = { x: 3, y: 4 };
    const sp: Subpath = {
      start: p,
      segments: [{ kind: 'cubic', c1: p, c2: p, to: p }],
      closed: false,
    };
    expect(flattenSubpath(sp)).toEqual([p, p]);
  });

  it('terminates on a cubic whose chord is zero but controls are not', () => {
    const sp: Subpath = {
      start: { x: 0, y: 0 },
      segments: [{ kind: 'cubic', c1: { x: 10, y: 0 }, c2: { x: 0, y: 10 }, to: { x: 0, y: 0 } }],
      closed: false,
    };
    const poly = flattenSubpath(sp);
    expect(poly.length).toBeGreaterThan(2);
    expect(poly.length).toBeLessThanOrEqual(1 + 2 ** 16);
  });

  it.each([
    ['start', { start: { x: NaN, y: 0 }, segments: [], closed: false }],
    [
      'line end',
      { start: { x: 0, y: 0 }, segments: [{ kind: 'line', to: { x: 1, y: Infinity } }] },
    ],
    [
      'cubic control',
      {
        start: { x: 0, y: 0 },
        segments: [{ kind: 'cubic', c1: { x: NaN, y: 0 }, c2: { x: 1, y: 1 }, to: { x: 2, y: 0 } }],
      },
    ],
  ])('throws InvalidPlanError for a non-finite %s in a hand-built subpath (#11)', (_, sp) => {
    const subpath = { closed: false, ...sp } as Subpath;
    expect(() => flattenSubpath(subpath)).toThrow(InvalidPlanError);
  });

  it('returns new points, sharing none with the subpath, for lines and cubics alike (#11)', () => {
    const sp: Subpath = {
      start: { x: 0, y: 0 },
      segments: [
        { kind: 'line', to: { x: 10, y: 0 } },
        { kind: 'cubic', c1: { x: 10, y: 0 }, c2: { x: 10, y: 0 }, to: { x: 20, y: 0 } },
      ],
      closed: true,
    };
    const poly = flattenSubpath(sp);
    const inputs = [
      sp.start,
      ...sp.segments.flatMap((g) => (g.kind === 'line' ? [g.to] : [g.c1, g.c2, g.to])),
    ];
    for (const q of poly) expect(inputs.includes(q)).toBe(false);
    expect(poly.at(-2)).toEqual({ x: 20, y: 0 });
  });

  it('gives a closed subpath with no segments as the 2-point ring [start, start] (#11)', () => {
    const sp: Subpath = { start: { x: 3, y: 4 }, segments: [], closed: true };
    expect(flattenSubpath(sp)).toEqual([
      { x: 3, y: 4 },
      { x: 3, y: 4 },
    ]);
    expect(flattenSubpath({ ...sp, closed: false })).toEqual([{ x: 3, y: 4 }]);
  });

  it.each([0, -1, NaN, Infinity, -Infinity])('throws InvalidPlanError for tolerance %s', (tol) => {
    expect(() => flattenSubpath(sCurve, tol)).toThrow(InvalidPlanError);
    expect(() => flattenSubpaths([sCurve], tol)).toThrow(InvalidPlanError);
  });
});

describe('flattenSubpaths', () => {
  it('flattens each subpath', () => {
    const out = flattenSubpaths(parsePath('M0 0 L1 1 M5 5 L6 6'));
    expect(out).toEqual([
      [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
      [
        { x: 5, y: 5 },
        { x: 6, y: 6 },
      ],
    ]);
  });
});
