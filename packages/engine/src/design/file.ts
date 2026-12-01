// Design files: Save writes the current schema version, Open reads any known version
// (Ported from legacy/Embroidery-Maker.html serialize, loadData; the original MVP, GPL-3.0-or-later).
import { InvalidDesignError } from '../errors';
import { DEFAULT_FABRIC } from './fabrics';
import { DEFAULT_HOOP } from './hoops';
import { migrateDesign, type DesignImport } from './migrate';
import { DESIGN_APP, DESIGN_VERSION, type DesignDoc } from './types';
import { DEFAULT_DESIGN_NAME } from './validate';

/** A new, empty design with legacy's defaults. */
export function emptyDesign(name: string = DEFAULT_DESIGN_NAME): DesignDoc {
  return {
    app: DESIGN_APP,
    v: DESIGN_VERSION,
    name,
    hoop: DEFAULT_HOOP,
    fabric: DEFAULT_FABRIC,
    objects: [],
  };
}

/**
 * The design as file text. Keys starting `_` (runtime-only, as in legacy) are left out; bitmap
 * labels are already runs. The legacy app and the Stage 7 web app read only `app`, so they still
 * open this file.
 */
export function writeDesignFile(doc: DesignDoc): string {
  return JSON.stringify({
    app: DESIGN_APP,
    v: DESIGN_VERSION,
    name: doc.name,
    hoop: doc.hoop,
    fabric: doc.fabric,
    objects: doc.objects.map((o) => {
      const c: Record<string, unknown> = {};
      for (const k of Object.keys(o))
        if (k[0] !== '_') c[k] = (o as unknown as Record<string, unknown>)[k];
      return c;
    }),
  });
}

/** Open a design file's text (legacy v1 or any later version). */
export function readDesignFile(text: string): DesignImport {
  let d: unknown;
  try {
    d = JSON.parse(text);
  } catch {
    throw new InvalidDesignError('not JSON');
  }
  return migrateDesign(d);
}
