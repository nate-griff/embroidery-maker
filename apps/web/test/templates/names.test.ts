import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ensureFonts } from '../../src/canvas/fonts';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import { hoopById } from '../../src/doc/model';
import { buildTemplate } from '../../src/templates/build';
import type { DraftText } from '../../src/templates/helpers';
import { NAMES } from '../../src/templates/names';
import { checkExtremes } from './extremes';

vi.mock('../../src/fonts/load', async (orig) => {
  const { diskFonts } = await import('./fontsFromDisk');
  return diskFonts(await orig());
});

const m: TextMeasurer = { width: (t) => t.length * 50 };
const RED: [number, number, number] = [200, 30, 40];
const tpl = (id: string) => NAMES.find((t) => t.id === id)!;

beforeAll(async () => {
  expect(await ensureFonts([...new Set(NAMES.flatMap((t) => t.fonts))])).toBe(true);
});

describe('name templates', () => {
  it('lists the eight names in legacy order, every one in the Names category', () => {
    expect(NAMES.map((t) => t.id)).toEqual([
      'name-ribbon',
      'name-hearts',
      'name-arch',
      'name-stacked',
      'name-frame',
      'name-stars',
      'name-varsity',
      'name-shadow',
    ]);
    expect(NAMES.every((t) => t.cat === 'names')).toBe(true);
  });

  it('Ribbon with "Emma" is a ribbon with one text on it in Caffeine KOR or its tiny sibling', () => {
    const objs = buildTemplate(tpl('name-ribbon'), { name: 'Emma' }, hoopById('medium'), RED, m);
    expect(objs.map((o) => o.type)).toEqual(['shape', 'text']);
    expect(objs[0]).toMatchObject({ kind: 'ribbon' });
    expect(objs[1]).toMatchObject({ text: 'Emma' });
    expect(['caffeine_KOR', 'caffeine_tiny']).toContain((objs[1] as DraftText).font);
  });

  it('Arch with the star picture uses the star shape, and arches the name over it', () => {
    const objs = buildTemplate(
      tpl('name-arch'),
      { name: 'Lucy', icon: 'star' },
      hoopById('medium'),
      RED,
      m,
    );
    expect(objs[0]).toMatchObject({ type: 'shape', kind: 'star' });
    expect((objs[1] as DraftText).arch).toBeGreaterThan(0);
  });

  it('uses the Sews best fonts, never one of the old screen fonts', () => {
    const fonts = new Set(NAMES.flatMap((t) => t.fonts));
    for (const old of [
      'fredoka',
      'pacifico',
      'luckiest',
      'cinzel',
      'dm-serif-display',
      'lobster',
      'graduate',
      'bungee',
    ])
      expect(fonts.has(old)).toBe(false);
  });

  it.each(NAMES.map((t) => [t.id, t] as const))(
    '%s stays inside the hoop with empty, default and very long words',
    (_id, T) => checkExtremes(T),
  );
});
