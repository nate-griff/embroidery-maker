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
// stroke properties of `style`: that is all the corpus uses.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { XMLParser } from 'fast-xml-parser';
import {
  DEFAULT_LOCK,
  DEFAULT_STROKE,
  fillParamsFromAttributes,
  flattenSubpaths,
  isTruthyParam,
  LOCK_TYPES,
  multiply,
  parsePath,
  parseTransform,
  satinParamsFromAttributes,
  transformSubpaths,
  type LockSpec,
  type FillParams,
  type LockType,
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

export interface FixtureStroke {
  kind: 'stroke';
  polylines: Pt[][];
  params: StrokeParams;
  color: Thread;
}

export interface FixtureSatin {
  kind: 'satin';
  /** Transformed (path, group and hoop-centring) subpaths: rails first, then rungs. */
  subpaths: Subpath[];
  /** Every inkstitch:* attribute of the path, verbatim, keyed `inkstitch:<name>`. */
  attrs: Record<string, string>;
  params: SatinParams;
  color: Thread;
}

export interface FixtureFill {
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

function num(v: unknown, name: string): number {
  const n = Number(v);
  if (typeof v === 'undefined' || !Number.isFinite(n))
    throw new Error(`bad number for ${name}: ${String(v)}`);
  return n;
}

function numList(v: unknown, name: string): number[] {
  return String(v)
    .trim()
    .split(/\s+/)
    .map((s) => num(s, name));
}

function lockSpec(a: Node, pos: 'start' | 'end'): LockSpec {
  const type = (a[`@_inkstitch:lock_${pos}`] ?? DEFAULT_LOCK.type) as LockType;
  if (!LOCK_TYPES.includes(type)) throw new Error(`unsupported lock type "${String(type)}"`);
  const pct = a[`@_inkstitch:lock_${pos}_scale_percent`];
  const mm = a[`@_inkstitch:lock_${pos}_scale_mm`];
  return {
    type,
    scalePercent: pct === undefined ? DEFAULT_LOCK.scalePercent : num(pct, 'lock scale percent'),
    scaleMM: mm === undefined ? DEFAULT_LOCK.scaleMM : num(mm, 'lock scale mm'),
  };
}

function strokeParams(a: Node): StrokeParams {
  const method = a['@_inkstitch:stroke_method'] ?? 'running_stitch';
  if (method !== 'running_stitch' && method !== 'manual_stitch') {
    throw new Error(`unsupported stroke_method "${String(method)}"`);
  }
  const ties = a['@_inkstitch:ties'] === undefined ? 0 : num(a['@_inkstitch:ties'], 'ties');
  const force = String(a['@_inkstitch:force_lock_stitches'] ?? 'false').toLowerCase();
  const forceLock = force === 'true' || force === '1';
  // element.py lock_stitches: start when ties in [0,1]; end when ties in [0,2] or forced.
  const p: StrokeParams = {
    ...DEFAULT_STROKE,
    method: method === 'manual_stitch' ? 'manual' : 'running',
    lockStart: ties === 0 || ties === 1 ? lockSpec(a, 'start') : null,
    lockEnd: ties === 0 || ties === 2 || forceLock ? lockSpec(a, 'end') : null,
    forceLock,
  };
  const len = a['@_inkstitch:running_stitch_length_mm'];
  if (len !== undefined) p.stitchLengthMM = numList(len, 'running_stitch_length_mm');
  const tol = a['@_inkstitch:running_stitch_tolerance_mm'];
  if (tol !== undefined) p.toleranceMM = num(tol, 'running_stitch_tolerance_mm');
  const rep = a['@_inkstitch:repeats'];
  if (rep !== undefined) p.repeats = Math.max(1, Math.trunc(num(rep, 'repeats')));
  const bean = a['@_inkstitch:bean_stitch_repeats'];
  if (bean !== undefined) p.beanRepeats = numList(bean, 'bean_stitch_repeats');
  const mj = a['@_inkstitch:min_jump_stitch_length_mm'];
  if (mj !== undefined) p.minJumpLengthMM = num(mj, 'min_jump_stitch_length_mm');
  return p;
}

/** The value of one CSS property of a `style` attribute (the last declaration wins), or null. */
function styleProp(style: unknown, prop: string): string | null {
  let value: string | null = null;
  for (const decl of String(style ?? '').split(';')) {
    const i = decl.indexOf(':');
    if (i > 0 && decl.slice(0, i).trim() === prop) value = decl.slice(i + 1).trim();
  }
  return value;
}

function hexColor(value: string, what: string): Thread {
  const m = /^#([0-9a-fA-F]{6})$/.exec(value);
  if (!m) throw new Error(`no hex ${what} colour in "${value}"`);
  const hex = (m[1] ?? '').toLowerCase();
  const n = parseInt(hex, 16);
  return { rgb: [(n >> 16) & 255, (n >> 8) & 255, n & 255], name: `#${hex}` };
}

/** The stroke colour, or null when the style sets no stroke or `none` (element.py stroke_color). */
function strokeColor(style: unknown): Thread | null {
  const v = styleProp(style, 'stroke');
  return v === null || v === 'none' ? null : hexColor(v, 'stroke');
}

/**
 * The fill colour, or null when the node yields no fill element: `fill:none`, or fill-opacity 0
 * (nodes.py). With no fill property the SVG default applies: black.
 */
function fillColor(style: unknown): Thread | null {
  const v = styleProp(style, 'fill');
  if (v === 'none' || styleProp(style, 'fill-opacity') === '0') return null;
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
        const style = a['@_style'];
        const pair: FixtureElement[] = [];
        const fill = fillColor(style);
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
        const stroke = strokeColor(style);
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
          const params = strokeParams(a);
          const polylines =
            params.method === 'manual'
              ? subs.map((sp) => [sp.start, ...sp.segments.map((s) => s.to)])
              : flattenSubpaths(subs, FLATTEN_TOLERANCE_MM);
          pair.push({ kind: 'stroke', polylines, params, color: stroke });
        }
        // nodes.py: inkstitch:stroke_first reverses the fill/stroke pair
        if (truthy(a['@_inkstitch:stroke_first'])) pair.reverse();
        elements.push(...pair);
      } else if (name === 'svg') {
        walk(child[name] as Node[], m);
      }
    }
  };
  walk(svgEntry['svg'] as Node[], [1, 0, 0, 1, 0, 0]);
  return { elements };
}
