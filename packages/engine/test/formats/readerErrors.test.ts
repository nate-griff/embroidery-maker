import { describe, expect, it } from 'vitest';
import { readPEC, writePEC } from '../../src/formats/pec';
import {
  CorruptFileError,
  FORMATS,
  InvalidPlanError,
  TooManyColorsError,
  UnsupportedFormatError,
  readEmbroidery,
  writeEmbroidery,
  type FormatId,
  type StitchPlan,
} from '../../src/index';
import { readEXP, readPES, readVP3 } from '../../src/formats/index';
import { buildFixture } from './fixtures';

const IDS = Object.keys(FORMATS) as FormatId[];

describe('readEmbroidery error contract', () => {
  it('wraps any reader failure in CorruptFileError and keeps the cause', () => {
    // EXP has no header, magic or structure, so like pyembroidery it reads any bytes.
    for (const fmt of IDS.filter((f) => f !== 'exp')) {
      const good = writeEmbroidery(fmt, buildFixture('two-color-trim'));
      // Garbage of an odd length: every format either rejects its magic, its length or runs off
      // the end of the buffer.
      const bad = Uint8Array.from({ length: 11 }, (_, i) => (i * 37) & 0xff);
      let err: unknown;
      try {
        readEmbroidery(`x.${FORMATS[fmt].ext}`, bad);
      } catch (e) {
        err = e;
      }
      expect(err, fmt).toBeInstanceOf(CorruptFileError);
      expect((err as Error).message, fmt).toMatch(new RegExp(FORMATS[fmt].ext, 'i'));
      // A good file still reads.
      expect(() => readEmbroidery(`x.${FORMATS[fmt].ext}`, good)).not.toThrow();
    }
  });

  it('keeps the original error as `cause` when it wraps one', () => {
    let err: unknown;
    try {
      readEmbroidery('a.dst', new Uint8Array(10));
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(CorruptFileError);
    expect((err as Error).cause).toBeInstanceOf(Error);
    expect(((err as Error).cause as Error).message).toMatch(/header/);
  });

  it('does not wrap an unsupported extension', () => {
    expect(() => readEmbroidery('a.foo', new Uint8Array(4))).toThrow(UnsupportedFormatError);
  });
});

describe('magic bytes and cheap validity checks', () => {
  it('readEXP ignores one trailing byte, as pyembroidery does (a pad or EOF byte)', () => {
    const good = writeEmbroidery('exp', buildFixture('square'));
    const padded = Uint8Array.from([...good, 0x1a]);
    expect(readEXP(padded)).toEqual(readEXP(good));
    expect(readEXP(Uint8Array.of(0x05)).records).toEqual([{ x: 0, y: 0, cmd: 'end' }]);
    expect(() => readEXP(new Uint8Array(0))).not.toThrow();
  });

  it('readPES rejects a missing #PES/#PEC signature', () => {
    expect(() => readPES(new TextEncoder().encode('#XYZ0060' + ' '.repeat(600)))).toThrow(
      CorruptFileError,
    );
  });

  it('readPES and readPEC reject a PEC block that does not start with LA:', () => {
    const pes = writeEmbroidery('pes', buildFixture('square'));
    const pecAt = new DataView(pes.buffer).getUint32(8, true);
    const broken = pes.slice();
    broken[pecAt] = 0x58; // 'X'
    expect(() => readPES(broken)).toThrow(CorruptFileError);
    const pec = writePEC(buildFixture('square'));
    const brokenPec = pec.slice();
    brokenPec[8] = 0x58;
    expect(() => readPEC(brokenPec)).toThrow(CorruptFileError);
    expect(() => readPEC(new Uint8Array(4))).toThrow(CorruptFileError);
  });

  it('readVP3 rejects a missing %vsm% signature', () => {
    expect(() => readVP3(new Uint8Array(10))).toThrow(CorruptFileError);
  });
});

describe('PES color limit', () => {
  it('throws TooManyColorsError (an InvalidPlanError) above 255 colors', () => {
    const records: StitchPlan['records'] = [];
    const threads: StitchPlan['threads'] = [];
    for (let i = 0; i < 256; i++) {
      if (i > 0) records.push({ x: 0, y: 0, cmd: 'color' });
      records.push({ x: 0, y: 0, cmd: 'stitch' }, { x: 5, y: 0, cmd: 'stitch' });
      threads.push({ rgb: [i & 0xff, 0, 0], name: `t${i}` });
    }
    records.push({ x: 5, y: 0, cmd: 'end' });
    let err: unknown;
    try {
      writeEmbroidery('pes', { records, threads });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(TooManyColorsError);
    expect(err).toBeInstanceOf(InvalidPlanError);
    expect((err as TooManyColorsError).limit).toBe(255);
    expect((err as TooManyColorsError).count).toBe(256);
  });
});
