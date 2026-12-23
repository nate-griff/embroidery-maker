import { describe, expect, it } from 'vitest';
import { FontBuildError } from '../../scripts/fonts/classify';
import { normaliseLicense, resolveLicense, scanLicenseText } from '../../scripts/fonts/license';

describe('normaliseLicense', () => {
  it.each([
    ['SIL Open Font License v1.1', 'SIL Open Font License v1.1'],
    ['SIL Open Font License 1.1', 'SIL Open Font License v1.1'],
    ['SCC-BY-SA 4.0', 'CC BY-SA 4.0'],
    ['SCC-BY-SA 2.5', 'CC BY-SA 2.5'],
    ['SCC-BY-ND 4.0', 'CC BY-ND 4.0'],
    ['CC BY-NC-SA 4.0', 'CC BY-NC-SA 4.0'],
    ['Public Domain', 'Public Domain'],
    ['Mublic Domain', 'Public Domain'],
  ])('%s', (field, expected) => {
    expect(normaliseLicense(field)).toBe(expected);
  });

  it('throws for an unknown licence', () => {
    expect(() => normaliseLicense('MIT')).toThrow(FontBuildError);
  });
});

describe('scanLicenseText', () => {
  it('finds NC, ND and GPL', () => {
    expect(scanLicenseText('Attribution-NonCommercial')).toEqual({
      nc: true,
      nd: false,
      gpl: false,
    });
    expect(scanLicenseText('CC BY-ND 4.0')).toEqual({ nc: false, nd: true, gpl: false });
    expect(scanLicenseText('GNU GPL v3')).toEqual({ nc: false, nd: false, gpl: true });
    expect(scanLicenseText('and the fonts')).toEqual({ nc: false, nd: false, gpl: false });
  });
});

describe('resolveLicense', () => {
  it('throws when the text disagrees with the field', () => {
    expect(() => resolveLicense('x', 'SIL Open Font License v1.1', 'CC BY-NC-SA 4.0')).toThrow(
      /font x.*disagrees/,
    );
    expect(() => resolveLicense('x', 'SIL Open Font License v1.1', 'GNU GPL')).toThrow(
      FontBuildError,
    );
  });

  it('marks NC fonts as not commercial', () => {
    expect(resolveLicense('x', 'CC BY-NC-SA 4.0', 'Attribution-NonCommercial-ShareAlike')).toEqual({
      license: 'CC BY-NC-SA 4.0',
      commercialUse: false,
      noDerivatives: false,
    });
  });

  it('marks ND fonts', () => {
    expect(resolveLicense('x', 'SCC-BY-ND 4.0', 'Attribution-NoDerivatives')).toEqual({
      license: 'CC BY-ND 4.0',
      commercialUse: true,
      noDerivatives: true,
    });
  });

  it('lets a LICENSE_OVERRIDES entry win over the scan', () => {
    expect(
      resolveLicense(
        'decadent_flowers_monogram',
        'SIL Open Font License v1.1',
        'licensed under the OFL; Libertine is also under GPL',
      ),
    ).toEqual({ license: 'SIL Open Font License v1.1', commercialUse: true, noDerivatives: false });
  });

  it('still fails an override whose LICENSE turns non-commercial or no-derivatives (#45)', () => {
    expect(() =>
      resolveLicense(
        'decadent_flowers_monogram',
        'SIL Open Font License v1.1',
        'OFL; GPL; now Attribution-NonCommercial-NoDerivatives',
      ),
    ).toThrow(/stricter than the LICENSE_OVERRIDES entry on nc, nd/);
  });

  it('accepts an unremarkable OFL', () => {
    expect(
      resolveLicense('x', 'SIL Open Font License 1.1', 'This font is licensed under OFL'),
    ).toEqual({
      license: 'SIL Open Font License v1.1',
      commercialUse: true,
      noDerivatives: false,
    });
  });
});
