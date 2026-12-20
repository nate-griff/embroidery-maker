import { describe, expect, it } from 'vitest';
import { isAppleTouch, openAccept, openKind } from '../../src/doc/openTypes';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const CHROME_WIN =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

describe('openAccept (#80)', () => {
  it('tells iPhone and iPad (iPadOS asks as a Mac with touch) apart from a Mac and others', () => {
    expect(isAppleTouch({ userAgent: IPHONE, maxTouchPoints: 5 })).toBe(true);
    expect(isAppleTouch({ userAgent: IPAD_DESKTOP, maxTouchPoints: 5 })).toBe(true);
    expect(isAppleTouch({ userAgent: IPAD_DESKTOP, maxTouchPoints: 0 })).toBe(false);
    expect(isAppleTouch({ userAgent: CHROME_WIN, maxTouchPoints: 0 })).toBe(false);
    expect(isAppleTouch({ userAgent: ANDROID, maxTouchPoints: 5 })).toBe(false);
  });

  it('lists the extensions on desktop and Android, and none on iPhone or iPad', () => {
    for (const ua of [CHROME_WIN, ANDROID]) {
      const list = openAccept({ userAgent: ua, maxTouchPoints: 0 })!.split(',');
      for (const e of ['.json', '.exp', '.dst', '.pes', '.jef', '.vp3', '.xxx']) {
        expect(list).toContain(e);
      }
    }
    expect(openAccept({ userAgent: IPHONE, maxTouchPoints: 5 })).toBeUndefined();
    expect(openAccept({ userAgent: IPAD_DESKTOP, maxTouchPoints: 5 })).toBeUndefined();
  });
});

describe('openKind', () => {
  const f = (name: string, type = '') => new File(['x'], name, { type });
  it('sorts a chosen file by its name, then its type', () => {
    expect(openKind(f('Rose.JSON'))).toBe('design');
    expect(openKind(f('rose.json', 'application/json'))).toBe('design');
    for (const e of ['exp', 'dst', 'pes', 'jef', 'vp3', 'xxx', 'PES'])
      expect(openKind(f(`rose.${e}`))).toBe('stitches');
    expect(openKind(f('IMG_0001.HEIC', 'image/heic'))).toBe('picture');
    expect(openKind(f('cat.png', 'image/png'))).toBe('picture');
    expect(openKind(f('notes.txt', 'text/plain'))).toBe('unsupported');
    expect(openKind(f('rose.art'))).toBe('unsupported');
    expect(openKind(f('design'))).toBe('unsupported');
  });
});
