import { describe, expect, it } from 'vitest';
import { decodeLabels, encodeLabels, rleLength } from '../../src/design/rle';
import { BITMAP_PIXELS, legacyRle } from './legacyFixture';

describe('bitmap label runs', () => {
  it('encodes exactly as legacy rle', () => {
    expect(encodeLabels(BITMAP_PIXELS)).toEqual(legacyRle(BITMAP_PIXELS));
    expect(encodeLabels(new Int16Array([-1, -1, 3]))).toEqual([-1, 2, 3, 1]);
    expect(encodeLabels([])).toEqual([]);
  });

  it('round-trips', () => {
    const runs = encodeLabels(BITMAP_PIXELS);
    expect([...decodeLabels(runs, BITMAP_PIXELS.length)]).toEqual(BITMAP_PIXELS);
    expect(rleLength(runs)).toBe(BITMAP_PIXELS.length);
  });

  it('leaves a short list empty at the end and cuts a long one', () => {
    expect([...decodeLabels([2, 2], 4)]).toEqual([2, 2, -1, -1]);
    expect([...decodeLabels([2, 3, 5, 9], 4)]).toEqual([2, 2, 2, 5]);
  });

  it('finds malformed runs', () => {
    expect(rleLength([1])).toBe(-1);
    expect(rleLength([1, 0])).toBe(-1);
    expect(rleLength([1.5, 2])).toBe(-1);
    expect(rleLength([-2, 2])).toBe(-1);
    expect(rleLength(['a', 2])).toBe(-1);
    expect(rleLength('nope')).toBe(-1);
    expect(rleLength([])).toBe(0);
  });
});
