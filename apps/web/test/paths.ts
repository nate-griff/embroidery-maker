// Files of apps/web by their path in it, found from this file rather than the working directory,
// so the tests pass from any directory (`vitest --root apps/web` from the repo root too, #148).
import { resolve } from 'node:path';

/** The apps/web directory. */
export const WEB = resolve(import.meta.dirname, '..');

/** A path inside apps/web, from its parts (`webPath('src/styles/app.css')`). */
export const webPath = (...parts: string[]): string => resolve(WEB, ...parts);
