import { describe, expect, it } from 'vitest';
import { ByteReader, ByteWriter } from '../../src/formats/bytes';
import { InvalidPlanError } from '../../src/errors';
import {
  encode,
  encodePlan,
  MAX_SPLIT_RECORDS,
  type EncodeOptions,
} from '../../src/formats/encoder';
import {
  FORMATS,
  blockCount,
  countCommands,
  readEmbroidery,
  writeEmbroidery,
  type FormatId,
  type StitchPlan,
  type StitchRecord,
} from '../../src/index';
import { roundHalfEven } from '../../src/formats/util';
import { FIXTURE_NAMES, buildFixture } from './fixtures';

const base: EncodeOptions = {
  maxStitch: 121,
  maxJump: 121,
  trimMode: 'command',
  fullJump: false,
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

describe('encode split budget (#18)', () => {
  const far = (x: number): StitchPlan => ({
    records: [
      { x: 0, y: 0, cmd: 'stitch' },
      { x, y: 0, cmd: 'stitch' },
      { x: 0, y: 0, cmd: 'end' },
    ],
    threads: [{ rgb: [0, 0, 0], name: 'black' }],
  });
  it('refuses a move that would split into over MAX_SPLIT_RECORDS records, at once', () => {
    const t0 = performance.now();
    // 1e12 units (100,000 km) at 121 per stitch would be ~8e9 records
    expect(() => encode(far(1e12), base)).toThrow(InvalidPlanError);
    expect(() => encode(far(1e12), base)).toThrow(/plan too large/);
    expect(performance.now() - t0).toBeLessThan(50);
  });
  it('splits a move just inside the budget', () => {
    const out = encode(far(121 * 1000), base);
    expect(out.filter((r) => r.cmd === 'stitch')).toHaveLength(1001);
    expect(MAX_SPLIT_RECORDS).toBeGreaterThan(1000);
  });
});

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

  // Two stitches from (0, 0) to (x, y), then end: the encoder's split of that one long stitch.
  const splitOf = (x: number, y: number, opts: EncodeOptions = base): [number, number][] => {
    const plan: StitchPlan = {
      records: [
        { x: 0, y: 0, cmd: 'stitch' },
        { x, y, cmd: 'stitch' },
        { x, y, cmd: 'end' },
      ],
      threads: [{ rgb: [0, 0, 0], name: 'k' }],
    };
    return encode(plan, opts)
      .filter((r) => r.cmd === 'stitch')
      .map((r) => [r.x, r.y]);
  };

  it('leaves a stitch of exactly maxStitch whole, on either axis and either sign', () => {
    expect(splitOf(121, 0)).toEqual([
      [0, 0],
      [121, 0],
    ]);
    expect(splitOf(-121, 121)).toEqual([
      [0, 0],
      [-121, 121],
    ]);
  });

  it('splits maxStitch + 1 into two stitches', () => {
    expect(splitOf(122, 0)).toEqual([
      [0, 0],
      [61, 0],
      [122, 0],
    ]);
  });

  it('splits k * maxStitch into exactly k stitches of maxStitch', () => {
    expect(splitOf(0, 363)).toEqual([
      [0, 0],
      [0, 121],
      [0, 242],
      [0, 363],
    ]);
  });

  it('splits negative moves the same way as positive ones', () => {
    expect(splitOf(-300, 0)).toEqual([
      [0, 0],
      [-100, 0],
      [-200, 0],
      [-300, 0],
    ]);
  });

  it('splits a steep diagonal by its longer axis, rounding each point half to even', () => {
    // 400 / 121 needs 4 steps; x steps by 12.5, so 12.5 rounds to 12 and 37.5 to 38.
    expect(splitOf(50, 400)).toEqual([
      [0, 0],
      [12, 100],
      [25, 200],
      [38, 300],
      [50, 400],
    ]);
    // A negative diagonal: 250 / 121 needs 3 steps of (-43.33, -83.33).
    expect(splitOf(-130, -250)).toEqual([
      [0, 0],
      [-43, -83],
      [-87, -167],
      [-130, -250],
    ]);
  });

  it('lets the arrival stitch after a jump be as long as maxJump (pyembroidery, #1)', () => {
    // pyembroidery's jump_to_within_stitchrange steps by max_jump and assumes max_jump is also
    // max_stitch, so when the limits differ the first stitch after the jumps can exceed
    // maxStitch. Kept for parity; only VP3 has different limits, and VP3 stores no jumps.
    const opts: EncodeOptions = { ...base, maxStitch: 121, maxJump: 200 };
    const plan: StitchPlan = {
      records: [
        { x: 500, y: 0, cmd: 'stitch' },
        { x: 500, y: 0, cmd: 'end' },
      ],
      threads: [{ rgb: [0, 0, 0], name: 'k' }],
    };
    const out = encode(plan, opts);
    expect(out.map((r) => [r.cmd, r.x])).toEqual([
      ['jump', 167],
      ['jump', 333],
      ['stitch', 500],
      ['trim', 500],
      ['end', 500],
    ]);
    // The arrival stitch is 167 long: over maxStitch, within maxJump.
    expect(500 - 333).toBeGreaterThan(opts.maxStitch);
    expect(500 - 333).toBeLessThanOrEqual(opts.maxJump);
  });

  it('preserves total stitch distance within 1 unit (of the rounded input)', () => {
    for (const name of FIXTURE_NAMES) {
      const plan = buildFixture(name);
      const rounded = plan.records.map((r) => ({
        ...r,
        x: roundHalfEven(r.x),
        y: roundHalfEven(r.y),
      }));
      const before = stitchPath(rounded);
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
  const deltasFrom = (rs: StitchRecord[], i0: number, n: number): [number, number][] => {
    const deltas: [number, number][] = [];
    for (let i = i0; i < i0 + n; i++)
      deltas.push([rs[i]!.x - rs[i - 1]!.x, rs[i]!.y - rs[i - 1]!.y]);
    return deltas;
  };

  it('turns each trim into 3 zero-sum jumps: +2, -4, +2', () => {
    const out = encode(plan, { ...base, trimMode: 'jumps', jumpsPerTrim: 3 });
    expect(cmds(out)).not.toContain('trim');
    const firstJump = out.findIndex((r) => r.cmd === 'jump');
    const deltas = deltasFrom(out, firstJump, 3);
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
    expect(deltasFrom(out, i, 4)).toEqual([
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

describe('encode fullJump', () => {
  const plan = buildFixture('two-color-trim');
  const firstStitchOfBlock2 = (rs: StitchRecord[]): number => {
    const c = rs.findIndex((r) => r.cmd === 'color');
    return rs.findIndex((r, i) => i > c && r.cmd === 'stitch');
  };

  it('true: a jump lands on the target and the stitch starts there', () => {
    const out = encode(plan, { ...base, fullJump: true });
    const i = firstStitchOfBlock2(out);
    expect(out[i - 1]).toMatchObject({ cmd: 'jump', x: out[i]!.x, y: out[i]!.y });
    expect(maxMove(out)).toBeLessThanOrEqual(121);
    // no stitch bridges the gap between blocks
    expect(stitchPath(out)).toBeCloseTo(stitchPath(plan.records), 5);
  });

  it('true: the very first stitch of the file is also reached by a jump', () => {
    const out = encode(plan, { ...base, fullJump: true });
    expect(out[0]!.cmd).toBe('jump');
    expect(out[0]).toMatchObject({ x: -100, y: -100 });
  });

  it('false: the first stitch after a trim/color is the arrival (no final jump)', () => {
    const out = encode(plan, { ...base, fullJump: false });
    const i = firstStitchOfBlock2(out);
    expect(out[i - 1]!.cmd).toBe('jump');
    expect(out[i - 1]!.x).not.toBe(out[i]!.x); // last jump stops within range of the target
    expect(Math.abs(out[i]!.x - out[i - 1]!.x)).toBeLessThanOrEqual(121);
  });
});

describe('encode color normalization and threads', () => {
  const t = (n: string) => ({ rgb: [1, 2, 3] as [number, number, number], name: n });
  const s = (x: number) => ({ x, y: 0, cmd: 'stitch' as const });
  const c = { x: 0, y: 0, cmd: 'color' as const };
  const end = { x: 0, y: 0, cmd: 'end' as const };
  const tr = { x: 0, y: 0, cmd: 'trim' as const };

  it('drops a trailing color (stitch, color, end)', () => {
    const plan: StitchPlan = { records: [s(0), s(10), c, end], threads: [t('a'), t('b')] };
    const out = encodePlan(plan, base);
    expect(cmds(out.records)).not.toContain('color');
    expect(blockCount(out)).toBe(1);
    expect(out.threads.map((x) => x.name)).toEqual(['a']);
  });

  it('collapses consecutive colors and drops the empty middle block thread', () => {
    const plan: StitchPlan = {
      records: [s(0), s(10), c, c, s(20), s(30), end],
      threads: [t('a'), t('empty'), t('b')],
    };
    const out = encodePlan(plan, base);
    expect(cmds(out.records).filter((x) => x === 'color')).toHaveLength(1);
    expect(blockCount(out)).toBe(2);
    expect(out.threads.map((x) => x.name)).toEqual(['a', 'b']);
  });

  it('drops a leading color (and its empty block thread) and emits no stop before sewing', () => {
    const plan: StitchPlan = { records: [c, s(0), s(10), end], threads: [t('empty'), t('a')] };
    const out = encodePlan(plan, { ...base, colorMode: 'stop' });
    expect(cmds(out.records)).not.toContain('stop');
    expect(out.threads.map((x) => x.name)).toEqual(['a']);
    const lone: StitchPlan = { records: [{ ...end, cmd: 'stop' }, s(0), end], threads: [t('a')] };
    expect(cmds(encode(lone, { ...base, colorMode: 'stop' }))).not.toContain('stop');
  });

  it('drops a trailing stop so no empty final block is left (stitch, stop, end)', () => {
    const stop = { ...end, cmd: 'stop' as const };
    const plan: StitchPlan = { records: [s(0), s(10), stop, end], threads: [t('a')] };
    const out = encodePlan(plan, base);
    expect(cmds(out.records)).not.toContain('stop');
    expect(out.threads.map((x) => x.name)).toEqual(['a']);
    // Also with a trim after it, and with several stops.
    const more: StitchPlan = { records: [s(0), s(10), stop, tr, stop, end], threads: [t('a')] };
    expect(cmds(encode(more, base))).not.toContain('stop');
  });

  it('writes no empty final block for a trailing stop in any format', () => {
    const stop = { x: 10, y: 0, cmd: 'stop' as const };
    const plan: StitchPlan = { records: [s(0), s(10), stop, { ...end, x: 10 }], threads: [t('a')] };
    for (const fmt of Object.keys(FORMATS) as FormatId[]) {
      const back = readEmbroidery(`a.${FORMATS[fmt].ext}`, writeEmbroidery(fmt, plan));
      const c = countCommands(back);
      expect([c.color, c.stop, back.threads.length], fmt).toEqual([0, 0, 1]);
    }
  });

  it('keeps one stop between two sewn runs, collapsing repeats and a stop before a color', () => {
    const stop = { ...end, cmd: 'stop' as const };
    const twice: StitchPlan = { records: [s(0), s(10), stop, stop, s(20), end], threads: [t('a')] };
    expect(cmds(encode(twice, base)).filter((x) => x === 'stop')).toHaveLength(1);
    const beforeColor: StitchPlan = {
      records: [s(0), s(10), stop, c, s(20), end],
      threads: [t('a'), t('b')],
    };
    const out = cmds(encode(beforeColor, base));
    expect(out).not.toContain('stop');
    expect(out.filter((x) => x === 'color')).toHaveLength(1);
  });

  it('keeps threads.length === blockCount for every fixture', () => {
    for (const name of FIXTURE_NAMES) {
      for (const colorMode of ['command', 'stop'] as const) {
        const out = encodePlan(buildFixture(name), { ...base, colorMode });
        const blocks =
          colorMode === 'command'
            ? blockCount(out)
            : out.records.filter((r) => r.cmd === 'stop').length +
              (out.records.some((r) => r.cmd === 'stitch') ? 1 : 0);
        expect(out.threads.length, `${name}/${colorMode}`).toBe(blocks);
      }
    }
  });

  it('gives the first sewn block the first thread, even after leading trims and jumps', () => {
    const j = (x: number) => ({ x, y: 0, cmd: 'jump' as const });
    const plan: StitchPlan = {
      records: [tr, j(50), s(50), s(60), c, s(70), end],
      threads: [t('a'), t('b')],
    };
    expect(encodePlan(plan, base).threads.map((x) => x.name)).toEqual(['a', 'b']);
    // A leading block with only a jump is empty: its thread goes with it.
    const jumpOnly: StitchPlan = {
      records: [j(50), c, s(50), s(60), end],
      threads: [t('empty'), t('a')],
    };
    expect(encodePlan(jumpOnly, base).threads.map((x) => x.name)).toEqual(['a']);
  });

  it('edge-commands normalizes to 2 blocks with the placeholder thread dropped', () => {
    const out = encodePlan(buildFixture('edge-commands'), base);
    expect(blockCount(out)).toBe(2);
    expect(out.threads.map((x) => x.name)).toEqual(['red', 'blue']);
  });
});

describe('fixture shape', () => {
  it('legacy-sample has finite coordinates, 4898 stitches and 3 blocks', () => {
    const plan = buildFixture('legacy-sample');
    expect(plan.records.filter((r) => r.cmd === 'stitch')).toHaveLength(4898);
    expect(plan.records.filter((r) => r.cmd === 'color')).toHaveLength(2);
    expect(plan.threads).toHaveLength(3);
    expect(blockCount(plan)).toBe(3);
    expect(plan.records.at(-1)!.cmd).toBe('end');
    for (const r of plan.records) {
      expect(Number.isFinite(r.x)).toBe(true);
      expect(Number.isFinite(r.y)).toBe(true);
    }
  });

  it('every fixture has finite coordinates and one thread per raw color block', () => {
    for (const name of FIXTURE_NAMES) {
      const plan = buildFixture(name);
      expect(
        plan.records.every((r) => Number.isFinite(r.x) && Number.isFinite(r.y)),
        name,
      ).toBe(true);
      if (name === 'empty') {
        expect(plan.threads, name).toHaveLength(0);
        continue;
      }
      // Raw blocks are the records split at 'color', empty ones included (edge-commands).
      const rawBlocks = plan.records.filter((r) => r.cmd === 'color').length + 1;
      expect(plan.threads.length, name).toBe(rawBlocks);
    }
  });
});

describe('encode rounding', () => {
  it('rounds half-even before splitting so every delta is an integer within the max', () => {
    const plan: StitchPlan = {
      records: [
        { x: 0.5, y: 0, cmd: 'stitch' },
        { x: 121.5, y: 0, cmd: 'stitch' },
        { x: 121.5, y: 0, cmd: 'end' },
      ],
      threads: [{ rgb: [0, 0, 0], name: 'k' }],
    };
    const out = encode(plan, base);
    expect(out.every((r) => Number.isInteger(r.x) && Number.isInteger(r.y))).toBe(true);
    expect(maxMove(out)).toBeLessThanOrEqual(121);
    expect(out.filter((r) => r.cmd === 'stitch').map((r) => r.x)).toEqual([0, 61, 122]);
  });
});
