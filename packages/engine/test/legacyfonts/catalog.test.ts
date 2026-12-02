import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LEGACY_FONT_CATS, LEGACY_FONTS, legacyFont } from '../../src/legacyfonts/catalog';

// the 76 legacy fonts as shipped files (K§1.1, K§1.5, K§1.7).
const PUBLIC = fileURLToPath(new URL('../../../../apps/web/public/', import.meta.url));

const APACHE = [
  'cherry-cream-soda',
  'chewy',
  'luckiest',
  'mountains-of-christmas',
  'permanent-marker',
  'satisfy',
  'special-elite',
  'ultra',
  'yellowtail',
];
const LEGACY_THIN = [
  'great-vibes',
  'allura',
  'parisienne',
  'alex-brush',
  'amatic-sc',
  'indie-flower',
  'architects-daughter',
  'monoton',
];

describe('legacy font catalog', () => {
  it('has 76 fonts with unique ids', () => {
    expect(LEGACY_FONTS).toHaveLength(76);
    expect(new Set(LEGACY_FONTS.map((f) => f.id)).size).toBe(76);
  });

  it('has the six categories in legacy order, with the legacy counts', () => {
    expect(LEGACY_FONT_CATS.map((c) => c.id)).toEqual([
      'bold',
      'fun',
      'classic',
      'script',
      'hand',
      'theme',
    ]);
    expect(LEGACY_FONT_CATS.map((c) => c.label)).toEqual([
      'Bold & block',
      'Fun & rounded',
      'Classic & elegant',
      'Script',
      'Handwritten',
      'Holiday & themed',
    ]);
    const counts = Object.fromEntries(
      LEGACY_FONT_CATS.map((c) => [c.id, LEGACY_FONTS.filter((f) => f.cat === c.id).length]),
    );
    expect(counts).toEqual({ bold: 13, fun: 17, classic: 10, script: 14, hand: 7, theme: 15 });
  });

  it('tags exactly nine fonts Apache-2.0 and the other 67 OFL-1.1', () => {
    const apache = LEGACY_FONTS.filter((f) => f.licence === 'Apache-2.0')
      .map((f) => f.id)
      .sort();
    expect(apache).toEqual([...APACHE].sort());
    expect(LEGACY_FONTS.filter((f) => f.licence === 'OFL-1.1')).toHaveLength(67);
  });

  it('ships every font file (WOFF2) and a non-empty licence file', () => {
    for (const f of LEGACY_FONTS) {
      expect(f.file).toBe(`fonts/legacy/${f.id}.woff2`);
      expect(f.licenceFile).toBe(`fonts/legacy/LICENSES/${f.id}.txt`);
      expect(f.fam).toBe(`EM ${f.id}`);
      expect(existsSync(PUBLIC + f.file), f.file).toBe(true);
      expect(
        readFileSync(PUBLIC + f.file)
          .subarray(0, 4)
          .toString('latin1'),
        f.file,
      ).toBe('wOF2');
      expect(existsSync(PUBLIC + f.licenceFile), f.licenceFile).toBe(true);
      expect(statSync(PUBLIC + f.licenceFile).size, f.licenceFile).toBeGreaterThan(0);
    }
  });

  it('keeps fredoka byte-identical to the legacy file', () => {
    const sha = createHash('sha256')
      .update(readFileSync(PUBLIC + 'fonts/legacy/fredoka.woff2'))
      .digest('hex');
    expect(sha.startsWith('ee61b48acab42fcf')).toBe(true);
  });

  it('totals 1,787,240 bytes of font files', () => {
    const total = LEGACY_FONTS.reduce((n, f) => n + statSync(PUBLIC + f.file).size, 0);
    expect(total).toBe(1_787_240);
  });

  it('flags exactly the eight legacy thin fonts', () => {
    expect(
      LEGACY_FONTS.filter((f) => f.legacyThin)
        .map((f) => f.id)
        .sort(),
    ).toEqual([...LEGACY_THIN].sort());
  });

  it('has measured metrics (0 < thin <= med <= thick, 4 decimals) and starts unreviewed', () => {
    const fourDp = (v: number) => Math.round(v * 1e4) / 1e4 === v;
    for (const f of LEGACY_FONTS) {
      const m = f.metrics;
      expect(m, f.id).not.toBeNull();
      expect(m!.thinEm, f.id).toBeGreaterThan(0);
      expect(m!.thinEm, f.id).toBeLessThanOrEqual(m!.medEm);
      expect(m!.medEm, f.id).toBeLessThanOrEqual(m!.thickEm);
      for (const v of [m!.thinEm, m!.medEm, m!.thickEm])
        expect(fourDp(v), `${f.id} ${v}`).toBe(true);
      expect(f.review).toBe('unreviewed');
    }
  });

  it('looks fonts up by id', () => {
    expect(legacyFont('fredoka')?.label).toBe('Fredoka');
    expect(legacyFont('nope')).toBeUndefined();
    expect(legacyFont('toString')).toBeUndefined();
  });
});
