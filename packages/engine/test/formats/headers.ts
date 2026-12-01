// Header extents of the formats that store them (Review Focus 2), checked against the extents of
// the records actually in the file. EXP has no header; PES/VP3 header geometry is covered by their
// byte-for-byte comparisons with pyembroidery.
import { expect } from 'vitest';
import type { FormatId } from '../../src/index';

export type Box = [number, number, number, number]; // minX, minY, maxX, maxY

/** The encoder rounds coordinates, so a fractional stitch may sit half a unit outside the header. */
const HALF = 0.5;

export const HEADER_FORMATS: readonly FormatId[] = ['dst', 'jef', 'xxx'];

const le16 = (b: Uint8Array, at: number): number => ((b[at]! | (b[at + 1]! << 8)) << 16) >> 16;
const le32 = (b: Uint8Array, at: number): number =>
  b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24);

function dstField(b: Uint8Array, key: string): number {
  const header = String.fromCharCode(...b.subarray(0, 512));
  const m = new RegExp(`${key.replace('+', '\\+')}:\\s*([+-]?)\\s*(\\d+)`).exec(header);
  if (!m) throw new Error(`DST header has no ${key}`);
  return (m[1] === '-' ? -1 : 1) * Number(m[2]);
}

/**
 * Checks the header extents of a DST, JEF or XXX file against `records` (the box over every record
 * read back from the file) within `tol` units, and that they cover `stitches` (the design's own
 * stitch box, within half a unit of rounding). DST stores |max| and |min| per axis (DstWriter uses abs()), JEF only the half width
 * and height, XXX the width, height, -minX and maxY.
 */
export function expectHeaderExtents(
  fmt: FormatId,
  bytes: Uint8Array,
  records: Box | null,
  stitches: Box | null,
  tol: number,
): void {
  if (!records) return;
  const [minX, minY, maxX, maxY] = records;
  const near = (actual: number, expected: number, what: string): void => {
    expect(
      Math.abs(actual - expected),
      `${fmt} header ${what}: ${actual} vs ${expected}`,
    ).toBeLessThanOrEqual(tol);
  };
  if (fmt === 'dst') {
    near(dstField(bytes, '+X'), Math.abs(maxX), '+X');
    near(dstField(bytes, '-X'), Math.abs(minX), '-X');
    near(dstField(bytes, '+Y'), Math.abs(maxY), '+Y');
    near(dstField(bytes, '-Y'), Math.abs(minY), '-Y');
  } else if (fmt === 'jef') {
    const halfW = le32(bytes, 36);
    const halfH = le32(bytes, 40);
    expect([le32(bytes, 44), le32(bytes, 48)]).toEqual([halfW, halfH]);
    near(2 * halfW, maxX - minX, 'width');
    near(2 * halfH, maxY - minY, 'height');
    if (stitches) {
      // halfW is rounded half to even (1 unit) and the coordinates themselves (2 * HALF).
      expect(2 * halfW + 1 + 2 * HALF).toBeGreaterThanOrEqual(stitches[2] - stitches[0]);
      expect(2 * halfH + 1 + 2 * HALF).toBeGreaterThanOrEqual(stitches[3] - stitches[1]);
    }
    return;
  } else if (fmt === 'xxx') {
    const width = le16(bytes, 0x2d);
    const height = le16(bytes, 0x2f);
    const hMinX = -le16(bytes, 0x35);
    const hMaxY = le16(bytes, 0x37);
    near(width, maxX - minX, 'width');
    near(height, maxY - minY, 'height');
    near(hMinX, minX, 'minX');
    near(hMaxY, maxY, 'maxY');
    if (stitches) {
      expect(hMinX).toBeLessThanOrEqual(stitches[0] + HALF);
      expect(hMaxY).toBeGreaterThanOrEqual(stitches[3] - HALF);
      expect(hMinX + width).toBeGreaterThanOrEqual(stitches[2] - HALF);
      expect(hMaxY - height).toBeLessThanOrEqual(stitches[1] + HALF);
    }
    return;
  }
  // DST: the record box itself must cover the stitches.
  if (stitches) {
    expect(minX).toBeLessThanOrEqual(stitches[0] + HALF);
    expect(minY).toBeLessThanOrEqual(stitches[1] + HALF);
    expect(maxX).toBeGreaterThanOrEqual(stitches[2] - HALF);
    expect(maxY).toBeGreaterThanOrEqual(stitches[3] - HALF);
  }
}
