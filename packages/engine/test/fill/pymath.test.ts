import { describe, expect, it } from 'vitest';
import {
  dot,
  pyMod,
  pyRound,
  rotate,
  rotateLeft,
  shapelyRotateBounds,
  unit,
  vlen,
} from '../../src/fill/pymath';
import type { Pt } from '../../src/geometry/point';

const p = (x: number, y: number): Pt => ({ x, y });

// Expected values are CPython 3.13 / shapely 2.1.2 output (repr), not hand-derived.
describe('pyMod (Python float %)', () => {
  it('takes the sign of the divisor', () => {
    expect(pyMod(-0.01, 0.25)).toBeCloseTo(0.24, 15);
    expect(pyMod(-1, 0.3)).toBe(0.19999999999999996);
    expect(pyMod(1, -0.3)).toBe(-0.19999999999999996);
    expect(pyMod(-5.5, 2)).toBe(0.5);
    expect(pyMod(5.5, 2)).toBe(1.5);
    expect(pyMod(7.3, 0.9448818897637796)).toBe(0.6858267716535424);
  });
  it('gives a zero with the sign of the divisor', () => {
    expect(Object.is(pyMod(-1, 0.25), 0)).toBe(true);
    expect(Object.is(pyMod(-0, 0.25), 0)).toBe(true);
    expect(Object.is(pyMod(0, -0.25), -0)).toBe(true);
  });
  it('rounds a tiny negative up to the divisor, as Python does', () => {
    expect(pyMod(-1e-20, 0.25)).toBe(0.25);
  });
});

describe('pyRound (Python round, half to even)', () => {
  it('rounds halves to even', () => {
    expect(pyRound(2.5)).toBe(2);
    expect(pyRound(3.5)).toBe(4);
    expect(pyRound(0.5)).toBe(0);
    expect(pyRound(1.5)).toBe(2);
    expect(pyRound(-1.5)).toBe(-2);
    expect(pyRound(-2.5)).toBe(-2);
    expect(Object.is(pyRound(-0.5), 0)).toBe(true);
  });
  it('rounds everything else to the nearest integer', () => {
    expect(pyRound(2.4999999999999996)).toBe(2);
    expect(pyRound(0.49999999999999994)).toBe(0);
    expect(pyRound(-3.7)).toBe(-4);
    expect(pyRound(4503599627370497)).toBe(4503599627370497);
  });
});

describe('vectors', () => {
  it('vlen is (x² + y²) ** 0.5, bit for bit sqrt(x*x + y*y)', () => {
    for (const [x, y] of [
      [3, 4.1],
      [0.1, 0.2],
      [1e-200, 3e-200],
      [123.456, -789.012],
      [-0.3, 0],
    ] as const) {
      expect(Object.is(vlen(p(x, y)), Math.sqrt(x * x + y * y))).toBe(true);
    }
    expect(vlen(p(3, 4.1))).toBe(5.080354318352215);
  });
  it('rotate matches Point.rotate (GEO:334)', () => {
    const d0 = rotate(p(-1, 0), -0);
    expect(d0).toEqual(p(-1, 0));
    const n0 = rotate(d0, -Math.PI / 2);
    expect(n0.x).toBe(-6.123233995736766e-17);
    expect(n0.y).toBe(1);
    const d30 = rotate(p(-1, 0), -0.5235987755982988);
    expect(d30).toEqual(p(-0.8660254037844387, 0.49999999999999994));
    expect(rotate(d30, -Math.PI / 2)).toEqual(p(0.4999999999999999, 0.8660254037844387));
    const d90 = rotate(p(-1, 0), -Math.PI / 2);
    expect(d90).toEqual(p(-6.123233995736766e-17, 1));
    expect(rotate(d90, -Math.PI / 2)).toEqual(p(1, 1.2246467991473532e-16));
    const dm45 = rotate(p(-1, 0), Math.PI / 4);
    expect(dm45).toEqual(p(-0.7071067811865476, -0.7071067811865475));
  });
  it('rotateLeft, unit and dot', () => {
    expect(rotateLeft(p(1.5, -2.25))).toEqual(p(2.25, 1.5));
    expect(unit(p(3, 4))).toEqual(p(0.6, 0.8));
    expect(unit(p(0, 0))).toEqual(p(0, 0));
    expect(dot(p(2, 3), p(-4, 5))).toBe(7);
  });
});

describe('shapelyRotateBounds (affinity.rotate about the bbox centre, then bounds)', () => {
  const rect = [
    [p(0, 0), p(10, 0), p(10, 5), p(0, 5), p(0, 0)],
    [p(2, 1), p(3, 1), p(3, 2), p(2, 1)],
  ];
  it('matches shapely at assorted angles', () => {
    expect(shapelyRotateBounds(rect, 0)).toEqual([0, 0, 10, 5]);
    expect(shapelyRotateBounds(rect, 0.3)).toEqual([
      -0.5154829622813786, -1.3659422561207126, 10.515482962281379, 6.365942256120713,
    ]);
    expect(shapelyRotateBounds(rect, -2)).toEqual([
      0.6460222502000841, -3.086854225496266, 9.353977749799917, 8.086854225496264,
    ]);
  });
  it('zeroes cos and sin below 2.5e-16', () => {
    // cos(pi/2) = 6.1e-17 and sin(pi) = 1.2e-16 are zeroed, so these rotations are exact
    expect(shapelyRotateBounds(rect, Math.PI / 2)).toEqual([2.5, -2.5, 7.5, 7.5]);
    expect(shapelyRotateBounds(rect, Math.PI)).toEqual([0, 0, 10, 5]);
    const rg = [
      [p(113.38584, 132.28348), p(264.56696, 132.28348), p(264.56696, 245.66932)],
      [p(113.38584, 245.66932)],
    ];
    expect(shapelyRotateBounds(rg, Math.PI / 2)).toEqual([
      132.28348000000003, 113.38584, 245.66932000000003, 264.56696,
    ]);
  });
});
