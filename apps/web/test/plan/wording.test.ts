import type { ImportNote } from '@em/engine';
import { describe, expect, it } from 'vitest';
import { estimateFlags, importNoteText } from '../../src/plan/wording';
import { strings } from '../../src/strings';

describe('importNoteText', () => {
  it('words a replaced font', () => {
    const n: ImportNote = { code: 'font-replaced', index: 0, from: 'comic-zz', to: 'fredoka' };
    expect(importNoteText(n)).toBe(strings.file.lettersReplaced(1));
    expect(importNoteText(n)).toContain('Fredoka');
  });

  it('falls back to a plain sentence for any other code and never shows the code', () => {
    for (const code of ['unknown-object', 'id-replaced', 'bitmap-repaired', 'field-dropped']) {
      const text = importNoteText({ code, index: 0 } as ImportNote);
      expect(text).toBe(strings.file.noteGeneric);
      expect(text).not.toContain(code);
    }
    expect(importNoteText({ code: 'brand-new', index: 0 } as unknown as ImportNote)).toBe(
      strings.file.noteGeneric,
    );
  });
});

describe('estimateFlags', () => {
  it('words outside-hoop (short when narrow) then dense-spots, and ignores other codes', () => {
    const w = [{ code: 'dense-spots' }, { code: 'font-unavailable' }, { code: 'outside-hoop' }];
    expect(estimateFlags(w, false)).toEqual([strings.est.outside(false), strings.est.dense]);
    expect(estimateFlags(w, true)).toEqual([strings.est.outside(true), strings.est.dense]);
    expect(estimateFlags([], false)).toEqual([]);
  });
});
