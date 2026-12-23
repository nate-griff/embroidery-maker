import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import type { ManifestOptions } from 'vite-plugin-pwa';
import { getManifest } from 'workbox-build';
import { basePath, LETTERING_CACHE, PRECACHED_LETTERING, pwaOptions } from '../../pwa.config';
import { strings } from '../../src/strings';
import { cssToken } from './tokens';
import { webPath } from '../paths';

const opts = pwaOptions('/embroidery-maker/');
const manifest = opts.manifest as Partial<ManifestOptions>;
const png = (file: string) => PNG.sync.read(readFileSync(webPath('public', file)));
const opaque = (img: PNG) => {
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i] !== 255) return false;
  return true;
};
/** What Workbox itself would precache from a folder holding `files` (path to size in bytes). */
async function precachedFrom(files: Record<string, number>): Promise<string[]> {
  const dir = mkdtempSync(join(tmpdir(), 'em-precache-'));
  try {
    for (const [f, size] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), Buffer.alloc(size, 32));
    }
    const { manifestEntries } = await getManifest({
      globDirectory: dir,
      globPatterns: opts.workbox!.globPatterns!,
      globIgnores: opts.workbox!.globIgnores!,
      maximumFileSizeToCacheInBytes: opts.workbox!.maximumFileSizeToCacheInBytes!,
    });
    return (manifestEntries ?? []).map((e) => e.url).sort();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('basePath', () => {
  it('defaults to the site root', () => {
    expect(basePath({})).toBe('/');
    expect(basePath({ BASE_PATH: '' })).toBe('/');
  });

  it('always has a leading and a trailing slash', () => {
    expect(basePath({ BASE_PATH: 'embroidery-maker' })).toBe('/embroidery-maker/');
    expect(basePath({ BASE_PATH: '/embroidery-maker' })).toBe('/embroidery-maker/');
    expect(basePath({ BASE_PATH: '/embroidery-maker/' })).toBe('/embroidery-maker/');
  });
});

describe('web app manifest', () => {
  it('names the app as the top bar does', () => {
    expect(manifest.name).toBe(strings.top.brand);
    // A home screen label shows about 12 characters before it is cut short.
    expect(manifest.short_name).toBe(strings.pwa.shortName);
    expect(strings.pwa.shortName.length).toBeLessThanOrEqual(12);
  });

  it('opens standalone, scoped to the Pages project path', () => {
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/embroidery-maker/');
    expect(manifest.scope).toBe('/embroidery-maker/');
    expect(manifest.id).toBe('/embroidery-maker/');
    expect((pwaOptions('/').manifest as Partial<ManifestOptions>).start_url).toBe('/');
  });

  it('takes its colours from the design tokens', () => {
    expect(manifest.theme_color).toBe(cssToken('--card'));
    expect(manifest.background_color).toBe(cssToken('--bg'));
  });

  it('lists 192 and 512 px icons and a maskable one, each matching its file', () => {
    const icons = manifest.icons ?? [];
    const by = (sizes: string, purpose: string) =>
      icons.find((i) => i.sizes === sizes && (i.purpose ?? 'any') === purpose);
    expect(by('192x192', 'any')).toBeDefined();
    expect(by('512x512', 'any')).toBeDefined();
    expect(by('512x512', 'maskable')).toBeDefined();
    for (const icon of icons) {
      expect(icon.type).toBe('image/png');
      const img = png(icon.src);
      expect(`${img.width}x${img.height}`).toBe(icon.sizes);
    }
    expect(opaque(png(by('512x512', 'maskable')!.src))).toBe(true);
  });

  it('ships an opaque 180 px apple-touch-icon (iOS fills transparency with black)', () => {
    const img = png('apple-touch-icon.png');
    expect([img.width, img.height]).toEqual([180, 180]);
    expect(opaque(img)).toBe(true);
  });
});

describe('service worker options', () => {
  it('precaches each icon once, through the globs', () => {
    expect(opts.includeManifestIcons).toBe(false);
    expect(opts.includeAssets).toBeUndefined();
  });

  it('asks before updating and registers from the app, not an injected script', () => {
    expect(opts.registerType).toBe('prompt');
    expect(opts.injectRegister).toBe(false);
    expect(opts.workbox?.skipWaiting).toBe(false);
    expect(opts.workbox?.cleanupOutdatedCaches).toBe(true);
  });

  it('precaches the shell, the lazy GEOS chunk (about 2.6 MB) and the bundled fonts', async () => {
    const files = {
      'index.html': 900,
      'e2e/geos.html': 400,
      'assets/main-abc123.js': 300_000,
      'assets/geos.esm-ByIZBoq1.js': 2_700_000, // over Workbox's 2 MiB default limit
      'assets/geos-abc.wasm': 2_500_000,
      'assets/main-DktFPVjD.css': 10_000,
      'fonts/legacy/fredoka.woff2': 16_000,
      'fonts/legacy/LICENSES/fredoka.txt': 4_000,
      'favicon.svg': 400,
      'apple-touch-icon.png': 5_000,
      'pwa-192x192.png': 7_000,
      'pwa-512x512.png': 18_000,
      'maskable-512x512.png': 10_000,
    };
    expect(await precachedFrom(files)).toEqual(Object.keys(files).sort());
  });

  it('precaches a file of any kind a later build adds, but not _headers or the manifest twice (#39)', async () => {
    const files = {
      'index.html': 900,
      'data/hoops.json': 500,
      'notes.md': 300,
      'assets/photo.webp': 4_000,
      'assets/photo.jpg': 4_000,
      LICENSE: 2_000,
    };
    expect(await precachedFrom({ ...files, _headers: 200, 'manifest.webmanifest': 400 })).toEqual(
      Object.keys(files).sort(),
    );
  });

  it('never precaches the font review page, should a build ever emit it (#62)', async () => {
    const files = { 'index.html': 900, 'assets/main-abc123.js': 300_000 };
    const review = {
      'review.html': 2_000,
      'review/main.ts': 4_000,
      'assets/review/main-abc.js': 50_000,
      'nested/review.html': 2_000,
    };
    expect(await precachedFrom({ ...files, ...review })).toEqual(Object.keys(files).sort());
    // only a path segment named review: a file whose name merely contains the word stays
    expect(await precachedFrom({ ...files, 'assets/preview-abc.js': 1_000 })).toEqual(
      [...Object.keys(files), 'assets/preview-abc.js'].sort(),
    );
  });

  it('precaches only the catalog and the default lettering font, and caches the rest at runtime', async () => {
    const others = {
      'fonts/inkstitch/barstitch_bold/font.json': 3_000,
      'fonts/inkstitch/barstitch_bold/glyphs.json': 900_000,
      'fonts/inkstitch/barstitch_bold/LICENSE': 4_000,
    };
    const precached = Object.fromEntries(PRECACHED_LETTERING.map((f) => [f, 1_000]));
    expect(PRECACHED_LETTERING).toContain('fonts/inkstitch/caffeine_KOR/glyphs.json');
    expect(LETTERING_CACHE).toBe('em-lettering-fonts-v1'); // e2e/pwa.spec.ts hardcodes this name
    expect(await precachedFrom({ 'index.html': 900, ...precached, ...others })).toEqual(
      ['index.html', ...PRECACHED_LETTERING].sort(),
    );
    const rule = opts.workbox!.runtimeCaching![0]!;
    expect(rule.handler).toBe('CacheFirst');
    expect(rule.options?.cacheName).toBe(LETTERING_CACHE);
    const re = rule.urlPattern as RegExp;
    const at = (p: string) => re.test(new URL(p, 'https://x.test').href);
    expect(at('/embroidery-maker/fonts/inkstitch/barstitch_bold/glyphs.json')).toBe(true);
    expect(at('/embroidery-maker/fonts/legacy/fredoka.woff2')).toBe(false);
    expect(at('/fonts/inkstitch/a/font.json')).toBe(false);
    // the content-hash query (#49) still goes to this cache, as its own entry
    expect(at('/embroidery-maker/fonts/inkstitch/barstitch_bold/glyphs.json?v=0123abcd')).toBe(
      true,
    );
  });

  it('finds the precached default font at its content-hash URL (#49)', () => {
    const ignored = opts.workbox!.ignoreURLParametersMatching!;
    expect(ignored.some((r) => r.test('v'))).toBe(true);
    // Workbox's own defaults stay
    expect(ignored.some((r) => r.test('utm_source'))).toBe(true);
    expect(ignored.some((r) => r.test('fbclid'))).toBe(true);
  });

  it('serves the shell for offline navigations, but not for a file address (#39)', () => {
    expect(opts.workbox?.navigateFallback).toBe('index.html');
    const deny = opts.workbox!.navigateFallbackDenylist!;
    const denied = (p: string) => deny.some((r) => r.test(p));
    expect(denied('/embroidery-maker/')).toBe(false);
    expect(denied('/embroidery-maker/?design=1.5')).toBe(false);
    expect(denied('/embroidery-maker/fonts/inkstitch/barstitch_bold/glyphs.json')).toBe(true);
    expect(denied('/embroidery-maker/LICENSES/geos-wasm-LGPL.txt')).toBe(true);
  });
});
