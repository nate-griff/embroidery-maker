import { describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import type { Pt } from '../../src/geometry/point';
import { lockStitches } from '../../src/stitchPlan/lockStitch';
import { DEFAULT_LOCK, type LockSpec, type LockType } from '../../src/stitchPlan/types';

const P = (x: number, y: number): Pt => ({ x, y });
const spec = (type: LockType, scalePercent = 100, scaleMM = 0.7): LockSpec => ({
  type,
  scalePercent,
  scaleMM,
});
const xy = (s: Pt[]): [number, number][] => s.map((p) => [p.x, p.y]);
const PX = 25.4 / 96;

describe('half_stitch (RelativeLock "0 0.5 1 0.5 0")', () => {
  it('start: direction length 2 is clamped to 1.5, then scaled by the pattern', () => {
    const out = lockStitches([P(0, 0), P(2, 0), P(4, 0)], 'start', DEFAULT_LOCK);
    expect(xy(out)).toEqual([
      [0, 0],
      [0.75, 0],
      [1.5, 0],
      [0.75, 0],
      [0, 0],
    ]);
    expect(out.every((s) => s.lock === true)).toBe(true);
  });

  it('end mirrors from the last stitch and drops its first path point', () => {
    const out = lockStitches([P(0, 0), P(2, 0), P(4, 0)], 'end', DEFAULT_LOCK);
    expect(xy(out)).toEqual([
      [3.25, 0],
      [2.5, 0],
      [3.25, 0],
      [4, 0],
    ]);
    expect(out.every((s) => s.lock === true)).toBe(true);
  });

  it('uses the stitch length when between 0.5 and 1.5 mm', () => {
    const out = lockStitches([P(0, 0), P(0, 1)], 'start', DEFAULT_LOCK);
    expect(xy(out)).toEqual([
      [0, 0],
      [0, 0.5],
      [0, 1],
      [0, 0.5],
      [0, 0],
    ]);
  });

  it('skips stitches within 0.5 mm (inclusive) when choosing the direction', () => {
    const out = lockStitches([P(0, 0), P(0.3, 0), P(0.5, 0), P(0, 3)], 'start', DEFAULT_LOCK);
    expect(xy(out)).toEqual([
      [0, 0],
      [0, 0.75],
      [0, 1.5],
      [0, 0.75],
      [0, 0],
    ]);
  });

  it('single stitch falls back to direction (1,0) with length 0.5 px in mm', () => {
    const out = lockStitches([P(1, 2)], 'start', DEFAULT_LOCK);
    expect(out).toHaveLength(5);
    expect(out[2]!.x).toBeCloseTo(1 + PX * 0.5, 12);
    expect(out[2]!.y).toBe(2);
    expect(out[0]).toMatchObject({ x: 1, y: 2, lock: true });
  });

  it('gives up after 15 tries: the 16th neighbour is never examined', () => {
    // Upstream tries i = 1..15 only. Neighbours 1..15 are all too close; neighbour 16 is far
    // but is not looked at, so the fallback is used.
    const pts = [P(0, 0), ...Array.from({ length: 14 }, () => P(0.1, 0)), P(0.1, 0)];
    expect(pts).toHaveLength(16);
    pts.push(P(0, 5)); // index 16
    const fallback = lockStitches(pts, 'start', DEFAULT_LOCK);
    expect(fallback[2]!.x).toBeCloseTo(PX * 0.5, 12);
    expect(fallback[2]!.y).toBe(0);
    // Same but the far stitch is at index 15: it is found.
    const found = lockStitches([...pts.slice(0, 15), P(0, 5)], 'start', DEFAULT_LOCK);
    expect(found[2]).toMatchObject({ x: 0, y: 1.5 });
  });

  it('does not scale with scalePercent (the half-stitch ignores the scale)', () => {
    const a = lockStitches([P(0, 0), P(1, 0)], 'start', spec('half_stitch', 200));
    expect(xy(a)[2]).toEqual([1, 0]);
  });
});

describe('back_forth (AbsoluteLock "1 1 -1 -1")', () => {
  it('start: positions 0, 0.7, 1.4, 0.7 mm along the path', () => {
    // Upstream builds cumulative positions by walking the pattern backwards: [0, s, 2s, s].
    const out = lockStitches([P(0, 0), P(2, 0), P(4, 0)], 'start', spec('back_forth'));
    expect(out.map((s) => s.x)).toEqual([0, 0.7, 1.4, 0.7]);
    expect(out.every((s) => s.y === 0 && s.lock === true)).toBe(true);
  });

  it('end: walks the reversed path, positions 0.7, 1.4, 0.7, 0 from the last stitch', () => {
    const out = lockStitches([P(0, 0), P(2, 0), P(4, 0)], 'end', spec('back_forth'));
    expect(out.map((s) => s.x)).toEqual([3.3, 2.6, 3.3, 4]);
  });

  it('follows the polyline around corners and clamps at the path end', () => {
    const out = lockStitches([P(0, 0), P(1, 0), P(1, 1)], 'start', spec('back_forth', 100, 1));
    // max lock length is 2; the first neighbour is 1 away, so the next is included too.
    expect(xy(out)).toEqual([
      [0, 0],
      [1, 0],
      [1, 1],
      [1, 0],
    ]);
    const short = lockStitches([P(0, 0), P(0.5, 0)], 'start', spec('back_forth'));
    expect(short.map((s) => s.x)).toEqual([0, 0.5, 0.5, 0.5]);
  });

  it('scaleMM sets the unit; scalePercent is ignored', () => {
    const out = lockStitches([P(0, 0), P(5, 0)], 'start', spec('back_forth', 300, 1));
    expect(out.map((s) => s.x)).toEqual([0, 1, 2, 1]);
  });

  it('single stitch yields the stitch position repeated', () => {
    const out = lockStitches([P(3, 4)], 'start', spec('back_forth'));
    expect(xy(out)).toEqual([
      [3, 4],
      [3, 4],
      [3, 4],
      [3, 4],
    ]);
  });
});

describe('SVG locks', () => {
  // Upstream turns each path into its node end points (the 'M' point plus the end point of every
  // segment; curves are NOT flattened, so star's C contributes one node), rotates and
  // translates them, then drops the last two nodes: the lock's anchor (end_points[-2], placed
  // on the first stitch) and the direction tip (end_points[-1]). So stitch count = nodes - 2.
  // Node counts below are counted by hand from the path strings in lock_stitch.py.
  const cases: [LockType, number, number][] = [
    ['arrow', 8, 6],
    ['bowtie', 6, 4],
    ['cross', 8, 6],
    ['star', 7, 5],
    ['simple', 5, 3],
    ['triangle', 5, 3],
    ['zigzag', 6, 4],
  ];

  it.each(cases)('%s: %i nodes -> %i stitches, heading +x and +y', (type, _nodes, count) => {
    for (const path of [
      [P(10, 5), P(12, 5)],
      [P(10, 5), P(10, 7)],
    ]) {
      const out = lockStitches(path, 'start', spec(type));
      expect(out).toHaveLength(count);
      expect(out.every((s) => s.lock === true)).toBe(true);
      expect(out.every((s) => Math.hypot(s.x - 10, s.y - 5) <= 3)).toBe(true);
    }
  });

  it('rotates so the lock direction aligns with the first stitch (simple, +x)', () => {
    // simple: "M -0.03,0 0.09,0.81 0,1.49 V 0 0.48". Anchor (0,0), tip (0,0.48): direction +y,
    // rotated onto +x (angle -90 deg); nodes are (x, y) -> (y, -x)... computed relative to anchor.
    const out = lockStitches([P(0, 0), P(5, 0)], 'start', spec('simple'));
    expect(out).toHaveLength(3);
    // M(-0.03,0) minus anchor (0,0) = (-0.03,0) -> rotate by -90deg: (x,y)->(y,-x) = (0,0.03)
    expect(out[0]!.x).toBeCloseTo(0, 12);
    expect(out[0]!.y).toBeCloseTo(0.03, 12);
    expect(out[1]!.x).toBeCloseTo(0.81, 12);
    expect(out[1]!.y).toBeCloseTo(-0.09, 12);
    expect(out[2]!.x).toBeCloseTo(1.49, 12);
    expect(out[2]!.y).toBeCloseTo(0, 12);
  });

  it('end: uses the reversed path and reverses the result', () => {
    const fwd = lockStitches([P(0, 0), P(5, 0)], 'start', spec('simple'));
    const end = lockStitches([P(5, 0), P(0, 0)], 'end', spec('simple'));
    // reversed stitches = [(0,0),(5,0)] again; result reversed
    expect(xy(end)).toEqual(xy([...fwd].reverse()));
  });

  it('scalePercent 200 doubles the extents', () => {
    const a = lockStitches([P(0, 0), P(5, 0)], 'start', spec('arrow', 100));
    const b = lockStitches([P(0, 0), P(5, 0)], 'start', spec('arrow', 200));
    a.forEach((p, i) => {
      expect(b[i]!.x).toBeCloseTo(p.x * 2, 12);
      expect(b[i]!.y).toBeCloseTo(p.y * 2, 12);
    });
  });

  it('single stitch uses direction (1,0)', () => {
    const out = lockStitches([P(1, 1)], 'start', spec('simple'));
    expect(out).toHaveLength(3);
    expect(out[2]!.x).toBeCloseTo(2.49, 12);
  });
});

describe('SVG lock shapes, exact coordinates (#14)', () => {
  // One pin per shape, start and end, on a diagonal first stitch at 150% so the rotation, the
  // scale and the translation all show. Only 'simple' was pinned before; these are this port's
  // own output, so a change here is a change to every lock of that shape.
  const fmt = (out: Pt[]) => out.map((q) => `${q.x.toFixed(6)},${q.y.toFixed(6)}`).join(' ');
  const path = [P(10, 5), P(13, 9), P(16, 5)];
  it.each(['arrow', 'bowtie', 'cross', 'star', 'simple', 'triangle', 'zigzag'] as const)(
    '%s',
    (type) => {
      expect({
        start: fmt(lockStitches(path, 'start', spec(type, 150))),
        end: fmt(lockStitches(path, 'end', spec(type, 150))),
      }).toMatchSnapshot();
    },
  );
});

describe('validation', () => {
  it('empty input gives empty output', () => {
    expect(lockStitches([], 'start', DEFAULT_LOCK)).toEqual([]);
  });

  it('rejects non-finite coordinates', () => {
    expect(() => lockStitches([P(0, 0), P(NaN, 1)], 'start', DEFAULT_LOCK)).toThrow(
      InvalidPlanError,
    );
    expect(() => lockStitches([P(Infinity, 0)], 'end', DEFAULT_LOCK)).toThrow(InvalidPlanError);
  });

  it.each([NaN, Infinity, 0, -1])('rejects scale value %s on the field the type uses', (v) => {
    const s = [P(0, 0), P(2, 0)];
    expect(() => lockStitches(s, 'start', spec('arrow', v))).toThrow(InvalidPlanError);
    expect(() => lockStitches(s, 'start', spec('back_forth', 100, v))).toThrow(InvalidPlanError);
  });

  it.each([NaN, Infinity, 0, -1])('ignores the scale field a lock type does not use (%s)', (v) => {
    const s = [P(0, 0), P(2, 0)];
    expect(() => lockStitches(s, 'start', spec('half_stitch', v, v))).not.toThrow();
    expect(() => lockStitches(s, 'start', spec('back_forth', v, 0.7))).not.toThrow();
    expect(() => lockStitches(s, 'start', spec('arrow', 100, v))).not.toThrow();
  });
});
