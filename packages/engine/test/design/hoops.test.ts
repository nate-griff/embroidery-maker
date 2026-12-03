import { describe, expect, it } from 'vitest';
import { DEFAULT_HOOP, HOOPS, LEGACY_HOOP_IDS, hoopById, isHoopId } from '../../src/design/hoops';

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
