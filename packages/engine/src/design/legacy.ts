// Import of the legacy v1 design files (legacy/Embroidery-Maker.html serialize; the original MVP,
// GPL-3.0-or-later): `{ app: 'embroidery-maker', v: 1, name, hoop, fabric, objects }`, with each
// bitmap's labels run-length encoded (`rle`). Bitmaps keep their runs; `decodeLabels` reads them.
//
// What does not carry over: tuning values and EMT1 tuning codes (never in the design file, and set
// against the old engine), the picture wizard's source (`_src`, stripped by legacy's save), objects of
// a type legacy never had (dropped, with an `unknown-object` note). Fonts keep the legacy app's names as font ids
// until Stage 6b maps them.
import { InvalidDesignError } from '../errors';
import { fileVersion, migrateDesign, type DesignImport } from './migrate';

/** Import a legacy v1 design file (its JSON text or the parsed value). */
export function importLegacyV1(json: unknown): DesignImport {
  let d = json;
  if (typeof json === 'string') {
    try {
      d = JSON.parse(json);
    } catch {
      throw new InvalidDesignError('not JSON');
    }
  }
  if (typeof d === 'object' && d !== null && !Array.isArray(d) && fileVersion(d as never) !== 1)
    throw new InvalidDesignError('not a legacy v1 design file');
  return migrateDesign(d);
}
