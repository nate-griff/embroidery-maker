import { describe, expect, it } from 'vitest';
import { INKSTITCH_CATALOG } from '@em/engine';
import {
  inkstitchFontQuery,
  loadInkstitchFont,
  loadLegacyFontById,
  type Fetcher,
} from '../../src/fonts/load';
import { diskFetch } from '../plan/diskFetch';

const counting = (inner: Fetcher) => {
  const urls: string[] = [];
  const f: Fetcher = (u) => {
    urls.push(u);
    return inner(u);
  };
  return { f, urls };
};

describe('loadInkstitchFont', () => {
  it('loads a bundled font and memoizes by id', async () => {
    const { f, urls } = counting(diskFetch);
    const a = await loadInkstitchFont('caffeine_KOR', f);
    const b = await loadInkstitchFont('caffeine_KOR', f);
    expect(a.meta.id).toBe('caffeine_KOR');
    expect(b).toBe(a);
    expect(urls).toHaveLength(2);
    const v = `?v=${INKSTITCH_CATALOG.fonts.find((e) => e.id === 'caffeine_KOR')!.hash}`;
    expect(urls.some((u) => u.endsWith(`fonts/inkstitch/caffeine_KOR/font.json${v}`))).toBe(true);
    expect(urls.some((u) => u.endsWith(`fonts/inkstitch/caffeine_KOR/glyphs.json${v}`))).toBe(true);
  });

  it('asks for each catalog font at its content hash, so a rebuilt font has a new URL (#49)', () => {
    for (const e of INKSTITCH_CATALOG.fonts) {
      expect(e.hash).toMatch(/^[0-9a-f]{16}$/);
      expect(inkstitchFontQuery(e.id)).toBe(`?v=${e.hash}`);
    }
    expect(new Set(INKSTITCH_CATALOG.fonts.map((e) => e.hash)).size).toBe(
      INKSTITCH_CATALOG.fonts.length,
    );
    expect(inkstitchFontQuery('not_a_font')).toBe('');
  });

  it('forgets a failed load so the next call retries', async () => {
    let n = 0;
    const flaky: Fetcher = (u) => {
      if (n++ === 0) {
        return Promise.resolve({
          ok: false,
          status: 404,
          json: () => Promise.reject(new Error('404')),
          arrayBuffer: () => Promise.reject(new Error('404')),
        });
      }
      return diskFetch(u);
    };
    await expect(loadInkstitchFont('apex_simple_AGS', flaky)).rejects.toThrow();
    await expect(loadInkstitchFont('apex_simple_AGS', flaky)).resolves.toBeDefined();
  });
});

describe('loadLegacyFontById', () => {
  it('loads a catalog font', async () => {
    const k = await loadLegacyFontById('fredoka', diskFetch);
    expect(k).toBeDefined();
  });
  it('rejects an unknown id', async () => {
    await expect(loadLegacyFontById('no-such-font', diskFetch)).rejects.toThrow();
  });
});
