// Font loading for the planner. No DOM: the planner worker imports this too, so URLs come from
// `globalThis.location` and bytes from a `Fetcher` (the page's or worker's `fetch`, or a test's).
import {
  INKSTITCH_CATALOG,
  legacyFont,
  loadFont,
  loadLegacyFont,
  type FontProvider,
  type LegacyFont,
  type LoadedFont,
} from '@em/engine';

export type Fetcher = (url: string) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

/** A site-relative asset path as an absolute URL; works in the page and in a worker. */
export const assetUrl = (path: string): string =>
  new URL(import.meta.env.BASE_URL + path, globalThis.location.href).href;

const defaultFetcher: Fetcher = (url) => fetch(url);

async function get(f: Fetcher, path: string) {
  const r = await f(assetUrl(path));
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r;
}

// Memos are per fetcher, so a test's disk fetcher never answers for the browser's.
const inkMemo = new WeakMap<Fetcher, Map<string, Promise<LoadedFont>>>();
const legacyMemo = new WeakMap<Fetcher, Map<string, Promise<LegacyFont>>>();

function memoized<T>(
  store: WeakMap<Fetcher, Map<string, Promise<T>>>,
  f: Fetcher,
  id: string,
  load: () => Promise<T>,
): Promise<T> {
  let m = store.get(f);
  if (!m) store.set(f, (m = new Map()));
  let p = m.get(id);
  if (p === undefined) {
    p = load();
    m.set(id, p);
    // A failed load is forgotten so the next call retries.
    p.catch(() => {
      if (m.get(id) === p) m.delete(id);
    });
  }
  return p;
}

/**
 * `?v=<hash>` for a catalog font, its content hash from catalog.json (#49): the service worker
 * caches fonts by URL, so a rebuilt font is fetched anew rather than served stale. The service
 * worker ignores `v` when it looks in the precache (pwa.config.ts), whose revisions do the same
 * for the default font. A font not in the catalog (a test-only one) has no query.
 */
export function inkstitchFontQuery(id: string): string {
  const hash = INKSTITCH_CATALOG.fonts.find((f) => f.id === id)?.hash;
  return hash === undefined ? '' : `?v=${hash}`;
}

export function loadInkstitchFont(
  id: string,
  fetcher: Fetcher = defaultFetcher,
): Promise<LoadedFont> {
  return memoized(inkMemo, fetcher, id, async () => {
    const dir = `fonts/inkstitch/${id}`;
    const v = inkstitchFontQuery(id);
    const [meta, glyphs] = await Promise.all([
      get(fetcher, `${dir}/font.json${v}`).then((r) => r.json()),
      get(fetcher, `${dir}/glyphs.json${v}`).then((r) => r.json()),
    ]);
    return loadFont(meta, glyphs);
  });
}

export function loadLegacyFontById(
  id: string,
  fetcher: Fetcher = defaultFetcher,
): Promise<LegacyFont> {
  return memoized(legacyMemo, fetcher, id, async () => {
    const entry = legacyFont(id);
    if (entry === undefined) throw new Error(`unknown font ${id}`);
    const r = await get(fetcher, entry.file);
    return loadLegacyFont(id, new Uint8Array(await r.arrayBuffer()));
  });
}

export function webFonts(fetcher: Fetcher = defaultFetcher): FontProvider {
  return {
    inkstitch: (id) => loadInkstitchFont(id, fetcher),
    legacy: (id) => loadLegacyFontById(id, fetcher),
  };
}
