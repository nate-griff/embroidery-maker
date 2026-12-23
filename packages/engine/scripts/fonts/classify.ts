// Ported from Ink/Stitch v3.3.0 lib/elements/utils/nodes.py, lib/lettering/font.py, lib/elements/element.py, lib/commands.py, lib/marker.py, lib/update.py (GPL-3)
//
// Also ports, from inkex 1.4.1 (GPL-2.0-or-later): the cascade, inheritance and presentation
// attributes of inkex/styles.py (`specified_style`, `get_computed_style`) for the properties
// the classifier reads.
//
// A raw glyph becomes the bundle's typed elements exactly as Ink/Stitch v3.3.0 renders it:
//
// 1. the svg version migration (`update_inkstitch_document`, FV:82), with each element's
//    computed style in the font document (the glyph layer's ancestors included, L§1.6);
// 2. `Font._set_style` (FO:359-370): a path whose own style says `fill:none` gets
//    `stroke-width:1px`, a dashed one `stroke-dasharray:3, 1` (fonts with `auto_satin` are not
//    bundled, so the 0.5px rule only applies to `autosatinrun` ids);
// 3. `nodes_to_elements(iterate_nodes(glyph))` (ND:29-138, L§3.1) in the destination document,
//    where the glyph group has no styled ancestors: a fill colour with fill-opacity ≠ "0" is a
//    fill; a stroke is a satin when `satin_column` is set and the path has more than one
//    subpath or a stroke wider than 1 mm (EL:247-249), otherwise a stroke; `stroke_first`
//    reverses the pair;
// 4. commands (CMD:110-150, EL:554-572): `trim` and `stop` set the flags as `trim_after` and
//    `stop_after` do (EL:770-773); a satin's `starting_point` and `ending_point` give its
//    command points (L§3.3).
//
// The stroke width is taken at the glyph's own scale (stroke_scale 1, text scale 100%).
//
// Everything else that Ink/Stitch would stitch differently from our ported elements is rejected
// with a FontBuildError, never skipped.

import type { BundleElement } from '../../src/lettering/bundle';
import { InkPath, superpathToD, type Superpath } from './inkex';
import {
  FontBuildError,
  migrateElementAttrs,
  parseStyle,
  styleToString,
  type FontBuildContext,
} from './migrate';
import { convertLength, type FontSvg, type RawGlyph, type RawNode } from './svgFont';

export { FontBuildError } from './migrate';

export interface ClassifyOptions {
  /** Font id and variant, for error messages. */
  font?: string;
  variant?: string;
  /**
   * The glyph layer's ancestors in the font document, root first (`glyphLayerAncestors`). The
   * migration reads their styles; the classification does not, as upstream copies only the
   * layer into the destination document. Required so a caller cannot drop them by accident
   * (#45); pass `[]` for a glyph with none.
   */
  ancestors: readonly RawNode[];
}

const EMBROIDERABLE = new Set(['path', 'line', 'polyline', 'polygon', 'rect', 'ellipse', 'circle']);
const CONNECTION_START = 'inkscape:connection-start';
const CONNECTION_END = 'inkscape:connection-end';
const CONNECTOR_TYPE = 'inkscape:connector-type';
const XLINK_HREF = 'xlink:href';
/** lib/marker.py MARKER. */
const MARKERS = ['anchor-line', 'pattern', 'guide-line'];

/** min_satin_stroke_width_mm (default 1, settings.py:12) × PIXELS_PER_MM (EL:245-249). */
const SATIN_THRESHOLD_PX = 1 * (96 / 25.4);

const PORTED_COMMANDS = new Set(['starting_point', 'ending_point', 'trim', 'stop']);
/** Per element kind: its method param, the param's default and the methods ported. */
const METHODS: Record<'fill' | 'stroke' | 'satin', [string, string, Set<string>]> = {
  fill: ['fill_method', 'tatami_fill', new Set(['tatami_fill'])],
  stroke: ['stroke_method', 'running_stitch', new Set(['running_stitch', 'manual_stitch'])],
  satin: [
    'satin_method',
    'satin_column',
    new Set(['satin_column', 'e_stitch', 's_stitch', 'zigzag']),
  ],
};

/** Properties read here; all are SVG presentation attributes. */
const READ_PROPERTIES = new Set(['fill', 'stroke', 'stroke-width', 'fill-opacity', 'display']);
const INHERITED = new Set(['fill', 'stroke', 'stroke-width', 'fill-opacity']);

const NAMED_COLOURS: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
};

const TRUTHY = ['yes', 'y', 'true', 't', '1'];

// ---------------------------------------------------------------------------------------------
// Tree helpers

function cloneNode(n: RawNode): RawNode {
  return { tag: n.tag, attrs: { ...n.attrs }, children: n.children.map(cloneNode) };
}

/** The node and its descendants in document order. */
function selfAndDescendants(n: RawNode, out: RawNode[] = []): RawNode[] {
  out.push(n);
  for (const c of n.children) selfAndDescendants(c, out);
  return out;
}

/** `get_boolean_param(name, False)` (EL:102). */
function boolParam(node: RawNode, name: string): boolean {
  const v = (node.attrs[`inkstitch:${name}`] ?? '').trim();
  return v !== '' && TRUTHY.includes(v.toLowerCase());
}

/** `get_param(name, dflt)` (EL:97). */
function param(node: RawNode, name: string, dflt: string): string {
  const v = (node.attrs[`inkstitch:${name}`] ?? '').trim();
  return v === '' ? dflt : v;
}

function nodeError(node: RawNode, detail: string): FontBuildError {
  return new FontBuildError(detail, { nodeId: node.attrs.id });
}

// ---------------------------------------------------------------------------------------------
// Styles

/** The inline styles of a tree, parsed once, and the cascade over them. */
class Styles {
  private readonly parsed = new Map<RawNode, Map<string, string>>();

  constructor(private readonly parentOf: Map<RawNode, RawNode>) {}

  /** The node's inline style (`node.style`), parsed with inkex's rules. */
  inline(node: RawNode): Map<string, string> {
    let s = this.parsed.get(node);
    if (!s) {
      try {
        s = parseStyle(node.attrs.style);
      } catch (e) {
        throw e instanceof FontBuildError ? e.withContext({ nodeId: node.attrs.id }) : e;
      }
      this.parsed.set(node, s);
    }
    return s;
  }

  /** Writes a changed inline style back as inkex does (`to_str`). */
  write(node: RawNode, style: Map<string, string>): void {
    this.parsed.set(node, style);
    node.attrs.style = styleToString(style);
  }

  /** The cascaded value: the inline style over the presentation attribute (specificity 0). */
  private cascaded(node: RawNode, prop: string): string | undefined {
    const inline = this.inline(node).get(prop);
    if (inline !== undefined) return inline;
    if (!READ_PROPERTIES.has(prop)) return undefined;
    const attr = node.attrs[prop];
    return attr === undefined ? undefined : attr.trim();
  }

  private parent(node: RawNode, base: readonly RawNode[]): RawNode | undefined {
    const p = this.parentOf.get(node);
    if (p) return p;
    const i = base.indexOf(node);
    if (i > 0) return base[i - 1];
    if (i === 0) return undefined;
    return base[base.length - 1];
  }

  /**
   * `specified_style().get(prop)` (inkex `add_inherited`): the cascaded value, else the
   * parent's for an inherited property; `inherit` takes the parent's, or stays `inherit`.
   * `base` holds the ancestors above the tree's root, root first.
   */
  specified(node: RawNode, prop: string, base: readonly RawNode[]): string | undefined {
    const own = this.cascaded(node, prop);
    if (own !== undefined && own !== 'inherit') return own;
    if (own === undefined && !INHERITED.has(prop)) return undefined;
    const parent = this.parent(node, base);
    const inherited = parent ? this.specified(parent, prop, base) : undefined;
    return inherited ?? own;
  }
}

/** `#rgb`, `#rrggbb` or one of five names, as `#rrggbb`. */
function normaliseColour(node: RawNode, value: string): string {
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(value)) {
    const [r, g, b] = value.slice(1).toLowerCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  const named = NAMED_COLOURS[value];
  if (named) return named;
  throw nodeError(node, `colour ${JSON.stringify(value)} is not ported`);
}

/** The computed fill (default black) or undefined for none (EL:255-257). */
function fillValue(styles: Styles, node: RawNode, base: readonly RawNode[]): string | undefined {
  const v = styles.specified(node, 'fill', base);
  if (v === undefined || v === 'inherit') return 'black';
  return v === 'none' ? undefined : v;
}

/** The computed stroke (default none) or undefined for none (EL:259-261). */
function strokeValue(styles: Styles, node: RawNode, base: readonly RawNode[]): string | undefined {
  const v = styles.specified(node, 'stroke', base);
  return v === undefined || v === 'inherit' || v === 'none' ? undefined : v;
}

/** `get_style(name)`: the specified value, None for `none`. */
function styleValue(styles: Styles, node: RawNode, prop: string): string | undefined {
  const v = styles.specified(node, prop, []);
  return v === 'none' || v === 'None' ? undefined : v;
}

/** `stroke_width` (EL:300-305) at stroke_scale 1. */
function strokeWidth(styles: Styles, node: RawNode): number {
  const width = styleValue(styles, node, 'stroke-width') ?? '1.0';
  try {
    return convertLength(width);
  } catch {
    throw nodeError(node, `stroke-width ${JSON.stringify(width)} is not a length`);
  }
}

/** `has_marker` (lib/marker.py:113-120) on the style attribute as written after `_set_style`. */
function hasMarker(node: RawNode): boolean {
  const style = node.attrs.style ?? '';
  return MARKERS.some((m) => style.includes(`marker-start:url(#inkstitch-${m}-marker`));
}

// ---------------------------------------------------------------------------------------------
// Commands

interface GlyphCommand {
  command: string;
  target: RawNode;
  point: [number, number];
}

/**
 * Every command of the glyph in connector document order, as `find_commands` returns them
 * (CMD:228-245, 110-150). A connector that `Command` cannot parse (no path data, an end that is
 * not in the glyph, no command symbol at either end) is no command upstream and stitches
 * nothing (`is_command` skips it), so it is passed over here too. barstitch_regular and
 * cyrillic have such connectors, left pointing at a symbol in another glyph; `_update_commands`
 * (FO:518-533) never renames those, so they stay unresolved in a real render as well. A command
 * symbol that no connector reaches is ignored for a ported command and rejected otherwise: as a
 * layer command it could hide a nested layer.
 */
function glyphCommands(nodes: RawNode[]): Map<RawNode, GlyphCommand[]> {
  const byId = new Map<string, RawNode>();
  for (const n of nodes) {
    const id = n.attrs.id;
    if (id !== undefined && !byId.has(id)) byId.set(id, n);
  }
  const resolve = (url: string | undefined): RawNode | undefined =>
    url !== undefined && url.startsWith('#') ? byId.get(url.slice(1)) : undefined;
  const isSymbol = (n: RawNode): boolean =>
    n.tag === 'use' && (n.attrs[XLINK_HREF] ?? '').startsWith('#inkstitch_');

  const out = new Map<RawNode, GlyphCommand[]>();
  const usedSymbols = new Set<RawNode>();
  for (const connector of nodes) {
    if (!(CONNECTION_START in connector.attrs) && !(CONNECTION_END in connector.attrs)) continue;
    if (InkPath.parse(connector.attrs.d ?? '').toSuperpath().length === 0) continue;
    let use = resolve(connector.attrs[CONNECTION_START]);
    let target = resolve(connector.attrs[CONNECTION_END]);
    if (!use || !target) continue;
    if (use.tag !== 'use') [use, target] = [target, use]; // symbol_is_end
    if (!isSymbol(use)) continue;
    usedSymbols.add(use);
    // parse_symbol: "inkstitch_trim-5" is a repeated symbol definition of trim.
    const command = use.attrs[XLINK_HREF]!.slice('#inkstitch_'.length).split('-')[0]!;
    if (!PORTED_COMMANDS.has(command)) {
      throw nodeError(target, `command ${JSON.stringify(command)} is not ported`);
    }
    const point: [number, number] = [Number(use.attrs.x ?? '0'), Number(use.attrs.y ?? '0')];
    if (!point.every(Number.isFinite)) throw nodeError(use, 'command position is not a number');
    const list = out.get(target) ?? [];
    list.push({ command, target, point });
    out.set(target, list);
  }
  for (const n of nodes) {
    if (!isSymbol(n) || usedSymbols.has(n)) continue;
    // A ported command's symbol is read only through a connector, so one left without a usable
    // connector (cyrillic, barstitch_regular) does nothing upstream either. Any other standalone
    // symbol could be a layer or global command (ignore_layer, origin), which is not ported.
    const command = n.attrs[XLINK_HREF]!.slice('#inkstitch_'.length).split('-')[0]!;
    if (!PORTED_COMMANDS.has(command)) {
      throw nodeError(n, `standalone command ${JSON.stringify(n.attrs[XLINK_HREF])} is not ported`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Classification

function finiteD(node: RawNode, sp: Superpath): string {
  const d = superpathToD(sp);
  if (/NaN|Infinity/.test(d)) throw nodeError(node, 'path data is not finite');
  return d;
}

function inkstitchAttrs(node: RawNode): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(node.attrs)) if (k.startsWith('inkstitch:')) out[k] = v;
  return out;
}

function classifyInner(
  glyph: RawGlyph,
  svgVersion: number,
  opts: ClassifyOptions,
): BundleElement[] {
  if (svgVersion === 0) {
    throw new FontBuildError(
      'unversioned font SVG (svg version 0): upstream migrates it silently from version 0 ' +
        '(FontVariant passes warn_unversioned=False, lib/update.py); not ported',
    );
  }
  const group = cloneNode(glyph.group);
  const nodes = selfAndDescendants(group);
  const parentOf = new Map<RawNode, RawNode>();
  for (const n of nodes) for (const c of n.children) parentOf.set(c, n);
  const styles = new Styles(parentOf);
  const ancestors = opts.ancestors;

  for (const n of nodes) {
    if (
      n.tag === 'clipPath' ||
      n.attrs['clip-path'] !== undefined ||
      /clip-path/.test(n.attrs.style ?? '')
    ) {
      throw nodeError(n, 'clip-path is not ported');
    }
    if (n.tag === 'style') throw nodeError(n, 'a style sheet is not ported');
    // #45: an element sewn by Ink/Stitch's sew stack alone (the flag read as a boolean param, as
    // satin_column is); no shipped font has one
    if (boolParam(n, 'sew_stack_only')) {
      throw nodeError(n, 'sew_stack_only is not ported');
    }
  }
  if (svgVersion < 3) {
    const legacy = nodes.find((n) => (n.attrs[XLINK_HREF] ?? '').startsWith('#inkstitch_'));
    if (legacy) {
      throw nodeError(
        legacy,
        `commands in svg version ${svgVersion} need update_legacy_commands; not ported`,
      );
    }
  }

  // 1. Migration (UP:72-79): every embroiderable descendant, styles from the font document.
  for (const n of nodes) {
    if (!EMBROIDERABLE.has(n.tag)) continue;
    const isFill = fillValue(styles, n, ancestors) !== undefined;
    const hasStroke = strokeValue(styles, n, ancestors) !== undefined;
    try {
      migrateElementAttrs(n, svgVersion, isFill, hasStroke);
    } catch (e) {
      throw e instanceof FontBuildError ? e.withContext({ nodeId: n.attrs.id }) : e;
    }
  }

  // 2. Font._set_style (FO:359-370) on every path below the glyph group.
  for (const n of nodes) {
    if (n === group || n.tag !== 'path') continue;
    const style = new Map(styles.inline(n));
    if (style.get('fill') !== 'none') continue;
    style.set('stroke-width', '1px');
    const dash = style.get('stroke-dasharray');
    if (dash && dash !== 'none') {
      style.set('stroke-dasharray', '3, 1');
      if ((n.attrs.id ?? '').startsWith('autosatinrun')) style.set('stroke-width', '0.5px');
    }
    styles.write(n, style);
  }

  // 3. Commands, in connector order.
  const commands = glyphCommands(nodes);

  // 4. iterate_nodes (ND:83-138), post-order.
  const walk = (node: RawNode): RawNode[] => {
    if (boolParam(node, 'ignore_object')) return [];
    if (EMBROIDERABLE.has(node.tag) || node.tag === 'g') {
      // `get_style('display', 'inline') is None`
      const display = styles.specified(node, 'display', []);
      if (display === 'none' || display === 'None') return [];
    }
    if (node.tag === 'defs' || node.tag === 'mask' || node.tag === 'clipPath') return [];
    if (
      CONNECTION_START in node.attrs ||
      CONNECTION_END in node.attrs ||
      node.attrs[CONNECTOR_TYPE]
    ) {
      return [];
    }
    const out: RawNode[] = [];
    for (const c of node.children) out.push(...walk(c));
    if (node.tag === 'g') return out;
    const isClone = node.tag === 'use' && !(node.attrs[XLINK_HREF] ?? '').startsWith('#inkstitch_');
    if ((EMBROIDERABLE.has(node.tag) || isClone) && !hasMarker(node)) out.push(node);
    return out;
  };

  // 5. node_to_elements (ND:29-63).
  const elements: BundleElement[] = [];
  for (const node of walk(group)) {
    if (node.tag === 'use') throw nodeError(node, 'a clone (<use>) is not ported');
    if (node.tag !== 'path') throw nodeError(node, `a <${node.tag}> shape is not ported`);
    const d = node.attrs.d ?? '';
    const superpath = InkPath.parse(d).toSuperpath();
    if (d.trim() === '' || superpath.length === 0) throw nodeError(node, 'empty path');

    const kinds: ('fill' | 'stroke' | 'satin')[] = [];
    const colours: string[] = [];
    const fill = fillValue(styles, node, []);
    if (fill !== undefined && styleValue(styles, node, 'fill-opacity') !== '0') {
      kinds.push('fill');
      colours.push(normaliseColour(node, fill));
    }
    const stroke = strokeValue(styles, node, []);
    if (stroke !== undefined) {
      const satin =
        boolParam(node, 'satin_column') &&
        (superpath.length > 1 || strokeWidth(styles, node) > SATIN_THRESHOLD_PX);
      kinds.push(satin ? 'satin' : 'stroke');
      colours.push(normaliseColour(node, stroke));
    }
    if (boolParam(node, 'stroke_first')) {
      kinds.reverse();
      colours.reverse();
    }
    if (kinds.length === 0) continue;

    // Only elements read commands (EL:770-773, SC:1946-1985), so a command on a node that
    // yields none (a group, a marker, a hidden path) does nothing, upstream and here.
    const cmds = commands.get(node) ?? [];
    const first = (name: string): [number, number] | undefined =>
      // upstream quirk: get_command returns the first in connector order, so a second
      // ending_point on the same satin (barstitch_regular 'Ë', ellenika '!') is ignored.
      cmds.find((c) => c.command === name)?.point;
    const trimAfter = cmds.some((c) => c.command === 'trim') || boolParam(node, 'trim_after');
    const stopAfter = cmds.some((c) => c.command === 'stop') || boolParam(node, 'stop_after');
    const pathD = finiteD(node, superpath);

    kinds.forEach((kind, i) => {
      // F6: each element reads only its own method (violin_serif satins carry a stale
      // stroke_method that upstream never reads).
      const [name, dflt, ported] = METHODS[kind];
      const method = param(node, name, dflt);
      if (!ported.has(method)) {
        throw nodeError(node, `${name} ${JSON.stringify(method)} is not ported`);
      }
      if (kind !== 'satin') {
        const point = cmds.find(
          (c) => c.command === 'starting_point' || c.command === 'ending_point',
        );
        if (point) throw nodeError(node, `a ${point.command} command on a ${kind} is not ported`);
      }
      const base = { d: pathD, color: colours[i]!, attrs: inkstitchAttrs(node) };
      const flags = {
        ...(trimAfter ? { trimAfter: true as const } : {}),
        ...(stopAfter ? { stopAfter: true as const } : {}),
      };
      if (kind === 'satin') {
        const startingPoint = first('starting_point');
        const endingPoint = first('ending_point');
        elements.push({
          kind,
          ...base,
          ...flags,
          ...(startingPoint ? { startingPoint } : {}),
          ...(endingPoint ? { endingPoint } : {}),
        });
      } else {
        elements.push({ kind, ...base, ...flags });
      }
    });
  }

  return elements;
}

/**
 * The glyph's elements as Ink/Stitch v3.3.0 renders and classifies them (module comment).
 * Throws a FontBuildError, naming the font, variant, glyph and node, for anything not ported.
 * `glyph` is not modified.
 */
export function classifyGlyph(
  glyph: RawGlyph,
  svgVersion: number,
  opts: ClassifyOptions,
): BundleElement[] {
  const context: FontBuildContext = { font: opts.font, variant: opts.variant, glyph: glyph.name };
  try {
    return classifyInner(glyph, svgVersion, opts);
  } catch (e) {
    if (e instanceof FontBuildError) throw e.withContext(context);
    throw new FontBuildError(e instanceof Error ? e.message : String(e), context, { cause: e });
  }
}

/**
 * For each glyph name (as `extractGlyphs` keys them; a repeated name keeps its last layer), the
 * layer's ancestors in the font document, root first. These carry the styles the migration sees.
 */
export function glyphLayerAncestors(svg: FontSvg): Map<string, RawNode[]> {
  const out = new Map<string, RawNode[]>();
  const walk = (node: RawNode, stack: RawNode[]): void => {
    const label = node.attrs['inkscape:label'] ?? '';
    if (node.tag === 'g' && label.startsWith('GlyphLayer-')) {
      out.set(label.replace('GlyphLayer-', '').normalize('NFC'), [...stack]);
    }
    stack.push(node);
    for (const c of node.children) walk(c, stack);
    stack.pop();
  };
  walk(svg.root, []);
  return out;
}
