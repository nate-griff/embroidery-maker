import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ensureFonts } from '../../src/canvas/fonts';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import { hoopById } from '../../src/doc/model';
import { aabb } from '../../src/canvas/geometry';
import type { DesignObject } from '../../src/doc/model';
import { buildTemplate, TEMPLATES } from '../../src/templates/build';
import { tplColors, type DraftObject, type DraftText } from '../../src/templates/helpers';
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

  it("Arch: a word held at its font's largest size sits on an arc sized for the held size (#75)", () => {
    const mm = 600; // a design big enough that the arc would ask for letters past the font's max
    const [ic, t] = tpl('name-arch').build({ name: 'Li', icon: 'paw' }, mm, tplColors(RED), m) as [
      DraftObject,
      DraftText,
    ];
    expect(t._asked).toBeDefined(); // the word was held back
    const base = Math.max((ic as { w: number }).w, (ic as { h: number }).h) / 2 + mm * 0.05;
    expect(t.radius).toBeCloseTo(base + t.size * 0.36, 6);
  });

  it('Frame with "Emma" on the jumbo hoop: the frame follows the letters held at their max (R12)', () => {
    const T = tpl('name-frame');
    const hp = hoopById('jumbo');
    const vals = { name: 'Emma' };
    const ratio = (objs: DraftObject[]) => {
      const e = objs.map((o) => aabb(o as DesignObject, m));
      const t = objs.findIndex((o) => o.type === 'text');
      const f = objs.findIndex((o) => o.type === 'shape');
      return (e[f]![2] - e[f]![0]) / (e[t]![3] - e[t]![1]);
    };
    const now = buildTemplate(T, vals, hp, RED, m);
    const old = T.build(vals, Math.min(hp.w, hp.h) * 0.9, tplColors(RED), m);
    const oldW = aabb(old[0] as DesignObject, m);
    const nowW = aabb(now[0] as DesignObject, m);
    expect(nowW[2] - nowW[0]).toBeLessThan((oldW[2] - oldW[0]) * 0.95);
    // the proportions of a layout small enough that its letters are under Violin Serif's max, but
    // big enough that they stay in Violin Serif (smaller ones step down to another serif, #109)
    let ref: DraftObject[] | undefined;
    for (let mm = 40; mm <= 200 && !ref; mm += 2) {
      const objs = T.build(vals, mm, tplColors(RED), m);
      const t = objs.find((o): o is DraftText => o.type === 'text')!;
      if (t.font === 'violin_serif' && t._asked === undefined) ref = objs;
    }
    expect(ref).toBeDefined();
    expect(ratio(now)).toBeGreaterThan(ratio(ref!) * 0.85);
    expect(ratio(now)).toBeLessThan(ratio(ref!) * 1.15);
  });

  it('no template leaves a runtime _asked key on a jumbo hoop, and the sampler is unchanged', () => {
    const hp = hoopById('jumbo');
    for (const T of TEMPLATES)
      for (const o of buildTemplate(T, {}, hp, RED, m))
        expect(Object.keys(o).filter((k) => k.startsWith('_'))).toEqual([]);
    const s = TEMPLATES.find((t) => t.id === 'sampler')!;
    const built = buildTemplate(s, {}, hp, RED, m);
    const raw = s.build({}, Math.min(hp.w, hp.h) * 0.9, tplColors(RED), m);
    expect(built).toHaveLength(raw.length);
    // #81: the sampler is fixed, so building only centres it: every object is the raw one moved by
    // the same amount, with nothing else changed (sizes, widths, colours, outlines)
    const dx = built[0]!.x - raw[0]!.x;
    const dy = built[0]!.y - raw[0]!.y;
    built.forEach((o, i) => {
      const r = raw[i]!;
      expect(o.x - r.x).toBeCloseTo(dx, 9);
      expect(o.y - r.y).toBeCloseTo(dy, 9);
      const unplaced = (q: object) => {
        const c: Record<string, unknown> = { ...q };
        for (const k of ['x', 'y', '_asked']) delete c[k];
        return c;
      };
      expect(unplaced(o)).toEqual(unplaced(r));
      if (o.type === 'text') expect(o.size).toBe((raw[i] as DraftText).size);
    });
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

  it('a name of only spaces counts as empty in Hearts, Stars and Stacked (#75)', () => {
    const texts = (id: string, vals: Record<string, string>) =>
      buildTemplate(tpl(id), vals, hoopById('medium'), RED, m).filter((o) => o.type === 'text');
    expect(buildTemplate(tpl('name-hearts'), { name: '   ' }, hoopById('medium'), RED, m)).toEqual(
      [],
    );
    expect(buildTemplate(tpl('name-stars'), { name: '   ' }, hoopById('medium'), RED, m)).toEqual(
      [],
    );
    const stacked = buildTemplate(
      tpl('name-stacked'),
      { first: 'Olivia', last: '  ' },
      hoopById('medium'),
      RED,
      m,
    );
    // no rule between the names when there is only one name
    expect(stacked.filter((o) => o.type === 'shape')).toEqual([]);
    expect(texts('name-stacked', { first: 'Olivia', last: '  ' })).toHaveLength(1);
  });
});
