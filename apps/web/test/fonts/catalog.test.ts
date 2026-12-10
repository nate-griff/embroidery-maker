import { describe, expect, it, vi } from 'vitest';

vi.mock('@em/engine', async (orig) => {
  const real = await orig<typeof import('@em/engine')>();
  const fonts = real.LEGACY_FONTS.map((f, i) =>
    i === 0 ? { ...f, review: 'hidden' as const } : f,
  );
  const cat = {
    ...real.INKSTITCH_CATALOG,
    fonts: real.INKSTITCH_CATALOG.fonts.map((f) =>
      f.id === 'tt_masters' ? { ...f, tag: real.PERSONAL_USE_TAG } : f,
    ),
  };
  return { ...real, LEGACY_FONTS: fonts, INKSTITCH_CATALOG: cat };
});

import { INKSTITCH_CATALOG, INKSTITCH_FONT_IDS, LEGACY_FONTS } from '@em/engine';
import { PICKER_CATS, fontLabel, pickerSections, previewText } from '../../src/fonts/catalog';
import { strings } from '../../src/strings';

const entry = (id: string) => INKSTITCH_CATALOG.fonts.find((f) => f.id === id)!;

describe('font catalog', () => {
  it('lists the picker categories in order', () => {
    expect(PICKER_CATS).toEqual([
      'all',
      'best',
      'bold',
      'fun',
      'classic',
      'script',
      'hand',
      'theme',
    ]);
    for (const c of PICKER_CATS) expect(strings.fonts.cats[c]).toBeTruthy();
  });

  it('best has five sections that together are the Ink/Stitch fonts in order', () => {
    const s = pickerSections('best');
    expect(s.map((x) => x.id)).toEqual(['bold-sans', 'serif', 'script', 'monogram', 'small']);
    expect(s.map((x) => x.title)).toEqual([
      'Block letters',
      'Serif',
      'Script',
      'Monograms',
      'For small words',
    ]);
    expect(s.flatMap((x) => x.fonts.map((f) => f.id)).sort()).toEqual(
      [...INKSTITCH_FONT_IDS].sort(),
    );
    expect(s.every((x) => x.fonts.every((f) => f.family === 'inkstitch'))).toBe(true);
  });

  it('a legacy category holds only its own fonts', () => {
    const s = pickerSections('script');
    expect(s).toHaveLength(1);
    expect(s[0]!.fonts.length).toBeGreaterThan(0);
    const cats = new Set(LEGACY_FONTS.filter((f) => f.cat === 'script').map((f) => f.id));
    for (const f of s[0]!.fonts) {
      expect(f.family).toBe('legacy');
      expect(cats.has(f.id)).toBe(true);
    }
  });

  it('never shows a hidden legacy font, in any view', () => {
    const hidden = LEGACY_FONTS.find((f) => f.review === 'hidden')!;
    for (const c of PICKER_CATS)
      for (const s of pickerSections(c)) expect(s.fonts.map((f) => f.id)).not.toContain(hidden.id);
    expect(LEGACY_FONTS.some((f) => f.review === 'unreviewed')).toBe(true);
  });

  it('all is the Sews best sections then every legacy category', () => {
    const ids = pickerSections('all').map((s) => s.id);
    expect(ids).toEqual([
      'bold-sans',
      'serif',
      'script',
      'monogram',
      'small',
      'bold',
      'fun',
      'classic',
      'script',
      'hand',
      'theme',
    ]);
  });

  it('flags personal-use fonts', () => {
    const f = pickerSections('best').flatMap((s) => s.fonts);
    expect(f.find((x) => x.id === 'tt_masters')!.personalUse).toBe(true);
    expect(f.find((x) => x.id === 'caffeine_KOR')!.personalUse).toBe(false);
  });

  it('labels fonts, falling back to the id', () => {
    expect(fontLabel('caffeine_KOR')).toBe('Caffeine KOR');
    expect(fontLabel('anton')).toBe('Anton');
    expect(fontLabel('no_such_font')).toBe('no_such_font');
  });

  it('previewText', () => {
    expect(previewText(entry('emilio_20'))).toBe('ABC');
    expect(previewText(entry('tt_masters'))).toBe('TT MASTERS');
  });
});
