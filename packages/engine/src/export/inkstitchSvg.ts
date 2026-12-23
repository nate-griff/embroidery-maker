// "Save for Ink/Stitch (.svg)" (spec section 6.6): an SVG that Ink/Stitch v3.3.0 opens without its
// "unversioned SVG" dialog, with each object as editable paths carrying the inkstitch:* params the
// fabric map gives (`fabric-map.ts`), grouped by colour in stitch order.
//
// Shapes, borders and fills only (Stage 6a), approximating borders and appliqué. Text, pictures and
// imported embroidery files are left out and listed in `notes`. Stage 6b's `planDesignSvg`
// (`designSvg.ts`) exports the whole planned design instead (text as path groups, borders and
// appliqué as real satin columns, #44) and shares this file's document skeleton
// (`inkstitchDocument`); pictures wait for Stage 9's tracing.
//
// Mapping per shape (legacy stitch order: the fill, then the border on top):
// - filled, stitch auto or fill: a tatami fill path; with the fabric's `edgeRun`, a running stitch
//   round the outline first (legacy's holding line, on regions of 6 mm² or more).
// - stitch satin on a `band`: a real satin column (outer and inner ellipse as rails, 4 rungs).
//   Satin on any other shape needs satin-from-outline (Stage 6b): exported as a fill, with a note.
// - stitch outline: a running stitch along every ring, no fill.
// - stitch applique: appliqué is Stage 6b: exported as a fill, with a note.
// - a border (`outline: true`): a single-path satin column per ring, stroke-width = the border width
//   (Ink/Stitch converts it by width), split stitches when wider than the fabric's `satMax`.
//
// Coordinates are design mm moved so the hoop's top-left is 0,0 (viewBox = the hoop, in mm), with
// every object transform baked in: no transform attributes.
import { flattenSubpaths } from '../geometry/flatten';
import type { Subpath } from '../geometry/svgPath';
import type { RGB } from '../plan/types';
import {
  fillParamsFor,
  EDGE_RUN_MIN_AREA_MM2,
  runningParamsFor,
  satinParamsFor,
} from '../design/fabric-map';
import type { FabricPreset } from '../design/fabrics';
import { hoopById } from '../design/hoops';
import { tunedFabric, type TuningSet } from '../design/tuning';
import type { Density, DesignDoc, ShapeObject } from '../design/types';
import {
  SubpathBuilder,
  fmt,
  objectAffine,
  pathData,
  transformSubpathsAffine,
  type Affine,
} from './pathBuilder';
import { BAND_INNER, defaultShapeOutline, shapeFillRule, type ShapeOutline } from './shapeOutline';

/** The svg version Ink/Stitch v3.3.0 writes (lib/update.py INKSTITCH_SVG_VERSION). */
export const INKSTITCH_SVG_VERSION = 4;

export interface InkstitchExportOptions {
  /** The user's dial-in tuning; the doc's fabric preset is used as tuned. */
  tuning?: TuningSet;
  /**
   * Outlines for shape kinds the engine doesn't draw (library shapes and basic code shapes). Tried
   * first; the engine's `defaultShapeOutline` handles custom, band, circle and square.
   */
  shapeOutline?: ShapeOutline;
}

export type ExportNote = {
  code:
    | 'text-not-exported'
    | 'object-not-exported'
    | 'stitches-not-exported'
    | 'unknown-shape'
    | 'empty-shape'
    | 'satin-as-fill'
    | 'applique-as-fill';
  objectId: number;
};

export interface InkstitchExport {
  svg: string;
  notes: ExportNote[];
}

/** One path (or group of paths) of the document, in stitch order, and the colour it stitches in. */
export interface SvgItem {
  color: RGB;
  xml: string;
}

export const hex = (c: RGB) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
/** Escape for XML text and attributes, dropping what XML 1.0 forbids (controls, lone surrogates, U+FFFE/F). */
export const xmlEscape = (s: string) =>
  [...s]
    .filter((ch) => {
      const c = ch.codePointAt(0)!;
      if (c < 0x20) return c === 0x09 || c === 0x0a || c === 0x0d;
      return !(c >= 0xd800 && c <= 0xdfff) && c !== 0xfffe && c !== 0xffff;
    })
    .join('')
    .replace(/[<>&"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
/**
 * A boolean as Ink/Stitch writes one (Python's `str(True)`); its reader takes any case, but both
 * exports write it the same way.
 */
export const inkBool = (b: boolean): string => (b ? 'True' : 'False');
const bool = inkBool;
/**
 * `xmlEscape` for an attribute value that may hold a line break or tab: a parser turns a literal
 * one into a space (attribute-value normalisation), so they are written as character references.
 */
export const attrEscape = (s: string): string =>
  xmlEscape(s).replace(/[\t\n\r]/g, (ch) => `&#${ch.charCodeAt(0)};`);
const pair = (p: readonly [number, number]) =>
  p[0] === p[1] ? fmt(p[0]) : `${fmt(p[0])} ${fmt(p[1])}`;
const attrs = (a: Record<string, string>) =>
  Object.entries(a)
    .map(([k, v]) => ` ${k.includes(':') ? k : `inkstitch:${k}`}="${xmlEscape(v)}"`)
    .join('');

function fillAttrs(f: FabricPreset, density: Density): Record<string, string> {
  const p = fillParamsFor(f, density);
  return {
    fill_method: 'tatami_fill',
    angle: fmt(p.angleDeg),
    row_spacing_mm: fmt(p.rowSpacingMM),
    max_stitch_length_mm: fmt(p.maxStitchLengthMM),
    running_stitch_length_mm: fmt(p.runningStitchLengthMM),
    pull_compensation_mm: pair(p.pullCompMM),
    fill_underlay: bool(p.fillUnderlay),
    fill_underlay_row_spacing_mm: fmt(p.underlayRowSpacingMM!),
    fill_underlay_max_stitch_length_mm: fmt(p.underlayMaxStitchLengthMM!),
    fill_underlay_inset_mm: fmt(p.underlayInsetMM),
  };
}

function satinAttrs(
  f: FabricPreset,
  density: Density,
  widthMM: number,
  split: boolean,
): Record<string, string> {
  const p = satinParamsFor(f, density, widthMM);
  const a: Record<string, string> = {
    satin_column: bool(true),
    zigzag_spacing_mm: fmt(p.zigzagSpacingMM),
    pull_compensation_mm: pair(p.pullCompMM),
    center_walk_underlay: bool(p.centerWalk),
    contour_underlay: bool(p.contourUnderlay),
    zigzag_underlay: bool(p.zigzagUnderlay),
  };
  if (p.zigzagUnderlay) a.zigzag_underlay_spacing_mm = fmt(p.zigzagUnderlaySpacingMM);
  if (split) a.max_stitch_length_mm = fmt(f.satMax);
  return a;
}

function runningAttrs(): Record<string, string> {
  return {
    stroke_method: 'running_stitch',
    running_stitch_length_mm: fmt(runningParamsFor().stitchLengthMM[0]!),
  };
}

/** Area in mm² of the shape, evenodd: a ring inside an odd number of other rings is a hole. */
function area(subpaths: Subpath[]): number {
  const rings = flattenSubpaths(subpaths, 0.05);
  const signed = (r: { x: number; y: number }[]) => {
    let s = 0;
    for (let i = 0; i < r.length; i++) {
      const a = r[i]!;
      const b = r[(i + 1) % r.length]!;
      s += a.x * b.y - b.x * a.y;
    }
    return Math.abs(s) / 2;
  };
  const inside = (p: { x: number; y: number }, r: { x: number; y: number }[]) => {
    let c = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const a = r[i]!;
      const b = r[j]!;
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  let total = 0;
  rings.forEach((r, i) => {
    const depth = rings.filter((o, j) => j !== i && r.length && inside(r[0]!, o)).length;
    total += depth % 2 ? -signed(r) : signed(r);
  });
  return Math.max(0, total);
}

/** The two rails and four rungs of a band's satin, in the band's frame. */
function bandSatin(o: ShapeObject): { rails: Subpath[]; rungs: Subpath[] } {
  const r = o.inner || BAND_INNER;
  const ring = (k: number) => {
    const b = new SubpathBuilder();
    b.moveTo((o.w / 2) * k, 0);
    b.ellipse(0, 0, (o.w / 2) * k, (o.h / 2) * k, 0, 0, Math.PI * 2);
    // Satin rails are open paths: Ink/Stitch's troubleshoot flags a closed rail.
    return b.result().map((sp) => ({ ...sp, closed: false }));
  };
  const rungs: Subpath[] = [];
  for (let i = 0; i < 4; i++) {
    const t = Math.PI / 4 + (i * Math.PI) / 2;
    // From a little inside the inner rail to a little outside the outer one.
    const at = (k: number) => ({ x: (o.w / 2) * k * Math.cos(t), y: (o.h / 2) * k * Math.sin(t) });
    const gap = (1 - r) * 0.15;
    rungs.push({
      start: at(r - gap),
      segments: [{ kind: 'line', to: at(1 + gap) }],
      closed: false,
    });
  }
  return { rails: [...ring(1), ...ring(r)], rungs };
}

function shapeElements(
  o: ShapeObject,
  f: FabricPreset,
  outline: ShapeOutline,
  notes: ExportNote[],
  toDoc: Affine,
): SvgItem[] {
  const b = new SubpathBuilder();
  const known = outline(o, b) || defaultShapeOutline(o, b);
  if (!known) {
    notes.push({ code: 'unknown-shape', objectId: o.id });
    return [];
  }
  const local = b.result();
  if (!local.length) {
    notes.push({ code: 'empty-shape', objectId: o.id });
    return [];
  }
  const m = objectAffine(o.x, o.y, o.rot, o.flip);
  const place = (s: Subpath[]) => transformSubpathsAffine(transformSubpathsAffine(s, m), toDoc);
  const shape = place(local);
  const d = pathData(shape);
  const density = o.density ?? 'normal';
  const stitch = o.stitch ?? 'auto';
  const id = (part: string) => `o${o.id}-${part}`;
  const out: SvgItem[] = [];
  const run = (part: string, color: RGB, data: string) =>
    out.push({
      color,
      xml: `<path id="${id(part)}" d="${data}" style="fill:none;stroke:${hex(color)};stroke-width:0.3"${attrs(runningAttrs())} />`,
    });

  if (stitch === 'outline') run('outline', o.color, d);
  else if (o.filled) {
    if (stitch === 'satin' && o.kind === 'band') {
      const { rails, rungs } = bandSatin(o);
      const width = ((1 - (o.inner || BAND_INNER)) * Math.min(o.w, o.h)) / 2;
      out.push({
        color: o.color,
        xml: `<path id="${id('satin')}" d="${pathData(place([...rails, ...rungs]))}" style="fill:none;stroke:${hex(o.color)};stroke-width:0.3"${attrs(satinAttrs(f, density, width, width > f.satMax))} />`,
      });
    } else {
      if (stitch === 'satin') notes.push({ code: 'satin-as-fill', objectId: o.id });
      if (stitch === 'applique') notes.push({ code: 'applique-as-fill', objectId: o.id });
      if (f.edgeRun && area(shape) >= EDGE_RUN_MIN_AREA_MM2) run('edge', o.color, d);
      out.push({
        color: o.color,
        xml: `<path id="${id('fill')}" d="${d}" style="fill:${hex(o.color)};fill-rule:${shapeFillRule(o)};stroke:none"${attrs(fillAttrs(f, density))} />`,
      });
    }
  }
  if (o.outline && stitch !== 'outline') {
    const w = o.outlineW;
    shape.forEach((ring, i) =>
      out.push({
        color: o.outlineColor,
        xml: `<path id="${id(`border${i}`)}" d="${pathData([ring])}" style="fill:none;stroke:${hex(o.outlineColor)};stroke-width:${fmt(w)}"${attrs(satinAttrs(f, density, w, w > f.satMax))} />`,
      }),
    );
  }
  return out;
}

/**
 * The Ink/Stitch document: the hoop as the page (viewBox in mm, top-left 0,0), the svg version
 * metadata, and `items` in stitch order, grouped by colour. Consecutive items of one colour share a
 * group; a colour that comes back gets a new group, so the stitch order (and layering) is kept.
 */
export function inkstitchDocument(
  name: string,
  hoop: { w: number; h: number },
  items: readonly SvgItem[],
): string {
  const groups: { color: RGB; xml: string[] }[] = [];
  for (const e of items) {
    const g = groups[groups.length - 1];
    if (g && hex(g.color) === hex(e.color)) g.xml.push(e.xml);
    else groups.push({ color: e.color, xml: [e.xml] });
  }
  const body = groups
    .map(
      (g, i) =>
        `    <g id="color-${i + 1}" inkscape:label="${hex(g.color)}">\n${g.xml.map((x) => `      ${x}`).join('\n')}\n    </g>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<svg
   xmlns="http://www.w3.org/2000/svg"
   xmlns:svg="http://www.w3.org/2000/svg"
   xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"
   xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"
   xmlns:inkstitch="http://inkstitch.org/namespace"
   width="${fmt(hoop.w)}mm"
   height="${fmt(hoop.h)}mm"
   viewBox="0 0 ${fmt(hoop.w)} ${fmt(hoop.h)}"
   version="1.1">
  <metadata>
    <inkstitch:inkstitch_svg_version>${INKSTITCH_SVG_VERSION}</inkstitch:inkstitch_svg_version>
  </metadata>
  <title>${xmlEscape(name)}</title>
  <g id="design" inkscape:label="${attrEscape(name)}" inkscape:groupmode="layer">
${body}
  </g>
</svg>
`;
}

/** The design as an Ink/Stitch SVG, with notes on what was left out or changed. */
export function exportInkstitchSvg(
  doc: DesignDoc,
  opts: InkstitchExportOptions = {},
): InkstitchExport {
  const hoop = hoopById(doc.hoop);
  const fabric = tunedFabric(doc.fabric, opts.tuning);
  const outline: ShapeOutline = opts.shapeOutline ?? (() => false);
  const toDoc: Affine = { a: 1, b: 0, c: 0, d: 1, e: hoop.w / 2, f: hoop.h / 2 };
  const notes: ExportNote[] = [];
  const elements: SvgItem[] = [];
  for (const o of doc.objects) {
    if (o.hidden) continue;
    if (o.type === 'shape') elements.push(...shapeElements(o, fabric, outline, notes, toDoc));
    else if (o.type === 'text') notes.push({ code: 'text-not-exported', objectId: o.id });
    else if (o.type === 'stitches') notes.push({ code: 'stitches-not-exported', objectId: o.id });
    else notes.push({ code: 'object-not-exported', objectId: o.id }); // a picture needs the planner
  }

  return { svg: inkstitchDocument(doc.name, hoop, elements), notes };
}

/** The design as an Ink/Stitch SVG (roadmap interface; `exportInkstitchSvg` also gives the notes). */
export function toInkstitchSvg(doc: DesignDoc, opts: InkstitchExportOptions = {}): string {
  return exportInkstitchSvg(doc, opts).svg;
}
