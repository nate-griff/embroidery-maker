import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { readPEC, writePEC } from '../../src/formats/pec';
import { pythonSetOrder } from '../../src/formats/pecPalette';
import { roundHalfEven } from '../../src/formats/util';
import { readPES, writePES } from '../../src/formats/pes';
import { sanitizeLabel } from '../../src/formats/label';
import { blockCount, countCommands, type StitchPlan, type StitchRecord } from '../../src/index';
import { describeOracle, oraclePython, oracleRead, oracleWrite } from '../oracle';
import { buildFixture, FIXTURE_NAMES } from './fixtures';

// Writers round half to even (pyembroidery ROUND = True); legacy-sample has .5 coordinates.
const positions = (p: StitchPlan): [number, number][] =>
  p.records.filter((r) => r.cmd === 'stitch').map((r) => [roundHalfEven(r.x), roundHalfEven(r.y)]);
const text = (b: Uint8Array, from: number, to: number): string =>
  String.fromCharCode(...b.slice(from, to));
const u16 = (b: Uint8Array, at: number): number => b[at]! | (b[at + 1]! << 8);
const u24 = (b: Uint8Array, at: number): number => u16(b, at) | (b[at + 2]! << 16);
const u32 = (b: Uint8Array, at: number): number => (u24(b, at) | (b[at + 3]! << 24)) >>> 0;
const hex = (b: Uint8Array): string =>
  Array.from(b, (v) => v.toString(16).padStart(2, '0')).join(' ');

const pecOffset = (pes: Uint8Array): number => u32(pes, 8);
/** The PEC color index list: [count - 1, index...]. */
function pecColorList(pes: Uint8Array, pec = pecOffset(pes)): number[] {
  const n = pes[pec + 48]! + 1;
  return Array.from(pes.slice(pec + 48, pec + 49 + n));
}
/** Offset of the PES v6 numberOfColors field (header layout of PesWriter.write_pes_header_v6). */
function pesThreadCountAt(pes: Uint8Array): number {
  let at = 8 + 4 + 2 + 2;
  for (let s = 0; s < 5; s++) at += 1 + pes[at]!; // name, category, author, keywords, comments
  return at + 36 + 1 + 24 + 6;
}
/** The PEC stitch block (after its 11 byte header) and the thumbnails that follow it. */
function pecParts(
  pes: Uint8Array,
  pec = pecOffset(pes),
): { stitches: Uint8Array; graphics: Uint8Array } {
  const blockStart = pec + 512;
  const blockLen = u24(pes, blockStart + 2);
  const colors = pes[pec + 48] === 0xff ? 0 : pes[pec + 48]! + 1;
  const graphicsStart = blockStart + blockLen;
  return {
    stitches: pes.slice(blockStart + 16, blockStart + blockLen),
    graphics: pes.slice(graphicsStart, graphicsStart + 228 * (Math.max(colors, 1) + 1)),
  };
}

/** The CSewSeg section: each segment's flag, color code and point count, then the color log. */
function sewSegments(pes: Uint8Array): {
  segments: { flag: number; color: number; count: number }[];
  colorLog: [number, number][];
} {
  let at = text(pes, 0, pes.length).indexOf('CSewSeg') + 7;
  const segments: { flag: number; color: number; count: number }[] = [];
  for (;;) {
    const seg = { flag: u16(pes, at), color: u16(pes, at + 2), count: u16(pes, at + 4) };
    segments.push(seg);
    at += 6 + 4 * seg.count;
    if (u16(pes, at) !== 0x8003) break;
    at += 2;
  }
  const n = u16(pes, at);
  const colorLog: [number, number][] = [];
  for (let i = 0; i < n; i++) colorLog.push([u16(pes, at + 2 + 4 * i), u16(pes, at + 4 + 4 * i)]);
  return { segments, colorLog };
}

describe('PES v6', () => {
  it('round-trips two-color-trim', () => {
    const f = buildFixture('two-color-trim');
    const back = readPES(writePES(f));
    expect(positions(back)).toEqual(positions(f));
    const a = countCommands(f);
    const b = countCommands(back);
    // PEC has no trim command: a trim is written as the trim flag on the next jump, so the trim
    // before the color comes back after it (and the final trim before END, which has no jump, is
    // dropped). The counts still match for this fixture.
    expect([b.stitch, b.color, b.trim]).toEqual([a.stitch, a.color, a.trim]);
    expect(back.records.at(-1)!.cmd).toBe('end');
    expect(back.threads.map((t) => t.rgb)).toEqual(f.threads.map((t) => t.rgb));
  });

  it('starts with #PES0060 and points at the PEC block', () => {
    const bytes = writePES(buildFixture('square'));
    expect(text(bytes, 0, 8)).toBe('#PES0060');
    expect(text(bytes, pecOffset(bytes), pecOffset(bytes) + 3)).toBe('LA:');
  });

  it('writes the PEC label as "LA:" + sanitizeLabel(name, 16)', () => {
    for (const name of ['My design', 'é'.repeat(30), undefined]) {
      const plan = { ...buildFixture('square'), ...(name === undefined ? {} : { name }) };
      const bytes = writePES(plan);
      const pec = pecOffset(bytes);
      expect(text(bytes, pec, pec + 20)).toBe(
        'LA:' + sanitizeLabel(name, 16).padEnd(16, ' ') + '\r',
      );
    }
    expect(readPES(writePES({ ...buildFixture('square'), name: 'Towel' })).name).toBe('Towel');
  });

  it('reads an unnamed design back with no name, not the Untitled label (#3)', () => {
    const unnamed = buildFixture('square');
    expect(unnamed.name).toBeUndefined();
    expect(readPES(writePES(unnamed))).not.toHaveProperty('name');
    expect(readPEC(writePEC(unnamed))).not.toHaveProperty('name');
    expect(readPEC(writePEC({ ...unnamed, name: 'Towel' })).name).toBe('Towel');
  });

  it('keeps same-color-twice as 2 blocks with 2 PES threads and 2 PEC colors', () => {
    const f = buildFixture('same-color-twice');
    const bytes = writePES(f);
    expect(u16(bytes, pesThreadCountAt(bytes))).toBe(2);
    const list = pecColorList(bytes);
    expect(list[0]).toBe(1);
    expect(list).toHaveLength(3);
    const back = readPES(bytes);
    expect(blockCount(back)).toBe(2);
    expect(back.threads).toHaveLength(2);
  });

  it('writes many-colors as 20 blocks with valid, distinct PEC indices', () => {
    const f = buildFixture('many-colors');
    const bytes = writePES(f);
    const list = pecColorList(bytes);
    expect(list[0]).toBe(19);
    const indices = list.slice(1);
    expect(indices).toHaveLength(20);
    for (const i of indices) expect(i >= 1 && i <= 64).toBe(true);
    expect(new Set(indices).size).toBe(20);
    const back = readPES(bytes);
    expect(blockCount(back)).toBe(20);
    expect(back.threads.map((t) => t.rgb)).toEqual(f.threads.map((t) => t.rgb));
    expect(positions(back)).toEqual(positions(f));
  });

  it('writes header and thread text through sanitizeAscii (transliterated and trimmed)', () => {
    const plan: StitchPlan = {
      ...buildFixture('square'),
      name: '  Søren’s towel 💖 ',
      threads: [{ rgb: [200, 30, 40], name: ' Rød ', brand: 'Madeira ', catalog: ' 1147' }],
    };
    const back = readPES(writePES(plan));
    expect(back.name).toBe("Soren's towel");
    expect(back.threads[0]).toMatchObject({ name: 'Rod', brand: 'Madeira', catalog: '1147' });
  });

  it('reads thread RGBs and names back from the PES section', () => {
    const f = buildFixture('legacy-sample');
    const back = readPES(writePES(f));
    expect(back.threads.map((t) => t.rgb)).toEqual(f.threads.map((t) => t.rgb));
    expect(back.threads.map((t) => t.name)).toEqual(f.threads.map((t) => t.name));
    expect(positions(back)).toEqual(positions(f));
  });

  it('keeps PEC indices in 1..64 when the palette is exhausted', () => {
    const records: StitchRecord[] = [];
    const threads: StitchPlan['threads'] = [];
    for (let i = 0; i < 70; i++) {
      if (i > 0) records.push({ x: i * 10, y: 0, cmd: 'color' });
      records.push({ x: i * 10, y: 0, cmd: 'stitch' }, { x: i * 10 + 5, y: 0, cmd: 'stitch' });
      threads.push({ rgb: [(i * 37) % 256, (i * 91) % 256, (i * 13) % 256], name: `t${i}` });
    }
    records.push({ x: 695, y: 0, cmd: 'end' });
    const list = pecColorList(writePES({ records, threads }));
    expect(list).toHaveLength(71);
    for (const i of list.slice(1)) expect(i >= 1 && i <= 64).toBe(true);
    expect(new Set(list.slice(1)).size).toBe(64);
  });

  it('writes the PEC stitch encoding byte for byte (PecWriter.pec_encode)', () => {
    const plan: StitchPlan = {
      records: [
        { x: 1, y: 2, cmd: 'stitch' },
        { x: 100, y: 2, cmd: 'stitch' },
        { x: 99, y: 1, cmd: 'stitch' },
        { x: 99, y: 1, cmd: 'trim' },
        { x: 99, y: 1, cmd: 'color' },
        { x: 120, y: 1, cmd: 'stitch' },
        { x: 120, y: 1, cmd: 'end' },
      ],
      threads: [
        { rgb: [0, 0, 0], name: 'a' },
        { rgb: [255, 255, 255], name: 'b' },
      ],
    };
    // First move is a jump (90 01 90 02); short stitches are 7-bit, long ones 80 xx; the color
    // change is fe b0 02; the jump after it carries the trim flag (a0 15 a0 00); end is ff.
    expect(hex(pecParts(writePES(plan)).stitches)).toBe(
      '90 01 90 02 00 00 80 63 00 7f 7f fe b0 02 a0 15 a0 00 00 00 ff',
    );
  });

  it('alternates the color change byte 02 / 01', () => {
    const f = buildFixture('many-colors');
    const s = hex(pecParts(writePES(f)).stitches);
    const changes = [...s.matchAll(/fe b0 (0[12])/g)].map((m) => m[1]);
    expect(changes).toHaveLength(19);
    expect(changes.slice(0, 4)).toEqual(['02', '01', '02', '01']);
  });

  it('writes one overview and one per-color 48x38 thumbnail', () => {
    const f = buildFixture('two-color-trim');
    const { graphics } = pecParts(writePES(f));
    expect(graphics).toHaveLength(228 * 3);
    const bits = (g: Uint8Array): number =>
      Array.from(g).reduce((n, v) => n + v.toString(2).replace(/0/g, '').length, 0);
    const blank = bits(pecParts(writePES(buildFixture('empty'))).graphics.slice(0, 228));
    for (let i = 0; i < 3; i++) {
      expect(bits(graphics.slice(i * 228, (i + 1) * 228))).toBeGreaterThan(blank);
    }
  });

  it('turns stops into a color change with a duplicated thread', () => {
    const plan: StitchPlan = {
      records: [
        { x: 0, y: 0, cmd: 'stitch' },
        { x: 10, y: 0, cmd: 'stitch' },
        { x: 10, y: 0, cmd: 'stop' },
        { x: 20, y: 0, cmd: 'stitch' },
        { x: 20, y: 0, cmd: 'end' },
      ],
      threads: [{ rgb: [10, 20, 30], name: 'a' }],
    };
    const back = readPES(writePES(plan));
    expect(countCommands(back).color).toBe(1);
    expect(back.threads.map((t) => t.rgb)).toEqual([
      [10, 20, 30],
      [10, 20, 30],
    ]);
  });

  it('keeps long jumps within 2047 units and the end position', () => {
    const plan: StitchPlan = {
      records: [
        { x: -3000, y: 0, cmd: 'stitch' },
        { x: 3000, y: 100, cmd: 'jump' },
        { x: 3000, y: 100, cmd: 'stitch' },
        { x: 3000, y: 100, cmd: 'end' },
      ],
      threads: [{ rgb: [0, 0, 0], name: 'a' }],
    };
    const back = readPES(writePES(plan));
    let x = 0;
    let y = 0;
    for (const r of back.records) {
      expect(Math.abs(r.x - x)).toBeLessThanOrEqual(2047);
      expect(Math.abs(r.y - y)).toBeLessThanOrEqual(2047);
      x = r.x;
      y = r.y;
    }
    expect(positions(back)).toEqual(positions(plan));
  });

  it('writes same-color-twice as 2 colors in the PES section (no merging)', () => {
    const { segments, colorLog } = sewSegments(writePES(buildFixture('same-color-twice')));
    const stitchColors = segments.filter((g) => g.flag === 0).map((g) => g.color);
    expect(stitchColors).toEqual([0, 1]);
    expect(colorLog).toHaveLength(2);
    expect(colorLog.map(([, c]) => c)).toEqual([0, 1]);
  });

  it('never writes a negative color code for a plan without stitches', () => {
    const plan: StitchPlan = {
      records: [
        { x: 0, y: 0, cmd: 'jump' },
        { x: 100, y: 50, cmd: 'jump' },
        { x: 100, y: 50, cmd: 'end' },
      ],
      threads: [],
    };
    const bytes = writePES(plan);
    const { segments, colorLog } = sewSegments(bytes);
    expect(segments.length).toBeGreaterThan(0);
    for (const g of segments) expect(g.color).toBe(0);
    for (const [, c] of colorLog) expect(c).toBe(0);
    const back = readPES(bytes);
    expect(countCommands(back).stitch).toBe(0);
    expect(back.records.at(-1)!.cmd).toBe('end');
  });

  it('handles the empty plan', () => {
    const bytes = writePES(buildFixture('empty'));
    const back = readPES(bytes);
    expect(back.records.map((r) => r.cmd)).toEqual(['end']);
    expect(back.threads).toEqual([]);
  });

  it('rejects files that are not PES', () => {
    expect(() => readPES(new Uint8Array(4))).toThrow();
    expect(() => readPES(new TextEncoder().encode('#XYZ0060' + ' '.repeat(600)))).toThrow(/PES/);
  });

  it('writes and reads a standalone PEC file with palette colors', () => {
    const f = buildFixture('two-color-trim');
    const bytes = writePEC(f);
    expect(text(bytes, 0, 8)).toBe('#PEC0001');
    const back = readPEC(bytes);
    expect(positions(back)).toEqual(positions(f));
    // PEC alone only stores palette indices: the nearest Brother colors come back.
    expect(back.threads.map((t) => t.name)).toEqual(['Red', 'Electric Blue']);
    expect(back.threads.every((t) => t.brand === 'Brother')).toBe(true);
  });
});

describeOracle('PES vs pyembroidery', () => {
  const names = ['two-color-trim', 'many-colors', 'legacy-sample', 'long-jump'] as const;

  it('pyembroidery reads a jump-only PES', () => {
    const plan: StitchPlan = {
      records: [
        { x: 0, y: 0, cmd: 'jump' },
        { x: 100, y: 50, cmd: 'jump' },
        { x: 100, y: 50, cmd: 'end' },
      ],
      threads: [],
    };
    const bytes = writePES(plan);
    const o = oracleRead(bytes, 'pes');
    expect(o.records).toEqual(readPES(bytes).records.map((r) => [r.x, r.y, r.cmd]));
    expect(o.counts.stitch).toBe(0);
  });

  it('pyembroidery reads our PES with the same records', () => {
    for (const name of names) {
      const f = buildFixture(name);
      const bytes = writePES(f);
      const o = oracleRead(bytes, 'pes');
      const ours = readPES(bytes);
      expect(o.records, name).toEqual(ours.records.map((r) => [r.x, r.y, r.cmd]));
      const c = countCommands(f);
      expect([o.counts.stitch, o.counts.color], name).toEqual([c.stitch, c.color]);
      expect(o.threads, name).toEqual(
        f.threads.map((t) => '#' + t.rgb.map((v) => v.toString(16).padStart(2, '0')).join('')),
      );
    }
  });

  it('readPES reads pyembroidery v6 PES', () => {
    for (const name of names) {
      const f = buildFixture(name);
      const theirs = oracleWrite(f, 'pes');
      expect(text(theirs, 0, 8)).toBe('#PES0060');
      const back = readPES(theirs);
      const o = oracleRead(theirs, 'pes');
      expect(
        back.records.map((r) => [r.x, r.y, r.cmd]),
        name,
      ).toEqual(o.records);
      expect(positions(back), name).toEqual(positions(f));
      expect(
        back.threads.map((t) => t.rgb),
        name,
      ).toEqual(f.threads.map((t) => t.rgb));
    }
  });

  it('writes byte-identical files to pyembroidery v6 for the fixtures', () => {
    // Two fixtures differ on purpose. edge-commands: its leading color leaves block 0 empty, and
    // the encoder drops that block's thread (giving red, blue) where pyembroidery shifts the
    // threads (giving placeholder, red). same-color-twice: pyembroidery gives both identical
    // threads the color code 1 (nearest match, later index wins), merging them in the PES section;
    // this port uses each block's own thread index. Their stitches still match (see above).
    // jump-only: pyembroidery's PEC writer raises on it (see the round-trip matrix, N7).
    const differ = new Set(['edge-commands', 'same-color-twice', 'jump-only']);
    for (const name of FIXTURE_NAMES.filter((n) => !differ.has(n))) {
      const f = buildFixture(name);
      const ours = writePES(f);
      const theirs = oracleWrite(f, 'pes');
      let diff = -1;
      for (let i = 0; i < Math.max(ours.length, theirs.length) && diff < 0; i++) {
        if (ours[i] !== theirs[i]) diff = i;
      }
      expect({ name, length: ours.length, firstDiff: diff }).toEqual({
        name,
        length: theirs.length,
        firstDiff: -1,
      });
    }
  });

  it('writes the same PEC thumbnails, stitches and color list as pyembroidery', () => {
    for (const name of ['two-color-trim', 'legacy-sample', 'many-colors'] as const) {
      const f = buildFixture(name);
      const ours = writePES(f);
      const theirs = oracleWrite(f, 'pes');
      const a = pecParts(ours);
      const b = pecParts(theirs);
      expect(hex(a.graphics), name).toBe(hex(b.graphics));
      expect(hex(a.stitches), name).toBe(hex(b.stitches));
      expect(pecColorList(ours), name).toEqual(pecColorList(theirs));
    }
  });
});

/** A small deterministic generator (32-bit LCG, exact in doubles). */
function lcg(seed: number): (n: number) => number {
  let s = seed >>> 0;
  return (n) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s >>> 8) % n;
  };
}

describeOracle('PEC palette order vs CPython', () => {
  it('pythonSetOrder matches set(list) iteration order, with hash collisions', () => {
    const rnd = lcg(12345);
    const cases: [number, number][][] = [];
    for (let c = 0; c < 300; c++) {
      const pool = Array.from({ length: 1 + rnd(200) }, () => rnd(1 << 24));
      cases.push(
        Array.from({ length: 1 + rnd(120) }, () => [
          rnd(4) === 0 ? rnd(64) * 0x010101 : pool[rnd(pool.length)]!,
          rnd(3), // same hash, different identity: like two thread names of one color
        ]),
      );
    }
    const code = [
      'import json, sys',
      'class H:',
      '    def __init__(s, v): s.v = v',
      '    def __hash__(s): return s.v[0]',
      '    def __eq__(s, o): return s.v == o.v',
      'print(json.dumps([[h.v for h in set([H(v) for v in c])] for c in json.load(sys.stdin)]))',
    ].join('\n');
    const py = oraclePython();
    const out = JSON.parse(
      execFileSync(py, ['-I', '-c', code], { input: JSON.stringify(cases), encoding: 'utf8' }),
    ) as [number, number][][];
    cases.forEach((c, i) => {
      const items = c.map(([hash, k]) => ({ hash, key: String(k), v: [hash, k] }));
      expect(
        pythonSetOrder(items).map((e) => e.v),
        `case ${i}`,
      ).toEqual(out[i]);
    });
  });

  it('matches the pyembroidery PEC color list for random palettes', () => {
    const rnd = lcg(7);
    for (const blocks of [3, 9, 30, 70, 100]) {
      const records: StitchRecord[] = [];
      const threads: StitchPlan['threads'] = [];
      for (let i = 0; i < blocks; i++) {
        if (i > 0) records.push({ x: i * 10, y: 0, cmd: 'color' });
        records.push({ x: i * 10, y: 0, cmd: 'stitch' }, { x: i * 10 + 5, y: 5, cmd: 'stitch' });
        // A small color pool makes repeats: same color with the same or a different name.
        const c = rnd(blocks);
        threads.push({
          rgb: [(c * 41) % 256, (c * 157) % 256, (c * 89) % 256],
          name: `t${rnd(2)}`,
        });
      }
      records.push({ x: blocks * 10, y: 5, cmd: 'end' });
      const plan = { records, threads };
      expect(pecColorList(writePES(plan)), `${blocks} blocks`).toEqual(
        pecColorList(oracleWrite(plan, 'pes')),
      );
    }
  });
});
