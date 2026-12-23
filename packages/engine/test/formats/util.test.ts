import { describe, expect, it } from 'vitest';
import { ByteReader, ByteWriter } from '../../src/formats/bytes';
import {
  paddedThreads,
  placeholderThreads,
  signed16,
  toInt,
  withoutImplicitEndTrim,
} from '../../src/formats/util';
import { blockCount, readEmbroidery, writeEmbroidery } from '../../src/index';
import type { StitchPlan, StitchRecord } from '../../src/index';

describe('bytes big-endian helpers', () => {
  it('writes and reads u16be, u24be, u32be and i32be', () => {
    const w = new ByteWriter();
    w.u16be(0xabcd).u24be(0x123456).u32be(0xdeadbeef).i32be(-2).i32be(0x7fffffff);
    const b = w.bytes();
    expect([...b]).toEqual([
      0xab, 0xcd, 0x12, 0x34, 0x56, 0xde, 0xad, 0xbe, 0xef, 0xff, 0xff, 0xff, 0xfe, 0x7f, 0xff,
      0xff, 0xff,
    ]);
    const r = new ByteReader(b);
    expect(r.u16be()).toBe(0xabcd);
    expect(r.u24be()).toBe(0x123456);
    expect(r.u32be()).toBe(0xdeadbeef);
    expect(r.i32be()).toBe(-2);
    expect(r.i32be()).toBe(0x7fffffff);
    expect(r.remaining).toBe(0);
  });

  it('patches a big-endian u32 in place and rejects out-of-range patches', () => {
    const w = new ByteWriter().u32be(0).u8(9);
    w.patchU32be(0, 0x01020304);
    expect([...w.bytes()]).toEqual([1, 2, 3, 4, 9]);
    expect(() => w.patchU32be(2, 0)).toThrow(RangeError);
  });

  it('reads u24le', () => {
    expect(new ByteReader(Uint8Array.of(0x56, 0x34, 0x12)).u24le()).toBe(0x123456);
  });
});

describe('ByteReader.utf8', () => {
  const dec = (...b: number[]): string => new ByteReader(Uint8Array.from(b)).utf8(b.length);

  it('decodes 1 to 4 byte sequences', () => {
    expect(dec(0x41)).toBe('A');
    expect(dec(0xc3, 0xa9)).toBe('é');
    expect(dec(0xe2, 0x82, 0xac)).toBe('€');
    expect(dec(0xf0, 0x9f, 0x92, 0x96)).toBe('💖');
    expect(dec(...new TextEncoder().encode("José's towel 💖"))).toBe("José's towel 💖");
  });

  it('turns malformed input into U+FFFD, one per bad byte', () => {
    expect(dec(0x80)).toBe('�'); // lone continuation byte
    expect(dec(0xc3)).toBe('�'); // truncated sequence
    expect(dec(0xc0, 0x41)).toBe('�A'); // C0 is never valid
    expect(dec(0xff, 0x41)).toBe('�A'); // F5..FF are never lead bytes
    expect(dec(0xf8, 0x88, 0x80, 0x80)).toBe('����');
    expect(dec(0xed, 0xa0, 0x80)).toBe('���'); // a UTF-16 surrogate
    expect(dec(0xe0, 0x80, 0x80)).toBe('���'); // overlong
  });
});

describe('util helpers', () => {
  it('toInt truncates toward zero like Python int()', () => {
    expect([toInt(2.7), toInt(-2.7), toInt(-0.5) + 0]).toEqual([2, -2, 0]);
  });

  it('signed16 reads a 16-bit value as signed', () => {
    expect([signed16(0x7fff), signed16(0x8000), signed16(0xffff), signed16(5)]).toEqual([
      32767, -32768, -1, 5,
    ]);
  });

  it('paddedThreads pads with gray placeholders up to the block count', () => {
    const records: StitchRecord[] = [
      { x: 0, y: 0, cmd: 'stitch' },
      { x: 0, y: 0, cmd: 'color' },
      { x: 1, y: 0, cmd: 'stitch' },
      { x: 1, y: 0, cmd: 'end' },
    ];
    const t = { rgb: [1, 2, 3] as [number, number, number], name: 'a' };
    expect(paddedThreads(records, [t])).toEqual([t, { rgb: [128, 128, 128], name: 'Color 2' }]);
    expect(paddedThreads([{ x: 0, y: 0, cmd: 'end' }], [])).toEqual([]);
    // Never truncates.
    expect(paddedThreads(records, [t, t, t])).toHaveLength(3);
  });

  it('placeholderThreads follows blockCount, which counts a trailing color as a block (#1)', () => {
    // A file that ends in a color change (another program's EXP or DST) reads back with a thread
    // for the empty last block, as blockCount counts it. Our writers never store one: the encoder
    // drops a trailing color, so a write and read gives one thread per sewn block.
    const records: StitchRecord[] = [
      { x: 0, y: 0, cmd: 'stitch' },
      { x: 10, y: 0, cmd: 'stitch' },
      { x: 10, y: 0, cmd: 'color' },
      { x: 10, y: 0, cmd: 'end' },
    ];
    expect(placeholderThreads(records)).toHaveLength(blockCount({ records, threads: [] }));
    expect(placeholderThreads(records)).toHaveLength(2);
    const plan: StitchPlan = { records, threads: [{ rgb: [1, 2, 3], name: 'a' }] };
    for (const fmt of ['exp', 'dst'] as const) {
      const back = readEmbroidery(`a.${fmt}`, writeEmbroidery(fmt, plan));
      expect(back.threads, fmt).toHaveLength(1);
      expect(
        back.records.some((r) => r.cmd === 'color'),
        fmt,
      ).toBe(false);
    }
  });

  it('withoutImplicitEndTrim drops only the automatic final trim, or every one when asked', () => {
    const s = (x: number): StitchRecord => ({ x, y: 0, cmd: 'stitch' });
    const tr: StitchRecord = { x: 1, y: 0, cmd: 'trim' };
    const end: StitchRecord = { x: 1, y: 0, cmd: 'end' };
    const encoded = [s(0), s(1), tr, end];
    const implicit: StitchPlan = { records: [s(0), s(1), end], threads: [] };
    const explicit: StitchPlan = { records: [s(0), s(1), tr, end], threads: [] };
    expect(withoutImplicitEndTrim(implicit, encoded)).toEqual([s(0), s(1), end]);
    expect(withoutImplicitEndTrim(explicit, encoded)).toEqual(encoded);
    expect(withoutImplicitEndTrim(explicit, encoded, { dropExplicit: true })).toEqual([
      s(0),
      s(1),
      end,
    ]);
  });
});
