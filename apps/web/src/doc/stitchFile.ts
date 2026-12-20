// Ported from legacy/Embroidery-Maker.html importStitchFile, DEFAULT_THREADS (the original MVP, GPL-3.0-or-later)
import {
  CorruptFileError,
  FORMATS,
  readEmbroidery,
  STITCH_CODES,
  UnsupportedFormatError,
  type RGB,
  type StitchPlan,
} from '@em/engine';
import { freezeData } from './clone';
import { hoopById, type StitchesObject } from './model';
import { useEditor } from '../state/store';
import { strings } from '../strings';

/** Thread colours given in turn to a file that stores none (EXP, DST). */
export const DEFAULT_THREADS: readonly RGB[] = [
  [30, 30, 30],
  [200, 30, 40],
  [40, 90, 200],
  [45, 140, 60],
  [245, 190, 40],
  [120, 65, 165],
  [240, 130, 30],
  [240, 150, 180],
  [40, 150, 150],
  [140, 90, 50],
  [165, 165, 165],
  [250, 250, 250],
];

/** The extensions Open reads as embroidery files (R11). */
export const STITCH_EXTENSIONS: readonly string[] = Object.values(FORMATS).map((f) => `.${f.ext}`);

export function isStitchFileName(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return STITCH_EXTENSIONS.some((e) => lower.endsWith(e));
}

/** A stitch object from a read plan (R10), or null when the plan has no stitch. */
export function stitchesFromPlan(
  plan: StitchPlan,
  name: string,
  storesColors: boolean,
): Omit<StitchesObject, 'id'> | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const q of plan.records) {
    if (q.cmd !== 'stitch') continue;
    x0 = Math.min(x0, q.x);
    x1 = Math.max(x1, q.x);
    y0 = Math.min(y0, q.y);
    y1 = Math.max(y1, q.y);
  }
  if (x0 === Infinity) return null;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;

  const black: RGB = [0, 0, 0];
  const colourFor = (seg: number, block: number): RGB => {
    if (storesColors) return [...(plan.threads[block]?.rgb ?? black)] as RGB;
    return [...DEFAULT_THREADS[seg % DEFAULT_THREADS.length]!] as RGB;
  };
  const data: number[] = [];
  const colors: RGB[] = [colourFor(0, 0)];
  let block = 0;
  for (const q of plan.records) {
    if (q.cmd === 'end') continue;
    if (q.cmd === 'color' || q.cmd === 'stop') {
      // A stop is a colour change too, so the machine still pauses there.
      if (q.cmd === 'color') block++;
      const last = data.length ? data[data.length - 1] : STITCH_CODES.color;
      if (last === STITCH_CODES.color) {
        colors[colors.length - 1] = colourFor(colors.length - 1, block);
      } else {
        data.push(0, 0, STITCH_CODES.color);
        colors.push(colourFor(colors.length, block));
      }
      continue;
    }
    data.push(Math.round(q.x - cx), Math.round(q.y - cy), STITCH_CODES[q.cmd]);
  }
  while (data.length && data[data.length - 1] === STITCH_CODES.color) {
    data.length -= 3;
    if (colors.length > 1) colors.pop();
  }
  return {
    type: 'stitches',
    name,
    data: freezeData(data),
    colors,
    baseW: Math.max(1, (x1 - x0) / 10),
    baseH: Math.max(1, (y1 - y0) / 10),
    scale: 1,
    x: 0,
    y: 0,
    rot: 0,
    flip: false,
  };
}

/** Read an embroidery file into a new board object, or null when it can't be read. */
export function openStitchFile(
  fileName: string,
  bytes: Uint8Array,
): { object: Omit<StitchesObject, 'id'>; tooBig: boolean } | null {
  try {
    const plan = readEmbroidery(fileName, bytes);
    const ext = fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase();
    const info = Object.values(FORMATS).find((f) => f.ext === ext);
    const name = fileName.replace(/\.[^.]+$/, '');
    const object = stitchesFromPlan(plan, name, info?.storesColors ?? false);
    if (!object) return null;
    const hoop = hoopById(useEditor.getState().doc.hoop);
    return { object, tooBig: object.baseW > hoop.w || object.baseH > hoop.h };
  } catch (err) {
    // A damaged file or an unknown extension is the user's to fix; anything else is a bug.
    if (!(err instanceof CorruptFileError || err instanceof UnsupportedFormatError)) {
      console.error(err);
    }
    return null;
  }
}

/** Read a chosen or dropped embroidery file and add it to the board, with the usual message. */
export async function addStitchFile(f: File): Promise<void> {
  const s = useEditor.getState();
  const opened = await f
    .arrayBuffer()
    .then((buf) => openStitchFile(f.name, new Uint8Array(buf)))
    .catch(() => null);
  if (!opened) {
    s.showToast(strings.stitchFile.openError(f.name));
    return;
  }
  s.addObject(opened.object);
  const label = opened.object.name ?? '';
  s.showToast(opened.tooBig ? strings.stitchFile.tooBig(label) : strings.stitchFile.added(label));
}
