// Ported from Ink/Stitch v3.3.0 lib/update.py (GPL-3)
//
// Also ports, from inkex 1.4.1 (GPL-2.0-or-later): the parts of inkex/styles.py (`Style`) that
// the font builder reads, for the forms the installed fonts use.
//
// `update_inkstitch_document` (UP:21-61) migrates every embroiderable element of an old font
// SVG to svg version 4 before the glyphs are loaded (FV:82). The bundle ships the migrated
// `inkstitch:*` attributes, so the runtime never migrates (L§1.6).
//
// Not ported, and rejected with a FontBuildError instead: legacy `embroider_*` attributes
// (`_replace_legacy_embroider_param` needs Ink/Stitch's whole attribute table; no installed
// font has one) and the legacy command update of `_update_to_three` (`update_legacy_commands`,
// UP:219-276; no installed font older than version 3 has a command). The classifier rejects
// the second, because it sees the commands.

import { pyRepr, type RawNode } from './svgFont';

// ---------------------------------------------------------------------------------------------
// Errors

/** Where a font build failed. Any part may be unknown where the error is raised. */
export interface FontBuildContext {
  font?: string;
  variant?: string;
  glyph?: string;
  nodeId?: string;
}

function formatContext(c: FontBuildContext): string {
  const glyph = c.glyph === undefined ? '?' : JSON.stringify(c.glyph);
  return `font ${c.font ?? '?'}, variant ${c.variant ?? '?'}, glyph ${glyph}, node ${c.nodeId ?? '?'}`;
}

/** A font that the builder cannot ship as Ink/Stitch would stitch it. */
export class FontBuildError extends Error {
  readonly detail: string;
  readonly context: FontBuildContext;

  constructor(detail: string, context: FontBuildContext = {}, options?: { cause?: unknown }) {
    super(`${formatContext(context)}: ${detail}`, options);
    this.name = 'FontBuildError';
    this.detail = detail;
    this.context = context;
  }

  /** The same error with the parts it does not know yet filled in from `outer`. */
  withContext(outer: FontBuildContext): FontBuildError {
    const merged: FontBuildContext = { ...outer };
    for (const [k, v] of Object.entries(this.context) as [keyof FontBuildContext, string][]) {
      if (v !== undefined) merged[k] = v;
    }
    return new FontBuildError(this.detail, merged, { cause: this.cause });
  }
}

// ---------------------------------------------------------------------------------------------
// Style (inkex/styles.py)

/** Shorthands that inkex expands into properties the builder reads (`marker` → marker-start). */
const READ_SHORTHANDS = new Set(['marker']);

/**
 * Splits a declaration list at top-level semicolons, as tinycss2 does: quoted strings and
 * parentheses keep theirs. Throws for what the emulation does not support: `!important`
 * (inkex gives it precedence), comments, escapes and blocks.
 */
function splitDeclarations(style: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quote: string | null = null;
  let depth = 0;
  for (let i = 0; i < style.length; i++) {
    const ch = style[i]!;
    if (quote !== null) {
      if (ch === '\\' || ch === '\n')
        throw new FontBuildError(`unsupported style ${JSON.stringify(style)}: escape in a string`);
      if (ch === quote) quote = null;
      current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth < 0)
        throw new FontBuildError(`unsupported style ${JSON.stringify(style)}: unbalanced )`);
    } else if (ch === ';' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    } else if (ch === '!') {
      throw new FontBuildError(`unsupported style ${JSON.stringify(style)}: !important`);
    } else if (ch === '/' && style[i + 1] === '*') {
      throw new FontBuildError(`unsupported style ${JSON.stringify(style)}: comment`);
    } else if (ch === '\\' || ch === '{' || ch === '}' || ch === '[' || ch === ']') {
      throw new FontBuildError(`unsupported style ${JSON.stringify(style)}: ${ch}`);
    }
    current += ch;
  }
  if (quote !== null || depth !== 0) {
    throw new FontBuildError(`unsupported style ${JSON.stringify(style)}: unterminated`);
  }
  parts.push(current);
  return parts;
}

const NAME_RE = /^-{0,2}[A-Za-z_][A-Za-z0-9_-]*$/;

/**
 * inkex `Style(style)`: declaration name → value, values with surrounding whitespace removed. A
 * repeated name keeps its first position and its last value (an ordered dict). A part without a
 * colon is dropped, as tinycss2 drops an invalid declaration. Names keep their case (inkex does
 * not lower them).
 */
export function parseStyle(style: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (style === undefined) return out;
  for (const part of splitDeclarations(style)) {
    if (part.trim() === '') continue;
    const colon = part.indexOf(':');
    if (colon < 0) continue;
    const name = part.slice(0, colon).trim();
    const value = part.slice(colon + 1).trim();
    if (!NAME_RE.test(name)) {
      throw new FontBuildError(
        `unsupported style ${JSON.stringify(style)}: name ${JSON.stringify(name)}`,
      );
    }
    if (value === '') {
      throw new FontBuildError(`unsupported style ${JSON.stringify(style)}: empty ${name}`);
    }
    if (READ_SHORTHANDS.has(name)) {
      throw new FontBuildError(`unsupported style ${JSON.stringify(style)}: the ${name} shorthand`);
    }
    // `font` and `text-decoration` expand to properties nothing here reads, so they stay whole.
    out.set(name, value);
  }
  return out;
}

/** inkex `Style.to_str()` for a parsed style. */
export function styleToString(style: Map<string, string>): string {
  return Array.from(style, ([k, v]) => `${k}:${v}`).join(';');
}

/** `node.style(name)` is not None: the inline value, unless absent, `none` or `inherit`. */
function inlineSet(node: RawNode, name: string): boolean {
  const v = parseStyle(node.attrs.style).get(name);
  return v !== undefined && v !== 'none' && v !== 'inherit';
}

// ---------------------------------------------------------------------------------------------
// Param getters with EmbroideryElement's caches (EL:96-138)

type PyValue = string | number | boolean | null;

/** Python float() literals, nan and inf included; null where float() raises. */
function pyFloat(s: string): number | null {
  const t = s.trim();
  if (/^[+-]?(nan|inf|infinity)$/i.test(t)) {
    if (/nan/i.test(t)) return NaN;
    return t.startsWith('-') ? -Infinity : Infinity;
  }
  if (!/^[+-]?(\d(_?\d)*(\.(\d(_?\d)*)?)?|\.\d(_?\d)*)([eE][+-]?\d(_?\d)*)?$/.test(t)) return null;
  return Number(t.replace(/_/g, ''));
}

/** Python int() of a string; null where it raises. */
function pyInt(s: string): number | null {
  const t = s.trim();
  return /^[+-]?\d(_?\d)*$/.test(t) ? Number(t.replace(/_/g, '')) : null;
}

/** An lru_cache key: Python's False == 0 and True == 1 hash alike. */
function cacheKey(name: string, dflt: PyValue): string {
  if (dflt === null) return `${name}\0None`;
  if (typeof dflt === 'boolean') return `${name}\0n${dflt ? 1 : 0}`;
  if (typeof dflt === 'number') return `${name}\0n${dflt}`;
  return `${name}\0s${dflt}`;
}

const TRUTHY = ['yes', 'y', 'true', 't', '1'];

/**
 * The EmbroideryElement getters `update_legacy_params` uses on one element across all steps.
 * `get_param` is cached per (name, default) for the element's lifetime, so a later read with
 * the same arguments returns the value from before an intervening `set_param` (the derived
 * getters read through it, so caching it is enough).
 */
class LegacyElement {
  private readonly cache = new Map<string, PyValue>();

  constructor(readonly node: RawNode) {}

  getParam(name: string, dflt: PyValue): PyValue {
    const key = cacheKey(name, dflt);
    if (this.cache.has(key)) return this.cache.get(key)!;
    const value = (this.node.attrs[`inkstitch:${name}`] ?? '').trim();
    const result = value === '' ? dflt : value;
    this.cache.set(key, result);
    return result;
  }

  getBool(name: string, dflt: PyValue): boolean {
    const v = this.getParam(name, dflt);
    if (typeof v === 'string') return TRUTHY.includes(v.toLowerCase());
    return Boolean(v);
  }

  /** get_float_param; `_mm` values would be px, but the callers only test them for truth. */
  getFloat(name: string, dflt: null): number | null {
    const v = this.getParam(name, dflt);
    if (typeof v === 'string') return pyFloat(v) ?? dflt;
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    return dflt;
  }

  getInt(name: string, dflt: number | null): number | null {
    const v = this.getParam(name, dflt);
    if (typeof v === 'string') return pyInt(v) ?? dflt;
    if (typeof v === 'number') return Math.trunc(v);
    if (typeof v === 'boolean') return v ? 1 : 0;
    return dflt;
  }

  /** set_param: `str(value)` is the caller's. */
  setParam(name: string, value: string): void {
    this.node.attrs[`inkstitch:${name}`] = value;
  }

  removeParam(name: string): void {
    delete this.node.attrs[`inkstitch:${name}`];
  }
}

/** Python `str(value)` of the Python values the steps write. */
const pyStr = (v: boolean | number): string =>
  typeof v === 'boolean' ? (v ? 'True' : 'False') : Number.isInteger(v) ? String(v) : pyRepr(v);

const PIXELS_PER_MM = 96 / 25.4;

/** Python `"{:.2f}".format(x)` for the finite values grid_size gives. */
function format2f(x: number): string {
  // toFixed rounds the exact binary value half up; Python half to even. A tie needs an exact
  // binary expansion ending in 5 at the third decimal.
  const s3 = Math.abs(x).toFixed(3);
  let s = x.toFixed(2);
  if (s3.endsWith('5') && Math.abs(x).toFixed(60) === s3 + '0'.repeat(57)) {
    const down = (x < 0 ? '-' : '') + s3.slice(0, -1);
    if (Number(down[down.length - 1]) % 2 === 0) s = down;
  }
  return s;
}

// ---------------------------------------------------------------------------------------------
// Steps

/** `_update_to_one` (UP:145-216). */
function updateToOne(el: LegacyElement, hasStroke: boolean): void {
  for (const attrib of Object.keys(el.node.attrs)) {
    if (attrib.startsWith('embroider_')) {
      throw new FontBuildError(`legacy parameter ${attrib} is not ported`, {
        nodeId: el.node.attrs.id,
      });
    }
  }

  const legacyTie = el.getParam('ties', null);
  if (legacyTie === 'True') el.setParam('ties', pyStr(0));
  else if (legacyTie === 'False') el.setParam('ties', pyStr(3));

  const legacyFillMethod = el.getInt('fill_method', null);
  if (legacyFillMethod === 0) el.setParam('fill_method', 'auto_fill');
  else if (legacyFillMethod === 1) el.setParam('fill_method', 'contour_fill');
  else if (legacyFillMethod === 2) el.setParam('fill_method', 'guided_fill');
  else if (legacyFillMethod === 3) el.setParam('fill_method', 'legacy_fill');

  const underlayAngle = el.getParam('fill_underlay_angle', null);
  if (typeof underlayAngle === 'string' && underlayAngle.includes(',')) {
    el.setParam('fill_underlay_angle', underlayAngle.replaceAll(',', ' '));
  }

  if (el.getBool('e_stitch', false)) {
    el.removeParam('e_stitch');
    el.setParam('satin_method', 'e_stitch');
  }

  if (el.getBool('satin_column', false) || el.getInt('stroke_method', 0) === 1) {
    el.setParam('reverse_rails', 'none');
  }

  // The fill_underlay default changes only for elements that had embroider_ attributes.

  if (
    !el.getBool('satin_column', false) &&
    el.getFloat('running_stitch_length_mm', null) === null
  ) {
    el.setParam('running_stitch_length_mm', pyStr(1.5));
  }

  // `element.stroke_color and not node.get('inkscape:connection-start', None)`
  if (hasStroke && !el.node.attrs['inkscape:connection-start']) {
    if (el.getBool('manual_stitch', false)) {
      el.removeParam('manual_stitch');
      el.setParam('stroke_method', 'manual_stitch');
    }
    const legacyStrokeMethod = el.getInt('stroke_method', null);
    if (legacyStrokeMethod === 0) el.setParam('stroke_method', 'running_stitch');
    else if (legacyStrokeMethod === 1) el.setParam('stroke_method', 'ripple_stitch');
    // upstream quirk: get_param('stroke_method', None) is cached from the get_int_param above,
    // so it does not see the value just set.
    if (
      !el.getParam('stroke_method', null) &&
      el.getParam('satin_column', false) === false &&
      !inlineSet(el.node, 'stroke-dasharray')
    ) {
      el.setParam('stroke_method', 'zigzag_stitch');
    }
    const gridSize = el.getFloat('grid_size', null);
    if (gridSize !== null && gridSize !== 0) {
      el.setParam('grid_size_mm', format2f(gridSize / PIXELS_PER_MM));
      el.removeParam('grid_size');
    }
  }
}

/** `_update_to_two` (UP:140-143). */
function updateToTwo(el: LegacyElement): void {
  if (el.node.tag === 'polyline' && inlineSet(el.node, 'stroke')) {
    el.setParam('stroke_method', 'manual_stitch');
  }
}

/** `_update_to_three` (UP:117-138) without `update_legacy_commands`. */
function updateToThree(el: LegacyElement): void {
  // upstream quirk: this read shares _update_to_one's cache entry (see there).
  if (el.getParam('stroke_method', null) === 'zigzag_stitch') {
    const pullComp = el.getParam('pull_compensation_mm', null);
    if (pullComp !== '0' && pullComp !== null) {
      const v = typeof pullComp === 'string' ? pyFloat(pullComp) : Number(pullComp);
      if (v !== null) el.setParam('stroke_pull_compensation_mm', pyRepr(v / 2));
    }
  }
  if (el.getBool('satin_column', false)) {
    el.setParam('start_at_nearest_point', pyStr(false));
    el.setParam('end_at_nearest_point', pyStr(false));
  }
}

/** `_update_to_four` (UP:99-115). */
function updateToFour(el: LegacyElement, isFill: boolean): void {
  if (!isFill) return;
  // `not get_float_param(...)`: None and 0 are false in Python, nan is true.
  const maxLength = el.getFloat('max_stitch_length_mm', null);
  if (maxLength === null || maxLength === 0) el.setParam('max_stitch_length_mm', pyStr(3));
  if (!el.getBool('auto_fill', true)) {
    el.setParam('fill_method', 'legacy_fill');
    el.removeParam('auto_fill');
  }
  if (el.getParam('fill_method', 'empty') === 'auto_fill')
    el.setParam('fill_method', 'tatami_fill');
}

/**
 * `update_legacy_params(document, EmbroideryElement(node), fromVersion, 4)`: every step above
 * `fromVersion`, in place. `isFill` is `element.fill_color is not None` and `hasStroke`
 * `element.stroke_color` (truthy), both from the node's computed style in the font document.
 * `satin_column` is read from the attributes at each step, as upstream does.
 */
export function migrateElementAttrs(
  node: RawNode,
  fromVersion: number,
  isFill: boolean,
  hasStroke: boolean,
): void {
  const el = new LegacyElement(node);
  for (let version = fromVersion + 1; version <= 4; version++) {
    if (version === 1) updateToOne(el, hasStroke);
    else if (version === 2) updateToTwo(el);
    else if (version === 3) updateToThree(el);
    else if (version === 4) updateToFour(el, isFill);
  }
}
