import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { strings } from '../../src/strings';
import { cssToken } from './tokens';

const doc = new DOMParser().parseFromString(
  readFileSync(join(process.cwd(), 'index.html'), 'utf8'),
  'text/html',
);
const meta = (name: string) =>
  doc.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? null;
const link = (rel: string) => doc.querySelector(`link[rel="${rel}"]`)?.getAttribute('href') ?? null;

describe('index.html head', () => {
  it('links the favicon and the iOS home screen icon', () => {
    expect(link('icon')).toBe('/favicon.svg');
    expect(link('apple-touch-icon')).toBe('/apple-touch-icon.png');
  });

  it('colours the browser bar like the top bar', () => {
    expect(meta('theme-color')).toBe(cssToken('--card'));
  });

  it('opens full screen from the home screen with a plain status bar', () => {
    expect(meta('mobile-web-app-capable')).toBe('yes');
    expect(meta('apple-mobile-web-app-capable')).toBe('yes');
    expect(meta('apple-mobile-web-app-status-bar-style')).toBe('default');
    expect(meta('apple-mobile-web-app-title')).toBe(strings.pwa.shortName);
  });
});
