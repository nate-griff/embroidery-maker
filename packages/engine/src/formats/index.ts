import { CorruptFileError } from '../errors';
import type { StitchPlan } from '../plan/types';
import { readDST, writeDST } from './dst';
import { readEXP, writeEXP } from './exp';
import { readJEF, writeJEF } from './jef';
import { readPES, writePES } from './pes';
import { readVP3, writeVP3 } from './vp3';
import { readXXX, writeXXX } from './xxx';

export { sanitizeLabel } from './label';
export { readEXP, writeEXP } from './exp';
export { readDST, writeDST } from './dst';
export { readPES, writePES } from './pes';
export { readJEF, writeJEF, jefHoopCode, type JefWriteOptions } from './jef';
export { readVP3, writeVP3 } from './vp3';
export { readXXX, writeXXX } from './xxx';

export type FormatId = 'exp' | 'pes' | 'jef' | 'vp3' | 'xxx' | 'dst';

export interface FormatInfo {
  /** Lowercase file extension without the dot. */
  ext: string;
  label: string;
  write(plan: StitchPlan): Uint8Array;
  read(bytes: Uint8Array): StitchPlan;
  /** Whether the file carries thread colors. */
  storesColors: boolean;
}

export class UnsupportedFormatError extends Error {
  override name = 'UnsupportedFormatError';
}

export const FORMATS: Record<FormatId, FormatInfo> = {
  exp: {
    ext: 'exp',
    label: 'Bernina (.EXP)',
    write: writeEXP,
    read: readEXP,
    storesColors: false,
  },
  pes: {
    ext: 'pes',
    label: 'Brother / Baby Lock (.PES)',
    write: writePES,
    read: readPES,
    storesColors: true,
  },
  jef: {
    ext: 'jef',
    label: 'Janome / Elna (.JEF)',
    write: (plan) => writeJEF(plan),
    read: readJEF,
    storesColors: true,
  },
  vp3: {
    ext: 'vp3',
    label: 'Husqvarna Viking / Pfaff (.VP3)',
    write: writeVP3,
    read: readVP3,
    storesColors: true,
  },
  xxx: {
    ext: 'xxx',
    label: 'Singer (.XXX)',
    write: writeXXX,
    read: readXXX,
    storesColors: true,
  },
  dst: {
    ext: 'dst',
    label: 'Most machines (.DST)',
    write: writeDST,
    read: readDST,
    storesColors: false,
  },
};

/** The formats keyed by extension, for `readEmbroidery`. */
const BY_EXT: ReadonlyMap<string, FormatInfo> = new Map(
  Object.values(FORMATS).map((f) => [f.ext, f]),
);

/** Writes `plan` in format `fmt`. Throws InvalidPlanError (or TooManyColorsError) for a bad plan. */
export function writeEmbroidery(fmt: FormatId, plan: StitchPlan): Uint8Array {
  return FORMATS[fmt].write(plan);
}

/**
 * Reads a file by its extension (the text after the last dot, any case). A name that is only an
 * extension, such as `.pes`, is read as that format: the extension is all a format is known by.
 * Throws UnsupportedFormatError for an unknown extension and
 * CorruptFileError (with the reader's own error as `cause`) for anything the reader rejects.
 */
export function readEmbroidery(fileName: string, bytes: Uint8Array): StitchPlan {
  const dot = fileName.lastIndexOf('.');
  const ext = dot === -1 ? '' : fileName.slice(dot + 1).toLowerCase();
  if (ext === '') {
    throw new UnsupportedFormatError(`Cannot tell the file format: "${fileName}" has no extension`);
  }
  const info = BY_EXT.get(ext);
  if (!info) throw new UnsupportedFormatError(`Unsupported embroidery format: .${ext}`);
  try {
    return info.read(bytes);
  } catch (e) {
    if (e instanceof CorruptFileError) throw e;
    const why = e instanceof Error ? e.message : String(e);
    throw new CorruptFileError(`Could not read this .${ext} file: ${why}`, { cause: e });
  }
}
