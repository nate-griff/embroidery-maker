// The safe minimum size of legacy fonts (K§4.3): a per-fabric stroke floor, the font's measured thin
// stroke (catalog `metrics.thinEm`, written by scripts/legacy-metrics.ts) and the "best large" hint.
import { describe, expect, it, vi } from 'vitest';
import { FABRICS } from '../../src/design/fabrics';
import type { LegacyFontEntry } from '../../src/legacyfonts/catalog';
import { LEGACY_FONTS } from '../../src/legacyfonts/catalog';
import { legacyBestLarge, legacyMinSizeMM, minStrokeMM } from '../../src/legacyfonts/minSize';
import { LETTER_HEIGHT_RATIO } from '../../src/safety/checks';

// Two stub entries beside the real catalog, so the rule is tested on exact numbers.
vi.mock('../../src/legacyfonts/catalog', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/legacyfonts/catalog')>();
  const base = real.legacyFont('fredoka')!;
  const stub = (id: string, thinEm: number): LegacyFontEntry => ({
    ...base,
    id,
    metrics: { thinEm, medEm: 0.3, thickEm: 0.4 },
  });
  const stubs = new Map([
    ['stub-thin', stub('stub-thin', 0.025)],
    ['stub-thick', stub('stub-thick', 0.2)],
    ['stub-unmeasured', { ...stub('stub-unmeasured', 0.1), metrics: null }],
  ]);
  return { ...real, legacyFont: (id: string) => stubs.get(id) ?? real.legacyFont(id) };
});

const woven = FABRICS.woven;
const DIDONES = [
  'abril-fatface',
  'playfair-display',
  'cinzel',
  'cinzel-decorative',
  'dm-serif-display',
  'rozha-one',
];

describe('minStrokeMM', () => {
  it('is minLetter / 5: 1.0 mm on woven, 1.6 mm on towel', () => {
    expect(minStrokeMM(FABRICS.woven)).toBe(1.0);
    expect(minStrokeMM(FABRICS.knit)).toBe(1.2);
    expect(minStrokeMM(FABRICS.towel)).toBe(1.6);
  });
});

describe('legacyMinSizeMM', () => {
  it('is set by the thin strokes when they are thinner than the letter rule allows', () => {
    expect(legacyMinSizeMM('stub-thin', woven)).toBe(40);
  });

  it('is the letter rule (minLetter / 0.7) when the strokes are thick enough', () => {
    expect(legacyMinSizeMM('stub-thick', woven)).toBe(5 / 0.7);
    expect(legacyMinSizeMM('stub-thick', woven)).toBe(woven.minLetter / LETTER_HEIGHT_RATIO);
  });

  it('scales with the fabric', () => {
    expect(legacyMinSizeMM('stub-thin', FABRICS.towel)).toBeCloseTo(64, 10);
  });

  it('is null for Ink/Stitch fonts (they have their own min_scale), unknown ids and unmeasured fonts', () => {
    expect(legacyMinSizeMM('caffeine_KOR', woven)).toBeNull();
    expect(legacyMinSizeMM('nope', woven)).toBeNull();
    expect(legacyMinSizeMM('stub-unmeasured', woven)).toBeNull();
  });
});

describe('legacyBestLarge', () => {
  it('is true when the woven minimum size is over 25 mm', () => {
    expect(legacyBestLarge('stub-thin')).toBe(true);
    expect(legacyBestLarge('stub-thick')).toBe(false);
    expect(legacyBestLarge('caffeine_KOR')).toBe(false);
    expect(legacyBestLarge('stub-unmeasured')).toBe(false);
  });
});

describe('the measured catalog (K§1.7, K§4.3)', () => {
  const sizes = LEGACY_FONTS.map((f) => ({ id: f.id, woven: legacyMinSizeMM(f.id, woven) }));

  it('has a woven minimum size for every font', () => {
    for (const s of sizes) expect(s.woven, s.id).toEqual(expect.any(Number));
  });

  it('needs bungee-shade larger than 60 mm on woven (its shading lines are hairlines)', () => {
    expect(legacyMinSizeMM('bungee-shade', woven)).toBeGreaterThan(60);
  });

  it('marks all six didones best large', () => {
    for (const id of DIDONES) expect(legacyBestLarge(id), id).toBe(true);
  });

  it('marks the eight legacy thin fonts best large or close to it', () => {
    // K§1.3: legacy flagged them at 25.4 mm; K§1.7 measured 18-42 mm.
    for (const f of LEGACY_FONTS.filter((k) => k.legacyThin)) {
      expect(legacyMinSizeMM(f.id, woven)!, f.id).toBeGreaterThan(15);
    }
  });

  it('has at least 15 fonts limited only by minLetter on woven', () => {
    const letterOnly = sizes.filter((s) => s.woven === woven.minLetter / LETTER_HEIGHT_RATIO);
    expect(letterOnly.length).toBeGreaterThanOrEqual(15);
  });

  it('has a median woven minimum size between 10 and 16 mm', () => {
    const v = sizes.map((s) => s.woven!).sort((a, b) => a - b);
    const median = (v[(v.length - 1) >> 1]! + v[v.length >> 1]!) / 2;
    expect(median).toBeGreaterThanOrEqual(10);
    expect(median).toBeLessThanOrEqual(16);
  });
});
