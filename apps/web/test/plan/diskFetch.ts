// A Fetcher that reads apps/web/public from disk, for tests. A missing file is a 404.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Fetcher } from '../../src/fonts/load';

// apps/web/public, found from this file, so tests run from any directory (#72)
const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), '../../public') + '/';

/** `url` is `assetUrl`'s output or a bare `fonts/...` path; only the path after the base counts. */
export const diskFetch: Fetcher = async (url) => {
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  let path = url.replace(/^[a-z]+:\/\/[^/]*/i, '').replace(/[?#].*$/, ''); // a server serves the file whatever the query (#49's ?v=)
  // the app's base path (#72: `/embroidery-maker/` on Pages) is the server's, not a folder in public
  if (base !== '/' && path.startsWith(base)) path = path.slice(base.length);
  path = path.replace(/^\//, '');
  const file = PUBLIC + path;
  if (!existsSync(file)) {
    return {
      ok: false,
      status: 404,
      json: () => Promise.reject(new Error('404')),
      arrayBuffer: () => Promise.reject(new Error('404')),
    };
  }
  const bytes = readFileSync(file);
  return {
    ok: true,
    status: 200,
    json: async () => JSON.parse(bytes.toString('utf8')) as unknown,
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  };
};
