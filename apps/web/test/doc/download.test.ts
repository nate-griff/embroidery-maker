import { describe, expect, it } from 'vitest';
import { safeName } from '../../src/doc/download';
import { strings } from '../../src/strings';

describe('safeName', () => {
  it('keeps letters and digits, joined by single dashes, at most 24 characters', () => {
    expect(safeName('  My  design! 2 ')).toBe('My-design-2');
    expect(safeName('a'.repeat(40))).toHaveLength(24);
  });

  it('falls back to the strings file name when nothing usable is left', () => {
    expect(safeName('')).toBe(strings.fileNameFallback);
    expect(safeName('!!! ???')).toBe(strings.fileNameFallback);
  });
});
