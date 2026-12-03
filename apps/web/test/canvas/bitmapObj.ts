import { encodeLabels } from '@em/engine';
import type { BitmapObject } from '../../src/doc/model';

/** A picture from its pixel labels, row by row (-1 empty); the labels are stored run-length encoded. */
export function bitmapObj(
  w: number,
  h: number,
  pixels: number[],
  over: Partial<BitmapObject> = {},
): BitmapObject {
  return {
    id: 1,
    type: 'bitmap',
    x: 0,
    y: 0,
    rot: 0,
    w,
    h,
    mmW: 10,
    palette: [
      [200, 30, 40],
      [10, 20, 30],
    ],
    labels: encodeLabels(Int16Array.from(pixels)),
    ...over,
  };
}
