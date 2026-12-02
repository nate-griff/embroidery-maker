// Fonts read from disk, as the app's font provider fetches them (Ink/Stitch bundles and the legacy woff2
// files from apps/web/public). Test-only: engine src stays Node-free.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FontProvider } from '../../src/designPlan/types';
import { loadLegacyFont, type LegacyFont } from '../../src/legacyfonts/glyphSource';
import { bundledFont } from '../lettering/helpers';

const PUBLIC = fileURLToPath(new URL('../../../../apps/web/public/', import.meta.url));
const legacyCache = new Map<string, Promise<LegacyFont>>();

export const diskFonts: FontProvider = {
  inkstitch: async (id) => bundledFont(id),
  legacy: (id) => {
    let f = legacyCache.get(id);
    if (f === undefined) {
      f = loadLegacyFont(id, new Uint8Array(readFileSync(`${PUBLIC}fonts/legacy/${id}.woff2`)));
      legacyCache.set(id, f);
    }
    return f;
  },
};
