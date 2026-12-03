import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ensureFonts } from '../../src/canvas/fonts';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import { hoopById } from '../../src/doc/model';
import { BADGES } from '../../src/templates/badges';
import { buildTemplate } from '../../src/templates/build';
import type { DraftText } from '../../src/templates/helpers';
import { checkExtremes } from './extremes';

vi.mock('../../src/fonts/load', async (orig) => {
  const { diskFonts } = await import('./fontsFromDisk');
  return diskFonts(await orig());
});

const m: TextMeasurer = { width: (t) => t.length * 50 };
const RED: [number, number, number] = [200, 30, 40];
const tpl = (id: string) => BADGES.find((t) => t.id === id)!;

beforeAll(async () => {
  expect(await ensureFonts([...new Set(BADGES.flatMap((t) => t.fonts))])).toBe(true);
});

describe('badge and patch templates', () => {
  it('lists the six badges in legacy order, every one in Badges & patches', () => {
    expect(BADGES.map((t) => t.id)).toEqual([
      'patch-round',
      'seal',
      'shield',
      'tag',
      'ticket',
      'speech',
    ]);
    expect(BADGES.every((t) => t.cat === 'badges')).toBe(true);
  });

  it('Round patch: a band, two arched texts (top over, bottom under), two dots and the picture', () => {
    const objs = buildTemplate(tpl('patch-round'), {}, hoopById('medium'), RED, m);
    expect(objs.map((o) => (o.type === 'shape' ? o.kind : 'text'))).toEqual([
      'band',
      'text',
      'text',
      'circle',
      'circle',
      'star',
    ]);
    const texts = objs.filter((o): o is DraftText => o.type === 'text');
    expect(texts[0]!.arch).toBeGreaterThan(0);
    expect(texts[1]!.arch).toBeLessThan(0);
  });

  it('uses the Sews best fonts, never one of the old screen fonts', () => {
    const fonts = new Set(BADGES.flatMap((t) => t.fonts));
    for (const old of [
      'anton',
      'russo-one',
      'lobster',
      'cinzel-decorative',
      'dancing-script',
      'pacifico',
      'luckiest',
    ])
      expect(fonts.has(old)).toBe(false);
  });

  it.each(BADGES.map((t) => [t.id, t] as const))(
    '%s stays inside the hoop with empty, default and very long words',
    (_id, T) => checkExtremes(T),
  );
});
