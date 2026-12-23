import { describe, expect, it } from 'vitest';
import { readXXX, writeXXX } from '../../src/formats/xxx';
import { roundHalfEven } from '../../src/formats/util';
import { blockCount, countCommands, type StitchPlan } from '../../src/index';
import { describeOracle, oracleRead, oracleWrite } from '../oracle';
import { buildFixture, FIXTURE_NAMES, UNSEWN } from './fixtures';

const positions = (p: StitchPlan): [number, number][] =>
  p.records.filter((r) => r.cmd === 'stitch').map((r) => [roundHalfEven(r.x), roundHalfEven(r.y)]);
const hex = (b: ArrayLike<number>): string =>
  Array.from(b as ArrayLike<number>, (v) => v.toString(16).padStart(2, '0')).join('');
const u32 = (b: Uint8Array, at: number): number =>
  (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;
const i16 = (b: Uint8Array, at: number): number => ((b[at]! | (b[at + 1]! << 8)) << 16) >> 16;

const sewnBlocks = (p: StitchPlan): number => {
  const sewn: boolean[] = [false];
  for (const r of p.records) {
    if (r.cmd === 'color') sewn.push(false);
    else if (r.cmd === 'stitch') sewn[sewn.length - 1] = true;
  }
  return sewn.filter(Boolean).length;
};

const STITCHES_AT = 0x100;

// Exactly 124 units: the short form (pyembroidery writes its 7D long form from 124, #4).
const at124: StitchPlan = {
  records: [
    { x: 0, y: 0, cmd: 'stitch' },
    { x: 124, y: -124, cmd: 'stitch' },
    { x: 0, y: 0, cmd: 'stitch' },
    { x: 0, y: 0, cmd: 'end' },
  ],
  threads: [{ rgb: [1, 2, 3], name: 'a' }],
};

describe('XXX', () => {
  for (const name of ['square', 'two-color-trim', 'long-jump', 'negative-offcenter'] as const) {
    it(`round-trips ${name}`, () => {
      const f = buildFixture(name);
      const back = readXXX(writeXXX(f));
      expect(positions(back)).toEqual(positions(f));
      const a = countCommands(f);
      const b = countCommands(back);
      expect([b.stitch, b.color, b.trim]).toEqual([a.stitch, a.color, a.trim]);
      expect(back.threads.map((t) => t.rgb)).toEqual(f.threads.map((t) => t.rgb));
      expect(back.records.at(-1)!.cmd).toBe('end');
    });
  }

  it('writes the pyembroidery header, stitch layout and color table', () => {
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
        { rgb: [1, 2, 3], name: 'a' },
        { rgb: [255, 254, 253], name: 'b' },
      ],
    };
    const b = writeXXX(plan);
    // jump (5,3), stitch (6,1), trim, color, stitch (8,1); the END record is not a command
    expect(u32(b, 0x17)).toBe(5);
    expect(u32(b, 0x27)).toBe(2); // thread count
    expect([i16(b, 0x2d), i16(b, 0x2f)]).toEqual([3, 2]); // width, height
    expect([i16(b, 0x31), i16(b, 0x33)]).toEqual([8, -1]); // end position (x, -y)
    expect([i16(b, 0x35), i16(b, 0x37)]).toEqual([-5, 3]); // -left, bottom
    expect(i16(b, 0xf2)).toBe(0x20);
    const end = u32(b, 0xfc);
    expect(hex(b.slice(STITCHES_AT, end))).toBe(
      ['7f0105fd', '0102', '7f030000', '7f080000', '0200'].join(''),
    );
    expect(hex(b.slice(end, end + 6))).toBe('7f7f0214' + '0000');
    // 00 R G B per thread, zero padded to 21 entries, then ff ff ff 00 and 00 01
    expect(hex(b.slice(end + 6, end + 6 + 8))).toBe('00010203' + '00fffefd');
    expect(hex(b.slice(end + 6 + 8, end + 6 + 8 + 4))).toBe('00000000');
    expect(hex(b.slice(b.length - 6))).toBe('00ffffff' + '0001');
    expect(b.length).toBe(end + 4 + 2 + 21 * 4 + 4 + 2);
  });

  it('writes an end-of-stitches offset that points at the end marker', () => {
    for (const name of ['square', 'two-color-trim']) {
      const b = writeXXX(buildFixture(name as 'square'));
      const end = u32(b, 0xfc);
      expect(hex(b.slice(end, end + 4))).toBe('7f7f0214');
    }
  });

  it('does not add a trim before the end marker', () => {
    const b = writeXXX(buildFixture('square'));
    const end = u32(b, 0xfc);
    expect(hex(b.slice(end - 4, end))).not.toBe('7f030000');
    expect(countCommands(readXXX(b)).trim).toBe(0);
  });

  it('writes a stop as a color change code, like pyembroidery', () => {
    const plan: StitchPlan = {
      records: [
        { x: 0, y: 0, cmd: 'stitch' },
        { x: 10, y: 0, cmd: 'stitch' },
        { x: 10, y: 0, cmd: 'stop' },
        { x: 20, y: 0, cmd: 'stitch' },
        { x: 20, y: 0, cmd: 'end' },
      ],
      threads: [{ rgb: [200, 30, 40], name: 'r' }],
    };
    const b = writeXXX(plan);
    expect(hex(b.slice(STITCHES_AT, u32(b, 0xfc)))).toContain('7f080000');
    expect(countCommands(readXXX(b)).color).toBe(1);
  });

  it('pads missing threads with gray placeholders, deterministically', () => {
    const f = buildFixture('two-color-trim');
    const short: StitchPlan = { ...f, threads: f.threads.slice(0, 1) };
    const a = writeXXX(short);
    expect(hex(writeXXX(short))).toBe(hex(a));
    const back = readXXX(a);
    expect(back.threads).toHaveLength(2);
    expect(back.threads[1]!.rgb).toEqual([128, 128, 128]);
  });

  it('keeps every move within the format limits', () => {
    const back = readXXX(writeXXX(buildFixture('long-jump')));
    let x = 0;
    let y = 0;
    for (const r of back.records) {
      expect(Math.abs(r.x - x)).toBeLessThanOrEqual(124);
      expect(Math.abs(r.y - y)).toBeLessThanOrEqual(124);
      x = r.x;
      y = r.y;
    }
  });

  it('writes a 124 unit stitch as a signed byte pair and reads it back as a stitch', () => {
    const b = writeXXX(at124);
    // (0,0), then +124 / -124 (stored y up: 7C 7C), then -124 / +124 (84 84); no 7D or 7E
    expect(hex(b.slice(STITCHES_AT, u32(b, 0xfc)))).toBe('00007c7c8484');
    const back = readXXX(b);
    expect(countCommands(back)).toMatchObject({ stitch: 3, jump: 0 });
    expect(positions(back)).toEqual(positions(at124));
  });

  it('handles empty, single-stitch and edge-command plans without throwing', () => {
    const empty = readXXX(writeXXX(buildFixture('empty')));
    expect(empty.records).toEqual([{ x: 0, y: 0, cmd: 'end' }]);
    expect(empty.threads).toEqual([]);
    const single = readXXX(writeXXX(buildFixture('single-stitch')));
    expect(countCommands(single).stitch).toBe(1);
    expect(single.threads).toHaveLength(1);
    for (const name of FIXTURE_NAMES) {
      const f = buildFixture(name);
      const back = readXXX(writeXXX(f));
      expect(positions(back), name).toEqual(positions(f));
      expect(blockCount(back), name).toBe(sewnBlocks(f));
      expect(back.threads, name).toHaveLength(sewnBlocks(f));
    }
  });

  it('rejects truncated input and stops at a missing end marker', () => {
    expect(() => readXXX(new Uint8Array(10))).toThrow(RangeError);
    const good = writeXXX(buildFixture('square'));
    expect(() => readXXX(good.slice(0, STITCHES_AT + 5))).not.toThrow();
  });
});

/**
 * Fixtures whose XXX bytes equal pyembroidery's. The others differ on purpose: negative-offcenter
 * and legacy-sample (long moves are split from rounded points, not from unrounded ones) and
 * edge-commands (the encoder drops the placeholder thread of an empty block).
 */
const SAME_BYTES = [
  'square',
  'two-color-trim',
  'long-jump',
  'same-color-twice',
  'many-colors',
  'single-stitch',
] as const;

describeOracle('XXX vs pyembroidery', () => {
  const rawStitches = (p: { records: [number, number, string][] }): [number, number][] =>
    p.records.filter((r) => r[2] === 'stitch').map((r) => [r[0], r[1]]);

  it('writes the same bytes as pyembroidery', () => {
    for (const name of SAME_BYTES) {
      const f = buildFixture(name);
      expect(hex(writeXXX(f)), name).toBe(hex(oracleWrite(f, 'xxx')));
    }
  });

  it('keeps a trim the plan asks for before the end, like pyembroidery', () => {
    const plan: StitchPlan = {
      records: [
        { x: 0, y: 0, cmd: 'stitch' },
        { x: 30, y: 10, cmd: 'stitch' },
        { x: 30, y: 10, cmd: 'trim' },
        { x: 30, y: 10, cmd: 'end' },
      ],
      threads: [{ rgb: [5, 6, 7], name: 'k' }],
    };
    expect(hex(writeXXX(plan))).toBe(hex(oracleWrite(plan, 'xxx')));
  });

  it('opens in pyembroidery with the same stitches and command counts', () => {
    for (const name of FIXTURE_NAMES) {
      if (UNSEWN.includes(name)) continue;
      const f = buildFixture(name);
      const o = oracleRead(writeXXX(f), 'xxx');
      const theirs = oracleRead(oracleWrite(f, 'xxx'), 'xxx');
      const c = countCommands(f);
      expect(rawStitches(o), name).toEqual(positions(f));
      expect(o.counts.color, name).toBe(sewnBlocks(f) - 1);
      expect(o.counts.stitch, name).toBe(c.stitch);
      expect(o.counts.trim, name).toBe(theirs.counts.trim);
      expect(o.threads, name).toHaveLength(sewnBlocks(f));
    }
  });

  it('a 124 unit stitch: ours opens in pyembroidery as stitches; pyembroidery writes 7D (#4)', () => {
    const o = oracleRead(writeXXX(at124), 'xxx');
    expect(rawStitches(o)).toEqual(positions(at124));
    expect(o.counts.jump).toBe(0);
    const theirs = oracleWrite(at124, 'xxx');
    expect(hex(theirs.slice(STITCHES_AT, u32(theirs, 0xfc)))).toContain('7d');
  });

  it('reads pyembroidery XXX files like pyembroidery does', () => {
    for (const name of FIXTURE_NAMES) {
      if (UNSEWN.includes(name)) continue;
      const f = buildFixture(name);
      const theirs = oracleWrite(f, 'xxx');
      const o = oracleRead(theirs, 'xxx');
      const back = readXXX(theirs);
      expect(
        back.records.filter((r) => r.cmd === 'stitch').map((r) => [r.x, r.y]),
        name,
      ).toEqual(rawStitches(o));
      const c = countCommands(back);
      expect([c.color, c.trim, c.stitch], name).toEqual([
        o.counts.color,
        o.counts.trim,
        o.counts.stitch,
      ]);
      expect(positions(back), name).toEqual(positions(f));
    }
  });
});
