import { describe, expect, it } from 'vitest';
import type { Pt } from '../../src/geometry/point';
import { parsePath, type Subpath } from '../../src/geometry/svgPath';
import { classifySatin } from '../../src/satin/rails';
import { PX } from '../../src/satin/types';

const none = { reverseRails: 'none', swapRails: false } as const;
const auto = { reverseRails: 'automatic', swapRails: false } as const;
const sp = (...pts: [number, number][]): Subpath => ({
  start: { x: pts[0]![0], y: pts[0]![1] },
  segments: pts.slice(1).map(([x, y]) => ({ kind: 'line' as const, to: { x, y } })),
  closed: false,
});
// rails are snapped to a 1e-5 grid, so compare to 1e-6
const r6 = (v: number): number => Math.round(v * 1e6) / 1e6;
const first = (p: readonly Pt[]): [number, number] => [r6(p[0]!.x), r6(p[0]!.y)];
const last = (p: readonly Pt[]): [number, number] => [
  r6(p[p.length - 1]!.x),
  r6(p[p.length - 1]!.y),
];
const codes = (r: ReturnType<typeof classifySatin>): string[] => r.diagnostics.map((d) => d.code);

// medium_font "O" (path7411): two closed-ring rails (start == end) plus three short rungs.
const O_D =
  'm 63.6451,46.7071 c 0,7.332 -1.677,13.1299 -5.031,17.394 -3.328,4.2639 -7.852,6.396 -13.572,6.396 -5.72,0 -10.27,-2.1321 -13.65,-6.396 -3.354,-4.2641 -5.031,-10.062 -5.031,-17.394 0,-7.358 1.677,-13.1691 5.031,-17.433 3.38,-4.2641 7.93,-6.396 13.65,-6.396 5.72,0 10.244,2.1319 13.572,6.396 3.354,4.2639 5.031,10.075 5.031,17.433 m 8.307,0 c 0,9.178 -2.444,16.51 -7.332,21.996 -4.888,5.46 -11.414,8.19 -19.578,8.19 -8.19,0 -14.742,-2.73 -19.656,-8.19 -4.888,-5.46 -7.332,-12.792 -7.332,-21.996 0,-9.204 2.444,-16.536 7.332,-21.996 4.914,-5.4861 11.466,-8.229 19.656,-8.229 8.164,0 14.69,2.7429 19.578,8.229 4.888,5.46 7.332,12.792 7.332,21.996 m -57.372341,0.714843 h 15.353905 m 15.224881,16.64415 0.129025,18.450491 M 44.771472,24.971695 45.28757,12.327302';

describe('rail and rung classification', () => {
  it('takes 2 rails + 1 rung from 3 subpaths, rails in document order', () => {
    const r = classifySatin([sp([0, 0], [10, 0]), sp([5, -2], [5, 6]), sp([0, 4], [10, 4])], none);
    expect(r.rails).not.toBeNull();
    expect(first(r.rails![0])).toEqual([0, 0]);
    expect(first(r.rails![1])).toEqual([0, 4]);
    expect(r.rungs).toHaveLength(1);
    expect(r.diagnostics).toEqual([]);
  });

  it('takes 2 rails + 3 rungs from 5 subpaths', () => {
    const r = classifySatin(
      [
        sp([0, 0], [30, 0]),
        sp([5, -1], [5, 5]),
        sp([0, 4], [30, 4]),
        sp([15, -1], [15, 5]),
        sp([25, -1], [25, 5]),
      ],
      none,
    );
    expect(first(r.rails![0])).toEqual([0, 0]);
    expect(first(r.rails![1])).toEqual([0, 4]);
    expect(r.rungs).toHaveLength(3);
    expect(r.diagnostics).toEqual([]);
  });

  it('classifies the medium_font O: closed-ring rails and 3 short rungs', () => {
    const r = classifySatin(parsePath(O_D), none);
    expect(r.rails).not.toBeNull();
    const [a, b] = r.rails!;
    expect(a.length).toBeGreaterThan(8);
    expect(Math.hypot(first(a)[0] - last(a)[0], first(a)[1] - last(a)[1])).toBeLessThan(1e-3);
    expect(Math.hypot(first(b)[0] - last(b)[0], first(b)[1] - last(b)[1])).toBeLessThan(1e-3);
    // the outer ring (second subpath) is longer than the inner one, but order stays as drawn
    expect(first(a)[0]).toBeCloseTo(63.6451, 4);
    expect(first(b)[0]).toBeCloseTo(71.9521, 3);
    expect(r.rungs).toHaveLength(3);
    expect(codes(r)).not.toContain('dangling-rung');
    expect(codes(r)).not.toContain('too-many-intersections');
  });

  it('counts a rung endpoint lying exactly on a rail as intersecting', () => {
    // rung starts exactly on rail 1 and ends exactly on rail 2: no dangling warning, 1 rung
    const r = classifySatin([sp([0, 0], [10, 0]), sp([5, 0], [5, 4]), sp([0, 4], [10, 4])], none);
    expect(r.rungs).toHaveLength(1);
    expect(r.rails!.map((x) => first(x))).toEqual([
      [0, 0],
      [0, 4],
    ]);
    expect(r.diagnostics).toEqual([]);
  });

  it('falls back to the two longest paths for a hash shape', () => {
    // every path crosses the 2 others: counts are all 2, so no unambiguous rails
    const r = classifySatin(
      [sp([0, 3], [20, 3]), sp([0, 7], [20, 7]), sp([6, 0], [6, 10]), sp([14, 0], [14, 10])],
      none,
    );
    // lengths 20, 20, 10, 10: the two horizontals are the rails
    expect(r.rails!.map((x) => first(x))).toEqual([
      [0, 3],
      [0, 7],
    ]);
    expect(r.rungs).toHaveLength(2);
    expect(codes(r)).toContain('two-rungs');
  });

  it('swaps the rails with swapRails', () => {
    const r = classifySatin([sp([0, 0], [10, 0]), sp([5, -2], [5, 6]), sp([0, 4], [10, 4])], {
      reverseRails: 'none',
      swapRails: true,
    });
    expect(first(r.rails![0])).toEqual([0, 4]);
    expect(first(r.rails![1])).toEqual([0, 0]);
  });
});

describe('rail direction', () => {
  const opposite = (): Subpath[] => [sp([0, 0], [10, 0]), sp([5, -2], [5, 6]), sp([10, 4], [0, 4])];
  it('automatic reverses the second rail when drawn in the opposite direction', () => {
    const r = classifySatin(opposite(), auto);
    expect(first(r.rails![0])).toEqual([0, 0]);
    expect(first(r.rails![1])).toEqual([0, 4]);
    expect(last(r.rails![1])).toEqual([10, 4]);
  });
  it('automatic leaves rails drawn in the same direction alone', () => {
    const r = classifySatin([sp([0, 0], [10, 0]), sp([5, -2], [5, 6]), sp([0, 4], [10, 4])], auto);
    expect(first(r.rails![1])).toEqual([0, 4]);
  });
  it('none keeps the drawn direction', () => {
    const r = classifySatin(opposite(), none);
    expect(first(r.rails![1])).toEqual([10, 4]);
  });
  it('first / second / both reverse as named', () => {
    const f = classifySatin(opposite(), { reverseRails: 'first', swapRails: false });
    expect(first(f.rails![0])).toEqual([10, 0]);
    expect(first(f.rails![1])).toEqual([10, 4]);
    const s = classifySatin(opposite(), { reverseRails: 'second', swapRails: false });
    expect(first(s.rails![0])).toEqual([0, 0]);
    expect(first(s.rails![1])).toEqual([0, 4]);
    const b = classifySatin(opposite(), { reverseRails: 'both', swapRails: false });
    expect(first(b.rails![0])).toEqual([10, 0]);
    expect(first(b.rails![1])).toEqual([0, 4]);
  });
});

describe('synthesized rungs (2 subpaths)', () => {
  it('a 2-node, 2-node satin gets one rung 0.2 px along each rail, scaled 1.1', () => {
    const r = classifySatin([sp([0, 0], [10, 0]), sp([0, 4], [10, 4])], none);
    expect(r.rungs).toHaveLength(1);
    const [a, b] = r.rungs[0]!;
    const d = 0.2 * PX;
    // unscaled rung (d,0)-(d,4); 1.1x about its centre (d,2)
    expect(a!.x).toBeCloseTo(d, 9);
    expect(b!.x).toBeCloseTo(d, 9);
    expect(a!.y).toBeCloseTo(2 - 2.2, 9);
    expect(b!.y).toBeCloseTo(2 + 2.2, 9);
    expect(codes(r)).toEqual(['no-rung']);
  });

  it('a 4-node, 4-node satin gets rungs at the interior nodes', () => {
    const r = classifySatin(
      [sp([0, 0], [5, 0], [10, 0], [15, 0]), sp([0, 4], [5, 4], [10, 4], [15, 4])],
      none,
    );
    expect(r.rungs).toHaveLength(2);
    expect(r.rungs[0]![0]!.x).toBeCloseTo(5, 9);
    expect(r.rungs[1]![0]!.x).toBeCloseTo(10, 9);
    expect(r.rungs[0]![0]!.y).toBeCloseTo(-0.2, 9);
    expect(r.rungs[0]![1]!.y).toBeCloseTo(4.2, 9);
  });

  it('uses bezier node endpoints, not flattened points', () => {
    const [a] = parsePath('M0,0 C0,5 10,5 10,0 C10,-5 20,-5 20,0');
    const [b] = parsePath('M0,8 C0,13 10,13 10,8 C10,3 20,3 20,8');
    const r = classifySatin([a!, b!], none);
    expect(r.rungs).toHaveLength(1);
    // interior node (10,0)-(10,8), scaled 1.1 about the centre (10,4)
    expect(r.rungs[0]![0]!.x).toBeCloseTo(10, 9);
    expect(r.rungs[0]![0]!.y).toBeCloseTo(4 - 4.4, 9);
  });

  it('applies the reverse flags to the node lists', () => {
    const r = classifySatin(
      [sp([0, 0], [5, 0], [10, 0], [15, 0]), sp([15, 4], [10, 4], [5, 4], [0, 4])],
      auto,
    );
    // second rail is reversed so rung k joins x=5 to x=5
    expect(r.rungs[0]![0]!.x).toBeCloseTo(5, 9);
    expect(r.rungs[0]![1]!.x).toBeCloseTo(5, 9);
  });

  it('emits unequal-points when the rails have different flattened point counts', () => {
    const r = classifySatin([sp([0, 0], [5, 0], [10, 0], [15, 0]), sp([0, 4], [15, 4])], none);
    expect(codes(r)).toContain('no-rung');
    expect(codes(r)).toContain('unequal-points');
  });
});

describe('diagnostics', () => {
  it('flags a dangling rung', () => {
    // one rung that touches neither rail
    const r3 = classifySatin(
      [sp([0, 0], [10, 0]), sp([0, 4], [10, 4]), sp([5, 1], [5, 3.5])],
      none,
    );
    expect(codes(r3)).toContain('dangling-rung');
    const d = r3.diagnostics.find((x) => x.code === 'dangling-rung')!;
    expect(d.point).toEqual({ x: 5, y: 2.25 });
  });

  it('flags a rung that crosses a rail more than once', () => {
    const r = classifySatin(
      [
        sp([0, 0], [10, 0]),
        sp([0, 4], [10, 4]),
        sp([2, -1], [2, 5], [4, 5], [4, -1], [6, -1], [6, 5]),
      ],
      none,
    );
    expect(codes(r)).toContain('too-many-intersections');
  });

  it('flags a closed path', () => {
    const closed: Subpath = { ...sp([0, 0], [10, 0], [10, 1]), closed: true };
    const r = classifySatin([closed, sp([0, 4], [10, 4]), sp([5, -2], [5, 6])], none);
    expect(codes(r)).toContain('closed-path');
  });

  it('flags two rungs for 4 subpaths', () => {
    const r = classifySatin(
      [sp([0, 0], [20, 0]), sp([0, 4], [20, 4]), sp([5, -1], [5, 5]), sp([15, -1], [15, 5])],
      none,
    );
    expect(codes(r)).toEqual(['two-rungs']);
  });
});

describe('degenerate input', () => {
  it('a single subpath gives rails: null and not-stitchable', () => {
    const r = classifySatin([sp([0, 0], [10, 0])], none);
    expect(r.rails).toBeNull();
    expect(r.rungs).toEqual([]);
    expect(codes(r)).toEqual(['not-stitchable']);
  });
  it('no subpaths, and subpaths of <= 1 point, give not-stitchable', () => {
    expect(codes(classifySatin([], none))).toEqual(['not-stitchable']);
    const pt: Subpath = { start: { x: 1, y: 1 }, segments: [], closed: false };
    const r = classifySatin([pt, sp([0, 0], [10, 0])], none);
    expect(r.rails).toBeNull();
    expect(codes(r)).toEqual(['not-stitchable']);
  });
  it('a rail that snaps to one point is not stitchable', () => {
    const r = classifySatin([sp([0, 0], [1e-9, 0]), sp([0, 4], [10, 4])], none);
    expect(r.rails).toBeNull();
    expect(codes(r)).toContain('not-stitchable');
  });
  it('drops degenerate subpaths before classifying', () => {
    const pt: Subpath = { start: { x: 1, y: 1 }, segments: [], closed: false };
    const r = classifySatin(
      [pt, sp([0, 0], [10, 0]), sp([5, -2], [5, 6]), sp([0, 4], [10, 4])],
      none,
    );
    expect(r.rungs).toHaveLength(1);
    expect(first(r.rails![0])).toEqual([0, 0]);
  });
});
