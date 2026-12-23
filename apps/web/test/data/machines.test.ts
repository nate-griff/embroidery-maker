import { HOOPS } from '@em/engine';
import { describe, expect, it } from 'vitest';
import { MACHINE_IDS, MACHINES, hoopsFor, modelLimits } from '../../src/data/machines';
import { normalizeLimits } from '../../src/state/machine';
import { hoopName } from '../../src/doc/model';
import { strings } from '../../src/strings';

const ALL = HOOPS.map((h) => h.id);

describe('machine profiles', () => {
  it('lists the six machines in order', () => {
    expect(MACHINE_IDS).toEqual(['bernina', 'brother', 'janome', 'viking', 'singer', 'other']);
    for (const id of MACHINE_IDS) expect(MACHINES[id].id).toBe(id);
  });

  it.each(MACHINE_IDS)('%s: hoops exist, include the default, are worded', (id) => {
    const p = MACHINES[id];
    for (const h of p.hoops) {
      expect(ALL).toContain(h);
      expect(hoopName(h)).toBeTruthy();
    }
    expect(p.hoops).toContain(p.defaultHoop);
    expect(strings.machines[id].label).toBeTruthy();
  });

  it('every non-Other hoop has a null or https source', () => {
    for (const id of MACHINE_IDS.filter((m) => m !== 'other')) {
      for (const h of MACHINES[id].hoops) {
        expect(Object.prototype.hasOwnProperty.call(MACHINES[id].sources, h)).toBe(true);
        const s = MACHINES[id].sources[h];
        expect(s === null || /^https:\/\//.test(s as string)).toBe(true);
      }
    }
  });

  it('Other lists every hoop', () => {
    expect([...MACHINES.other.hoops]).toEqual(ALL);
  });

  it('formats and defaults', () => {
    expect(MACHINE_IDS.map((m) => MACHINES[m].format)).toEqual([
      'exp',
      'pes',
      'jef',
      'vp3',
      'vp3',
      'dst',
    ]);
    expect(MACHINES.brother.defaultHoop).toBe('130x180');
    expect(MACHINES.bernina.defaultHoop).toBe('medium');
  });

  it('only Other offers a custom size', () => {
    expect(MACHINE_IDS.filter((m) => MACHINES[m].custom)).toEqual(['other']);
    expect(MACHINES.other.custom).toBe(true);
  });

  it('hoopsFor keeps a custom current hoop last, on any machine (R4)', () => {
    expect(hoopsFor('other', '140x203').at(-1)).toBe('140x203');
    expect(hoopsFor('brother', '140x203').at(-1)).toBe('140x203');
  });

  it('hoopName words listed hoops and calls a custom one "Your hoop"', () => {
    expect(hoopName('130x180')).toBe(strings.hoops['130x180']);
    expect(hoopName('140x203')).toBe(strings.hoopCustom.name);
  });

  it('hoopsFor appends a hoop outside the profile only', () => {
    const own = [...MACHINES.brother.hoops];
    expect(hoopsFor('brother', 'jumbo')).toEqual([...own, 'jumbo']);
    expect(hoopsFor('brother', '130x180')).toEqual(own);
  });

  // #74: Singer's 260 x 150 mm hoop had no Singer source and was dropped; Viking keeps it.
  it('Singer lists only its sourced 100 x 100 hoop; a design on 260 x 150 keeps it (R4)', () => {
    expect([...MACHINES.singer.hoops]).toEqual(['100x100']);
    expect(MACHINES.singer.sources).not.toHaveProperty('150x260');
    expect(MACHINES.viking.hoops).toContain('150x260');
    expect(hoopsFor('singer', '150x260')).toEqual(['100x100', '150x260']);
    expect(hoopsFor('singer', '100x100')).toEqual(['100x100']);
  });

  describe('model presets (#82)', () => {
    const all = MACHINE_IDS.flatMap((id) => MACHINES[id].models ?? []);

    it('every brand but Other has a few named models with unique ids', () => {
      for (const id of MACHINE_IDS.filter((m) => m !== 'other')) {
        const n = MACHINES[id].models?.length ?? 0;
        expect(n).toBeGreaterThanOrEqual(2);
        expect(n).toBeLessThanOrEqual(4);
      }
      expect(MACHINES.other.models).toBeUndefined();
      expect(new Set(all.map((m) => m.id)).size).toBe(all.length);
      for (const m of all) expect(strings.machineModels[m.id]).toBeTruthy();
      expect(Object.keys(strings.machineModels).sort()).toEqual(all.map((m) => m.id).sort());
    });

    it('every preset number has an https maker source and is a limit the boxes accept', () => {
      for (const m of all) {
        expect(m.popular === null || /^https:\/\//.test(m.popular)).toBe(true);
        for (const l of [m.maxStitches, m.maxColors]) {
          if (!l) continue;
          expect(l.source).toMatch(/^https:\/\//);
        }
        expect(normalizeLimits(modelLimits(m))).toEqual(modelLimits(m));
      }
    });

    it('fills only what the maker states', () => {
      const b70 = MACHINES.bernina.models!.find((m) => m.id === 'bernette70deco')!;
      expect(modelLimits(b70)).toEqual({ maxStitches: 120000 });
      const pe800 = MACHINES.brother.models!.find((m) => m.id === 'brotherPe800')!;
      expect(modelLimits(pe800)).toEqual({});
    });
  });
});
