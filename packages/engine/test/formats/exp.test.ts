import { describe, expect, it } from 'vitest';
import { readEXP, writeEXP } from '../../src/formats/exp';
import { countCommands, type StitchPlan } from '../../src/index';
import { describeOracle, oracleRead } from '../oracle';
import { buildFixture } from './fixtures';

const positions = (p: StitchPlan): [number, number][] =>
  p.records.filter((r) => r.cmd === 'stitch').map((r) => [r.x, r.y]);

describe('EXP', () => {
  for (const name of ['square', 'two-color-trim'] as const) {
    it(`round-trips ${name}`, () => {
      const f = buildFixture(name);
      const back = readEXP(writeEXP(f));
      expect(positions(back)).toEqual(positions(f));
      const a = countCommands(f);
      const b = countCommands(back);
      expect([b.stitch, b.color]).toEqual([a.stitch, a.color]);
      // The encoder always trims before the end (a deliberate difference: pyembroidery adds none), so one more than the fixture.
      expect(b.trim).toBe(a.trim + 1);
      expect(back.threads).toHaveLength(name === 'square' ? 1 : 2);
      expect(back.records.at(-1)!.cmd).toBe('end');
    });
  }

  it('writes pyembroidery byte layout', () => {
    const plan: StitchPlan = {
      records: [
        { x: 5, y: 3, cmd: 'jump' },
        { x: 6, y: 1, cmd: 'stitch' },
        { x: 6, y: 1, cmd: 'trim' },
        { x: 6, y: 1, cmd: 'color' },
        { x: 8, y: 1, cmd: 'stitch' },
        { x: 8, y: 1, cmd: 'end' },
      ],
      threads: [
        { rgb: [0, 0, 0], name: 'a' },
        { rgb: [0, 0, 0], name: 'b' },
      ],
    };
    // y is flipped; jump = 80 04 dx dy; trim = 80 80 07 00; color = 80 01 00 00; no end marker.
    // The full-jump encoder jumps onto each run's first stitch and always trims before the end.
    const hex = Array.from(writeEXP(plan), (b) => b.toString(16).padStart(2, '0')).join('');
    expect(hex).toBe(
      ['800405fd', '80040102', '0000', '80800700', '80010000', '80040200', '0000', '80800700'].join(
        '',
      ),
    );
  });

  it('keeps every move within 127 units and survives long jumps', () => {
    const back = readEXP(writeEXP(buildFixture('long-jump')));
    let x = 0;
    let y = 0;
    for (const r of back.records) {
      expect(Math.abs(r.x - x)).toBeLessThanOrEqual(127);
      expect(Math.abs(r.y - y)).toBeLessThanOrEqual(127);
      x = r.x;
      y = r.y;
    }
    expect([x, y]).toEqual([500, 500]);
  });

  it('writes fractional coordinates at the limit without throwing', () => {
    const plan: StitchPlan = {
      records: [
        { x: 0.5, y: 0.5, cmd: 'stitch' },
        { x: 127.5, y: 127.5, cmd: 'stitch' },
        { x: 127.5, y: 127.5, cmd: 'end' },
      ],
      threads: [{ rgb: [0, 0, 0], name: 'a' }],
    };
    const back = readEXP(writeEXP(plan));
    const max = 127;
    let x = 0;
    let y = 0;
    for (const r of back.records) {
      expect(Math.abs(r.x - x)).toBeLessThanOrEqual(max);
      expect(Math.abs(r.y - y)).toBeLessThanOrEqual(max);
      x = r.x;
      y = r.y;
    }
  });

  it('handles the empty plan and truncated input', () => {
    expect(writeEXP(buildFixture('empty'))).toHaveLength(0);
    const back = readEXP(new Uint8Array(0));
    expect(back.records).toEqual([{ x: 0, y: 0, cmd: 'end' }]);
    expect(back.threads).toEqual([]);
    expect(readEXP(Uint8Array.of(0x05, 0x05, 0x05)).records).toHaveLength(2); // trailing byte
    expect(() => readEXP(Uint8Array.of(0x80, 0x01))).not.toThrow(); // truncated control
  });
});

describeOracle('EXP vs pyembroidery', () => {
  it('opens in pyembroidery with matching counts', () => {
    for (const name of ['square', 'two-color-trim'] as const) {
      const f = buildFixture(name);
      const o = oracleRead(writeEXP(f), 'exp');
      const c = countCommands(f);
      expect([o.counts.stitch, o.counts.color]).toEqual([c.stitch, c.color]);
    }
  });

  it('reads a file with one trailing byte the same way pyembroidery does', () => {
    const padded = Uint8Array.from([...writeEXP(buildFixture('two-color-trim')), 0x1a]);
    const o = oracleRead(padded, 'exp');
    const c = countCommands(readEXP(padded));
    expect([o.counts.stitch, o.counts.color]).toEqual([c.stitch, c.color]);
  });
});
