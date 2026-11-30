import { describe, expect, it } from 'vitest';
import { ByteReader, ByteWriter } from '../../src/formats/bytes';
import { encode, type EncodeOptions } from '../../src/formats/encoder';
import type { StitchPlan, StitchRecord } from '../../src/index';
import { FIXTURE_NAMES, buildFixture } from './fixtures';

const base: EncodeOptions = {
  maxStitch: 121,
  maxJump: 121,
  trimMode: 'command',
  colorMode: 'command',
};
const cmds = (rs: StitchRecord[]): string[] => rs.map((r) => r.cmd);
const stitchPath = (rs: StitchRecord[]): number => {
  let d = 0;
  for (let i = 1; i < rs.length; i++) {
    if (rs[i]!.cmd === 'stitch' && rs[i - 1]!.cmd === 'stitch') {
      d += Math.hypot(rs[i]!.x - rs[i - 1]!.x, rs[i]!.y - rs[i - 1]!.y);
    }
  }
  return d;
};
const maxMove = (rs: StitchRecord[]): number => {
  let m = 0;
  let x = 0;
  let y = 0;
  for (const r of rs) {
    if (r.cmd === 'stitch' || r.cmd === 'jump') {
      m = Math.max(m, Math.abs(r.x - x), Math.abs(r.y - y));
    }
    x = r.x;
    y = r.y;
  }
  return m;
};

describe('encode move splitting', () => {
  it('splits long-jump into jumps within maxJump and keeps the final position', () => {
    const out = encode(buildFixture('long-jump'), base);
    expect(maxMove(out)).toBeLessThanOrEqual(121);
    const lastStitch = out.filter((r) => r.cmd === 'stitch').at(-1)!;
    expect([lastStitch.x, lastStitch.y]).toEqual([500, 500]);
    expect([out.at(-1)!.x, out.at(-1)!.y]).toEqual([500, 500]);
    expect(out.at(-1)!.cmd).toBe('end');
  });

  it('splits a 300 unit stitch into 3 equal stitches', () => {
    const plan: StitchPlan = {
      records: [
        { x: 0, y: 0, cmd: 'stitch' },
        { x: 300, y: 0, cmd: 'stitch' },
        { x: 300, y: 0, cmd: 'end' },
      ],
      threads: [{ rgb: [0, 0, 0], name: 'k' }],
    };
    const out = encode(plan, base);
    const stitches = out.filter((r) => r.cmd === 'stitch');
    expect(stitches.map((r) => r.x)).toEqual([0, 100, 200, 300]);
    expect(stitches.every((r) => r.y === 0)).toBe(true);
  });

  it('preserves total stitch distance within 1 unit', () => {
    for (const name of FIXTURE_NAMES) {
      const plan = buildFixture(name);
      const before = stitchPath(plan.records);
      const after = stitchPath(encode(plan, { ...base, maxStitch: 70, maxJump: 70 }));
      expect(Math.abs(after - before), name).toBeLessThanOrEqual(1);
    }
  });

  it('respects the limits on every fixture', () => {
    for (const name of FIXTURE_NAMES) {
      expect(maxMove(encode(buildFixture(name), base)), name).toBeLessThanOrEqual(121);
    }
  });
});

describe('encode command normalization (edge-commands)', () => {
  const out = encode(buildFixture('edge-commands'), base);

  it('drops leading trim and color', () => {
    expect(out[0]!.cmd).toBe('stitch');
    expect(cmds(out)).not.toContain('stop');
    expect(cmds(out).filter((c) => c === 'color')).toHaveLength(1);
  });

  it('collapses consecutive trims', () => {
    const c = cmds(out);
    for (let i = 1; i < c.length; i++) expect(c[i] === 'trim' && c[i - 1] === 'trim').toBe(false);
    expect(c.filter((c) => c === 'trim')).toHaveLength(3);
  });

  it('keeps exactly one trim then the color', () => {
    const c = cmds(out);
    const ci = c.indexOf('color');
    expect(c.slice(ci - 2, ci + 1)).toEqual(['stitch', 'trim', 'color']);
  });

  it('inserts a trim before end, and end is last and unique', () => {
    const c = cmds(out);
    expect(c.slice(-3)).toEqual(['stitch', 'trim', 'end']);
    expect(c.filter((x) => x === 'end')).toHaveLength(1);
  });

  it('uses stop records for color in stop mode', () => {
    const c = cmds(encode(buildFixture('edge-commands'), { ...base, colorMode: 'stop' }));
    expect(c).toContain('stop');
    expect(c).not.toContain('color');
  });

  it('drops trims in none mode', () => {
    expect(
      cmds(encode(buildFixture('edge-commands'), { ...base, trimMode: 'none' })),
    ).not.toContain('trim');
  });

  it('yields just end for the empty fixture and appends end if missing', () => {
    expect(encode(buildFixture('empty'), base)).toEqual([{ x: 0, y: 0, cmd: 'end' }]);
    const noEnd: StitchPlan = { records: [{ x: 5, y: 5, cmd: 'stitch' }], threads: [] };
    expect(cmds(encode(noEnd, { ...base, trimMode: 'none' }))).toEqual(['stitch', 'end']);
  });
});

describe('encode trimMode jumps (DstWriter trim_at pattern)', () => {
  const plan = buildFixture('two-color-trim');
  const sumsToZero = (rs: StitchRecord[], i0: number, n: number): [number, number][] => {
    const deltas: [number, number][] = [];
    for (let i = i0; i < i0 + n; i++)
      deltas.push([rs[i]!.x - rs[i - 1]!.x, rs[i]!.y - rs[i - 1]!.y]);
    return deltas;
  };

  it('turns each trim into 3 zero-sum jumps: +2, -4, +2', () => {
    const out = encode(plan, { ...base, trimMode: 'jumps', jumpsPerTrim: 3 });
    expect(cmds(out)).not.toContain('trim');
    const firstJump = out.findIndex((r) => r.cmd === 'jump');
    const deltas = sumsToZero(out, firstJump, 3);
    expect(deltas).toEqual([
      [2, 2],
      [-4, -4],
      [2, 2],
    ]);
    expect(out.slice(firstJump, firstJump + 3).every((r) => r.cmd === 'jump')).toBe(true);
    // needle returns to where the trim happened
    expect(out[firstJump + 2]).toMatchObject({
      x: out[firstJump - 1]!.x,
      y: out[firstJump - 1]!.y,
    });
  });

  it('supports other jumpsPerTrim values (still zero-sum, alternating)', () => {
    const out = encode(plan, { ...base, trimMode: 'jumps', jumpsPerTrim: 4 });
    const i = out.findIndex((r) => r.cmd === 'jump');
    expect(sumsToZero(out, i, 4)).toEqual([
      [2, 2],
      [-4, -4],
      [4, 4],
      [-2, -2],
    ]);
  });

  it('defaults to 3 jumps per trim', () => {
    const a = encode(plan, { ...base, trimMode: 'jumps' });
    const b = encode(plan, { ...base, trimMode: 'jumps', jumpsPerTrim: 3 });
    expect(a).toEqual(b);
  });
});

describe('bytes', () => {
  it('round-trips little-endian values', () => {
    const w = new ByteWriter();
    w.u8(255)
      .u16le(0xabcd)
      .i16le(-2)
      .u32le(0xdeadbeef)
      .i32le(-123456)
      .ascii('AB', 4)
      .ascii('toolong', 3)
      .pad(2, 7);
    const bytes = w.bytes();
    expect([...bytes.slice(0, 3)]).toEqual([255, 0xcd, 0xab]);
    const r = new ByteReader(bytes);
    expect(r.u8()).toBe(255);
    expect(r.u16le()).toBe(0xabcd);
    expect(r.i16le()).toBe(-2);
    expect(r.u32le()).toBe(0xdeadbeef);
    expect(r.i32le()).toBe(-123456);
    expect(r.ascii(4)).toBe('AB  ');
    expect(r.ascii(3)).toBe('too');
    expect([...r.bytes(2)]).toEqual([7, 7]);
    expect(r.remaining).toBe(0);
    expect(() => r.u8()).toThrow(RangeError);
  });
});
