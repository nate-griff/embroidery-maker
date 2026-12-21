// I2 (Stage 8c fix wave): R12's rebuild shrinks the frame with the letters held at their font's
// largest size, but never pushes another text below its font's smallest size.
import { INKSTITCH_CATALOG } from '@em/engine';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ensureFonts } from '../../src/canvas/fonts';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import { HOOPS, type Hoop } from '../../src/doc/model';
import { buildTemplate, fitTemplate, TEMPLATES } from '../../src/templates/build';
import {
  isSmallHoop,
  minSize,
  tplColors,
  withSiblings,
  type DraftObject,
  type DraftText,
  type Template,
} from '../../src/templates/helpers';

vi.mock('../../src/fonts/load', async (orig) => {
  const { diskFonts } = await import('./fontsFromDisk');
  return diskFonts(await orig());
});

const m: TextMeasurer = { width: (t) => t.length * 50 };
const RED: [number, number, number] = [200, 30, 40];
const EXAMPLES = ['mono-script', 'mono-est', 'name-stacked', 'name-varsity'];

beforeAll(async () => {
  // Ink/Stitch fonts from disk; legacy fonts have no size range and measure with `m`.
  const fonts = withSiblings([...new Set(TEMPLATES.flatMap((t) => t.fonts))]).filter((f) =>
    INKSTITCH_CATALOG.fonts.some((e) => e.id === f),
  );
  expect(await ensureFonts(fonts)).toBe(true);
});

const textsOf = (objs: DraftObject[]) => objs.filter((o): o is DraftText => o.type === 'text');

/** The template as it was before R12: built at the full m, then fitted to the hoop. */
function withoutR12(T: Template, hoop: Hoop): DraftText[] {
  const v: Record<string, string> = {};
  for (const f of T.fields) v[f.k] = f.bigHoopsOnly && isSmallHoop(hoop) ? '' : f.def;
  const built = T.build(v, Math.min(hoop.w, hoop.h) * 0.9, tplColors(RED), m).filter(
    (o) => o.type !== 'text' || o.text.trim() !== '',
  );
  return textsOf(fitTemplate(T, built, hoop, m));
}

describe('minSize', () => {
  it("is a catalog font's smallest sewable size, and 0 for legacy fonts", () => {
    expect(minSize('roman_ags')).toBeGreaterThan(0);
    expect(minSize('tt_masters')).toBeGreaterThan(0);
    expect(minSize('fredoka')).toBe(0);
  });
});

describe('R12 never shrinks a text below its font minimum', () => {
  const cases = TEMPLATES.filter((T) => !T.fixed).flatMap((T) =>
    HOOPS.map((h) => [T.id, h.id, T, h] as const),
  );

  it.each(cases)('%s on %s', (_t, _h, T, hoop) => {
    const now = textsOf(buildTemplate(T, {}, hoop, RED, m));
    const before = withoutR12(T, hoop);
    expect(now.map((t) => t.text)).toEqual(before.map((t) => t.text));
    now.forEach((t, i) => {
      const floor = Math.min(before[i]!.size, minSize(t.font), minSize(before[i]!.font));
      expect(t.size, `${T.id} "${t.text}" in ${t.font}`).toBeGreaterThanOrEqual(floor - 1e-6);
    });
  });

  it.each(EXAMPLES)('%s keeps every text at or above its font minimum on every hoop', (id) => {
    const T = TEMPLATES.find((t) => t.id === id)!;
    for (const hoop of HOOPS) {
      const before = withoutR12(T, hoop);
      textsOf(buildTemplate(T, {}, hoop, RED, m)).forEach((t, i) => {
        // only a text that started below its minimum may end below it
        if (before[i]!.size < minSize(before[i]!.font) - 1e-6) return;
        expect(t.size, `${id} "${t.text}" on ${hoop.id}`).toBeGreaterThanOrEqual(
          minSize(t.font) - 1e-6,
        );
      });
    }
  });

  it('name-varsity on Jumbo still shrinks its frame, with JACKSON at its font minimum', () => {
    const T = TEMPLATES.find((t) => t.id === 'name-varsity')!;
    const jumbo = HOOPS.find((h) => h.id === 'jumbo')!;
    const now = textsOf(buildTemplate(T, {}, jumbo, RED, m));
    const name = now.find((t) => t.text === 'JACKSON')!;
    expect(name.size).toBeGreaterThanOrEqual(minSize(name.font) - 1e-6);
    expect(name.size).toBeLessThan(minSize(name.font) * 1.05);
  });
});

describe('default words on the Medium hoop (#73, #109)', () => {
  const medium = HOOPS.find((h) => h.id === 'medium')!;

  it.each(TEMPLATES.map((T) => [T.id, T] as const))(
    "%s sews every letter at or above its font's smallest size",
    (_id, T) => {
      for (const t of textsOf(buildTemplate(T, {}, medium, RED, m)))
        expect(t.size, `${T.id} "${t.text}" in ${t.font}`).toBeGreaterThanOrEqual(
          minSize(t.font) - 1e-6,
        );
    },
  );

  it('keeps the original fonts where they fit: Frame on Oval and Jumbo, Seal on Jumbo, Hearts', () => {
    const fontOf = (id: string, hoop: string, text: string) =>
      textsOf(
        buildTemplate(
          TEMPLATES.find((t) => t.id === id)!,
          {},
          HOOPS.find((h) => h.id === hoop)!,
          RED,
          m,
        ),
      ).find((t) => t.text === text)!.font;
    expect(fontOf('name-frame', 'oval', 'Henry')).toBe('violin_serif');
    expect(fontOf('name-frame', 'jumbo', 'Henry')).toBe('violin_serif');
    expect(fontOf('name-frame', 'medium', 'Henry')).toBe('dejavufont');
    expect(fontOf('seal', 'jumbo', 'Mrs. Lee')).toBe('mam_script');
    expect(fontOf('seal', 'medium', 'Mrs. Lee')).toBe('pacificlo_tiny');
    expect(fontOf('name-hearts', 'medium', 'Grandma')).toBe('pacificlo');
  });

  it("the seal is sized by the hoop: a middle word held at its font's largest size doesn't shrink it", () => {
    const oval = HOOPS.find((h) => h.id === 'oval')!;
    const T = TEMPLATES.find((t) => t.id === 'seal')!;
    const objs = buildTemplate(T, {}, oval, RED, m);
    const seal = objs.find((o) => o.type === 'shape' && o.kind === 'seal')!;
    const v: Record<string, string> = {};
    for (const f of T.fields) v[f.k] = f.def;
    const full = fitTemplate(
      T,
      T.build(v, Math.min(oval.w, oval.h) * 0.9, tplColors(RED), m),
      oval,
      m,
    );
    const fullSeal = full.find((o) => o.type === 'shape' && o.kind === 'seal')!;
    expect(seal.type === 'shape' && fullSeal.type === 'shape' && seal.w).toBeCloseTo(
      fullSeal.type === 'shape' ? fullSeal.w : 0,
      6,
    );
  });
});

describe('default words on every hoop but Small (#125)', () => {
  const cases = HOOPS.filter((h) => h.id !== 'small').flatMap((h) =>
    TEMPLATES.map((T) => [T.id, h.id, T, h] as const),
  );

  it.each(cases)(
    "%s on %s sews every letter at or above its font's smallest size",
    (_t, _h, T, hoop) => {
      for (const t of textsOf(buildTemplate(T, {}, hoop, RED, m)))
        expect(t.size, `${T.id} "${t.text}" in ${t.font}`).toBeGreaterThanOrEqual(
          minSize(t.font) - 1e-6,
        );
    },
  );

  it('the arched name keeps Caffeine where it fits and steps down to Geneva Rounded where it would not', () => {
    const T = TEMPLATES.find((t) => t.id === 'name-arch')!;
    const fontOn = (hoop: string) =>
      textsOf(
        buildTemplate(
          T,
          {},
          HOOPS.find((h) => h.id === hoop)!,
          RED,
          m,
        ),
      )[0]!.font;
    expect(fontOn('oval')).toBe('geneva_rounded');
    expect(fontOn('140x200')).toBe('geneva_rounded');
    expect(fontOn('200x300')).toBe('caffeine_KOR');
  });
});

describe('default words on the Small hoop (#125)', () => {
  const small = HOOPS.find((h) => h.id === 'small')!;
  // Each word that steps down to a smaller font of its own style (or is nudged a little) on Small,
  // and the font it sews in there.
  const FIXED: [string, string, string][] = [
    ['mono-heart', 'A', 'apex_simple_small_AGS'],
    ['mono-heart', 'J', 'apex_simple_small_AGS'],
    ['mono-heart', 'B', 'apex_simple_small_AGS'],
    ['name-arch', 'Lucy', 'caffeine_tiny'],
    ['name-stacked', 'Olivia', 'pacificlo_tiny'],
    ['name-stars', 'Ava', 'pacificlo'],
    ['name-varsity', 'JACKSON', 'emilio_20_simple_small'],
    ['patch-round', 'ADVENTURE', 'excalibur_small'],
    ['patch-round', 'CLUB', 'excalibur_small'],
    ['shield', 'K', 'dejavufont'],
    ['ticket', 'ADMIT ONE', 'excalibur_small'],
    ['speech', 'Hello!', 'excalibur_small'],
  ];

  it.each(FIXED)('%s\'s "%s" sews in %s at or above its smallest size', (id, text, font) => {
    const T = TEMPLATES.find((t) => t.id === id)!;
    const t = textsOf(buildTemplate(T, {}, small, RED, m)).find((o) => o.text === text)!;
    expect(t.font).toBe(font);
    expect(t.size).toBeGreaterThanOrEqual(minSize(t.font) - 1e-6);
  });

  it('a varsity name with a letter Emilio 20 Simple Small lacks steps past it to Excalibur small', () => {
    const T = TEMPLATES.find((t) => t.id === 'name-varsity')!;
    const t = textsOf(buildTemplate(T, { name: "O'Brien" }, small, RED, m))[0]!;
    expect(t.text).toBe("O'BRIEN");
    expect(t.font).toBe('excalibur_small');
  });

  it("every other template sews every letter at or above its font's smallest size: second lines are left out", () => {
    for (const T of TEMPLATES.filter((t) => t.id !== 'tag'))
      for (const t of textsOf(buildTemplate(T, {}, small, RED, m)))
        expect(t.size, `${T.id} "${t.text}" in ${t.font}`).toBeGreaterThanOrEqual(
          minSize(t.font) - 1e-6,
        );
  });

  it.each([
    ['mono-est', ['M'], ['THE MILLERS', 'EST. 2025', 'M']],
    ['mono-script', ['E'], ['E', 'ELIZABETH']],
    ['name-stacked', ['Olivia'], ['Olivia', 'BENNETT']],
    ['seal', ['Mrs. Lee'], ['BEST TEACHER', '2025', 'Mrs. Lee']],
    ['ticket', ['ADMIT ONE'], ['ADMIT ONE', 'Movie night']],
  ] as const)(
    '%s keeps only its main words on Small, and all of them on Medium',
    (id, onSmall, onMedium) => {
      const T = TEMPLATES.find((t) => t.id === id)!;
      const words = (hoop: Hoop) => textsOf(buildTemplate(T, {}, hoop, RED, m)).map((t) => t.text);
      expect(words(small)).toEqual(onSmall);
      expect(words(HOOPS.find((h) => h.id === 'medium')!)).toEqual(onMedium);
      // a custom hoop smaller than Medium counts as small
      expect(words({ id: '80x90', w: 80, h: 90 })).toEqual(onSmall);
    },
  );

  it("the seal's middle word gets more of the disc when the ring has no words", () => {
    const T = TEMPLATES.find((t) => t.id === 'seal')!;
    const mid = (vals: Record<string, string>) =>
      textsOf(
        buildTemplate(
          T,
          vals,
          HOOPS.find((h) => h.id === 'medium')!,
          RED,
          m,
        ),
      ).find((t) => t.text === 'Mrs. Lee')!.size;
    expect(mid({ top: '', bot: '' })).toBeGreaterThan(mid({}));
  });

  it('only the tag is still made for bigger hoops, and says so on Small', () => {
    expect(TEMPLATES.filter((t) => t.smallNote).map((t) => t.id)).toEqual(['tag']);
  });
});
