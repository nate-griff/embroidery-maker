import { describe, expect, it } from 'vitest';
import { readVP3, writeVP3 } from '../../src/formats/vp3';
import { roundHalfEven } from '../../src/formats/util';
import {
  CorruptFileError,
  FORMATS,
  blockCount,
  countCommands,
  readEmbroidery,
  writeEmbroidery,
  type FormatId,
  type StitchPlan,
} from '../../src/index';
import { describeOracle, oracleRead, oracleWrite } from '../oracle';
import { buildFixture, FIXTURE_NAMES, UNSEWN } from './fixtures';

const positions = (p: StitchPlan): [number, number][] =>
  p.records.filter((r) => r.cmd === 'stitch').map((r) => [roundHalfEven(r.x), roundHalfEven(r.y)]);
const hex = (b: ArrayLike<number>): string =>
  Array.from(b as ArrayLike<number>, (v) => v.toString(16).padStart(2, '0')).join('');
const u32be = (b: Uint8Array, at: number): number =>
  ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
const i32be = (b: Uint8Array, at: number): number => u32be(b, at) | 0;
const u16be = (b: Uint8Array, at: number): number => (b[at]! << 8) | b[at + 1]!;
const text = (b: Uint8Array): string => String.fromCharCode(...b);

/** Color blocks that hold a stitch (what a writer keeps; leading/empty blocks are dropped). */
const sewnBlocks = (p: StitchPlan): number => {
  const sewn: boolean[] = [false];
  for (const r of p.records) {
    if (r.cmd === 'color') sewn.push(false);
    else if (r.cmd === 'stitch') sewn[sewn.length - 1] = true;
  }
  return sewn.filter(Boolean).length;
};

const PRODUCER = 'Produced by     Software Ltd';

describe('VP3', () => {
  for (const name of ['square', 'two-color-trim', 'long-jump', 'negative-offcenter'] as const) {
    it(`round-trips ${name}`, () => {
      const f = buildFixture(name);
      const back = readVP3(writeVP3(f));
      expect(positions(back)).toEqual(positions(f));
      const a = countCommands(f);
      const b = countCommands(back);
      expect([b.stitch, b.color, b.trim]).toEqual([a.stitch, a.color, a.trim]);
      expect(back.threads.map((t) => t.rgb)).toEqual(f.threads.map((t) => t.rgb));
      expect(back.threads.map((t) => t.name)).toEqual(f.threads.map((t) => t.name));
      expect(back.records.at(-1)!.cmd).toBe('end');
    });
  }

  it('writes the header, patched block lengths and producer strings', () => {
    const f = buildFixture('two-color-trim');
    const b = writeVP3(f);
    expect(text(b.slice(0, 5))).toBe('%vsm%');
    expect(b[5]).toBe(0);
    expect(u16be(b, 6)).toBe(PRODUCER.length * 2);
    // UTF-16BE, no byte order mark.
    expect(hex(b.slice(8, 12))).toBe('00500072'); // "Pr"
    const fileAt = 8 + PRODUCER.length * 2;
    expect(hex(b.slice(fileAt, fileAt + 3))).toBe('000200');
    // The file block length ends at the end of the data (it excludes its own 4 byte field).
    expect(u32be(b, fileAt + 3)).toBe(b.length - fileAt - 3 - 4);
    expect(text(b.slice(b.length - 1))).toBe('\0');
  });

  it('keeps the trim and writes 80 03 for the end command', () => {
    const f = buildFixture('two-color-trim');
    const b = writeVP3(f);
    const body = hex(b);
    // trim before the color change, and the END command's own trim at the very end
    expect(body).toContain('8003');
    expect(body.endsWith('800300')).toBe(true);
    // The end trim belongs to the end command: it is not returned as a trim record.
    expect(countCommands(readVP3(b)).trim).toBe(1);
  });

  it('is stable when written again after reading (no growing trims)', () => {
    for (const name of ['square', 'two-color-trim', 'same-color-twice'] as const) {
      const once = writeVP3(buildFixture(name));
      const twice = writeVP3(readVP3(once));
      expect(hex(twice), name).toBe(hex(once));
    }
  });

  it('stores colors and strings as length-prefixed fields', () => {
    const plan = buildFixture('square');
    plan.threads = [{ rgb: [1, 2, 3], name: 'Rose', brand: 'Isacord', catalog: '1234' }];
    const b = writeVP3(plan);
    const back = readVP3(b);
    expect(back.threads).toEqual([
      { rgb: [1, 2, 3], name: 'Rose', brand: 'Isacord', catalog: '1234' },
    ]);
    // 01 00 | 01 02 03 | 00 00 00 05 28 | strings
    expect(hex(b)).toContain('010001020300000005280004313233340004526f7365000749736163');
  });

  it('sanitizes names to ASCII so lengths always match the bytes', () => {
    const plan = buildFixture('square');
    plan.threads = [
      { rgb: [9, 9, 9], name: 'Rosé 💖 Ünï', brand: '日本', catalog: 'x'.repeat(400) },
    ];
    const b = writeVP3(plan);
    const back = readVP3(b);
    expect(back.threads[0]!.name).toBe('Rose  Uni');
    expect(back.threads[0]!.brand).toBeUndefined();
    expect(back.threads[0]!.catalog).toHaveLength(255);
    expect(positions(back)).toEqual(positions(plan));
  });

  it('names a nameless thread by its hex color like pyembroidery', () => {
    const plan = buildFixture('square');
    plan.threads = [{ rgb: [255, 0, 16], name: '' }];
    expect(readVP3(writeVP3(plan)).threads[0]!.name).toBe('#ff0010');
  });

  it('pads missing threads with gray placeholders, deterministically', () => {
    const f = buildFixture('two-color-trim');
    const short: StitchPlan = { ...f, threads: f.threads.slice(0, 1) };
    const a = writeVP3(short);
    expect(hex(writeVP3(short))).toBe(hex(a));
    const back = readVP3(a);
    expect(back.threads).toHaveLength(2);
    expect(back.threads[1]!.rgb).toEqual([128, 128, 128]);
  });

  it('writes the design extents and counts', () => {
    const b = writeVP3(buildFixture('square'));
    // right, -top, left, -bottom in 1/100 unit: the square spans -100..100.
    const at = 8 + PRODUCER.length * 2 + 3 + 4 + 2; // after the empty notes string
    expect([i32be(b, at), i32be(b, at + 4), i32be(b, at + 8), i32be(b, at + 12)]).toEqual([
      10000, 10000, -10000, -10000,
    ]);
  });

  it('handles empty, single-stitch and edge-command plans without throwing', () => {
    const empty = readVP3(writeVP3(buildFixture('empty')));
    expect(empty.records).toEqual([{ x: 0, y: 0, cmd: 'end' }]);
    expect(empty.threads).toEqual([]);
    const single = readVP3(writeVP3(buildFixture('single-stitch')));
    expect(countCommands(single).stitch).toBe(1);
    expect(single.threads).toHaveLength(1);
    for (const name of FIXTURE_NAMES) {
      const f = buildFixture(name);
      const back = readVP3(writeVP3(f));
      expect(positions(back), name).toEqual(positions(f));
      expect(back.threads, name).toHaveLength(sewnBlocks(f));
      expect(blockCount(back), name).toBe(sewnBlocks(f));
    }
  });

  // #4: the writer keeps pyembroidery's one placeholder block for a plan with nothing to sew, so
  // the bytes still match and pyembroidery opens it; the reader reports threads for sewn blocks
  // only, as every reader does, so that block's gray thread reads back as none.
  it('writes an empty plan as one placeholder block, read back as no threads like every format', () => {
    const b = writeVP3(buildFixture('empty'));
    // the block count follows the design block's second producer string; one gray thread follows
    const producer = hex(Array.from(PRODUCER, (c) => [0, c.charCodeAt(0)]).flat());
    const at = hex(b).lastIndexOf(producer) / 2 + PRODUCER.length * 2;
    expect(u16be(b, at)).toBe(1);
    expect(hex(b)).toContain('0100808080'); // one colour, no transition, then rgb 128 128 128
    expect(text(b)).toContain('Color 1');
    for (const fmt of Object.keys(FORMATS) as FormatId[]) {
      const back = readEmbroidery(`empty.${fmt}`, writeEmbroidery(fmt, buildFixture('empty')));
      expect(back.threads, fmt).toEqual([]);
      expect(blockCount(back), fmt).toBe(0);
    }
  });

  it('uses the long form for stitches over 127 and splits over 255', () => {
    const plan: StitchPlan = {
      records: [
        { x: 0, y: 0, cmd: 'stitch' },
        { x: 200, y: -150, cmd: 'stitch' },
        { x: 700, y: -150, cmd: 'stitch' },
        { x: 700, y: -150, cmd: 'end' },
      ],
      threads: [{ rgb: [0, 0, 0], name: 'k' }],
    };
    const back = readVP3(writeVP3(plan));
    const pts = positions(back);
    expect(pts.at(0)).toEqual([0, 0]);
    expect(pts.at(-1)).toEqual([700, -150]);
    let px = 0;
    let py = 0;
    for (const [x, y] of pts) {
      expect(Math.abs(x - px)).toBeLessThanOrEqual(255);
      expect(Math.abs(y - py)).toBeLessThanOrEqual(255);
      px = x;
      py = y;
    }
    expect(hex(writeVP3(plan))).toContain('8001' + '00c8' + 'ff6a' + '8002'); // (200, -150)
  });

  it('skips jumps but keeps the position they lead to', () => {
    const back = readVP3(writeVP3(buildFixture('long-jump')));
    expect(positions(back)).toEqual([
      [-500, -500],
      [500, 500],
    ]);
  });

  // #71: VP3 has no stop code, so an appliqué stop starts a new block in the same thread; the
  // machine pauses at every block, so it pauses for the fabric.
  it('writes each stop as a new block in the same thread, so the machine pauses', () => {
    const plan = stopPlan();
    const back = readVP3(writeVP3(plan));
    expect(countCommands(back).color).toBe(3);
    expect(countCommands(back).stop).toBe(0);
    expect(back.threads.map((t) => t.name)).toEqual(['Red', 'Red', 'Red', 'Blue']);
    expect(back.threads.map((t) => t.rgb)).toEqual([
      [200, 0, 0],
      [200, 0, 0],
      [200, 0, 0],
      [0, 0, 200],
    ]);
    expect(positions(back)).toEqual(positions(plan));
  });

  it('writes a stop as the same bytes as a color change to a copy of the thread', () => {
    expect(hex(writeVP3(stopPlan()))).toBe(hex(writeVP3(stopsAsColors(stopPlan()))));
  });

  it('rejects truncated and foreign input', () => {
    expect(() => readVP3(new Uint8Array(10))).toThrow(CorruptFileError);
    const good = writeVP3(buildFixture('two-color-trim'));
    expect(() => readVP3(good.slice(0, good.length >> 1))).toThrow(RangeError);
  });
});

/**
 * Fixtures whose VP3 bytes equal pyembroidery's. The others differ on purpose: empty and jump-only
 * (pyembroidery picks a random thread), edge-commands (the encoder drops the placeholder thread of an empty
 * block) and legacy-sample (block starts keep half units, see writeVP3).
 */
const SAME_BYTES = [
  'square',
  'two-color-trim',
  'long-jump',
  'negative-offcenter',
  'same-color-twice',
  'many-colors',
  'single-stitch',
] as const;

describeOracle('VP3 vs pyembroidery', () => {
  const rawStitches = (p: { records: [number, number, string][] }): [number, number][] =>
    p.records.filter((r) => r[2] === 'stitch').map((r) => [r[0], r[1]]);

  it('writes the same bytes as pyembroidery', () => {
    for (const name of SAME_BYTES) {
      const f = buildFixture(name);
      expect(hex(writeVP3(f)), name).toBe(hex(oracleWrite(f, 'vp3')));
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
    expect(hex(writeVP3(plan))).toBe(hex(oracleWrite(plan, 'vp3')));
  });

  it('opens in pyembroidery with the same stitches, trims, colors and thread colors', () => {
    for (const name of FIXTURE_NAMES) {
      if (UNSEWN.includes(name)) continue;
      const f = buildFixture(name);
      const o = oracleRead(writeVP3(f), 'vp3');
      const theirs = oracleRead(oracleWrite(f, 'vp3'), 'vp3');
      const c = countCommands(f);
      expect(rawStitches(o), name).toEqual(positions(f));
      expect(o.counts.color, name).toBe(sewnBlocks(f) - 1);
      expect(o.counts.stitch, name).toBe(c.stitch);
      // Same trims as pyembroidery's own file (it reads the END command's trim as one more).
      expect(o.counts.trim, name).toBe(theirs.counts.trim);
      expect(o.threads, name).toHaveLength(sewnBlocks(f));
      if (name !== 'edge-commands') {
        expect(o.threads, name).toEqual(
          f.threads.slice(0, sewnBlocks(f)).map((t) => hexColor(t.rgb)),
        );
      }
    }
  });

  it('writes a stop as pyembroidery writes a duplicate color, and pyembroidery opens it so', () => {
    const plan = stopPlan();
    const ours = writeVP3(plan);
    expect(hex(ours)).toBe(hex(oracleWrite(stopsAsColors(plan), 'vp3')));
    const o = oracleRead(ours, 'vp3');
    expect(o.counts.color).toBe(3);
    expect(o.records.filter((r) => r[2] === 'stop')).toEqual([]);
    expect(o.threads).toEqual(['#c80000', '#c80000', '#c80000', '#0000c8']);
    expect(rawStitches(o)).toEqual(positions(plan));
    // the deviation: pyembroidery's own VP3 writer drops both stops (one color change left)
    expect(oracleRead(oracleWrite(plan, 'vp3'), 'vp3').counts.color).toBe(1);
  });

  it('reads pyembroidery VP3 files like pyembroidery does', () => {
    for (const name of FIXTURE_NAMES) {
      if (UNSEWN.includes(name)) continue;
      const f = buildFixture(name);
      const theirs = oracleWrite(f, 'vp3');
      const o = oracleRead(theirs, 'vp3');
      const back = readVP3(theirs);
      expect(
        back.records.filter((r) => r.cmd === 'stitch').map((r) => [r.x, r.y]),
        name,
      ).toEqual(rawStitches(o));
      const c = countCommands(back);
      expect(c.color, name).toBe(o.counts.color);
      expect(c.trim, name).toBe(o.counts.trim - 1); // the END command's trim is not returned
      expect(
        back.threads.map((t) => hexColor(t.rgb)),
        name,
      ).toEqual(o.threads);
      // Stitches are only off from the design where pyembroidery's own reader is (half units).
      if (name !== 'legacy-sample') expect(positions(back), name).toEqual(positions(f));
    }
  });
});

function hexColor(rgb: number[]): string {
  return '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');
}

/** Red: placement line, stop, tack-down, stop, satin; then a color change to blue. */
function stopPlan(): StitchPlan {
  return {
    records: [
      { x: 0, y: 0, cmd: 'stitch' },
      { x: 40, y: 0, cmd: 'stitch' },
      { x: 40, y: 0, cmd: 'stop' },
      { x: 40, y: 30, cmd: 'stitch' },
      { x: 0, y: 30, cmd: 'stitch' },
      { x: 0, y: 30, cmd: 'stop' },
      { x: 0, y: 60, cmd: 'stitch' },
      { x: 20, y: 60, cmd: 'stitch' },
      { x: 20, y: 60, cmd: 'trim' },
      { x: 20, y: 60, cmd: 'color' },
      { x: 60, y: 60, cmd: 'stitch' },
      { x: 60, y: 90, cmd: 'stitch' },
      { x: 60, y: 90, cmd: 'end' },
    ],
    threads: [
      { rgb: [200, 0, 0], name: 'Red' },
      { rgb: [0, 0, 200], name: 'Blue' },
    ],
  };
}

/** `plan` with each stop turned into a color change to a copy of the thread it is in. */
function stopsAsColors(plan: StitchPlan): StitchPlan {
  const threads = [...plan.threads];
  let block = 0;
  const records = plan.records.map((r) => {
    if (r.cmd === 'color') block++;
    if (r.cmd !== 'stop') return r;
    threads.splice(block, 0, threads[block]!);
    block++;
    return { ...r, cmd: 'color' as const };
  });
  return { records, threads };
}
