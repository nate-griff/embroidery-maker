// Font licences (L§5.3): the `font_license` field is unreliable, so it is normalised and checked
// against the LICENSE text. A disagreement fails the build until `LICENSE_OVERRIDES` resolves it.

import { FontBuildError } from './classify';
import { LICENSE_OVERRIDES } from './overrides';

const NORMALISED: Record<string, string> = {
  'SIL Open Font License v1.1': 'SIL Open Font License v1.1',
  'SIL Open Font License 1.1': 'SIL Open Font License v1.1',
  'SCC-BY-SA 4.0': 'CC BY-SA 4.0',
  'SCC-BY-SA 2.5': 'CC BY-SA 2.5',
  'SCC-BY-ND 4.0': 'CC BY-ND 4.0',
  'CC BY-NC-SA 4.0': 'CC BY-NC-SA 4.0',
  'Public Domain': 'Public Domain',
  'Mublic Domain': 'Public Domain',
};

/** Every licence name the bundle may carry: the values `normaliseLicense` returns. */
export const NORMALISED_LICENSES: ReadonlySet<string> = new Set(Object.values(NORMALISED));

/** Fixes the known typos of the `font_license` field; an unknown value throws. */
export function normaliseLicense(field: string): string {
  const normalised = NORMALISED[field.trim()];
  if (normalised === undefined) {
    throw new FontBuildError(`unknown font_license ${JSON.stringify(field)}`);
  }
  return normalised;
}

/** What the LICENSE text says about commercial use, derivatives and the GPL. */
export function scanLicenseText(text: string): { nc: boolean; nd: boolean; gpl: boolean } {
  return {
    nc: /NonCommercial|BY-NC|\bNC\b/.test(text),
    nd: /NoDerivatives|BY-ND|\bND\b/.test(text),
    gpl: /GPL/.test(text),
  };
}

export interface ResolvedLicense {
  license: string;
  commercialUse: boolean;
  noDerivatives: boolean;
}

/**
 * The licence of font `id`: `LICENSE_OVERRIDES[id]` wins, else the normalised field decides and
 * any disagreement with the scan of the LICENSE text throws. An override still has the
 * non-commercial and no-derivatives scan: it settles a GPL false positive, so a LICENSE that
 * starts to forbid commercial use or derivatives (an upstream bump) fails the build (#45).
 */
export function resolveLicense(id: string, field: string, text: string): ResolvedLicense {
  const override = LICENSE_OVERRIDES[id];
  if (override) {
    const scan = scanLicenseText(text);
    const stricter = [
      scan.nc && override.commercialUse ? 'nc' : null,
      scan.nd && !override.noDerivatives ? 'nd' : null,
    ].filter((k) => k !== null);
    if (stricter.length > 0) {
      throw new FontBuildError(
        `the LICENSE text is stricter than the LICENSE_OVERRIDES entry on ${stricter.join(', ')}; check it again`,
        { font: id },
      );
    }
    return { ...override };
  }
  const license = normaliseLicense(field);
  const fromField = {
    nc: /BY-NC/.test(license),
    nd: /BY-ND/.test(license),
    gpl: false,
  };
  const scan = scanLicenseText(text);
  const disagree = (['nc', 'nd', 'gpl'] as const).filter((k) => scan[k] !== fromField[k]);
  if (disagree.length > 0) {
    throw new FontBuildError(
      `font_license ${JSON.stringify(field)} disagrees with the LICENSE text on ${disagree.join(', ')}; add a LICENSE_OVERRIDES entry once checked`,
      { font: id },
    );
  }
  return { license, commercialUse: !fromField.nc, noDerivatives: fromField.nd };
}
