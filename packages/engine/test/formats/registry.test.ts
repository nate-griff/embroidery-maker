import { describe, expect, it } from 'vitest';
import {
  FORMATS,
  UnsupportedFormatError,
  readEmbroidery,
  writeEmbroidery,
  type FormatId,
} from '../../src/formats/index';
import { blockCount, countCommands } from '../../src/index';
import { buildFixture } from './fixtures';

const LABELS: Record<FormatId, string> = {
  exp: 'Bernina (.EXP)',
  pes: 'Brother / Baby Lock (.PES)',
  jef: 'Janome / Elna (.JEF)',
  vp3: 'Husqvarna Viking / Pfaff (.VP3)',
  xxx: 'Singer (.XXX)',
  dst: 'Most machines (.DST)',
};
const IDS = Object.keys(LABELS) as FormatId[];

describe('format registry', () => {
  it('has all six ids with the expected labels, extensions and storesColors', () => {
    expect(Object.keys(FORMATS).sort()).toEqual([...IDS].sort());
    for (const id of IDS) {
      expect(FORMATS[id].label).toBe(LABELS[id]);
      expect(FORMATS[id].ext).toBe(id);
      expect(FORMATS[id].storesColors).toBe(id !== 'exp' && id !== 'dst');
    }
  });

  it('reads by extension case-insensitively, using the last extension', () => {
    const f = buildFixture('two-color-trim');
    const bytes = writeEmbroidery('pes', f);
    expect(blockCount(readEmbroidery('A.PES', bytes))).toBe(blockCount(f));
    expect(blockCount(readEmbroidery('my.design.PES', bytes))).toBe(blockCount(f));
  });

  it('throws UnsupportedFormatError naming the extension', () => {
    const bytes = new Uint8Array(4);
    expect(() => readEmbroidery('a.foo', bytes)).toThrow(UnsupportedFormatError);
    expect(() => readEmbroidery('a.foo', bytes)).toThrow(/foo/);
    expect(new UnsupportedFormatError('x').name).toBe('UnsupportedFormatError');
  });

  it('throws UnsupportedFormatError for a name with no extension', () => {
    expect(() => readEmbroidery('noext', new Uint8Array(4))).toThrow(UnsupportedFormatError);
    expect(() => readEmbroidery('trailing.', new Uint8Array(4))).toThrow(UnsupportedFormatError);
  });

  it.each(IDS)('round-trips two-color-trim through %s', (id) => {
    const f = buildFixture('two-color-trim');
    const back = readEmbroidery(`file.${id.toUpperCase()}`, writeEmbroidery(id, f));
    expect(countCommands(back).stitch).toBe(countCommands(f).stitch);
    expect(blockCount(back)).toBe(blockCount(f));
  });
});
