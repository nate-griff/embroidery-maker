import { HOOPS } from '@em/engine';
import { describe, expect, it } from 'vitest';
import { MACHINE_IDS, MACHINES, hoopsFor } from '../../src/data/machines';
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
      'xxx',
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
});
