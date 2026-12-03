// Shared by the template tests: Ink/Stitch fonts load from apps/web/public through `diskFetch`.
// Import it for its side effect before anything that loads fonts (vi.mock is hoisted per file,
// so each test file declares its own mock; this module only holds the factory).
import type * as Load from '../../src/fonts/load';
import { diskFetch } from '../plan/diskFetch';

export const diskFonts = (real: typeof Load, fail?: Set<string>): typeof Load => ({
  ...real,
  loadInkstitchFont: (id: string) =>
    fail?.has(id)
      ? Promise.reject(new Error(`${id}: HTTP 404`))
      : real.loadInkstitchFont(id, diskFetch),
});
