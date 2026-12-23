import type { ExportNote, ImportNote, PlanWarning } from '@em/engine';
import { describe, expect, it } from 'vitest';
import {
  appliqueStep,
  estimateFlags,
  exportNoteText,
  importNoteText,
  trimsNote,
  warningText,
  wordingContext,
  type WordingContext,
} from '../../src/plan/wording';
import { strings } from '../../src/strings';

describe('importNoteText', () => {
  it('words a replaced font', () => {
    const n: ImportNote = { code: 'font-replaced', index: 0, from: 'comic-zz', to: 'fredoka' };
    expect(importNoteText(n)).toBe(strings.file.lettersReplaced);
    expect(importNoteText(n)).toContain('Fredoka');
  });

  it('is silent for every other import note', () => {
    for (const code of ['unknown-object', 'id-replaced', 'bitmap-repaired', 'field-dropped']) {
      expect(importNoteText({ code, index: 0 } as ImportNote)).toBeNull();
    }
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

const JARGON = [
  'underlay',
  'pull compensation',
  'tatami',
  'rung',
  'rail',
  'glyph',
  'element',
  'objectId',
  'scale',
  'bitmap',
  'stroke',
  'undefined',
  'NaN',
];
const hasJargon = (t: string) => JARGON.filter((j) => new RegExp(`\\b${j}\\b`, 'i').test(t));

const ctx: WordingContext = { label: (id) => (id === 7 ? '\u201CHello\u201D' : 'Heart') };
const spot = { x: 0, y: 0, count: 9 };
const warnings: PlanWarning[] = [
  { code: 'object-not-planned', objectId: 1, reason: 'too-complex' },
  { code: 'object-not-planned', objectId: 1, reason: 'cannot-stitch' },
  { code: 'shape-outline-unknown', objectId: 1 },
  { code: 'font-unavailable', objectId: 7, font: 'comic-zz' },
  { code: 'missing-glyphs', objectId: 7, chars: ['\u00e9', '\u00f1'] },
  { code: 'hairlines', objectId: 7, chars: ['i'], maxShare: 0.4 },
  { code: 'outline-fallback', objectId: 7, part: 0, reason: 'threw' },
  { code: 'outline-dropped', objectId: 7, reason: 'tiny-part', areaMM2: 0.1 },
  { code: 'outline-dropped', objectId: 7, reason: 'hole-too-small', areaMM2: 0.1 },
  { code: 'scale-below-min', objectId: 7, scale: 0.2, minScale: 0.5 },
  { code: 'scale-above-max', objectId: 7, scale: 9, maxScale: 3 },
  { code: 'path-too-short', objectId: 7, textMM: 90, pathMM: 40 },
  { code: 'dense-spots', count: 3, worst: 14, spots: [spot] },
  { code: 'outside-hoop', count: 2, boundsMM: [0, 0, 1, 1] },
  { code: 'small-letters', objectId: 7, letterMM: 3, minLetterMM: 5 },
  { code: 'thin-strokes', objectId: 7, sizeMM: 3, minSizeMM: 5, fontId: 'x' },
];
const exportNotes: ExportNote[] = (
  [
    'text-not-exported',
    'object-not-exported',
    'stitches-not-exported',
    'unknown-shape',
    'empty-shape',
    'satin-as-fill',
    'applique-as-fill',
  ] as const
).map((code) => ({ code, objectId: 7 }));

describe('warningText', () => {
  it('words every code, with no jargon', () => {
    for (const w of warnings) {
      const t = warningText(w, ctx);
      expect(t, w.code).toBeTruthy();
      expect(hasJargon(t as string), `${w.code}: ${t}`).toEqual([]);
    }
  });
  it('is null for the tiny-stitches stats line', () => {
    expect(warningText({ code: 'tiny-stitches-removed', count: 4 }, ctx)).toBeNull();
  });
  it('keeps legacy wording for dense spots and the hoop', () => {
    const d = warningText({ code: 'dense-spots', count: 3, worst: 14, spots: [spot] }, ctx);
    expect(d).toContain('are 3 spots');
    expect(d).toContain('up to 14 needle holes');
    expect(warningText({ code: 'dense-spots', count: 1, worst: 9, spots: [spot] }, ctx)).toContain(
      'is 1 spot',
    );
    expect(warningText({ code: 'outside-hoop', count: 2, boundsMM: [0, 0, 1, 1] }, ctx)).toContain(
      'goes outside the hoop',
    );
  });
  it('names the object', () => {
    expect(warningText({ code: 'font-unavailable', objectId: 7, font: 'x' }, ctx)).toContain(
      '\u201CHello\u201D',
    );
  });
});

describe('missing letters and hairlines', () => {
  it('list the characters with a space between them (#70)', () => {
    expect(
      warningText({ code: 'missing-glyphs', objectId: 7, chars: ['\u00e9', '\u00f1'] }, ctx),
    ).toBe(strings.warn.missingLetters('\u201CHello\u201D', '\u00e9 \u00f1'));
    expect(
      warningText({ code: 'hairlines', objectId: 7, chars: ['i', 'l'], maxShare: 0.4 }, ctx),
    ).toBe(strings.warn.hairlines('\u201CHello\u201D', 'i l'));
  });
});

describe('font-unavailable', () => {
  it('names the font by its label, not its id', () => {
    const t = warningText({ code: 'font-unavailable', objectId: 7, font: 'caffeine_KOR' }, ctx);
    expect(t).toContain('Caffeine KOR');
    expect(t).not.toContain('caffeine_KOR');
    expect(t).toBe(strings.warn.fontUnavailable('\u201CHello\u201D', 'Caffeine KOR'));
  });

  it('gives no connection advice for a font id the app has never had', () => {
    const t = warningText({ code: 'font-unavailable', objectId: 7, font: 'no_such_font' }, ctx);
    expect(t).toBe(strings.warn.fontUnknown('\u201CHello\u201D'));
    expect(t).not.toContain('connection');
  });
});

describe('object-not-planned', () => {
  it('words a shape too complicated to stitch apart from one that cannot be stitched (#67)', () => {
    const w = (reason: 'too-complex' | 'cannot-stitch') =>
      warningText({ code: 'object-not-planned', objectId: 2, reason }, ctx);
    expect(w('too-complex')).toBe(strings.warn.notPlanned('Heart'));
    expect(w('cannot-stitch')).toBe(strings.warn.notStitchable('Heart'));
    expect(w('cannot-stitch')).not.toBe(w('too-complex'));
  });
});

describe('outline-dropped', () => {
  it('words a dropped hole differently from a dropped part', () => {
    const hole = warningText(
      { code: 'outline-dropped', objectId: 7, reason: 'hole-too-small', areaMM2: 0.1 },
      ctx,
    );
    const part = warningText(
      { code: 'outline-dropped', objectId: 7, reason: 'tiny-part', areaMM2: 0.1 },
      ctx,
    );
    expect(hole).toContain('hole');
    expect(hole).toContain('stitched over');
    expect(part).not.toContain('hole');
  });
});

describe('exportNoteText', () => {
  it('words every code, with no jargon, naming the object', () => {
    for (const n of exportNotes) {
      const t = exportNoteText(n, ctx);
      expect(t, n.code).toContain('Hello');
      expect(hasJargon(t), `${n.code}: ${t}`).toEqual([]);
    }
  });
});

describe('the other wording', () => {
  it('has no jargon in import or estimate words either', () => {
    const out = [
      importNoteText({ code: 'font-replaced', index: 0 }),
      ...estimateFlags([{ code: 'outside-hoop' }, { code: 'dense-spots' }], true),
      ...estimateFlags([{ code: 'outside-hoop' }, { code: 'dense-spots' }], false),
      appliqueStep('applique-placement', 'red'),
      appliqueStep('applique-tackdown', 'red'),
      trimsNote(200),
    ];
    for (const t of out) expect(hasJargon(t as string), String(t)).toEqual([]);
  });
  it('words appliqué steps', () => {
    expect(appliqueStep('applique-placement', 'red')).toContain('red fabric');
    expect(appliqueStep('applique-tackdown', 'red')).toContain('trim');
  });
  it('words trims only over 150', () => {
    expect(trimsNote(150)).toBeNull();
    expect(trimsNote(151)).toContain('151');
  });
});

describe('wordingContext', () => {
  it('names objects as the layers panel does', () => {
    const doc = {
      name: 'x',
      hoop: 'medium',
      fabric: 'woven',
      objects: [{ id: 3, type: 'text', text: 'Hi there' }],
    } as unknown as Parameters<typeof wordingContext>[0];
    expect(wordingContext(doc).label(3)).toBe('\u201CHi there\u201D');
    expect(wordingContext(doc).label(99)).toBeTruthy();
  });

  it('names an opened embroidery file by its file name, or a plain word without one', () => {
    const doc = {
      name: 'x',
      hoop: 'medium',
      fabric: 'woven',
      objects: [
        { id: 4, type: 'stitches', name: 'rose.pes' },
        { id: 5, type: 'stitches', name: '' },
      ],
    } as unknown as Parameters<typeof wordingContext>[0];
    const c = wordingContext(doc);
    expect(c.label(4)).toBe('rose.pes');
    expect(c.label(5)).toBe(strings.layers.stitches);
    expect(exportNoteText({ code: 'stitches-not-exported', objectId: 4 } as ExportNote, c)).toBe(
      strings.exportNotes.stitches('rose.pes'),
    );
  });
});
