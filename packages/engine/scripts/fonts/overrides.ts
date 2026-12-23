// Manual overrides of the font builder: licences the scan cannot settle and upstream author bugs.

import type { BundleGlyph } from '../../src/lettering/bundle';
import { FontBuildError } from './classify';

/** A resolved licence for a font whose field and LICENSE text disagree (L§5.3). */
export const LICENSE_OVERRIDES: Record<
  string,
  { license: string; commercialUse: boolean; noDerivatives: boolean }
> = {
  // The LICENSE grants the OFL 1.1 and only names the GPL as the upstream Linux Libertine's
  // other licence, so the scan's GPL hit is a false positive (checked by hand).
  decadent_flowers_monogram: {
    license: 'SIL Open Font License v1.1',
    commercialUse: true,
    noDerivatives: false,
  },
};

export interface AuthorBugOverride {
  font: string;
  variant: string;
  glyph: string;
  /** What to strip. Only `stop_after` exists; `stripKind` throws on anything else (#45). */
  strip: 'stop_after';
  reason: string;
}

export const AUTHOR_BUG_OVERRIDES: AuthorBugOverride[] = [
  {
    font: 'milli_marif_bold',
    variant: 'ltr',
    glyph: '2',
    strip: 'stop_after',
    reason: 'author bug: a stop inside a digit (L§5.4)',
  },
];

function matching(font: string, variant: string): AuthorBugOverride[] {
  return AUTHOR_BUG_OVERRIDES.filter((o) => o.font === font && o.variant === variant);
}

/** The override's `strip`, checked, so a new kind cannot be added without code that strips it. */
function stripKind(o: AuthorBugOverride): 'stop_after' {
  if (o.strip !== 'stop_after') {
    throw new FontBuildError(`author-bug override strips unknown ${JSON.stringify(o.strip)}`, {
      font: o.font,
      variant: o.variant,
      glyph: o.glyph,
    });
  }
  return o.strip;
}

function requireGlyph<G extends { name: string }>(o: AuthorBugOverride, glyphs: readonly G[]): G[] {
  const hits = glyphs.filter((g) => g.name === o.glyph);
  if (hits.length === 0) {
    throw new FontBuildError(`author-bug override matches no glyph (${o.reason})`, {
      font: o.font,
      variant: o.variant,
      glyph: o.glyph,
    });
  }
  return hits;
}

/**
 * Strips the flagged attribute and flag of every override for (`font`, `variant`) from `glyphs`,
 * in place. Throws when an entry matches no glyph, so a stale entry cannot go unnoticed.
 */
export function applyAuthorBugOverrides(
  font: string,
  variant: string,
  glyphs: BundleGlyph[],
): BundleGlyph[] {
  for (const o of matching(font, variant)) {
    stripKind(o);
    for (const glyph of requireGlyph(o, glyphs)) {
      for (const el of glyph.elements) {
        delete el.attrs['inkstitch:stop_after'];
        delete el.stopAfter;
      }
    }
  }
  return glyphs;
}

/** A glyph of the Python glyph dump (`dump_glyphs.py`), as far as the overrides touch it. */
export interface DumpGlyphLike {
  name: string;
  elements: {
    attributes: Record<string, string>;
    commands: { command: string }[];
    stop_after?: boolean;
  }[];
}

/**
 * The same overrides on dump-shaped data, for the verifier (Task 5): the dump keeps the
 * `inkstitch:stop_after` attribute, the `stop` command and the stop flag that the bundle drops. Strips them, in
 * place, and throws when an entry matches no glyph. The dump has one entry per glyph name; a
 * name repeated in the list is stripped everywhere.
 */
export function applyAuthorBugOverridesToDump(
  font: string,
  variant: string,
  glyphs: DumpGlyphLike[],
): DumpGlyphLike[] {
  for (const o of matching(font, variant)) {
    stripKind(o);
    for (const glyph of requireGlyph(o, glyphs)) {
      for (const el of glyph.elements) {
        delete el.attributes['inkstitch:stop_after'];
        el.commands = el.commands.filter((c) => c.command !== 'stop');
        // the flag upstream reads from both, gone with them
        el.stop_after = false;
      }
    }
  }
  return glyphs;
}
