// Ported from Ink/Stitch v3.3.0 lib/lettering/font_variant.py, lib/lettering/glyph.py, lib/svg/units.py, lib/svg/path.py, lib/svg/guides.py, lib/update.py, lib/utils/string.py (GPL-3)
//
// Also ports, from inkex 1.4.1 (GPL-2.0-or-later): inkex/units.py (parse_unit, convert_unit,
// discover_unit), and the parts of inkex/elements/_svg.py, _meta.py and _base.py that Ink/Stitch
// reaches while loading a font (unit, get_viewbox, viewport/viewbox height, get_page_bbox,
// composed_transform), plus the Style write-back of `group.style.pop('display')`.
//
// A font variant SVG becomes raw glyphs exactly as `FontVariant._load_glyphs` loads them
// (L§1.4 steps 2-7): transforms baked into path data, the viewBox correction applied, the
// baseline guide read, the bounding box taken and the glyph moved to the origin. Every number
// that inkex writes back to a string goes through the same string here (`.6g` paths and
// transforms from ./inkex, `%f` for the viewBox, `repr` for use x/y and the move), because
// the rounding of those strings is part of the result.
//
// Not ported (they belong to the builder's checks): clip paths (`_process_clips`, clip
// children in `_apply_transforms`); Task 3 rejects glyphs with a clip-path. The Ink/Stitch
// migration (`update_inkstitch_document`) only reports `svgVersion` here; Task 3 migrates.

import { XMLParser, XMLValidator } from 'fast-xml-parser';
import {
  composeInk,
  correctionTransform,
  formatInkTransform,
  InkPath,
  parseInkTransform,
  type InkMatrix,
  type Pt2,
} from './inkex';

/** An element as written: tag and attribute names keep their prefixes (`inkstitch:satin_column`). */
export interface RawNode {
  tag: string;
  attrs: Record<string, string>;
  children: RawNode[];
}

export interface FontSvg {
  /** `inkstitch_svg_version` from the metadata, 0 if absent or not an integer (UP:21-31). */
  svgVersion: number;
  root: RawNode;
  /** Ink/Stitch `get_viewbox_transform(root)`: `translate(%f, %f)` then `scale(%f, %f)`. */
  viewBoxTransform: InkMatrix;
}

/** A command symbol (`use` of `#inkstitch_<symbol>`) and the element its connector ends on. */
export interface RawCommand {
  symbol: string;
  /** The id of the element the command applies to. */
  target: string;
  /** The `use` position after the move to the origin, px. */
  x: number;
  y: number;
}

export interface RawGlyph {
  /** The layer label after `GlyphLayer-`, NFC: the key of `FontVariant.glyphs`. */
  name: string;
  /** Bounding-box width of every path except command connectors (GL:98-102), px. */
  width: number;
  /** Left edge of that box before the move (GL:123-125 keep it), px. */
  minX: number;
  /** The `baseline` guide's y in px, else 0 (GL:89-96). */
  baseline: number;
  /** [minX, minY, maxX, maxY] of the same paths after the move, px. */
  bbox: [number, number, number, number];
  /** The glyph group after processing (`Glyph.node`). */
  group: RawNode;
  /** One entry per command `use` in document order (GL:104-121). */
  commands: RawCommand[];
}

// ---------------------------------------------------------------------------------------------
// XML

const XML_NAME_LABEL = 'inkscape:label';
const XML_NAME_GROUPMODE = 'inkscape:groupmode';
const CONNECTION_START = 'inkscape:connection-start';
const CONNECTION_END = 'inkscape:connection-end';
const XLINK_HREF = 'xlink:href';

/** The prefixes this module looks attributes up by, and the namespaces they must name. */
const REQUIRED_PREFIXES: Record<string, string> = {
  inkscape: 'http://www.inkscape.org/namespaces/inkscape',
  sodipodi: 'http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd',
  xlink: 'http://www.w3.org/1999/xlink',
  inkstitch: 'http://inkstitch.org/namespace',
};
const SVG_NS = 'http://www.w3.org/2000/svg';

type FxpEntry = Record<string, unknown> & { ':@'?: Record<string, string> };

/** The five predefined entities and character references. */
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|lt|gt|amp|quot|apos);/g, (_, e: string) => {
    if (e === 'lt') return '<';
    if (e === 'gt') return '>';
    if (e === 'amp') return '&';
    if (e === 'quot') return '"';
    if (e === 'apos') return "'";
    const code = e.startsWith('#x') ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return String.fromCodePoint(code);
  });
}

/** XML attribute-value normalisation (XML 1.0 §3.3.3, CDATA type), as lxml applies it. */
function decodeAttr(raw: string): string {
  return decodeEntities(raw.replace(/\r\n?/g, '\n').replace(/[\t\n]/g, ' '));
}

interface Parsed {
  root: RawNode;
  /** The first text node under an element whose local name is `inkstitch_svg_version`. */
  versionText: string | undefined;
}

function convert(entries: FxpEntry[]): Parsed {
  let versionText: string | undefined;
  const build = (entry: FxpEntry, inVersion: boolean): RawNode | undefined => {
    const tag = Object.keys(entry).find((k) => k !== ':@')!;
    // Elements are looked up by bare SVG names; a prefixed SVG element would be missed.
    if (tag.startsWith('svg:')) throw new Error(`font SVG: prefixed SVG element <${tag}>`);
    if (tag === '#text') {
      if (inVersion && versionText === undefined) {
        versionText = decodeEntities((entry[tag] as string).replace(/\r\n?/g, '\n'));
      }
      return undefined;
    }
    const attrs: Record<string, string> = {};
    for (const [k, v] of Object.entries(entry[':@'] ?? {})) attrs[k] = decodeAttr(v);
    const local = tag.includes(':') ? tag.slice(tag.indexOf(':') + 1) : tag;
    const version = inVersion || local === 'inkstitch_svg_version';
    const children: RawNode[] = [];
    for (const child of entry[tag] as FxpEntry[]) {
      const node = build(child, version);
      if (node) children.push(node);
    }
    return { tag, attrs, children };
  };
  const top = entries.filter((e) => !('#text' in e));
  if (top.length !== 1) throw new Error('font SVG: expected one root element');
  const root = build(top[0]!, false)!;
  return { root, versionText };
}

// ---------------------------------------------------------------------------------------------
// Python number formatting and parsing

/** Python `float(s)` for the forms font files use; anything else throws. */
function pyFloat(s: string): number {
  if (!/^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/.test(s)) {
    throw new Error(`font SVG: not a number: ${JSON.stringify(s)}`);
  }
  return Number(s);
}

/** Python `repr(float)` (and `str`, `'%s' %`): shortest round trip, `.0`, `e+16` form. */
export function pyRepr(x: number): string {
  if (Number.isNaN(x)) return 'nan';
  if (x === Infinity) return 'inf';
  if (x === -Infinity) return '-inf';
  if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0';
  const sign = x < 0 ? '-' : '';
  const [mant, expStr] = Math.abs(x).toExponential().split('e') as [string, string];
  const exp = Number(expStr);
  const digits = mant.replace('.', '');
  if (exp >= -4 && exp < 16) {
    if (exp < 0) return `${sign}0.${'0'.repeat(-exp - 1)}${digits}`;
    const int = digits.slice(0, exp + 1).padEnd(exp + 1, '0');
    const frac = digits.slice(exp + 1);
    return `${sign}${int}.${frac === '' ? '0' : frac}`;
  }
  const m = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
  return `${sign}${m}e${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;
}

/**
 * Python `'%f' % x`. `toFixed` is correctly rounded but takes the larger value on an exact tie;
 * Python rounds the exact binary value half to even.
 */
function pyFormatF6(x: number): string {
  if (!Number.isFinite(x) || Math.abs(x) >= 1e21) {
    throw new Error(`font SVG: viewBox value out of range: ${x}`);
  }
  const sign = x < 0 || Object.is(x, -0) ? '-' : '';
  const ax = Math.abs(x);
  let s = ax.toFixed(6);
  const s7 = ax.toFixed(7);
  // A tie has exactly seven decimals ending in 5, so its exact expansion ends there.
  if (s7.endsWith('5') && ax.toFixed(100) === s7 + '0'.repeat(93)) {
    const down = s7.slice(0, -1);
    if (Number(down[down.length - 1]) % 2 === 0) s = down;
  }
  return sign + s;
}

// ---------------------------------------------------------------------------------------------
// Units (inkex/units.py)

const CONVERSIONS: Record<string, number> = {
  in: 96.0,
  pt: 1.3333333333333333,
  px: 1.0,
  mm: 3.779527559055118,
  cm: 37.79527559055118,
  m: 3779.527559055118,
  km: 3779527.559055118,
  Q: 0.94488188976378,
  pc: 16.0,
  yd: 3456.0,
  ft: 1152.0,
  '': 1.0,
};

const BOTH_MATCH =
  /^\s*(([-+]?[0-9]+(\.[0-9]*)?|[-+]?\.[0-9]+)([eE][-+]?[0-9]+)?)\s*(in|pt|px|mm|cm|m|km|Q|pc|yd|ft||%|em|ex|ch|rem|vw|vh|vmin|vmax|deg|grad|rad|turn|s|ms|Hz|kHz|dpi|dpcm|dppx)\s*$/;

/** `parse_unit(value, default_unit)`; undefined where inkex returns None. */
function parseUnit(value: string, defaultUnit = 'px'): [number, string] | undefined {
  const m = BOTH_MATCH.exec(value);
  if (!m) return undefined;
  return [Number(m[1]), m[5] || defaultUnit];
}

/** `convert_unit(value, 'px', default)`: user units, 0 for an unparsable value or unit. */
function convertToPx(value: string, defaultUnit = 'px'): number {
  const [v, unit] = parseUnit(value, defaultUnit) ?? [0.0, defaultUnit];
  const factor = CONVERSIONS[unit];
  return factor === undefined ? 0.0 : (v * factor) / CONVERSIONS.px!;
}

/** inkex `BaseElement.parse_viewbox`. */
function inkexViewBox(vbox: string | undefined): number[] {
  if (vbox === undefined) return [0, 0, 0, 0];
  const parts = vbox.split(/,\s*|\s+/);
  const out: number[] = [];
  for (const p of parts) {
    try {
      out.push(pyFloat(p));
    } catch {
      return [0, 0, 0, 0];
    }
  }
  return out.length === 4 ? out : [0, 0, 0, 0];
}

/** inkex `discover_unit(width, viewbox_width)`. */
function discoverUnit(value: string | undefined, viewboxWidth: number): string {
  const [v, unit] = parseUnit(String(value ?? 'None')) ?? [100.0, 'px'];
  const factor = CONVERSIONS[unit];
  if (factor === undefined) return 'px';
  if (viewboxWidth === 0) throw new Error('font SVG: viewBox width 0 (ZeroDivisionError upstream)');
  const thisFactor = (factor * v) / viewboxWidth;
  for (const [u, unitFactor] of Object.entries(CONVERSIONS)) {
    if (u === '') continue;
    const diff = thisFactor - unitFactor;
    if (diff <= thisFactor * 0.01 && diff >= -thisFactor * 0.01) return u;
  }
  return 'px';
}

/** inkex `SvgDocumentElement.unit`. */
function documentUnit(root: RawNode): string {
  const vb = root.attrs.viewBox === undefined ? [0, 0, 0, 0] : inkexViewBox(root.attrs.viewBox);
  if (vb.every((v) => v === 0)) return 'px';
  return discoverUnit(root.attrs.width, vb[2]!);
}

// ---------------------------------------------------------------------------------------------
// viewBox transform (lib/svg/units.py)

/** Ink/Stitch `convert_length` (via `parse_length_with_units`). */
export function convertLength(length: string): number {
  const parsed = parseUnit(length);
  if (!parsed) throw new Error(`font SVG: unparsable length ${JSON.stringify(length)}`);
  const [v, unit] = parsed;
  return convertToPx(`${pyRepr(v)}${unit}`);
}

function viewBoxTransformOf(root: RawNode): InkMatrix {
  const viewbox = (root.attrs.viewBox ?? '0 0 0 0').trim().replace(/,/g, ' ').split(/\s+/);
  if (viewbox.length < 4) throw new Error('font SVG: viewBox needs four numbers');
  let width = root.attrs.width;
  let height = root.attrs.height;
  if (width === '100%' && height === '100%') {
    width = undefined;
    height = undefined;
  }
  if (width === undefined || height === undefined) {
    width = viewbox[2]!;
    height = viewbox[3]!;
  }
  const docWidth = convertLength(width);
  const docHeight = convertLength(height);

  const dx = -pyFloat(viewbox[0]!);
  const dy = -pyFloat(viewbox[1]!);
  let transform = parseInkTransform(`translate(${pyFormatF6(dx)}, ${pyFormatF6(dy)})`);
  const vbw = pyFloat(viewbox[2]!);
  const vbh = pyFloat(viewbox[3]!);
  // ZeroDivisionError upstream leaves the translate alone.
  if (vbw !== 0 && vbh !== 0) {
    let sx = docWidth / vbw;
    let sy = docHeight / vbh;
    const aspect = root.attrs.preserveAspectRatio ?? 'xMidYMid meet';
    if (aspect !== 'none') {
      sx = sy = aspect.includes('slice') ? Math.max(sx, sy) : Math.min(sx, sy);
    }
    const scale = parseInkTransform(`scale(${pyFormatF6(sx)}, ${pyFormatF6(sy)})`);
    transform = composeInk(transform, scale);
  }
  return transform;
}

// ---------------------------------------------------------------------------------------------
// Baseline guide (lib/svg/guides.py, inkex get_page_bbox)

/** inkex `svg.get_page_bbox().y.size`: the first page if there are two or more, else the viewBox. */
function pageHeight(root: RawNode): number {
  const namedview = findDescendant(root, (n) => n.tag === 'sodipodi:namedview');
  const pages = namedview ? namedview.children.filter((c) => c.tag === 'inkscape:page') : [];
  if (pages.length >= 2) {
    const page = pages[0]!;
    const y = convertToPx(page.attrs.y || '0');
    const h = convertToPx(page.attrs.height || '0');
    return y + h - y;
  }
  const vb = inkexViewBox(root.attrs.viewBox ?? '0');
  const viewportHeight = convertToPx(String(root.attrs.height ?? 'None')) || vb[3]!;
  const height = vb[3]! || viewportHeight;
  // `Page.new` stores str(height) and reads it back through convert_unit: exact.
  return height;
}

/** Ink/Stitch `string_to_floats` (lib/utils/string.py): split on ',' and keep what float() accepts. */
function stringToFloats(s: string): number[] {
  const floats: number[] = [];
  for (const part of s.split(',')) {
    try {
      floats.push(pyFloat(part));
    } catch {
      // skipped, as upstream
    }
  }
  return floats;
}

/**
 * The `baseline` guide's y, converted to px; undefined without one. Upstream (`get_guides`,
 * lib/svg/guides.py) parses every guide of the namedview before `_process_baseline` looks for
 * the baseline (#45), so another guide breaks a font as it does upstream: one with no `position`
 * or `orientation` raises AttributeError, which skips every glyph (FV:92-94); a position that is
 * not two numbers (TypeError, `Point(*floats)`) or an orientation under two (IndexError) stops
 * the build.
 */
function baselineOf(root: RawNode): number | undefined {
  const namedview = root.children.find((c) => c.tag === 'sodipodi:namedview');
  if (!namedview) return undefined;
  let baseline: number | undefined;
  for (const guide of namedview.children) {
    if (guide.tag !== 'sodipodi:guide') continue;
    const label = guide.attrs[XML_NAME_LABEL] ?? '';
    const position = guide.attrs.position;
    if (position === undefined) throw new GlyphSkipped('guide without a position');
    const floats = stringToFloats(position);
    if (floats.length !== 2) throw new Error('font SVG: a guide position needs two numbers');
    const y = convertToPx(pyRepr(pageHeight(root) - floats[1]!), documentUnit(root));
    const orientation = guide.attrs.orientation;
    if (orientation === undefined) throw new GlyphSkipped('guide without an orientation');
    if (stringToFloats(orientation).length < 2) {
      throw new Error('font SVG: a guide orientation needs two numbers');
    }
    if (label === 'baseline' && baseline === undefined) baseline = y;
  }
  return baseline;
}

// ---------------------------------------------------------------------------------------------
// Tree helpers

function cloneNode(n: RawNode): RawNode {
  return { tag: n.tag, attrs: { ...n.attrs }, children: n.children.map(cloneNode) };
}

function findDescendant(n: RawNode, pred: (n: RawNode) => boolean): RawNode | undefined {
  for (const c of n.children) {
    if (pred(c)) return c;
    const found = findDescendant(c, pred);
    if (found) return found;
  }
  return undefined;
}

/** Descendants in document order (lxml `iterdescendants`). */
function descendants(n: RawNode, out: RawNode[] = []): RawNode[] {
  for (const c of n.children) {
    out.push(c);
    descendants(c, out);
  }
  return out;
}

/** The node and its descendants in document order (lxml `iter`). */
function selfAndDescendants(n: RawNode): RawNode[] {
  return [n, ...descendants(n)];
}

function parents(root: RawNode): Map<RawNode, RawNode> {
  const map = new Map<RawNode, RawNode>();
  const walk = (n: RawNode): void => {
    for (const c of n.children) {
      map.set(c, n);
      walk(c);
    }
  };
  walk(root);
  return map;
}

/** inkex `Transform.apply_to_point`, through the same complex arithmetic as `Move.transform`. */
function applyToPoint(m: InkMatrix, x: number, y: number): Pt2 {
  return InkPath.parse(`M ${pyRepr(x)} ${pyRepr(y)}`)
    .transform(m)
    .toSuperpath()[0]![0]![1];
}

/** `str(Path(d).to_absolute().transform(m))` and friends start from `Path(node.get('d'))`. */
function pathOf(n: RawNode): InkPath {
  return InkPath.parse(n.attrs.d ?? '');
}

// ---------------------------------------------------------------------------------------------
// Font SVG

const PARSER = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  preserveOrder: true,
  processEntities: false,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  ignoreDeclaration: true,
  ignorePiTags: true,
});

/** Parses a font variant SVG (decompressed). Throws for malformed XML. */
export function readFontSvg(xml: string): FontSvg {
  const valid = XMLValidator.validate(xml);
  if (valid !== true) {
    throw new Error(`font SVG: ${valid.err.msg} (line ${valid.err.line})`);
  }
  const { root, versionText } = convert(PARSER.parse(xml) as FxpEntry[]);
  if (root.tag !== 'svg' || root.attrs.xmlns !== SVG_NS) {
    throw new Error('font SVG: root is not an SVG <svg> element');
  }
  checkNamespaces(root);
  // Python int(): surrounding whitespace, a sign, digits with single underscores.
  let svgVersion = 0;
  if (versionText !== undefined && /^\s*[+-]?\d+(_\d+)*\s*$/.test(versionText)) {
    svgVersion = Number(versionText.trim().replace(/_/g, ''));
  }
  return { svgVersion, root, viewBoxTransform: viewBoxTransformOf(root) };
}

/**
 * Attributes are looked up by prefix, so each prefix must name its namespace wherever it is
 * declared: on the root and on any element below it, which would rebind it for its subtree (#45).
 * The default namespace stays SVG everywhere, too.
 */
function checkNamespaces(node: RawNode): void {
  const def = node.attrs.xmlns;
  if (def !== undefined && def !== SVG_NS) {
    throw new Error(`font SVG: <${node.tag}> sets the default namespace to ${def}, not ${SVG_NS}`);
  }
  for (const [prefix, uri] of Object.entries(REQUIRED_PREFIXES)) {
    const declared = node.attrs[`xmlns:${prefix}`];
    if (declared !== undefined && declared !== uri) {
      throw new Error(`font SVG: prefix ${prefix} names ${declared}, not ${uri}`);
    }
  }
  for (const c of node.children) checkNamespaces(c);
}

// ---------------------------------------------------------------------------------------------
// Glyphs

/** Thrown inside glyph processing where upstream raises ValueError or AttributeError. */
class GlyphSkipped extends Error {}

/**
 * inkex's `transform` attribute wrapper (BaseElement.__getattr__/__setattr__). The first
 * read of `element.transform` returns `Transform(raw)` at full precision and writes `str()` of it
 * back (`.6g`, or removes the attribute for the identity); every later read parses that string. So a group's own `composed_transform()` sees its raw transform, while its
 * descendants, read after it, see the rounded one.
 */
class TransformReads {
  private readonly read = new Set<RawNode>();

  /** `element.transform`. */
  value(n: RawNode): InkMatrix {
    if (this.read.has(n)) return parseInkTransform(n.attrs.transform ?? '');
    this.read.add(n);
    const t = parseInkTransform(n.attrs.transform ?? '');
    // upstream quirk: inkex writes the transform back rounded (`.6g`) on this first read, so
    // every later read of this node, a descendant's composed_transform() included, is rounded.
    const s = formatInkTransform(t);
    if (s === '') delete n.attrs.transform;
    else n.attrs.transform = s;
    return t;
  }

  /** `element.get('transform')`: `str(element.transform)`, or undefined for the identity. */
  string(n: RawNode): string | undefined {
    const s = formatInkTransform(this.value(n));
    return s === '' ? undefined : s;
  }
}

/** inkex `composed_transform()`: `parent.composed_transform() @ self.transform` to the root. */
function composedTransform(n: RawNode, ctx: DocContext): InkMatrix {
  const parent = ctx.parentOf.get(n);
  if (!parent) return ctx.transforms.value(n);
  const above = composedTransform(parent, ctx); // evaluated before self.transform, as in Python
  return composeInk(above, ctx.transforms.value(n));
}

/** `FontVariant._apply_transforms` without clips (FV:123-158). */
function applyTransforms(ctx: DocContext): void {
  for (const c of descendants(ctx.root)) {
    if (c.tag !== 'path' && c.tag !== 'use' && c.tag !== 'g') continue;
    const composed = composedTransform(c, ctx);
    if (c.tag === 'path') {
      c.attrs.d = pathOf(c).toAbsolute().transform(composed).toString();
      delete c.attrs.transform;
    } else if (c.tag === 'use') {
      const [x, y] = applyToPoint(composed, pyFloat(c.attrs.x ?? '0'), pyFloat(c.attrs.y ?? '0'));
      c.attrs.x = pyRepr(x);
      c.attrs.y = pyRepr(y);
      delete c.attrs.transform;
    }
  }
  for (const n of descendants(ctx.root)) if (n.tag === 'g') delete n.attrs.transform;
}

/** `FontVariant._clean_group` (FV:113-121) with inkex's Style write-back. */
function cleanGroup(group: RawNode): void {
  if (!(XML_NAME_GROUPMODE in group.attrs)) {
    // `del group.attrib[INKSCAPE_GROUPMODE]` raises KeyError and aborts the whole variant.
    throw new Error(
      `font SVG: glyph layer ${group.attrs[XML_NAME_LABEL]} has no inkscape:groupmode`,
    );
  }
  delete group.attrs[XML_NAME_GROUPMODE];
  const style = popStyle(group.attrs.style, 'display');
  if (style === undefined) delete group.attrs.style;
  else group.attrs.style = style;
  delete group.attrs.display;
}

/**
 * `element.style.pop(key)`: inkex re-serialises the declarations as `name:value;...` (later
 * duplicates win in the first position) and drops an empty style attribute.
 */
function popStyle(style: string | undefined, key: string): string | undefined {
  if (style === undefined) return undefined;
  const decls = new Map<string, string>();
  for (const part of style.replace(/\/\*[\s\S]*?\*\//g, '').split(';')) {
    const colon = part.indexOf(':');
    if (colon < 0) continue;
    const name = part.slice(0, colon).trim();
    const value = part.slice(colon + 1).trim();
    if (name === '') continue;
    decls.set(name, value);
  }
  decls.delete(key);
  if (decls.size === 0) return undefined;
  return Array.from(decls, ([k, v]) => `${k}:${v}`).join(';');
}

interface DocContext {
  root: RawNode;
  parentOf: Map<RawNode, RawNode>;
  transforms: TransformReads;
  viewBox: InkMatrix;
  /** Read on the first glyph, as each `Glyph` reads it from the document. */
  baseline?: { value: number | undefined };
}

function ctxBaseline(ctx: DocContext): number | undefined {
  ctx.baseline ??= { value: baselineOf(ctx.root) };
  return ctx.baseline.value;
}

/** Ink/Stitch `get_node_transform(node)`: own and g/a ancestors' transforms, then the viewBox. */
function nodeTransform(node: RawNode, ctx: DocContext): InkMatrix {
  let mat = parseInkTransform('');
  let n: RawNode | undefined = node;
  // compose_parent_transforms walks up while the parent is a group or a link.
  while (n) {
    const trans = ctx.transforms.string(n);
    if (trans) mat = composeInk(parseInkTransform(trans), mat);
    const parent = ctx.parentOf.get(n);
    n = parent && (parent.tag === 'g' || parent.tag === 'a') ? parent : undefined;
  }
  return composeInk(ctx.viewBox, mat);
}

/** `Glyph._process_group` (GL:58-87). */
function processGroup(group: RawNode, ctx: DocContext): RawNode {
  const out: RawNode = { tag: group.tag, attrs: { ...group.attrs }, children: [] };
  for (const node of group.children) {
    if (node.tag === 'g') {
      out.children.push(processGroup(node, ctx));
      continue;
    }
    const copy = cloneNode(node);
    const transform = correctionTransform(nodeTransform(node, ctx));
    if ('d' in node.attrs) {
      copy.attrs.d = pathOf(node).transform(transform).toAbsolute().toString();
    }
    if (node.tag !== 'use') {
      delete copy.attrs.transform;
    } else {
      const [x, y] = applyToPoint(
        transform,
        pyFloat(node.attrs.x ?? '0'),
        pyFloat(node.attrs.y ?? '0'),
      );
      copy.attrs.x = pyRepr(x);
      copy.attrs.y = pyRepr(y);
    }
    out.children.push(copy);
  }
  return out;
}

function isConnector(n: RawNode): boolean {
  // `not node.get(CONNECTION_END, None)`: an empty value counts as absent.
  return Boolean(n.attrs[CONNECTION_END]);
}

/** Bounding box of every non-connector path below `group`, as `_process_bbox` takes it. */
function glyphBox(group: RawNode): [number, number, number, number] {
  const boxes: [number, number, number, number][] = [];
  for (const n of descendants(group)) {
    if (n.tag !== 'path' || isConnector(n)) continue;
    const path = pathOf(n);
    // Path('').bounding_box() is None, and `box.left` raises AttributeError.
    if (path.toString() === '') throw new GlyphSkipped('empty path');
    boxes.push(path.boundingBox());
  }
  // min([]) raises ValueError.
  if (boxes.length === 0) throw new GlyphSkipped('no paths');
  return [
    Math.min(...boxes.map((b) => b[0])),
    Math.min(...boxes.map((b) => b[1])),
    Math.max(...boxes.map((b) => b[2])),
    Math.max(...boxes.map((b) => b[3])),
  ];
}

/** `Glyph.__init__` without clips (GL:30-49). */
function makeGlyph(name: string, layer: RawNode, ctx: DocContext): RawGlyph {
  const baseline = ctxBaseline(ctx);
  const group = processGroup(layer, ctx);
  const [left, , right] = glyphBox(group);
  const minX = left;
  const width = right - left;

  // _move_to_origin: "translate(%s, %s)" % (-min_x, -baseline); the default baseline is int 0.
  const ty = baseline === undefined ? '0' : pyRepr(-baseline);
  const move = parseInkTransform(`translate(${pyRepr(-minX)}, ${ty})`);
  const all = selfAndDescendants(group);
  for (const n of all) {
    if (n.tag !== 'path') continue;
    n.attrs.d = pathOf(n).transform(move).toString();
    delete n.attrs.transform;
  }
  for (const n of all) {
    if (n.tag !== 'use') continue;
    // upstream quirk: units.convert_unit(x, 'px', node.unit) on the detached copy, which has no
    // document, so a `use`'s x/y are read in 'px' whatever the document's unit.
    const [x, y] = applyToPoint(move, convertToPx(n.attrs.x ?? '0'), convertToPx(n.attrs.y ?? '0'));
    n.attrs.x = pyRepr(x);
    n.attrs.y = pyRepr(y);
  }

  const commands: RawCommand[] = [];
  for (const n of all) {
    if (n.tag !== 'use') continue;
    const href = n.attrs[XLINK_HREF] ?? ' ';
    if (!href.startsWith('#inkstitch_')) continue;
    const id = n.attrs.id ?? ' ';
    const connector = descendants(group).find((c) => c.attrs[CONNECTION_START] === `#${id}`);
    const end = connector?.attrs[CONNECTION_END];
    // IndexError (no connector) and TypeError (no connection-end) are skipped upstream.
    if (end === undefined) continue;
    commands.push({
      symbol: href.slice('#inkstitch_'.length),
      target: end.slice(1),
      x: pyFloat(n.attrs.x!),
      y: pyFloat(n.attrs.y!),
    });
  }

  return {
    name,
    width,
    minX,
    baseline: baseline ?? 0,
    bbox: glyphBox(group),
    group,
    commands,
  };
}

/**
 * The glyphs of a font variant in the order of `FontVariant.glyphs` (FV:69-94). The font SVG is
 * not modified.
 */
export function extractGlyphs(svg: FontSvg): RawGlyph[] {
  const root = cloneNode(svg.root);
  const ctx: DocContext = {
    root,
    parentOf: parents(root),
    transforms: new TransformReads(),
    viewBox: svg.viewBoxTransform,
  };
  applyTransforms(ctx);
  // upstream quirk: `self.glyphs[name] = Glyph(layer)` is a dict, so a repeated name keeps the
  // position of its first layer and the glyph of its last. A Map does the same.
  const glyphs = new Map<string, RawGlyph>();
  // xpath .//svg:g[starts-with(@inkscape:label, 'GlyphLayer-')]: nested layers included.
  const layers = descendants(root).filter(
    (n) => n.tag === 'g' && (n.attrs[XML_NAME_LABEL] ?? '').startsWith('GlyphLayer-'),
  );
  for (const layer of layers) {
    cleanGroup(layer);
    const label = layer.attrs[XML_NAME_LABEL]!.replace('GlyphLayer-', '');
    layer.attrs[XML_NAME_LABEL] = label;
    const name = label.normalize('NFC');
    try {
      glyphs.set(name, makeGlyph(name, layer, ctx));
    } catch (e) {
      if (!(e instanceof GlyphSkipped)) throw e;
    }
  }
  return Array.from(glyphs.values());
}
