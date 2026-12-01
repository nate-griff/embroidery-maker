import { describe, expect, it } from 'vitest';
import { InvalidPathError } from '../../src/errors';
import { parsePath, transformSubpaths, type Segment } from '../../src/geometry/svgPath';

const cubicAt = (
  p0: { x: number; y: number },
  s: Extract<Segment, { kind: 'cubic' }>,
  t: number,
) => {
  const u = 1 - t;
  const f = (a: number, b: number, c: number, d: number) =>
    u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
  return {
    x: f(p0.x, s.c1.x, s.c2.x, s.to.x),
    y: f(p0.y, s.c1.y, s.c2.y, s.to.y),
  };
};

describe('parsePath', () => {
  it('parses compact M and L', () => {
    expect(parsePath('M10-5L20,0')).toEqual([
      {
        start: { x: 10, y: -5 },
        segments: [{ kind: 'line', to: { x: 20, y: 0 } }],
        closed: false,
      },
    ]);
  });

  it('treats extra pairs after relative m as relative lineto, and z closes', () => {
    const [sp] = parsePath('m1 1 2 0 0 2z');
    expect(sp).toEqual({
      start: { x: 1, y: 1 },
      segments: [
        { kind: 'line', to: { x: 3, y: 1 } },
        { kind: 'line', to: { x: 3, y: 3 } },
      ],
      closed: true,
    });
  });

  it('starts a relative command after z from the closed start point', () => {
    const sps = parsePath('M5 5 L10 5 L10 10 z l1 1');
    expect(sps).toHaveLength(2);
    expect(sps[1]).toEqual({
      start: { x: 5, y: 5 },
      segments: [{ kind: 'line', to: { x: 6, y: 6 } }],
      closed: false,
    });
  });

  it('handles H and V, including repeated implicit arguments', () => {
    const [sp] = parsePath('M0 0 H10 V10 h-10 z');
    expect(sp?.segments).toEqual([
      { kind: 'line', to: { x: 10, y: 0 } },
      { kind: 'line', to: { x: 10, y: 10 } },
      { kind: 'line', to: { x: 0, y: 10 } },
    ]);
    expect(sp?.closed).toBe(true);
    const [v] = parsePath('M0 0 V 0.31 1.3');
    expect(v?.segments).toEqual([
      { kind: 'line', to: { x: 0, y: 0.31 } },
      { kind: 'line', to: { x: 0, y: 1.3 } },
    ]);
    const [h] = parsePath('M0 0 h 1 2 3');
    expect(h?.segments.map((s) => s.to.x)).toEqual([1, 3, 6]);
  });

  it('converts Q and T to cubics with control points at 2/3', () => {
    const [sp] = parsePath('M0 0 Q 5 10 10 0 T 20 0');
    const [a, b] = sp!.segments;
    expect(a).toEqual({
      kind: 'cubic',
      c1: { x: (2 / 3) * 5, y: (2 / 3) * 10 },
      c2: { x: 10 + (2 / 3) * (5 - 10), y: (2 / 3) * 10 },
      to: { x: 10, y: 0 },
    });
    // T reflects the quadratic control (5,10) about (10,0): (15,-10)
    expect(b).toEqual({
      kind: 'cubic',
      c1: { x: 10 + (2 / 3) * (15 - 10), y: (2 / 3) * -10 },
      c2: { x: 20 + (2 / 3) * (15 - 20), y: (2 / 3) * -10 },
      to: { x: 20, y: 0 },
    });
  });

  it('reflects the previous control point for S after C, and uses the current point otherwise', () => {
    const [sp] = parsePath('M0 0 C 1 2 3 4 5 6 S 9 10 11 12');
    expect(sp!.segments[1]).toEqual({
      kind: 'cubic',
      c1: { x: 7, y: 8 },
      c2: { x: 9, y: 10 },
      to: { x: 11, y: 12 },
    });
    const [lone] = parsePath('M1 1 S 9 10 11 12');
    expect(lone!.segments[0]).toEqual({
      kind: 'cubic',
      c1: { x: 1, y: 1 },
      c2: { x: 9, y: 10 },
      to: { x: 11, y: 12 },
    });
  });

  it('parses compact arc flags and stays on the circle', () => {
    const [sp] = parsePath('M0 0 a5 5 0 01 10 0');
    expect(sp!.segments.length).toBeGreaterThanOrEqual(2);
    let p0 = sp!.start;
    for (const s of sp!.segments) {
      expect(s.kind).toBe('cubic');
      if (s.kind !== 'cubic') continue;
      for (let i = 0; i <= 100; i++) {
        const p = cubicAt(p0, s, i / 100);
        expect(Math.abs(Math.hypot(p.x - 5, p.y) - 5)).toBeLessThan(0.01);
      }
      p0 = s.to;
    }
    expect(p0.x).toBeCloseTo(10, 9);
    expect(p0.y).toBeCloseTo(0, 9);
    // sweep=1 is clockwise on screen (y down): from (0,0) it passes through (5,-5)
    const mid = sp!.segments[0]!.to;
    expect(mid.y).toBeLessThan(0);
  });

  it('turns a zero-radius arc into a line', () => {
    const [sp] = parsePath('M0 0 A 0 5 0 0 1 10 0');
    expect(sp!.segments).toEqual([{ kind: 'line', to: { x: 10, y: 0 } }]);
  });

  it('scales up radii that are too small', () => {
    const [sp] = parsePath('M0 0 A 1 1 0 0 1 10 0');
    const last = sp!.segments.at(-1)!;
    expect(last.to.x).toBeCloseTo(10, 9);
  });

  it('tokenizes numbers like .5.5, 1e-3 and -1E+2', () => {
    const [a] = parsePath('M.5.5L1e-3 -1E+2');
    expect(a!.start).toEqual({ x: 0.5, y: 0.5 });
    expect(a!.segments[0]).toEqual({ kind: 'line', to: { x: 0.001, y: -100 } });
  });

  it('returns [] for empty input', () => {
    expect(parsePath('')).toEqual([]);
    expect(parsePath('   ')).toEqual([]);
  });

  it('throws InvalidPathError for bad paths', () => {
    expect(() => parsePath('M 10 L')).toThrow(InvalidPathError);
    expect(() => parsePath('L 1 1')).toThrow(InvalidPathError);
    expect(() => parsePath('M 1 x')).toThrow(InvalidPathError);
    expect(() => parsePath('M 1e999 0')).toThrow(InvalidPathError);
    expect(() => parsePath('M0 0 A 1 1 0 2 0 5 5')).toThrow(InvalidPathError);
  });

  it('throws on finite input that overflows', () => {
    expect(() => parsePath('M0 0 A 1e200 1e200 0 0 1 10 0')).toThrow(InvalidPathError);
    expect(() => parsePath('M1e308 0 l1e308 0')).toThrow(InvalidPathError);
  });

  it('rejects 200 KB of garbage quickly', () => {
    let seed = 12345;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const chars = 'MLHVCSQTAZmlhvcsqtaz0123456789.-+e, ';
    let s = '';
    for (let i = 0; i < 200_000; i++) s += chars[Math.floor(rnd() * chars.length)];
    const t0 = performance.now();
    try {
      parsePath(s);
    } catch (e) {
      expect(e).toBeInstanceOf(InvalidPathError);
    }
    expect(performance.now() - t0).toBeLessThan(50);
  });
});

describe('transformSubpaths', () => {
  it('maps start, line ends, and cubic control points', () => {
    const sps = parsePath('M1 1 L2 2 C 3 3 4 4 5 5 z');
    const out = transformSubpaths(sps, [2, 0, 0, 3, 10, 20]);
    expect(out[0]).toEqual({
      start: { x: 12, y: 23 },
      segments: [
        { kind: 'line', to: { x: 14, y: 26 } },
        { kind: 'cubic', c1: { x: 16, y: 29 }, c2: { x: 18, y: 32 }, to: { x: 20, y: 35 } },
      ],
      closed: true,
    });
  });
});
