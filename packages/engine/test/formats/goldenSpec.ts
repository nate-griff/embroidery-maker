// Shared by golden.test.ts and scripts/update-goldens.ts so both agree on what is pinned.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FormatId } from '../../src/index';
import type { FixtureName } from './fixtures';

export const GOLDEN_FIXTURES: FixtureName[] = ['square', 'two-color-trim', 'legacy-sample'];
export const GOLDEN_FORMATS: FormatId[] = ['exp', 'pes', 'jef', 'vp3', 'xxx', 'dst'];
export const GOLDEN_DIR = join(dirname(fileURLToPath(import.meta.url)), 'golden');

export const goldenFile = (fixture: FixtureName, ext: string): string =>
  join(GOLDEN_DIR, `${fixture}.${ext}`);

/**
 * Byte ranges [start, end) excluded from the comparison because they may hold a time stamp.
 * The goldens still contain the real bytes; these are only skipped when comparing.
 *
 * JEF: the header date, 14 ASCII digits "YYYYMMDDHHMMSS" at offset 8 (`writeJEF` stores a fixed
 * 20000101000000 by default, so it is deterministic today; masking keeps the goldens valid if
 * the default ever becomes the current time).
 *
 * No other writer stores a time stamp: EXP, DST, PES, VP3 and XXX have none in their output.
 */
export const GOLDEN_MASKS: Partial<Record<FormatId, [number, number][]>> = {
  jef: [[8, 22]],
};
