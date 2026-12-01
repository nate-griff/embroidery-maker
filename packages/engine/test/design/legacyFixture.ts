// A legacy v1 design file, as the legacy app saves it (legacy serialize), built from the legacy sample
// plan (docs/review/2026-11-30/app_plan.json) the way legacy importStitchFile turns an embroidery file
// into a `stitches` object, plus one of each other object type.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SAMPLE = resolve(
  fileURLToPath(import.meta.url),
  '../../../../../docs/review/2026-11-30/app_plan.json',
);

type LegacyRec = { x?: number; y?: number; t: 'stitch' | 'jump' | 'trim' | 'color' };

/** legacy importStitchFile's object for the sample plan (without id, x, y, rot, flip). */
export function legacyStitchesObject(): Record<string, unknown> {
  const recs = JSON.parse(readFileSync(SAMPLE, 'utf8')) as LegacyRec[];
  const pts = recs.filter((q) => q.t === 'stitch') as { x: number; y: number }[];
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const q of pts) {
    x0 = Math.min(x0, q.x);
    x1 = Math.max(x1, q.x);
    y0 = Math.min(y0, q.y);
    y1 = Math.max(y1, q.y);
  }
  const cx = (x0 + x1) / 2,
    cy = (y0 + y1) / 2;
  const code = { stitch: 0, jump: 1, trim: 2, color: 3 };
  const data: number[] = [];
  for (const q of recs)
    data.push(Math.round((q.x ?? cx) - cx), Math.round((q.y ?? cy) - cy), code[q.t]);
  while (data.length && data[data.length - 1] === 3) data.length -= 3;
  return {
    type: 'stitches',
    name: 'app_plan',
    data,
    colors: [
      [40, 90, 200],
      [200, 30, 40],
      [30, 30, 30],
    ],
    baseW: Math.max(1, (x1 - x0) / 10),
    baseH: Math.max(1, (y1 - y0) / 10),
    scale: 1,
  };
}

/** legacy rle. */
export function legacyRle(arr: ArrayLike<number>): number[] {
  const out: number[] = [];
  for (let i = 0; i < arr.length;) {
    let j = i;
    while (j < arr.length && arr[j] === arr[i]) j++;
    out.push(arr[i]!, j - i);
    i = j;
  }
  return out;
}

/** A 6 x 4 picture: a border of label 0, a block of label 1, and empty pixels. */
// prettier-ignore
export const BITMAP_PIXELS = [
  0, 0, 0, 0, 0, 0,
  0, 1, 1, -1, -1, 0,
  0, 1, 1, -1, -1, 0,
  0, 0, 0, 0, 0, 0,
];

export function legacyDesign(): Record<string, unknown> {
  return {
    app: 'embroidery-maker',
    v: 1,
    name: 'Legacy sample',
    hoop: 'oval',
    fabric: 'towel',
    objects: [
      {
        id: 1,
        type: 'text',
        clearUnder: 'box',
        text: 'Ava',
        font: 'fredoka',
        size: 24,
        color: [200, 30, 40],
        arch: 20,
        filled: true,
        outline: true,
        outlineColor: [20, 20, 20],
        outlineW: 1.5,
        shadow: false,
        shadowColor: [20, 20, 20],
        x: 0,
        y: -30,
        rot: 0,
        flip: false,
        stitch: 'satin',
        density: 'dense',
      },
      {
        id: 2,
        type: 'shape',
        kind: 'heart',
        w: 40,
        h: 36,
        color: [240, 150, 180],
        filled: true,
        outline: false,
        outlineColor: [20, 20, 20],
        outlineW: 2,
        x: -20,
        y: 10,
        rot: 15,
        flip: true,
      },
      {
        id: 3,
        type: 'shape',
        kind: 'custom',
        pts: [
          [-0.5, -0.5],
          [0.5, -0.4],
          [0.1, 0.5],
        ],
        smooth: true,
        w: 30,
        h: 20,
        x: 25,
        y: 20,
        rot: 0,
        color: [45, 140, 60],
        filled: true,
        outline: false,
        outlineColor: [20, 20, 20],
        outlineW: 2,
      },
      {
        id: 4,
        type: 'shape',
        kind: 'custom',
        traced: true,
        smooth: false,
        w: 20,
        h: 20,
        x: 0,
        y: 50,
        rot: 0,
        flip: false,
        color: [25, 35, 95],
        filled: true,
        outline: false,
        outlineColor: [20, 20, 20],
        outlineW: 2,
        rings: [
          [
            [-0.5, -0.5],
            [0.5, -0.5],
            [0.5, 0.5],
            [-0.5, 0.5],
          ],
          [
            [-0.2, -0.2],
            [0.2, -0.2],
            [0.2, 0.2],
            [-0.2, 0.2],
          ],
        ],
      },
      {
        id: 5,
        type: 'shape',
        kind: 'band',
        inner: 0.8,
        w: 50,
        h: 50,
        x: 0,
        y: 0,
        rot: 0,
        flip: false,
        color: [120, 65, 165],
        filled: true,
        outline: false,
        outlineColor: [20, 20, 20],
        outlineW: 2,
        stitch: 'satin',
        _tag: 'ring',
      },
      {
        id: 6,
        type: 'bitmap',
        name: 'Picture',
        w: 6,
        h: 4,
        labels: legacyRle(BITMAP_PIXELS),
        palette: [
          [250, 250, 250],
          [20, 20, 20],
        ],
        mmW: 30,
        x: 10,
        y: -60,
        rot: 0,
        flip: false,
      },
      { id: 7, x: 0, y: 0, rot: 0, flip: false, ...legacyStitchesObject() },
    ],
  };
}
