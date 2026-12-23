import type { LoadedFont } from '@em/engine';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { inkTextShape, setLiveGesture } from '../../src/canvas/inkText';
import { inkObj } from './inkObj';
import { loadInkstitchFont } from '../../src/fonts/load';
import { diskFetch } from '../plan/diskFetch';

let font: LoadedFont;
beforeAll(async () => {
  font = await loadInkstitchFont('caffeine_KOR', diskFetch);
});

describe('inkTextShape', () => {
  it('is centred, has parts and a positive width', () => {
    const s = inkTextShape(inkObj(), font);
    expect(s.w).toBeGreaterThan(0);
    expect(s.h).toBeGreaterThan(0);
    expect(Math.abs(s.cx)).toBeLessThan(0.5);
    expect(s.parts.length).toBeGreaterThan(0);
  });

  it('doubling the size doubles the width', () => {
    const a = inkTextShape(inkObj({ size: 10 }), font);
    const b = inkTextShape(inkObj({ size: 20 }), font);
    expect(b.w / a.w).toBeGreaterThan(1.98);
    expect(b.w / a.w).toBeLessThan(2.02);
  });

  it('is cached until a layout field changes', () => {
    const o = inkObj();
    const a = inkTextShape(o, font);
    expect(inkTextShape(o, font)).toBe(a);
    o.text = 'ABC';
    expect(inkTextShape(o, font)).not.toBe(a);
  });

  it('a clone of the object (as every store edit makes) hits the cache (#26)', () => {
    const o = inkObj({ text: 'Clone' });
    const a = inkTextShape(o, font);
    expect(inkTextShape(structuredClone(o), font)).toBe(a);
    expect(inkTextShape({ ...structuredClone(o), x: 12, rot: 30 }, font)).toBe(a);
    expect(inkTextShape({ ...o, size: o.size + 1 }, font)).not.toBe(a);
  });

  it('the parts carry their threads, so a new colour or font-colour choice is a new shape (#68)', () => {
    const o = inkObj({ text: 'Tint' });
    const a = inkTextShape(o, font);
    const b = inkTextShape({ ...o, color: [1, 2, 3] }, font);
    expect(b).not.toBe(a);
    expect(b.parts.every((p) => p.rgb.join() === '1,2,3')).toBe(true);
    expect(inkTextShape({ ...o, fontColors: false }, font)).not.toBe(a);
    expect(inkTextShape({ ...o, fontColors: true }, font)).toBe(a);
  });

  it('an empty text has an empty box', () => {
    const s = inkTextShape(inkObj({ text: '' }), font);
    expect(s).toMatchObject({ w: 0, h: 0, parts: [] });
  });
});

describe('inkTextShape during a live scale (#72)', () => {
  afterEach(() => setLiveGesture(false));

  it('draws a new size from the last real shape, scaled, and builds the real one after', () => {
    const o = inkObj({ text: 'Happy days', size: 20 });
    const start = inkTextShape(o, font);
    setLiveGesture(true);
    const mid = inkTextShape({ ...o, size: 30 }, font);
    expect(mid.w).toBeCloseTo(start.w * 1.5, 9);
    expect(mid.cx).toBeCloseTo(start.cx * 1.5, 9);
    const p0 = start.parts[0]!;
    const p1 = mid.parts[0]!;
    if (p0.kind !== 'area' || p1.kind !== 'area') throw new Error('expected an area');
    expect(p1.rings[0]![0]!.x).toBeCloseTo(p0.rings[0]![0]!.x * 1.5, 9);
    expect(p1.rgb).toEqual(p0.rgb);
    // a frame at the same size reuses the stand-in
    expect(inkTextShape({ ...o, size: 30 }, font)).toBe(mid);
    // a size already built is the real one
    expect(inkTextShape(o, font)).toBe(start);
    setLiveGesture(false);
    const end = inkTextShape({ ...o, size: 30 }, font);
    expect(end).not.toBe(mid);
    expect(end.parts.length).toBe(start.parts.length);
  });

  it('builds the real shape for a word it has not drawn yet, or one on a fixed radius', () => {
    setLiveGesture(true);
    const fresh = inkTextShape(inkObj({ text: 'Fresh', size: 25 }), font);
    setLiveGesture(false);
    expect(inkTextShape(inkObj({ text: 'Fresh', size: 25 }), font)).toBe(fresh);

    const ring = inkObj({ text: 'Ring', arch: 60, radius: 40, size: 20 });
    const a = inkTextShape(ring, font);
    setLiveGesture(true);
    const b = inkTextShape({ ...ring, size: 30 }, font);
    setLiveGesture(false);
    expect(inkTextShape({ ...ring, size: 30 }, font)).toBe(b);
    expect(b.w).not.toBeCloseTo(a.w * 1.5, 3);
  });
});
