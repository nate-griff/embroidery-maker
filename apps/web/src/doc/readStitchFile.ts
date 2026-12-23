// The embroidery file readers, loaded on the first Open of one (`reader` in ./stitchFile) rather
// than with the app (#71). Ported from legacy/Embroidery-Maker.html importStitchFile (the original
// MVP, GPL-3.0-or-later)
import { CorruptFileError, FORMATS, readEmbroidery, UnsupportedFormatError } from '@em/engine';
import { hoopById, type StitchesObject } from './model';
import { stitchesFromPlan } from './stitchFile';
import { useEditor } from '../state/store';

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
