// Test helpers for the lettering tests. The only place that reads font files (`node:fs`); engine
// src stays Node-free.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FONT_BUNDLE_VERSION, type BundleGlyph, type FontMeta } from '../../src/lettering/bundle';
import { loadFont, type LoadedFont } from '../../src/lettering/font';

const BUNDLE = fileURLToPath(
  new URL('../../../../apps/web/public/fonts/inkstitch/', import.meta.url),
);
const TEXT_FONTS = fileURLToPath(new URL('../corpus/text-fonts/', import.meta.url));

/** Raw parsed `font.json` and `glyphs.json` of a shipped or test-corpus font. */
export function bundledFiles(id: string): { meta: unknown; glyphs: unknown } {
  const dir = existsSync(join(BUNDLE, id)) ? join(BUNDLE, id) : join(TEXT_FONTS, id);
  return {
    meta: JSON.parse(readFileSync(join(dir, 'font.json'), 'utf8')),
    glyphs: JSON.parse(readFileSync(join(dir, 'glyphs.json'), 'utf8')),
  };
}

/** Loads a font from the shipped bundle, else from `test/corpus/text-fonts/<id>`. */
export function bundledFont(id: string): LoadedFont {
  const { meta, glyphs } = bundledFiles(id);
  return loadFont(meta, glyphs);
}

export interface SyntheticSpec {
  /** Glyph names, in bundle order; each gets one short stroke (none when listed in `empty`). */
  glyphs: string[];
  empty?: string[];
  rtl?: string[];
  defaultGlyph?: string;
  letterCase?: FontMeta['letterCase'];
}

function glyph(name: string, withElement: boolean): BundleGlyph {
  return {
    name,
    width: 10,
    minX: 0,
    baseline: 0,
    bbox: [0, 0, 10, 10],
    elements: withElement
      ? [{ kind: 'stroke', d: 'M 0 0 L 10 0', color: '#000000', attrs: {} }]
      : [],
  };
}

/** The raw bundle files of a minimal font. */
export function syntheticFiles(spec: SyntheticSpec): { meta: FontMeta; glyphs: unknown } {
  const meta: FontMeta = {
    bundleVersion: FONT_BUNDLE_VERSION,
    id: 'synthetic',
    name: 'Synthetic',
    description: '',
    keywords: [],
    license: 'Public Domain',
    commercialUse: true,
    noDerivatives: false,
    originalFont: '',
    originalFontUrl: '',
    reversible: false,
    letterCase: spec.letterCase ?? '',
    defaultGlyph: spec.defaultGlyph ?? '',
    leadingPx: 100,
    wordSpacingPx: 20,
    horizAdvX: {},
    horizAdvXDefault: null,
    kerning: {},
    minScale: 0.5,
    maxScale: 2,
    sizeMM: 10,
  };
  const make = (names: string[]) => names.map((n) => glyph(n, !(spec.empty ?? []).includes(n)));
  const variants: Record<string, BundleGlyph[]> = { ltr: make(spec.glyphs) };
  if (spec.rtl) variants['rtl'] = make(spec.rtl);
  return { meta, glyphs: { bundleVersion: FONT_BUNDLE_VERSION, fontId: 'synthetic', variants } };
}

/** A loaded minimal font. */
export function syntheticFont(spec: SyntheticSpec): LoadedFont {
  const { meta, glyphs } = syntheticFiles(spec);
  return loadFont(meta, glyphs);
}
