// Byte-for-byte golden files for the writers. Not oracle-gated: runs in plain `npm test`.
// Regenerate with `npm run goldens -w @em/engine -- --yes` after an intended writer change, and
// inspect each result with tools/oracle/read_pattern.py before committing.
//
// Masked offsets (see goldenSpec.ts): JEF bytes 8..21 (header date). Nothing else is masked: no
// other writer emits a time stamp, and the determinism test below proves it by writing at two
// different clock times.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FORMATS, writeEmbroidery } from '../../src/index';
import { buildFixture } from './fixtures';
import { GOLDEN_FIXTURES, GOLDEN_FORMATS, GOLDEN_MASKS, goldenFile } from './goldenSpec';

const masked = (bytes: Uint8Array, ranges: [number, number][] = []): Uint8Array => {
  const copy = Uint8Array.from(bytes);
  for (const [start, end] of ranges) copy.fill(0, start, Math.min(end, copy.length));
  return copy;
};

describe('golden files', () => {
  for (const fmt of GOLDEN_FORMATS) {
    const ext = FORMATS[fmt].ext;
    describe(fmt, () => {
      it.each(GOLDEN_FIXTURES)('%s is byte-identical', (name) => {
        const actual = writeEmbroidery(fmt, buildFixture(name));
        const golden = new Uint8Array(readFileSync(goldenFile(name, ext)));
        expect(actual.length).toBe(golden.length);
        const a = masked(actual, GOLDEN_MASKS[fmt]);
        const g = masked(golden, GOLDEN_MASKS[fmt]);
        const firstDiff = a.findIndex((v, i) => v !== g[i]);
        expect(
          firstDiff,
          `first differing byte offset (masked: ${JSON.stringify(GOLDEN_MASKS[fmt] ?? [])})`,
        ).toBe(-1);
      });
    });
  }
});

describe('writer determinism', () => {
  afterEach(() => vi.useRealTimers());

  it.each(GOLDEN_FORMATS)('%s output does not depend on the clock', (fmt) => {
    const plan = buildFixture('two-color-trim');
    vi.useFakeTimers({ now: new Date('2001-02-03T04:05:06Z') });
    const first = writeEmbroidery(fmt, plan);
    vi.setSystemTime(new Date('2030-11-12T13:14:15Z'));
    const second = writeEmbroidery(fmt, plan);
    expect(Array.from(second)).toEqual(Array.from(first));
  });
});
