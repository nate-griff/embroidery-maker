import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import type { ManifestOptions } from 'vite-plugin-pwa';
import { basePath, pwaOptions } from '../../pwa.config';
import { strings } from '../../src/strings';
import { cssToken } from './tokens';

const opts = pwaOptions('/embroidery-maker/');
const manifest = opts.manifest as Partial<ManifestOptions>;
const png = (file: string) => PNG.sync.read(readFileSync(join(process.cwd(), 'public', file)));
const opaque = (img: PNG) => {
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i] !== 255) return false;
  return true;
};
const globToRegExp = (g: string) =>
  new RegExp(
    '^' +
      g
        .replace(/[.+^$()|[\]\\]/g, '\\$&')
        .replace(/\{([^}]*)\}/g, (_, alts: string) => `(${alts.split(',').join('|')})`)
        .replace(/\*\*\//g, '(.*/)?')
        .replace(/\*/g, '[^/]*') +
      '$',
  );
const precached = (path: string) =>
  (opts.workbox?.globPatterns ?? []).some((g) => globToRegExp(g).test(path));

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

  it('precaches the shell, the lazy GEOS chunk and the bundled fonts', () => {
    for (const f of [
      'index.html',
      'assets/main-abc123.js',
      'assets/geos.esm-ByIZBoq1.js',
      'assets/index-DktFPVjD.css',
      'fonts/fredoka.woff2',
      'fonts/OFL-fredoka.txt',
      'assets/geos-abc.wasm',
      'e2e/geos.html',
      'favicon.svg',
      'apple-touch-icon.png',
      'pwa-512x512.png',
      'maskable-512x512.png',
    ])
      expect(precached(f), f).toBe(true);
  });

  it('allows files as large as the GEOS chunk (about 2.6 MB, over the 2 MiB default)', () => {
    expect(opts.workbox?.maximumFileSizeToCacheInBytes).toBeGreaterThanOrEqual(8 * 1024 * 1024);
  });

  it('serves the shell for offline navigations', () => {
    expect(opts.workbox?.navigateFallback).toBe('index.html');
  });
});
