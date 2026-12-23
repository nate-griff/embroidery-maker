// Ported from Ink/Stitch v3.3.0 lib/lettering/font.py, lib/lettering/font_variant.py, lib/lettering/glyph.py (GPL-3)
//
// One Ink/Stitch font folder (font.json, LICENSE, ltr and rtl variants) becomes the bundle's
// `font.json` and `glyphs.json` (src/lettering/bundle.ts). Files may be plain or `.xz`
// (decompressed with `xz -dc`, as upstream's lzma.open reads them). A variant is a single
// `<variant>.svg(.xz)` or a `<variant>/` folder of SVG files (FV:96-111).
//
// The builder fails loudly with a FontBuildError for anything it cannot bundle faithfully; it
// never skips a glyph or a font silently.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  FONT_BUNDLE_VERSION,
  type BundleGlyph,
  type BundleVariant,
  type FontMeta,
  type GlyphsFile,
} from '../../src/lettering/bundle';
import { classifyGlyph, FontBuildError, glyphLayerAncestors } from './classify';
import { resolveLicense } from './license';
import { pruneKerning, readFontJson, stripBom, type RawFontJson } from './meta';
import { applyAuthorBugOverrides } from './overrides';
import { extractGlyphs, readFontSvg, type RawGlyph, type RawNode } from './svgFont';

export interface BuildFontOptions {
  /** Keep only glyphs spelled with these characters, plus the default glyph (test fonts). */
  onlyGlyphs?: string;
}

export interface BuiltFont {
  meta: FontMeta;
  glyphs: GlyphsFile;
  licenseText: string;
}

/** FV:37-43 legacy variant names, as `json_default_variant` maps them. */
const LEGACY_VARIANTS: Record<string, string> = { '→': 'ltr', '←': 'rtl', '↓': 'ttb', '↑': 'btt' };

/** A file's text: `<path>` if present, else `<path>.xz` through `xz -dc`; undefined if neither. */
function readMaybeXz(path: string): string | undefined {
  if (existsSync(path)) return readFileSync(path, 'utf8');
  if (existsSync(`${path}.xz`)) {
    return execFileSync('xz', ['-dc', `${path}.xz`], {
      encoding: 'utf8',
      maxBuffer: 1 << 30,
    });
  }
  return undefined;
}

function readSvgFile(path: string): string {
  if (path.endsWith('.svg.xz')) {
    return execFileSync('xz', ['-dc', path], { encoding: 'utf8', maxBuffer: 1 << 30 });
  }
  return readFileSync(path, 'utf8');
}

/**
 * The SVG files of a variant (FV:96-111): `<v>.svg` and/or `<v>.svg.xz`, else every `.svg` and
 * `.svg.xz` in the `<v>/` folder. Upstream reads the folder in `os.listdir` order, which
 * depends on the file system; the builder sorts by name so the bundle is reproducible
 * (deviation; dump_glyphs.py sorts too, so the verifier compares like with like).
 */
export function variantFiles(dir: string, variant: string): string[] {
  const files: string[] = [];
  const direct = join(dir, `${variant}.svg`);
  if (existsSync(direct)) files.push(direct);
  if (existsSync(`${direct}.xz`)) {
    files.push(`${direct}.xz`);
  } else {
    const folder = join(dir, variant);
    if (existsSync(folder) && statSync(folder).isDirectory()) {
      const names = readdirSync(folder)
        .filter((f) => f.endsWith('.svg') || f.endsWith('.svg.xz'))
        .sort();
      files.push(...names.map((f) => join(folder, f)));
    }
  }
  return files;
}

/** `_get_variant_file_paths()`, then the legacy arrow names (FV:72-75). */
function filesOf(dir: string, variant: 'ltr' | 'rtl'): string[] {
  const files = variantFiles(dir, variant);
  return files.length > 0 ? files : variantFiles(dir, variant === 'ltr' ? '→' : '←');
}

function hasStyleElement(node: RawNode): boolean {
  return node.tag === 'style' || node.children.some(hasStyleElement);
}

interface VariantGlyph {
  raw: RawGlyph;
  svgVersion: number;
  ancestors: RawNode[];
}

/** The raw glyphs of one variant, merged over its files in dict order (FV:83-94). */
function readVariant(id: string, variant: string, files: string[]): VariantGlyph[] {
  // upstream quirk: `self.glyphs[name] = Glyph(layer)` across every file of the variant, so a
  // repeated name keeps its first position and its last glyph (as extractGlyphs does per file).
  const merged = new Map<string, VariantGlyph>();
  for (const file of files) {
    let svg;
    try {
      svg = readFontSvg(readSvgFile(file));
    } catch (e) {
      throw new FontBuildError(
        `${file}: ${e instanceof Error ? e.message : String(e)}`,
        { font: id, variant },
        { cause: e },
      );
    }
    // update_inkstitch_document reads every style sheet in the document (UP:72-79 through
    // specified_style); no installed font has one and the migration here does not cascade them.
    if (hasStyleElement(svg.root)) {
      throw new FontBuildError(`${file}: a <style> element is not ported`, { font: id, variant });
    }
    const ancestors = glyphLayerAncestors(svg);
    for (const raw of extractGlyphs(svg)) {
      merged.set(raw.name, {
        raw,
        svgVersion: svg.svgVersion,
        ancestors: ancestors.get(raw.name) ?? [],
      });
    }
  }
  return Array.from(merged.values());
}

/**
 * `Glyph.name` (GL:40-42) is the layer label, cut after 11 characters, and it is what kerning
 * and `horiz_adv_x` look up (FO:420-424, 481-502). The bundle keys glyphs by the dict key (the
 * NFC label), so a glyph whose `Glyph.name` differs would kern differently. No installed
 * curated font has one; such a glyph fails the build.
 */
function checkGlyphName(id: string, variant: string, raw: RawGlyph): void {
  const label = raw.group.attrs['inkscape:label'] ?? raw.name;
  const glyphName = [...label].length > 11 ? [...label].slice(11).join('').normalize('NFC') : label;
  if (glyphName !== raw.name) {
    throw new FontBuildError(
      `Glyph.name ${JSON.stringify(glyphName)} differs from the glyph key, so kerning would use another name; not ported`,
      { font: id, variant, glyph: raw.name },
    );
  }
}

function buildVariant(id: string, variant: BundleVariant, files: string[]): BundleGlyph[] {
  const glyphs = readVariant(id, variant, files).map(({ raw, svgVersion, ancestors }) => {
    checkGlyphName(id, variant, raw);
    const elements = classifyGlyph(raw, svgVersion, { font: id, variant, ancestors });
    return {
      name: raw.name,
      width: raw.width,
      minX: raw.minX,
      baseline: raw.baseline,
      bbox: raw.bbox,
      elements,
    };
  });
  return applyAuthorBugOverrides(id, variant, glyphs);
}

function letterCase(id: string, value: string): FontMeta['letterCase'] {
  if (value === '' || value === 'upper' || value === 'lower') return value;
  throw new FontBuildError(`letter_case ${JSON.stringify(value)} is not ported`, { font: id });
}

function checkFontJson(id: string, json: RawFontJson): void {
  // Auto-satin rebuilds the glyphs at render time (FO:584-620); not ported.
  if (json.auto_satin !== false) {
    throw new FontBuildError('auto_satin fonts are not ported', { font: id });
  }
  if (json.text_direction !== 'ltr') {
    throw new FontBuildError(
      `text_direction ${JSON.stringify(json.text_direction)} is not ported`,
      { font: id },
    );
  }
  const defaultVariant = LEGACY_VARIANTS[json.default_variant] ?? json.default_variant;
  if (defaultVariant !== 'ltr') {
    throw new FontBuildError(
      `default_variant ${JSON.stringify(json.default_variant)} is not ported`,
      { font: id },
    );
  }
}

/**
 * Builds font `id` from its Ink/Stitch folder `dir`: `font.json`, `LICENSE`, the `ltr` variant
 * and, when the font is reversible and has one, the `rtl` variant. Kerning and advances are
 * pruned to the shipped glyph names of both variants (P12). Throws a FontBuildError for
 * `auto_satin`, a non-`ltr` `text_direction` or `default_variant`, a missing `ltr` variant or
 * any glyph that does not build.
 */
export function buildFont(dir: string, id: string, opts: BuildFontOptions = {}): BuiltFont {
  const jsonText = readMaybeXz(join(dir, 'font.json'));
  if (jsonText === undefined) throw new FontBuildError(`no font.json in ${dir}`, { font: id });
  const json = readFontJson(jsonText);
  checkFontJson(id, json);

  const rawLicense = readMaybeXz(join(dir, 'LICENSE'));
  const licenseText = rawLicense === undefined ? undefined : stripBom(rawLicense);
  if (licenseText === undefined || licenseText.trim() === '') {
    throw new FontBuildError(`no LICENSE in ${dir}`, { font: id });
  }
  const license = resolveLicense(id, json.font_license, licenseText);

  const ltrFiles = filesOf(dir, 'ltr');
  if (ltrFiles.length === 0) throw new FontBuildError('no ltr variant', { font: id });
  const rtlFiles = json.reversible ? filesOf(dir, 'rtl') : [];

  const keep = (name: string): boolean =>
    opts.onlyGlyphs === undefined ||
    name === json.default_glyph ||
    [...name].every((c) => opts.onlyGlyphs!.includes(c));

  const ltr = buildVariant(id, 'ltr', ltrFiles).filter((g) => keep(g.name));
  const rtl =
    rtlFiles.length > 0 ? buildVariant(id, 'rtl', rtlFiles).filter((g) => keep(g.name)) : undefined;

  const names = [...new Set([...ltr, ...(rtl ?? [])].map((g) => g.name))];
  const horizAdvX: Record<string, number> = {};
  for (const name of names) {
    if (Object.hasOwn(json.horiz_adv_x, name)) horizAdvX[name] = json.horiz_adv_x[name]!;
  }

  const meta: FontMeta = {
    bundleVersion: FONT_BUNDLE_VERSION,
    id,
    name: json.name,
    description: json.description,
    keywords: json.keywords,
    license: license.license,
    commercialUse: license.commercialUse,
    noDerivatives: license.noDerivatives,
    originalFont: json.original_font,
    originalFontUrl: json.original_font_url,
    reversible: json.reversible,
    letterCase: letterCase(id, json.letter_case),
    defaultGlyph: json.default_glyph,
    leadingPx: json.leading,
    wordSpacingPx: json.horiz_adv_x_space,
    horizAdvX,
    horizAdvXDefault: json.horiz_adv_x_default,
    kerning: pruneKerning(json.kerning_pairs, names),
    minScale: json.min_scale,
    maxScale: json.max_scale,
    sizeMM: json.size,
  };
  const glyphs: GlyphsFile = {
    bundleVersion: FONT_BUNDLE_VERSION,
    fontId: id,
    variants: rtl ? { ltr, rtl } : { ltr },
  };
  return { meta, glyphs, licenseText };
}
