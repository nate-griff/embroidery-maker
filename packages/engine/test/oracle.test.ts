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
