import { expect, it } from 'vitest';
import type { StitchPlan } from '../src/index';
import { describeOracle, oracleRead, oracleWrite } from './oracle';

describeOracle('pyembroidery oracle', () => {
  it('round-trips a plan through the DST writer and reader', () => {
    const plan: StitchPlan = {
      records: [
        { x: 0, y: 0, cmd: 'stitch' },
        { x: 20, y: 0, cmd: 'stitch' },
        { x: 20, y: 10, cmd: 'stitch' },
        { x: 20, y: 10, cmd: 'end' },
      ],
      threads: [{ rgb: [255, 0, 0], name: 'Red' }],
    };
    const bytes = oracleWrite(plan, 'dst');
    expect(bytes.length).toBeGreaterThan(512);
    const r = oracleRead(bytes, 'dst');
    expect(r.counts.stitch).toBe(3);
    expect(r.bounds).toEqual([0, 0, 20, 10]);
  });
});

describeOracle('pyembroidery oracle: jump, trim and color', () => {
  // PES stores threads as indices into its fixed palette, so pyembroidery snaps
  // colors to the nearest entry; these two are exact palette entries.
  const plan: StitchPlan = {
    records: [
      { x: 0, y: 0, cmd: 'stitch' },
      { x: 20, y: 0, cmd: 'stitch' },
      { x: 20, y: 0, cmd: 'trim' },
      { x: 60, y: 0, cmd: 'jump' },
      { x: 60, y: 10, cmd: 'stitch' },
      { x: 60, y: 10, cmd: 'color' },
      { x: 60, y: 20, cmd: 'stitch' },
      { x: 40, y: 20, cmd: 'stitch' },
      { x: 40, y: 20, cmd: 'end' },
    ],
    threads: [
      { rgb: [0xed, 0x17, 0x1f], name: 'Red' },
      { rgb: [0x0b, 0x3d, 0x91], name: 'Blue' },
    ],
  };

  for (const ext of ['dst', 'pes']) {
    it(`preserves command counts through ${ext}`, () => {
      const r = oracleRead(oracleWrite(plan, ext), ext);
      expect(r.counts.stitch).toBe(5);
      expect(r.counts.jump).toBeGreaterThanOrEqual(1);
      expect(r.counts.trim).toBeGreaterThanOrEqual(1);
      expect(r.counts.color).toBe(1);
      expect(r.counts.end).toBe(1);
    });
  }

  it('preserves thread colors through pes', () => {
    const r = oracleRead(oracleWrite(plan, 'pes'), 'pes');
    expect(r.threads.slice(0, 2)).toEqual(['#ed171f', '#0b3d91']);
  });
});
