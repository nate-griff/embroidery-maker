import { describe, expect, it } from 'vitest';
import { jefHoopCode, readJEF, writeJEF } from '../../src/formats/jef';
import { roundHalfEven } from '../../src/formats/util';
import { JEF_THREADS } from '../../src/formats/threads/jef';
import { blockCount, countCommands, type StitchPlan, type Thread } from '../../src/index';
import { describeOracle, oracleRead, oracleWrite } from '../oracle';
import { buildFixture, FIXTURE_NAMES, UNSEWN } from './fixtures';

const positions = (p: StitchPlan): [number, number][] =>
  p.records.filter((r) => r.cmd === 'stitch').map((r) => [roundHalfEven(r.x), roundHalfEven(r.y)]);
const u32 = (b: Uint8Array, at: number): number =>
  (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;
const i32 = (b: Uint8Array, at: number): number => u32(b, at) | 0;
const hex = (b: ArrayLike<number>): string =>
  Array.from(b as ArrayLike<number>, (v) => v.toString(16).padStart(2, '0')).join('');

const DATE_AT = 8;
const COLORS_AT = 24;
const POINTS_AT = 28;
const HOOP_AT = 32;
const HEADER_SIZE = 0x74;
/** Palette entries as stored in the file. */
const palette = (b: Uint8Array): number[] =>
  Array.from({ length: u32(b, COLORS_AT) }, (_, i) => u32(b, HEADER_SIZE + 4 * i));

/** Color blocks that hold a stitch (what a writer keeps; leading/empty blocks are dropped). */
const sewnBlocks = (p: StitchPlan): number => {
  const sewn: boolean[] = [false];
  for (const r of p.records) {
    if (r.cmd === 'color') sewn.push(false);
    else if (r.cmd === 'stitch') sewn[sewn.length - 1] = true;
  }
  return sewn.filter(Boolean).length;
};

/** A plan with a thread per color block, a square run at each. */
function colorsPlan(colors: [number, number, number][]): StitchPlan {
  const records: StitchPlan['records'] = [];
  const threads: Thread[] = [];
  colors.forEach((rgb, i) => {
    if (i > 0) records.push({ x: 0, y: 0, cmd: 'color' });
    records.push({ x: 0, y: 0, cmd: 'stitch' }, { x: 10, y: 0, cmd: 'stitch' });
    threads.push({ rgb, name: `c${i}` });
  });
  records.push({ x: 10, y: 0, cmd: 'end' });
  return { records, threads };
}

describe('JEF', () => {
  for (const name of ['square', 'two-color-trim', 'long-jump', 'negative-offcenter'] as const) {
    it(`round-trips ${name}`, () => {
      const f = buildFixture(name);
      const back = readJEF(writeJEF(f));
      expect(positions(back)).toEqual(positions(f));
      const a = countCommands(f);
      const b = countCommands(back);
      // Like pyembroidery's reader, an untrimmed jump of over 3 mm after stitching reads as a trim.
      expect([b.stitch, b.color, b.trim]).toEqual([
        a.stitch,
        a.color,
        name === 'long-jump' ? 1 : a.trim,
      ]);
      expect(back.threads).toHaveLength(blockCount(f));
      expect(back.records.at(-1)!.cmd).toBe('end');
    });
  }

  it('keeps the trim of two-color-trim (the legacy writer dropped it)', () => {
    const f = buildFixture('two-color-trim');
    const bytes = writeJEF(f);
    // One trim = three "80 02 00 00" jumps; the file has exactly one such run before the color.
    const stitchesAt = u32(bytes, 0);
    const body = hex(bytes.slice(stitchesAt));
    expect(body.split('80020000800200008002' + '0000').length - 1).toBe(1);
    expect(body).toContain('800200008002000080020000' + '80010000');
    expect(countCommands(readJEF(bytes)).trim).toBe(1);
  });

  it('does not add a trim before the end marker', () => {
    const bytes = writeJEF(buildFixture('square'));
    expect(hex(bytes.slice(-4))).not.toBe('00008010');
    expect(hex(bytes.slice(-2))).toBe('8010');
    expect(countCommands(readJEF(bytes)).trim).toBe(0);
  });

  it('writes the pyembroidery header and stitch layout', () => {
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
        { rgb: [255, 255, 255], name: 'b' },
      ],
    };
    const b = writeJEF(plan, { date: '20240102030405' });
    expect(u32(b, 0)).toBe(0x74 + 2 * 8);
    expect(u32(b, 4)).toBe(0x14);
    expect(String.fromCharCode(...b.slice(DATE_AT, DATE_AT + 14))).toBe('20240102030405');
    expect([b[22], b[23]]).toEqual([0, 0]);
    expect(u32(b, COLORS_AT)).toBe(2);
    // 2 jumps (4) + stitch 1 + trim 6 + color 2 + jump 2 + stitch 1 + end 1
    expect(u32(b, POINTS_AT)).toBe(4 + 1 + 6 + 2 + 2 + 1 + 1);
    expect(u32(b, HOOP_AT)).toBe(1); // 50x50
    expect(palette(b)).toEqual([1, 2]); // Black, White
    const flags = Array.from({ length: 2 }, (_, i) => u32(b, HEADER_SIZE + 8 + 4 * i));
    expect(flags).toEqual([0x0d, 0x0d]);
    // y is flipped. The full-jump encoder jumps onto each run's first stitch (80 02 dx dy); the
    // trim is three 80 02 00 00 jumps; color = 80 01 dx dy; no trailing trim; end = 80 10.
    expect(hex(b.slice(u32(b, 0)))).toBe(
      [
        '800205fd', // jump to (5, 3)
        '80020102', // jump onto the first stitch (6, 1)
        '0000', // stitch
        '800200008002000080020000', // trim
        '80010000', // color
        '80020200', // jump to (8, 1)
        '0000', // stitch
        '8010',
      ].join(''),
    );
  });

  it('is deterministic for a fixed date and defaults to a fixed date', () => {
    const f = buildFixture('square');
    expect(hex(writeJEF(f))).toBe(hex(writeJEF(f)));
    expect(hex(writeJEF(f, { date: new Date(Date.UTC(2024, 0, 2, 3, 4, 5)) }))).toBe(
      hex(writeJEF(f, { date: '20240102030405' })),
    );
  });

  describe('hoop code', () => {
    // JefWriter.get_jef_hoop_size: 0 = 110x110, 1 = 50x50, 2 = 140x200, 3 = 126x110, 4 = 200x200.
    const cases: [number, number, number][] = [
      [0, 0, 1],
      [499, 499, 1],
      [500, 100, 3],
      [100, 500, 3],
      [1259, 1099, 3],
      [1260, 100, 2],
      [100, 1100, 2],
      [1399, 1999, 2],
      [1400, 100, 4],
      [100, 2000 - 1, 2],
      [1999, 1999, 4],
      [2000, 100, 0],
      [100, 2000, 0],
      [3000, 3000, 0],
    ];
    for (const [w, h, code] of cases) {
      it(`${w} x ${h} -> ${code}`, () => {
        expect(jefHoopCode(w, h)).toBe(code);
      });
    }

    it('is written from the design extents', () => {
      const plan = (w: number, h: number): StitchPlan => ({
        records: [
          { x: 0, y: 0, cmd: 'stitch' },
          { x: w, y: h, cmd: 'stitch' },
          { x: w, y: h, cmd: 'end' },
        ],
        threads: [{ rgb: [0, 0, 0], name: 'a' }],
      });
      expect(u32(writeJEF(plan(499, 499)), HOOP_AT)).toBe(1);
      expect(u32(writeJEF(plan(500, 499)), HOOP_AT)).toBe(3);
      expect(u32(writeJEF(plan(1260, 100)), HOOP_AT)).toBe(2);
      expect(u32(writeJEF(plan(1400, 100)), HOOP_AT)).toBe(4);
      expect(u32(writeJEF(plan(2000, 100)), HOOP_AT)).toBe(0);
      // Half extents and the first hoop edge distances (110 x 110: 550 - half).
      const b = writeJEF(plan(100, 60));
      expect([i32(b, 36), i32(b, 40), i32(b, 44), i32(b, 48)]).toEqual([50, 30, 50, 30]);
      expect([i32(b, 52), i32(b, 56), i32(b, 60), i32(b, 64)]).toEqual([500, 520, 500, 520]);
      // Designs that overflow a hoop store -1.
      const big = writeJEF(plan(1200, 100));
      expect([i32(big, 68), i32(big, 72), i32(big, 76), i32(big, 80)]).toEqual([-1, -1, -1, -1]);
      // Wider than 110 mm overflows the 110 x 110 edge too; the 140 x 200 one still fits (#4).
      expect([i32(big, 52), i32(big, 56), i32(big, 60), i32(big, 64)]).toEqual([-1, -1, -1, -1]);
      expect([i32(big, 84), i32(big, 88)]).toEqual([100, 950]);
    });
  });

  describe('colors', () => {
    it('same-color-twice keeps 2 blocks and a valid palette', () => {
      const f = buildFixture('same-color-twice');
      const b = writeJEF(f);
      const pal = palette(b);
      expect(pal).toHaveLength(2);
      for (const i of pal) expect(i).toBeGreaterThanOrEqual(1);
      expect(pal[0]).toBe(pal[1]); // identical threads share an index; nothing collapses
      const back = readJEF(b);
      expect(blockCount(back)).toBe(2);
      expect(back.threads).toHaveLength(2);
      expect(countCommands(back).color).toBe(1);
    });

    it('many-colors keeps 20 blocks in color order with valid indices', () => {
      const f = buildFixture('many-colors');
      const b = writeJEF(f);
      const pal = palette(b);
      expect(pal).toHaveLength(20);
      for (const i of pal) {
        expect(i).toBeGreaterThanOrEqual(1);
        expect(i).toBeLessThan(JEF_THREADS.length);
        expect(JEF_THREADS[i]).not.toBeNull();
      }
      // Neighbours that match the same palette color are moved to the next closest one.
      for (let i = 1; i < pal.length; i++) expect(pal[i]).not.toBe(pal[i - 1]);
      const back = readJEF(b);
      expect(blockCount(back)).toBe(20);
      expect(back.threads.map((t) => t.catalog)).toEqual(pal.map((i) => JEF_THREADS[i]!.catalog));
    });

    it('more colors than the palette has still gives valid indices and every block', () => {
      const n = JEF_THREADS.length + 22;
      const colors = Array.from({ length: n }, (_, i): [number, number, number] => [
        (i * 37) % 256,
        (i * 91 + 13) % 256,
        (i * 151 + 7) % 256,
      ]);
      const b = writeJEF(colorsPlan(colors));
      const pal = palette(b);
      expect(pal).toHaveLength(n);
      for (const i of pal) {
        expect(i).toBeGreaterThanOrEqual(1);
        expect(i).toBeLessThan(JEF_THREADS.length);
      }
      const back = readJEF(b);
      expect(blockCount(back)).toBe(n);
      expect(back.threads).toHaveLength(n);
      expect(countCommands(back).color).toBe(n - 1);
    });

    it('alternating between two near colors never repeats a neighbour index', () => {
      const colors: [number, number, number][] = [
        [250, 250, 250],
        [251, 251, 251],
        [250, 250, 250],
        [251, 251, 251],
        [250, 250, 250],
      ];
      const pal = palette(writeJEF(colorsPlan(colors)));
      expect(pal).toHaveLength(5);
      for (let i = 1; i < pal.length; i++) expect(pal[i]).not.toBe(pal[i - 1]);
    });

    it('pads missing threads with gray placeholders', () => {
      const f = buildFixture('two-color-trim');
      const short: StitchPlan = { ...f, threads: f.threads.slice(0, 1) };
      const back = readJEF(writeJEF(short));
      expect(back.threads).toHaveLength(2);
    });
  });

  it('writes a stop as palette entry 0 and reads it back as a stop', () => {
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
    const b = writeJEF(plan);
    expect(u32(b, COLORS_AT)).toBe(2);
    expect(palette(b)[1]).toBe(0);
    const back = readJEF(b);
    const c = countCommands(back);
    expect([c.stop, c.color, c.stitch]).toEqual([1, 0, 3]);
    expect(back.threads).toHaveLength(1);
  });

  it('handles empty, single-stitch and edge-command plans', () => {
    const empty = readJEF(writeJEF(buildFixture('empty')));
    expect(empty.records).toEqual([{ x: 0, y: 0, cmd: 'end' }]);
    expect(empty.threads).toEqual([]);
    const single = readJEF(writeJEF(buildFixture('single-stitch')));
    expect(countCommands(single).stitch).toBe(1);
    expect(single.threads).toHaveLength(1);
    for (const name of FIXTURE_NAMES) {
      const f = buildFixture(name);
      const back = readJEF(writeJEF(f));
      expect(positions(back)).toEqual(positions(f));
    }
  });

  it('keeps every move within a signed byte', () => {
    const b = writeJEF(buildFixture('long-jump'));
    const back = readJEF(b);
    let x = 0;
    let y = 0;
    for (const r of back.records) {
      expect(Math.abs(r.x - x)).toBeLessThanOrEqual(127);
      expect(Math.abs(r.y - y)).toBeLessThanOrEqual(127);
      x = r.x;
      y = r.y;
    }
  });

  it('rejects truncated and foreign input without hanging', () => {
    expect(() => readJEF(new Uint8Array(10))).toThrow(RangeError);
    const good = writeJEF(buildFixture('square'));
    expect(() => readJEF(good.slice(0, 0x80))).not.toThrow();
    const bad = good.slice();
    bad[0] = 0xff;
    bad[1] = 0xff;
    expect(() => readJEF(bad)).toThrow(RangeError);
  });
});

describeOracle('JEF vs pyembroidery', () => {
  const trims = { trims: true };

  it('opens in pyembroidery with the same stitches and command counts', () => {
    for (const name of FIXTURE_NAMES) {
      if (UNSEWN.includes(name)) continue;
      const f = buildFixture(name);
      const o = oracleRead(writeJEF(f), 'jef', trims);
      const c = countCommands(f);
      expect(
        o.records.filter((r) => r[2] === 'stitch').map((r) => [r[0], r[1]]),
        name,
      ).toEqual(positions(f));
      expect(o.counts.color, name).toBe(sewnBlocks(f) - 1);
      expect(o.counts.stitch, name).toBe(c.stitch);
      expect(o.threads, name).toHaveLength(sewnBlocks(f));
    }
  });

  it('reads back the trim of two-color-trim as exactly 1', () => {
    const o = oracleRead(writeJEF(buildFixture('two-color-trim')), 'jef', trims);
    expect(o.counts.trim).toBe(1);
    expect(oracleRead(writeJEF(buildFixture('square')), 'jef', trims).counts.trim).toBe(0);
  });

  it('stores the same colors as pyembroidery for the fixtures', () => {
    for (const name of ['square', 'two-color-trim', 'many-colors', 'legacy-sample'] as const) {
      const f = buildFixture(name);
      const ours = palette(writeJEF(f));
      const theirs = palette(oracleWrite(f, 'jef'));
      expect(ours, name).toEqual(theirs);
    }
  });

  it('picks the same hoop and extents as pyembroidery', () => {
    const sizes: [number, number][] = [
      [0, 0],
      [499, 499],
      [500, 100],
      [1259, 1099],
      [1260, 100],
      [100, 1100],
      [1399, 1999],
      [1400, 100],
      [1999, 1999],
      [2000, 100],
      [101, 51],
    ];
    for (const [w, h] of sizes) {
      const plan: StitchPlan = {
        records: [
          { x: 0, y: 0, cmd: 'stitch' },
          { x: w, y: h, cmd: 'stitch' },
          { x: w, y: h, cmd: 'end' },
        ],
        threads: [{ rgb: [0, 0, 0], name: 'a' }],
      };
      const ours = writeJEF(plan);
      const theirs = oracleWrite(plan, 'jef');
      expect(hex(ours.slice(HOOP_AT, HEADER_SIZE)), `${w}x${h}`).toBe(
        hex(theirs.slice(HOOP_AT, HEADER_SIZE)),
      );
    }
  });

  it('reads pyembroidery JEF files', () => {
    for (const name of FIXTURE_NAMES) {
      if (UNSEWN.includes(name)) continue;
      const f = buildFixture(name);
      const back = readJEF(oracleWrite(f, 'jef'));
      expect(positions(back), name).toEqual(positions(f));
      expect(countCommands(back).color, name).toBe(sewnBlocks(f) - 1);
    }
  });
});
