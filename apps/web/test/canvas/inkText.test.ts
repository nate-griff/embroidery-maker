import type { LoadedFont } from '@em/engine';
import { beforeAll, describe, expect, it } from 'vitest';
import { inkTextShape } from '../../src/canvas/inkText';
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
    expect(inkTextShape({ ...structuredClone(o), x: 12, color: [1, 2, 3] }, font)).toBe(a);
    expect(inkTextShape({ ...o, size: o.size + 1 }, font)).not.toBe(a);
  });

  it('an empty text has an empty box', () => {
    const s = inkTextShape(inkObj({ text: '' }), font);
    expect(s).toMatchObject({ w: 0, h: 0, parts: [] });
  });
});
