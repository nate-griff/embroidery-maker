import { describe, expect, it } from 'vitest';
import { sanitizeAscii, sanitizeLabel } from '../../src/formats/label';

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
});

describe('sanitizeAscii', () => {
  it('keeps an empty result empty and truncates', () => {
    expect(sanitizeAscii('日本', 8)).toBe('');
    expect(sanitizeAscii(undefined, 8)).toBe('');
    expect(sanitizeAscii('  Rosé thread ', 6)).toBe('Rose t');
  });
});
