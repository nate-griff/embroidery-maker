// Test-only loader for the Ink/Stitch reference corpus: reads test/corpus/<case>/input.svg and
// returns its elements in document order, hoop-centre coordinates in mm, y down. An element is a
// satin when inkstitch:satin_column is truthy and the path has more than one subpath (research
// R§1 routing: Ink/Stitch's SatinColumn needs rails), otherwise a stroke. A stroke carries
// flattened polylines with the inkstitch:* attributes mapped to StrokeParams; a satin carries its
// transformed subpaths, the verbatim inkstitch:* attributes and SatinParams. A fill carries its
// flattened rings (one per subpath), the verbatim inkstitch:* attributes and FillParams. Routing
// follows node_to_elements (lib/elements/utils/nodes.py): a fill when the computed fill is not
// `none` and fill-opacity is not 0 (no fill style at all is SVG's default, black), then the
// stroke or satin when a stroke is set; inkstitch:stroke_first reverses that pair. Attribute names
// are Ink/Stitch v3.3.0's (lib/elements/stroke.py, element.py); `ties` still exists there (0 both,
// 1 before, 2 after, 3 neither). Handles <g transform>, <path d> and the fill, fill-opacity and
// stroke properties of `style` or the same-named presentation attributes (6- or 3-digit hex
// colours), and inkstitch:trim_after and stop_after on every element of the path (element.py's
// trim_after and stop_after, EL:770-773; #16): that is all the corpus uses. A path with neither a fill (`fill:none`) nor a stroke
// yields no element at all, as upstream's node_to_elements.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { XMLParser } from 'fast-xml-parser';
import {
  fillParamsFromAttributes,
  flattenSubpaths,
  isTruthyParam,
  multiply,
  parsePath,
  parseTransform,
  satinParamsFromAttributes,
  strokeParamsFromAttributes,
  transformSubpaths,
  type FillParams,
  type Matrix,
  type Pt,
  type SatinParams,
  type StrokeParams,
  type Subpath,
  type Thread,
} from '../../src/index';

export const CORPUS_DIR = dirname(fileURLToPath(import.meta.url));

/** Upstream flattens curves to 0.1 px (cspsubdiv); 1 px = 25.4/96 mm. */
const FLATTEN_TOLERANCE_MM = (0.1 * 25.4) / 96;

/** inkstitch:trim_after and stop_after (EL:770-773): a trim or stop after the element's last group. */
interface FixtureFlags {
  trimAfter?: boolean;
  stopAfter?: boolean;
}

export interface FixtureStroke extends FixtureFlags {
  kind: 'stroke';
  polylines: Pt[][];
  params: StrokeParams;
  color: Thread;
}

export interface FixtureSatin extends FixtureFlags {
  kind: 'satin';
  /** Transformed (path, group and hoop-centring) subpaths: rails first, then rungs. */
  subpaths: Subpath[];
  /** Every inkstitch:* attribute of the path, verbatim, keyed `inkstitch:<name>`. */
  attrs: Record<string, string>;
  params: SatinParams;
  color: Thread;
}

export interface FixtureFill extends FixtureFlags {
  kind: 'fill';
  /** Transformed, flattened rings (every subpath of the path, closed), hoop-centre mm. */
  rings: Pt[][];
  /** Every inkstitch:* attribute of the path, verbatim, keyed `inkstitch:<name>`. */
  attrs: Record<string, string>;
  params: FillParams;
  color: Thread;
}

export type FixtureElement = FixtureStroke | FixtureSatin | FixtureFill;

type Node = Record<string, unknown>;

/** The value of one CSS property of a `style` attribute (the last declaration wins), or null. */
function styleProp(style: unknown, prop: string): string | null {
  let value: string | null = null;
  for (const decl of String(style ?? '').split(';')) {
    const i = decl.indexOf(':');
    if (i > 0 && decl.slice(0, i).trim() === prop) value = decl.slice(i + 1).trim();
  }
  return value;
}

/** A 6- or 3-digit hex colour (`#f00` is `#ff0000`, as in CSS). */
function hexColor(value: string, what: string): Thread {
  const m = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.exec(value);
  if (!m) throw new Error(`no hex ${what} colour in "${value}"`);
  let hex = (m[1] ?? '').toLowerCase();
  if (hex.length === 3) hex = [...hex].map((c) => c + c).join('');
  const n = parseInt(hex, 16);
  return { rgb: [(n >> 16) & 255, (n >> 8) & 255, n & 255], name: `#${hex}` };
}

/**
 * A property from `style`, else from the presentation attribute of the same name (`fill="#f00"`):
 * CSS in `style` wins over the attribute, as in a computed style (#34).
 */
function prop(a: Node, name: string): string | null {
  const fromStyle = styleProp(a['@_style'], name);
  if (fromStyle !== null) return fromStyle;
  const attr = a[`@_${name}`];
  return attr === undefined ? null : String(attr).trim();
}

/** The stroke colour, or null when the path sets no stroke or `none` (element.py stroke_color). */
function strokeColor(a: Node): Thread | null {
  const v = prop(a, 'stroke');
  return v === null || v === 'none' ? null : hexColor(v, 'stroke');
}

/**
 * The fill colour, or null when the node yields no fill element: `fill:none`, or fill-opacity 0
 * (nodes.py). With no fill property the SVG default applies: black.
 */
function fillColor(a: Node): Thread | null {
  const v = prop(a, 'fill');
  if (v === 'none' || prop(a, 'fill-opacity') === '0') return null;
  return hexColor(v ?? '#000000', 'fill');
}

/** get_boolean_param truthiness (element.py): the same values satinParamsFromAttributes accepts. */
function truthy(v: unknown): boolean {
  return isTruthyParam(String(v ?? ''));
}

function inkstitchAttrs(a: Node): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(a)) {
    if (k.startsWith('@_inkstitch:')) out[k.slice(2)] = String(v);
  }
  return out;
}

/**
 * A manual stroke's vertices as written; a closed subpath (`Z`) ends on its start point again, as
 * flattenSubpath closes it, unless its last vertex is already there (#16).
 */
function manualVertices(sp: Subpath): Pt[] {
  const pts = [sp.start, ...sp.segments.map((s) => s.to)];
  const last = pts[pts.length - 1]!;
  if (sp.closed && (pts.length === 1 || last.x !== sp.start.x || last.y !== sp.start.y)) {
    pts.push({ ...sp.start });
  }
  return pts;
}

export function loadFixture(caseName: string): { elements: FixtureElement[] } {
  return parseFixture(readFileSync(join(CORPUS_DIR, caseName, 'input.svg'), 'utf8'), caseName);
}

/** loadFixture on SVG text; `caseName` only labels errors. */
export function parseFixture(xml: string, caseName: string): { elements: FixtureElement[] } {
  const doc = new XMLParser({
    ignoreAttributes: false,
    preserveOrder: true,
    allowBooleanAttributes: true,
  }).parse(xml) as Node[];
  const svgEntry = doc.find((e) => 'svg' in e);
  if (!svgEntry) throw new Error(`${caseName}: no <svg> root`);
  const svgAttrs = (svgEntry[':@'] ?? {}) as Node;
  if (
    svgAttrs['@_width'] !== '100mm' ||
    svgAttrs['@_height'] !== '100mm' ||
    svgAttrs['@_viewBox'] !== '0 0 100 100'
  ) {
    throw new Error(`${caseName}: fixture must be 100mm x 100mm with viewBox "0 0 100 100"`);
  }

  const elements: FixtureElement[] = [];
  const walk = (children: Node[], m: Matrix): void => {
    for (const child of children) {
      const name = Object.keys(child).find((k) => k !== ':@');
      if (!name) continue;
      const a = (child[':@'] ?? {}) as Node;
      if (name === 'g') {
        const t = a['@_transform'];
        const gm = t === undefined ? m : multiply(m, parseTransform(String(t)));
        walk(child[name] as Node[], gm);
      } else if (name === 'path') {
        const t = a['@_transform'];
        const pm = t === undefined ? m : multiply(m, parseTransform(String(t)));
        let subs = transformSubpaths(parsePath(String(a['@_d'])), pm);
        subs = transformSubpaths(subs, [1, 0, 0, 1, -50, -50]);
        const pair: FixtureElement[] = [];
        const fill = fillColor(a);
        if (fill) {
          const attrs = inkstitchAttrs(a);
          pair.push({
            kind: 'fill',
            rings: flattenSubpaths(subs, FLATTEN_TOLERANCE_MM),
            attrs,
            params: fillParamsFromAttributes(attrs),
            color: fill,
          });
        }
        const stroke = strokeColor(a);
        if (stroke && truthy(a['@_inkstitch:satin_column']) && subs.length > 1) {
          const attrs = inkstitchAttrs(a);
          pair.push({
            kind: 'satin',
            subpaths: subs,
            attrs,
            params: satinParamsFromAttributes(attrs),
            color: stroke,
          });
        } else if (stroke) {
          const params = strokeParamsFromAttributes(inkstitchAttrs(a));
          const polylines =
            params.method === 'manual'
              ? subs.map(manualVertices)
              : flattenSubpaths(subs, FLATTEN_TOLERANCE_MM);
          pair.push({ kind: 'stroke', polylines, params, color: stroke });
        }
        // nodes.py: inkstitch:stroke_first reverses the fill/stroke pair
        if (truthy(a['@_inkstitch:stroke_first'])) pair.reverse();
        // each element of the path reads the node's own trim_after and stop_after
        for (const e of pair) {
          if (truthy(a['@_inkstitch:trim_after'])) e.trimAfter = true;
          if (truthy(a['@_inkstitch:stop_after'])) e.stopAfter = true;
        }
        elements.push(...pair);
      } else if (name === 'svg') {
        walk(child[name] as Node[], m);
      }
    }
  };
  walk(svgEntry['svg'] as Node[], [1, 0, 0, 1, 0, 0]);
  return { elements };
}
