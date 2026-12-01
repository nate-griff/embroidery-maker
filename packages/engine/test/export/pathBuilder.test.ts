import { describe, expect, it } from 'vitest';
import { flattenSubpaths } from '../../src/geometry/flatten';
import {
  SubpathBuilder,
  applyAffine,
  fmt,
  objectAffine,
  pathData,
} from '../../src/export/pathBuilder';

const flat = (b: SubpathBuilder) => flattenSubpaths(b.result(), 0.001);

describe('path builder', () => {
  it('draws an ellipse as cubics within 0.03% of the true curve', () => {
    const b = new SubpathBuilder();
    b.ellipse(5, -3, 20, 10, 0, 0, Math.PI * 2);
    const [ring] = flat(b);
    for (const p of ring!) {
      const e = ((p.x - 5) / 20) ** 2 + ((p.y + 3) / 10) ** 2;
      expect(Math.abs(e - 1)).toBeLessThan(6e-4);
    }
    expect(b.result()[0]!.segments).toHaveLength(4);
    expect(b.result()[0]!.closed).toBe(true);
  });

  it('rotates an ellipse and draws partial and backwards arcs', () => {
    const b = new SubpathBuilder();
    b.ellipse(0, 0, 10, 5, Math.PI / 2, 0, Math.PI / 2);
    const s = b.result()[0]!;
    expect(s.start.x).toBeCloseTo(0, 9);
    expect(s.start.y).toBeCloseTo(10, 9);
    expect(s.segments.at(-1)!.to.x).toBeCloseTo(-5, 9);
    const c = new SubpathBuilder();
    c.ellipse(0, 0, 10, 10, 0, 0, -Math.PI / 2, true);
    expect(c.result()[0]!.segments.at(-1)!.to.y).toBeCloseTo(-10, 9);
  });

  it('draws a full circle only when the sweep in the given direction reaches 2π, like canvas', () => {
    const half = new SubpathBuilder();
    half.ellipse(0, 0, 10, 10, 0, 0, -3 * Math.PI); // clockwise from 0 to -3π: a half turn
    expect(half.result()[0]!.segments).toHaveLength(2);
    expect(half.result()[0]!.segments.at(-1)!.to.x).toBeCloseTo(-10, 9);
    const full = new SubpathBuilder();
    full.ellipse(0, 0, 10, 10, 0, 0, -3 * Math.PI, true);
    expect(full.result()[0]!.segments).toHaveLength(4);
    const none = new SubpathBuilder();
    none.ellipse(0, 0, 10, 10, 0, 1, 1);
    expect(none.result()).toEqual([]);
  });

  it('rounds a corner with arcTo like canvas', () => {
    const b = new SubpathBuilder();
    b.moveTo(0, 0);
    b.arcTo(10, 0, 10, 10, 2);
    const s = b.result()[0]!;
    expect(s.segments[0]).toEqual({ kind: 'line', to: { x: 8, y: 0 } });
    const end = s.segments[1]!.to;
    expect(end.x).toBeCloseTo(10, 12);
    expect(end.y).toBeCloseTo(2, 12);
    for (const p of flat(b)[0]!.slice(2))
      expect(Math.abs(Math.hypot(p.x - 8, p.y - 2) - 2)).toBeLessThan(2 * 3e-4);
  });

  it('starts a new subpath after closePath and on moveTo, dropping empty ones', () => {
    const b = new SubpathBuilder();
    b.rect(0, 0, 4, 2);
    b.moveTo(10, 10);
    b.lineTo(11, 10);
    b.lineTo(11, 11);
    b.closePath();
    b.moveTo(50, 50);
    const r = b.result();
    expect(r).toHaveLength(2);
    expect(r.every((s) => s.closed)).toBe(true);
    expect(pathData(r)).toBe('M 0,0 L 4,0 L 4,2 L 0,2 Z M 10,10 L 11,10 L 11,11 Z');
  });

  it('places an object: flip, then rotate, then move', () => {
    const m = objectAffine(10, 20, 90, true);
    const p = applyAffine(m, { x: 1, y: 0 });
    expect(p.x).toBeCloseTo(10, 12);
    expect(p.y).toBeCloseTo(19, 12);
  });

  it('formats numbers for SVG', () => {
    expect(fmt(-0)).toBe('0');
    expect(fmt(1.23456)).toBe('1.2346');
    expect(fmt(-0.00001)).toBe('0');
    expect(fmt(2)).toBe('2');
  });
});
