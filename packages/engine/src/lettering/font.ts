// Loads a lettering font bundle (font.json + glyphs.json, see bundle.ts) into the structures the
// renderer uses. Validation is strict: a bundle that does not match the types throws
// InvalidFontError, so later code never meets a malformed glyph. Ported from Ink/Stitch v3.3.0
// lib/lettering/font.py and font_variant.py (GPL-3): FO:372-373 (rtl falls back to ltr).

import { InvalidFontError, InvalidPathError } from '../errors';
import { parsePath, type Subpath } from '../geometry/svgPath';
import {
  FONT_BUNDLE_VERSION,
  type BundleElement,
  type BundleGlyph,
  type BundleVariant,
  type FontMeta,
} from './bundle';

export interface LoadedGlyph extends BundleGlyph {
  /** Per element, the parsed path data (px). */
  subpaths: Subpath[][];
}

export interface LoadedVariant {
  name: BundleVariant;
  glyphs: Map<string, LoadedGlyph>;
  /** Glyph names in bundle order (FV:160-162 depends on it). */
  order: string[];
}

export interface LoadedFont {
  meta: FontMeta;
  ltr: LoadedVariant;
  /** The ltr variant itself when the font has none (FO:372-373). */
  rtl: LoadedVariant;
}

const fail = (where: string, what: string): never => {
  throw new InvalidFontError(`${where}: ${what}`);
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function obj(v: unknown, where: string): Record<string, unknown> {
  return isObject(v) ? v : fail(where, 'expected an object');
}
function str(v: unknown, where: string): string {
  return typeof v === 'string' ? v : fail(where, 'expected a string');
}
function bool(v: unknown, where: string): boolean {
  return typeof v === 'boolean' ? v : fail(where, 'expected a boolean');
}
function num(v: unknown, where: string): number {
  if (typeof v !== 'number') return fail(where, 'expected a number');
  return Number.isFinite(v) ? v : fail(where, 'expected a finite number');
}
function arr(v: unknown, where: string): unknown[] {
  return Array.isArray(v) ? v : fail(where, 'expected an array');
}
function numRecord(v: unknown, where: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, x] of Object.entries(obj(v, where)))
    out[k] = num(x, `${where}[${JSON.stringify(k)}]`);
  return out;
}

function parseMeta(raw: unknown): FontMeta {
  const m = obj(raw, 'font.json');
  if (m['bundleVersion'] !== FONT_BUNDLE_VERSION) {
    fail('font.json', `unsupported bundleVersion ${String(m['bundleVersion'])}`);
  }
  const letterCase = m['letterCase'];
  if (letterCase !== '' && letterCase !== 'upper' && letterCase !== 'lower') {
    fail('font.json letterCase', 'expected "", "upper" or "lower"');
  }
  const advDefault = m['horizAdvXDefault'];
  return {
    bundleVersion: FONT_BUNDLE_VERSION,
    id: str(m['id'], 'font.json id'),
    name: str(m['name'], 'font.json name'),
    description: str(m['description'], 'font.json description'),
    keywords: arr(m['keywords'], 'font.json keywords').map((k, i) =>
      str(k, `font.json keywords[${i}]`),
    ),
    license: str(m['license'], 'font.json license'),
    commercialUse: bool(m['commercialUse'], 'font.json commercialUse'),
    noDerivatives: bool(m['noDerivatives'], 'font.json noDerivatives'),
    originalFont: str(m['originalFont'], 'font.json originalFont'),
    originalFontUrl: str(m['originalFontUrl'], 'font.json originalFontUrl'),
    reversible: bool(m['reversible'], 'font.json reversible'),
    letterCase: letterCase as FontMeta['letterCase'],
    defaultGlyph: str(m['defaultGlyph'], 'font.json defaultGlyph'),
    leadingPx: num(m['leadingPx'], 'font.json leadingPx'),
    wordSpacingPx: num(m['wordSpacingPx'], 'font.json wordSpacingPx'),
    horizAdvX: numRecord(m['horizAdvX'], 'font.json horizAdvX'),
    horizAdvXDefault: advDefault === null ? null : num(advDefault, 'font.json horizAdvXDefault'),
    kerning: numRecord(m['kerning'], 'font.json kerning'),
    minScale: num(m['minScale'], 'font.json minScale'),
    maxScale: num(m['maxScale'], 'font.json maxScale'),
    sizeMM: num(m['sizeMM'], 'font.json sizeMM'),
  };
}

const COLOR = /^#[0-9a-fA-F]{6}$/;

function point(v: unknown, where: string): [number, number] {
  const a = arr(v, where);
  if (a.length !== 2) return fail(where, 'expected [x, y]');
  return [num(a[0], `${where}[0]`), num(a[1], `${where}[1]`)];
}

function parseElement(raw: unknown, where: string): { el: BundleElement; subpaths: Subpath[] } {
  const e = obj(raw, where);
  const kind = e['kind'];
  if (kind !== 'stroke' && kind !== 'fill' && kind !== 'satin') {
    fail(`${where} kind`, `unknown kind ${JSON.stringify(kind)}`);
  }
  const d = str(e['d'], `${where} d`);
  const color = str(e['color'], `${where} color`);
  if (!COLOR.test(color)) fail(`${where} color`, `expected #rrggbb, got ${JSON.stringify(color)}`);
  const attrs: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj(e['attrs'], `${where} attrs`))) {
    attrs[k] = str(v, `${where} attrs[${JSON.stringify(k)}]`);
  }
  const base: Record<string, unknown> = { kind, d, color, attrs };
  for (const flag of ['trimAfter', 'stopAfter'] as const) {
    if (e[flag] !== undefined) {
      if (e[flag] !== true) fail(`${where} ${flag}`, 'expected true when present');
      base[flag] = true;
    }
  }
  if (kind === 'satin') {
    for (const key of ['startingPoint', 'endingPoint'] as const) {
      if (e[key] !== undefined) base[key] = point(e[key], `${where} ${key}`);
    }
  }
  let subpaths: Subpath[];
  try {
    subpaths = parsePath(d);
  } catch (err) {
    if (err instanceof InvalidPathError) {
      throw new InvalidFontError(`${where} d: ${err.message}`, { cause: err });
    }
    throw err;
  }
  return { el: base as unknown as BundleElement, subpaths };
}

function parseGlyph(raw: unknown, where: string): LoadedGlyph {
  const g = obj(raw, where);
  const name = str(g['name'], `${where} name`);
  const label = `${where} (${JSON.stringify(name)})`;
  const bbox = arr(g['bbox'], `${label} bbox`);
  if (bbox.length !== 4) fail(`${label} bbox`, 'expected 4 numbers');
  const elements: BundleElement[] = [];
  const subpaths: Subpath[][] = [];
  arr(g['elements'], `${label} elements`).forEach((x, i) => {
    const r = parseElement(x, `${label} elements[${i}]`);
    elements.push(r.el);
    subpaths.push(r.subpaths);
  });
  return {
    name,
    width: num(g['width'], `${label} width`),
    minX: num(g['minX'], `${label} minX`),
    baseline: num(g['baseline'], `${label} baseline`),
    bbox: bbox.map((b, i) => num(b, `${label} bbox[${i}]`)) as BundleGlyph['bbox'],
    elements,
    subpaths,
  };
}

function parseVariant(raw: unknown, name: BundleVariant): LoadedVariant {
  const glyphs = new Map<string, LoadedGlyph>();
  const order: string[] = [];
  arr(raw, `glyphs.json variants.${name}`).forEach((x, i) => {
    const glyph = parseGlyph(x, `glyphs.json variants.${name}[${i}]`);
    if (glyphs.has(glyph.name)) {
      fail(
        `glyphs.json variants.${name}[${i}]`,
        `duplicate glyph name ${JSON.stringify(glyph.name)}`,
      );
    }
    glyphs.set(glyph.name, glyph);
    order.push(glyph.name);
  });
  return { name, glyphs, order };
}

/**
 * Validates a bundle (`font.json` and `glyphs.json`, already parsed) and parses every glyph's
 * path data. Throws InvalidFontError for anything malformed. A missing default glyph and glyphs
 * with no elements are valid (upstream fonts have both).
 */
export function loadFont(meta: unknown, glyphs: unknown): LoadedFont {
  const fontMeta = parseMeta(meta);
  const file = obj(glyphs, 'glyphs.json');
  if (file['bundleVersion'] !== FONT_BUNDLE_VERSION) {
    fail('glyphs.json', `unsupported bundleVersion ${String(file['bundleVersion'])}`);
  }
  if (file['fontId'] !== fontMeta.id) {
    fail(
      'glyphs.json fontId',
      `${JSON.stringify(file['fontId'])} does not match font.json id ${JSON.stringify(fontMeta.id)}`,
    );
  }
  const variants = obj(file['variants'], 'glyphs.json variants');
  const ltr = parseVariant(variants['ltr'], 'ltr');
  const rtl = variants['rtl'] === undefined ? ltr : parseVariant(variants['rtl'], 'rtl');
  return { meta: fontMeta, ltr, rtl };
}
