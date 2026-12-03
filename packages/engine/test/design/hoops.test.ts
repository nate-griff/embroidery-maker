import { describe, expect, it } from 'vitest';
import {
  CUSTOM_HOOP_MM,
  DEFAULT_HOOP,
  HOOPS,
  LEGACY_HOOP_IDS,
  customHoopId,
  hoopById,
  isHoopId,
  parseHoopSize,
} from '../../src/design/hoops';

describe('hoops', () => {
  it('has unique, well-formed ids', () => {
    const ids = HOOPS.map((h) => h.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const h of HOOPS) {
      expect(h.id).toMatch(/^(small|medium|oval|maxi|jumbo|\d+x\d+)$/);
      const m = /^(\d+)x(\d+)$/.exec(h.id);
      if (m) {
        expect([Number(m[1]), Number(m[2])]).toEqual([h.w, h.h]);
        expect(h.w).toBeLessThanOrEqual(h.h);
      }
    }
  });

  it('lists the legacy hoops first with their legacy sizes', () => {
    expect(LEGACY_HOOP_IDS).toEqual(['small', 'medium', 'oval', 'maxi', 'jumbo']);
    expect(HOOPS.slice(0, 5).map((h) => [h.id, h.w, h.h])).toEqual([
      ['small', 50, 72],
      ['medium', 100, 130],
      ['oval', 145, 255],
      ['maxi', 210, 400],
      ['jumbo', 260, 400],
    ]);
  });

  it('orders the rest by area', () => {
    const rest = HOOPS.slice(5).map((h) => h.w * h.h);
    expect(rest).toEqual([...rest].sort((a, b) => a - b));
  });

  it('finds machine hoops', () => {
    expect(isHoopId('130x180')).toBe(true);
    expect(isHoopId('brother-xyz')).toBe(false);
    expect(hoopById('130x180')).toMatchObject({ w: 130, h: 180 });
    expect(hoopById('nope').id).toBe(DEFAULT_HOOP);
  });
});

describe('custom hoop ids', () => {
  it('names a size, rounded and portrait', () => {
    expect(CUSTOM_HOOP_MM).toEqual([30, 500]);
    expect(customHoopId(140, 203)).toBe('140x203');
    expect(customHoopId(203.2, 139.7)).toBe('140x203');
  });

  it('refuses sizes outside the limits', () => {
    expect(customHoopId(29, 100)).toBeNull();
    expect(customHoopId(100, 501)).toBeNull();
    expect(customHoopId(NaN, 100)).toBeNull();
    expect(customHoopId(100, Infinity)).toBeNull();
  });

  it('parses portrait ids inside the limits only', () => {
    expect(parseHoopSize('180x240')).toEqual({ w: 180, h: 240 });
    for (const bad of ['240x180', '10x20', '180x240mm', '1e2x200', '100x501', 'medium'])
      expect(parseHoopSize(bad), bad).toBeNull();
  });

  it('accepts custom ids as hoop ids and resolves their size', () => {
    expect(isHoopId('180x240')).toBe(true);
    expect(isHoopId('240x180')).toBe(false);
    expect(hoopById('180x240')).toEqual({ id: '180x240', w: 180, h: 240 });
    expect(hoopById('nope').id).toBe('medium');
  });

  it('leaves HOOPS unchanged', () => {
    expect(HOOPS.map((h) => h.id).join(',')).toBe(
      'small,medium,oval,maxi,jumbo,100x100,120x120,140x140,130x180,140x200,150x240,150x260,160x260,200x260,230x230,200x280,200x300',
    );
  });
});
