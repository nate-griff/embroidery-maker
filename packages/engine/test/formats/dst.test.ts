import { describe, expect, it } from 'vitest';
import { readDST, writeDST } from '../../src/formats/dst';
import { encodePlan } from '../../src/formats/encoder';
import { countCommands, planBounds, type StitchPlan } from '../../src/index';
import { describeOracle, oracleRead } from '../oracle';
import { buildFixture } from './fixtures';

const positions = (p: StitchPlan): [number, number][] =>
  p.records.filter((r) => r.cmd === 'stitch').map((r) => [r.x, r.y]);
const text = (b: Uint8Array, from: number, to: number): string =>
  String.fromCharCode(...b.slice(from, to));
const DST_OPTS = {
  maxStitch: 121,
  maxJump: 121,
  trimMode: 'jumps',
  jumpsPerTrim: 3,
  fullJump: false,
  colorMode: 'command',
} as const;

describe('DST', () => {
  for (const name of ['square', 'two-color-trim'] as const) {
    it(`round-trips ${name}`, () => {
      const f = buildFixture(name);
      const back = readDST(writeDST(f));
      expect(positions(back)).toEqual(positions(f));
      const a = countCommands(f);
      const b = countCommands(back);
      expect([b.stitch, b.color]).toEqual([a.stitch, a.color]);
      // The encoder always trims before the end (a deliberate difference: pyembroidery adds none), so one more than the fixture.
      expect(b.trim).toBe(a.trim + 1);
      expect(back.threads).toHaveLength(name === 'square' ? 1 : 2);
    });
  }

  it('writes a 512 byte header whose fields match the stats', () => {
    const f = { ...buildFixture('two-color-trim'), name: 'My design' };
    const bytes = writeDST(f);
    const enc = encodePlan(f, DST_OPTS);
    expect(text(bytes, 0, 3)).toBe('LA:');
    expect(text(bytes, 3, 19)).toBe('My design       ');
    expect(bytes[19]).toBe(13);
    expect((bytes.length - 512) % 3).toBe(0);
    expect((bytes.length - 512) / 3).toBe(enc.records.length);
    const header = text(bytes, 0, 512);
    expect(bytes[512 - 1]).toBe(0x20);
    expect(header.indexOf('\x1a')).toBeGreaterThan(0);
    const field = (k: string): number =>
      Number(new RegExp(`${k}:\\s*([+-]?\\d+)\\r`).exec(header)![1]);
    const b = planBounds(enc)!;
    expect(field('ST')).toBe(enc.records.length);
    expect(field('CO')).toBe(countCommands(enc).color);
    expect(field('\\+X')).toBe(Math.abs(b[2]));
    expect(field('-X')).toBe(Math.abs(b[0]));
    expect(field('\\+Y')).toBe(Math.abs(b[3]));
    expect(field('-Y')).toBe(Math.abs(b[1]));
  });

  it('pads the label field to 16 characters and sanitizes it', () => {
    const w = (name?: string): Uint8Array =>
      writeDST({ ...buildFixture('square'), ...(name === undefined ? {} : { name }) });
    expect(text(w('ab'), 0, 20)).toBe('LA:ab              \r');
    expect(text(w('é'.repeat(30)), 0, 20)).toBe('LA:' + 'e'.repeat(16) + '\r');
    expect(text(w(), 0, 20)).toBe('LA:Untitled        \r');
  });

  it('reads the label back', () => {
    expect(readDST(writeDST({ ...buildFixture('square'), name: 'Towel' })).name).toBe('Towel');
  });

  it('reads an unnamed design back with no name, not the Untitled label (#3)', () => {
    expect(readDST(writeDST(buildFixture('square')))).not.toHaveProperty('name');
  });

  it('encodes known triplets (pyembroidery bit layout)', () => {
    const plan: StitchPlan = {
      records: [
        { x: 1, y: 0, cmd: 'stitch' },
        { x: 1, y: 0, cmd: 'end' },
      ],
      threads: [{ rgb: [0, 0, 0], name: 'a' }],
    };
    const b = writeDST(plan).slice(512);
    expect(Array.from(b.slice(0, 3))).toEqual([0x01, 0x00, 0x03]);
    // then the trim before the end (3 jumps), then the END record
    expect(b.length).toBe(15);
    expect(Array.from(b.slice(-3))).toEqual([0x00, 0x00, 0xf3]);
  });

  it('keeps long jumps within 121 units and the end position', () => {
    const back = readDST(writeDST(buildFixture('long-jump')));
    let x = 0;
    let y = 0;
    for (const r of back.records) {
      expect(Math.abs(r.x - x)).toBeLessThanOrEqual(121);
      expect(Math.abs(r.y - y)).toBeLessThanOrEqual(121);
      x = r.x;
      y = r.y;
    }
    expect([x, y]).toEqual([500, 500]);
  });

  it('writes fractional coordinates at the limit without throwing', () => {
    const plan: StitchPlan = {
      records: [
        { x: 0.5, y: 0.5, cmd: 'stitch' },
        { x: 121.5, y: 121.5, cmd: 'stitch' },
        { x: 121.5, y: 121.5, cmd: 'end' },
      ],
      threads: [{ rgb: [0, 0, 0], name: 'a' }],
    };
    const back = readDST(writeDST(plan));
    const max = 121;
    let x = 0;
    let y = 0;
    for (const r of back.records) {
      expect(Math.abs(r.x - x)).toBeLessThanOrEqual(max);
      expect(Math.abs(r.y - y)).toBeLessThanOrEqual(max);
      x = r.x;
      y = r.y;
    }
  });

  it('handles the empty plan and rejects short files', () => {
    const bytes = writeDST(buildFixture('empty'));
    expect(bytes).toHaveLength(515);
    expect(readDST(bytes).records.map((r) => r.cmd)).toEqual(['end']);
    expect(() => readDST(new Uint8Array(10))).toThrow(/header/);
  });

  it('reads a file cut off mid-record up to its last whole record (#80)', () => {
    const whole = writeDST(buildFixture('two-color-trim'));
    // drop the end record, then keep two bytes of one more stitch (+1, +1)
    const cut = Uint8Array.from([...whole.slice(0, whole.length - 3), 0x05, 0x00]);
    const upTo = Uint8Array.from(whole.slice(0, whole.length - 3));
    expect(readDST(cut)).toEqual(readDST(upTo));
  });
});

describeOracle('DST vs pyembroidery', () => {
  it('opens in pyembroidery with matching counts', () => {
    for (const name of ['square', 'two-color-trim'] as const) {
      const f = buildFixture(name);
      const o = oracleRead(writeDST(f), 'dst');
      const c = countCommands(f);
      expect([o.counts.stitch, o.counts.trim, o.counts.color]).toEqual([
        c.stitch,
        c.trim + 1, // the writer trims before the end
        c.color,
      ]);
    }
  });

  it('reads a file cut off mid-record the same way pyembroidery does (#80)', () => {
    const whole = writeDST(buildFixture('two-color-trim'));
    const cut = Uint8Array.from([...whole.slice(0, whole.length - 3), 0x05, 0x00]);
    const o = oracleRead(cut, 'dst');
    const c = countCommands(readDST(cut));
    expect([o.counts.stitch, o.counts.trim, o.counts.color]).toEqual([c.stitch, c.trim, c.color]);
  });
});
