import { describe, expect, it } from 'vitest';
import { InvalidPathError } from '../../src/errors';
import {
  add,
  angle,
  cross,
  dist,
  dot,
  len,
  lerp,
  scale,
  sub,
  unit,
} from '../../src/geometry/point';
import { applyMatrix, multiply, parseTransform } from '../../src/geometry/transform';

describe('point helpers', () => {
  it('does basic vector math', () => {
    expect(add({ x: 1, y: 2 }, { x: 3, y: 4 })).toEqual({ x: 4, y: 6 });
    expect(sub({ x: 3, y: 4 }, { x: 1, y: 2 })).toEqual({ x: 2, y: 2 });
    expect(scale({ x: 1, y: 2 }, 3)).toEqual({ x: 3, y: 6 });
    expect(dot({ x: 1, y: 2 }, { x: 3, y: 4 })).toBe(11);
    expect(cross({ x: 1, y: 2 }, { x: 3, y: 4 })).toBe(-2);
    expect(len({ x: 3, y: 4 })).toBe(5);
    expect(dist({ x: 1, y: 1 }, { x: 4, y: 5 })).toBe(5);
    expect(unit({ x: 0, y: 5 })).toEqual({ x: 0, y: 1 });
    expect(angle({ x: 0, y: 1 })).toBeCloseTo(Math.PI / 2, 12);
    expect(lerp({ x: 0, y: 0 }, { x: 10, y: 20 }, 0.25)).toEqual({ x: 2.5, y: 5 });
  });
});

describe('parseTransform', () => {
  it('returns identity for an empty string', () => {
    expect(parseTransform('')).toEqual([1, 0, 0, 1, 0, 0]);
    expect(parseTransform('  ')).toEqual([1, 0, 0, 1, 0, 0]);
  });

  it('composes a list left to right', () => {
    const p = applyMatrix(parseTransform('translate(10) scale(2)'), { x: 1, y: 1 });
    expect(p).toEqual({ x: 12, y: 2 });
  });

  it('rotates about a centre', () => {
    const p = applyMatrix(parseTransform('rotate(90 10 10)'), { x: 20, y: 10 });
    expect(p.x).toBeCloseTo(10, 9);
    expect(p.y).toBeCloseTo(20, 9);
  });

  it('parses matrix with commas', () => {
    expect(parseTransform('matrix(1,0,0,1,5,6)')).toEqual([1, 0, 0, 1, 5, 6]);
  });

  it('parses skewX, skewY, translate with two args, scale with one arg', () => {
    const p = applyMatrix(parseTransform('skewX(45)'), { x: 0, y: 2 });
    expect(p.x).toBeCloseTo(2, 9);
    expect(p.y).toBeCloseTo(2, 9);
    const q = applyMatrix(parseTransform('skewY(45)'), { x: 2, y: 0 });
    expect(q.y).toBeCloseTo(2, 9);
    expect(applyMatrix(parseTransform('translate(1,2)'), { x: 0, y: 0 })).toEqual({ x: 1, y: 2 });
    expect(applyMatrix(parseTransform('scale(3)'), { x: 1, y: 2 })).toEqual({ x: 3, y: 6 });
  });

  it('multiply applies the right matrix first', () => {
    const m = multiply([1, 0, 0, 1, 10, 0], [2, 0, 0, 2, 0, 0]);
    expect(applyMatrix(m, { x: 1, y: 1 })).toEqual({ x: 12, y: 2 });
  });

  it('rejects 200 KB of separators then garbage quickly', () => {
    for (const sep of [' ', ',', ' ,']) {
      const t0 = performance.now();
      expect(() => parseTransform('translate(1)' + sep.repeat(200_000 / sep.length) + 'x')).toThrow(
        InvalidPathError,
      );
      expect(performance.now() - t0).toBeLessThan(50);
    }
  });

  it('takes at most one comma between transforms, and none before the first or after the last (#10)', () => {
    const want = parseTransform('translate(1 2) scale(3)');
    expect(parseTransform('translate(1 2),scale(3)')).toEqual(want);
    expect(parseTransform('translate(1 2) , scale(3)')).toEqual(want);
    expect(() => parseTransform('translate(1 2),,scale(3)')).toThrow(InvalidPathError);
    expect(() => parseTransform('translate(1 2), ,scale(3)')).toThrow(InvalidPathError);
    expect(() => parseTransform(',translate(1 2)')).toThrow(InvalidPathError);
    expect(() => parseTransform('translate(1 2),')).toThrow(InvalidPathError);
  });

  it('parses 200 KB of whitespace between two transforms quickly', () => {
    const t0 = performance.now();
    const m = parseTransform('translate(1 2)' + ' \t\n'.repeat(70_000) + 'scale(3)');
    expect(performance.now() - t0).toBeLessThan(250);
    expect(m).toEqual(parseTransform('translate(1 2) scale(3)'));
  });

  it('throws InvalidPathError on malformed transforms', () => {
    expect(() => parseTransform('wobble(1)')).toThrow(InvalidPathError);
    expect(() => parseTransform('translate(1')).toThrow(InvalidPathError);
    expect(() => parseTransform('matrix(1,2,3)')).toThrow(InvalidPathError);
  });
});
