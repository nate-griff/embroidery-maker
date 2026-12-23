// #68: "Sews best" fonts made in several colours sew in them, colour sorted, unless switched off.
import { beforeAll, describe, expect, it } from 'vitest';
import { PEN_COLORS, nearestPenColor } from '../../src/design/palette';
import {
  DESIGN_APP,
  DESIGN_VERSION,
  type DesignDoc,
  type TextObject,
} from '../../src/design/types';
import { readDesignFile, writeDesignFile } from '../../src/design/file';
import { planDesign } from '../../src/designPlan/plan';
import { inkstitchTextLetters, usesFontColors } from '../../src/designPlan/text';
import { loadGeometry } from '../../src/geometry/geos';
import { INKSTITCH_CATALOG } from '../../src/design/fontIds';
import {
  colorSortKey,
  fontColors,
  loadedFontColors,
  UNSORTED_INDEX,
} from '../../src/lettering/fontColors';
import { loadOutlineLibs } from '../../src/outline';
import type { BundleElement } from '../../src/lettering/bundle';
import type { RGB } from '../../src/plan/types';
import { bundledFont } from '../lettering/helpers';
import { diskFonts } from './fonts';

const TIMEOUT = 120_000;
beforeAll(async () => {
  await loadGeometry();
  await loadOutlineLibs();
}, TIMEOUT);

const MULTI = [
  'decadent_flowers_monogram',
  'initials_XL',
  'kum_tsoan_AGS',
  'circular_3letters_monogram',
  'initials_medium',
];
const NEAR_ONE = ['dejavufont', 'dinomouse72', 'invercelia', 'roman_ags'];
const BLACK: RGB = [20, 20, 20];

const text = (over: Partial<TextObject>): TextObject => ({
  id: 1,
  type: 'text',
  text: 'ABC',
  font: 'kum_tsoan_AGS',
  size: 40,
  color: BLACK,
  arch: 0,
  filled: true,
  outline: false,
  outlineColor: BLACK,
  outlineW: 1.5,
  shadow: false,
  shadowColor: BLACK,
  x: 0,
  y: 0,
  rot: 0,
  ...over,
});

const doc = (o: TextObject): DesignDoc => ({
  app: DESIGN_APP,
  v: DESIGN_VERSION,
  name: 'test',
  hoop: 'oval',
  fabric: 'woven',
  objects: [o],
});

/** The plan's thread changes (colour blocks less one). */
async function changes(o: TextObject): Promise<{ changes: number; threads: RGB[] }> {
  const r = await planDesign(doc(o), { fonts: diskFonts });
  return { changes: r.stats.colors - 1, threads: r.plan.threads.map((t) => t.rgb) };
}

describe('which fonts are multicolour', () => {
  it('marks exactly the five fonts made in several colours, in catalog.json too', () => {
    const marked = INKSTITCH_CATALOG.fonts.filter((f) => f.colors !== undefined).map((f) => f.id);
    expect(marked.sort()).toEqual([...MULTI].sort());
    for (const f of INKSTITCH_CATALOG.fonts) {
      const c = loadedFontColors(bundledFont(f.id));
      expect(c.multicolor, f.id).toBe(MULTI.includes(f.id));
      if (c.multicolor) expect(f.colors).toEqual(c.colors);
    }
  });

  it('colour 1 is the colour most letters are made in', () => {
    const first = (id: string) => loadedFontColors(bundledFont(id)).colors[0];
    expect(first('kum_tsoan_AGS')).toBe('#000000');
    expect(first('initials_XL')).toBe('#000000');
    expect(first('initials_medium')).toBe('#000000');
    expect(first('circular_3letters_monogram')).toBe('#4e2990');
    // equal in glyphs and elements: first in stitch order
    expect(first('decadent_flowers_monogram')).toBe('#ed171f');
  });

  it('a near-black second colour or a stray element is not a second thread', () => {
    const el = (color: string) => ({ kind: 'fill' as const, d: 'M0 0Z', color, attrs: {} });
    const g = (name: string, ...colors: string[]) => ({
      name,
      width: 1,
      minX: 0,
      baseline: 0,
      bbox: [0, 0, 1, 1] as [number, number, number, number],
      elements: colors.map(el),
    });
    expect(fontColors([g('a', '#000000'), g('b', '#260605'), g('c', '#260605')]).multicolor).toBe(
      false,
    );
    expect(fontColors([g('a', '#000000'), g('b', '#000000', '#ff0000')]).multicolor).toBe(false);
    expect(
      fontColors([g('a', '#000000', '#ff0000'), g('b', '#ff0000', '#000000')]).multicolor,
    ).toBe(true);
  });
});

describe('colour sort keys', () => {
  it('use color_sort_index where the font has it, an element without one last', () => {
    const font = bundledFont('circular_3letters_monogram');
    const key = colorSortKey(font.ltr.order.map((n) => font.ltr.glyphs.get(n)!));
    const at = (idx?: string): BundleElement => ({
      kind: 'fill',
      d: 'M0 0Z',
      color: '#000000',
      attrs: idx === undefined ? {} : { 'inkstitch:color_sort_index': idx },
    });
    expect(key(at(''))).toBe(UNSORTED_INDEX);
    expect(key(at('0'))).toBe(0);
    expect(key(at('2'))).toBe(2);
    expect(key(at())).toBe(UNSORTED_INDEX);
  });

  it('follow the letters own colour order where the font has no index (Initials XL)', () => {
    const font = bundledFont('initials_XL');
    const key = loadedFontColors(font).sortKey;
    const el = (color: string) => ({ kind: 'fill' as const, d: 'M0 0Z', color, attrs: {} });
    // 39 of its 40 two-colour letters stitch the blue first
    expect(key(el('#0a55a3'))).toBeLessThan(key(el('#000000')));
  });
});

describe('planning in the font colours', () => {
  // before #68 every letter sewed in the text colour; colour sorted, each colour sews once
  it.each([
    // [font, text, thread changes with the font's colours] (without the colour sort: 8, 5 and 2)
    ['kum_tsoan_AGS', 'ABC', 2],
    ['decadent_flowers_monogram', 'ABC', 1],
    ['initials_XL', 'ABC', 1],
  ] as const)(
    '%s "%s" sews each colour once: %i thread changes, 0 switched off',
    async (font, t, n) => {
      const on = await changes(text({ font, text: t }));
      expect(on.changes).toBe(n);
      const off = await changes(text({ font, text: t, fontColors: false }));
      expect(off.changes).toBe(0);
      expect(off.threads).toEqual([BLACK]);
      // colour 1 is the text's colour; every other thread is a palette thread
      expect(on.threads).toContainEqual(BLACK);
      for (const c of on.threads)
        expect(PEN_COLORS.some((p) => p.every((v, i) => v === c[i]))).toBe(true);
    },
    TIMEOUT,
  );

  it(
    'colour 1 follows the text colour',
    async () => {
      const red: RGB = [200, 30, 40];
      const r = await changes(text({ font: 'kum_tsoan_AGS', text: 'A', color: [50, 100, 200] }));
      // #ff0000 → the palette red, #00ff00 → a palette green, #000000 (colour 1) → the text colour
      expect(r.threads[0]).toEqual(red);
      expect(r.threads[2]).toEqual([50, 100, 200]);
    },
    TIMEOUT,
  );

  it(
    'Circular 3 Letters Monogram sews its outer letters, then the middle one',
    async () => {
      const on = await changes(text({ font: 'circular_3letters_monogram', text: 'ABC' }));
      expect(on.changes).toBe(1);
      const off = await changes(
        text({ font: 'circular_3letters_monogram', text: 'ABC', fontColors: false }),
      );
      expect(off.changes).toBe(0);
    },
    TIMEOUT,
  );

  it.each(NEAR_ONE)(
    '%s stays one colour, in its unsorted order',
    (font) => {
      const f = bundledFont(font);
      const o = text({ font, text: 'Ab' });
      expect(usesFontColors(f, o)).toBe(false);
      const a = inkstitchTextLetters(f, o).elements;
      const b = inkstitchTextLetters(f, { ...o, fontColors: false }).elements;
      expect(a).toEqual(b);
      for (const e of a) expect(e.color.rgb).toEqual(BLACK);
    },
    TIMEOUT,
  );

  it('the other colours map to the nearest palette thread', () => {
    expect(nearestPenColor([255, 0, 0])).toEqual([200, 30, 40]);
    expect(nearestPenColor([20, 20, 20])).toEqual([20, 20, 20]);
  });
});

describe('the design file', () => {
  it('keeps fontColors, and drops one that is not true or false', () => {
    for (const v of [true, false]) {
      const back = readDesignFile(writeDesignFile(doc(text({ fontColors: v })))).doc;
      expect((back.objects[0] as TextObject).fontColors).toBe(v);
    }
    const none = readDesignFile(writeDesignFile(doc(text({})))).doc;
    expect('fontColors' in none.objects[0]!).toBe(false);
    const bad = JSON.parse(writeDesignFile(doc(text({})))) as {
      objects: Record<string, unknown>[];
    };
    bad.objects[0]!.fontColors = 'yes';
    const read = readDesignFile(JSON.stringify(bad)).doc;
    expect('fontColors' in read.objects[0]!).toBe(false);
  });
});
