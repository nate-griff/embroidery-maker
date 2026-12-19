// A Fetcher that reads apps/web/public from disk, for tests. A missing file is a 404.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Fetcher } from '../../src/fonts/load';

// Web tests run from apps/web (as styles.test.ts relies on).
const PUBLIC = join(process.cwd(), 'public') + '/';

/** `url` is `assetUrl`'s output or a bare `fonts/...` path; only the path after the base counts. */
export const diskFetch: Fetcher = async (url) => {
  const path = url
    .replace(/^[a-z]+:\/\/[^/]*/i, '')
    .replace(/^\//, '')
    .replace(/[?#].*$/, ''); // a server serves the file whatever the query (#49's ?v=)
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
