// The content hash of a bundled font (issue #49). Node only, like the rest of the builder.
// Original code.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Hex digits of SHA-256 kept in a catalog entry's `hash`. */
export const FONT_HASH_LENGTH = 16;

/**
 * The content hash of the font in `dir`: SHA-256 over its `font.json`, a zero byte and its
 * `glyphs.json`, the two files the app fetches, as the first FONT_HASH_LENGTH hex digits. The
 * catalog carries it so the app's fetch URL changes whenever either file does.
 */
export function fontContentHash(dir: string): string {
  return createHash('sha256')
    .update(readFileSync(join(dir, 'font.json')))
    .update(Buffer.from([0]))
    .update(readFileSync(join(dir, 'glyphs.json')))
    .digest('hex')
    .slice(0, FONT_HASH_LENGTH);
}
