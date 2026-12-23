import { describe, expect, it } from 'vitest';
import { labelName, sanitizeAscii, sanitizeLabel } from '../../src/formats/label';

describe('sanitizeLabel', () => {
  it('folds accents and drops non-ASCII symbols', () => {
    expect(sanitizeLabel("José's towel 💖", 16)).toBe("Jose's towel");
  });
  it('falls back to Untitled', () => {
    expect(sanitizeLabel('', 16)).toBe('Untitled');
    expect(sanitizeLabel(undefined, 16)).toBe('Untitled');
    expect(sanitizeLabel('💖\t', 16)).toBe('Untitled');
  });
  it('truncates to max', () => {
    expect(sanitizeLabel('x'.repeat(60), 16)).toBe('x'.repeat(16));
  });
  it('truncates the Untitled fallback too, so a short field never overflows (#4)', () => {
    expect(sanitizeLabel('', 5)).toBe('Untit');
    expect(sanitizeLabel(undefined, 0)).toBe('');
    expect(sanitizeLabel('', 8)).toBe('Untitled');
  });
});

describe('labelName', () => {
  it('reads the Untitled placeholder and an empty label as no name (#3)', () => {
    expect(labelName('Untitled        ')).toBeUndefined();
    expect(labelName('                ')).toBeUndefined();
    expect(labelName(' Towel  ')).toBe('Towel');
    expect(labelName('Untitled 2')).toBe('Untitled 2');
  });
});

describe('transliteration before ASCII stripping', () => {
  it('maps letters NFKD cannot fold to their usual ASCII spelling', () => {
    expect(sanitizeAscii('Søren Straße', 32)).toBe('Soren Strasse');
    expect(sanitizeAscii('Æsir æble Œuvre', 32)).toBe('AEsir aeble OEuvre');
    expect(sanitizeAscii('Łódź Đorđe Þór ð ı', 32)).toBe('Lodz Dorde Thor d i');
  });
  it('maps typographic quotes and dashes', () => {
    expect(sanitizeLabel('José’s “towel” – 2', 32)).toBe('Jose\'s "towel" - 2');
  });
});

describe('sanitizeAscii', () => {
  it('keeps an empty result empty and truncates', () => {
    expect(sanitizeAscii('日本', 8)).toBe('');
    expect(sanitizeAscii(undefined, 8)).toBe('');
    expect(sanitizeAscii('  Rosé thread ', 6)).toBe('Rose t');
  });
});
