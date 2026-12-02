// Fonts read from disk, as the app's font provider fetches them (Ink/Stitch bundles and Ken's woff2
// files from apps/web/public). Test-only: engine src stays Node-free.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FontProvider } from '../../src/designPlan/types';
import { loadKenFont, type KenFont } from '../../src/kenfonts/glyphSource';
import { bundledFont } from '../lettering/helpers';

const PUBLIC = fileURLToPath(new URL('../../../../apps/web/public/', import.meta.url));
const kenCache = new Map<string, Promise<KenFont>>();

export const diskFonts: FontProvider = {
  inkstitch: async (id) => bundledFont(id),
  ken: (id) => {
    let f = kenCache.get(id);
    if (f === undefined) {
      f = loadKenFont(id, new Uint8Array(readFileSync(`${PUBLIC}fonts/ken/${id}.woff2`)));
      kenCache.set(id, f);
    }
    return f;
  },
};
