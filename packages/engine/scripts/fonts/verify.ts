// Checks a built font against Ink/Stitch's own loader: the glyph dump that
// tools/inkstitch/lettering/dump_glyphs.py writes from FontVariant, nodes_to_elements and Font
// (L§6.3). Pure: the CLI (scripts/build-fonts.ts) runs Python and hands the parsed dumps in.
//
// Per variant: glyph names and order, `width`, `minX`, `baseline`, `bbox`; per element (matched
// by order within the glyph, not by id, as upstream gives id-less nodes random ids): kind,
// colour, every `inkstitch:*` attribute, the trim and stop flags, the satin command points and
// the superpath points. Numbers agree within 1e-9 px. Per font: the metadata and every kerning
// and advance lookup over the shipped glyph names.

import type { BundleElement, BundleGlyph, FontMeta } from '../../src/lettering/bundle';
import { InkPath, type Superpath } from './inkex';
import { FontBuildError } from './classify';
import { applyAuthorBugOverridesToDump } from './overrides';

export const VERIFY_TOLERANCE = 1e-9;

export interface DumpCommand {
  command: string;
  target_point: number[];
  /** The command symbol's x, y in glyph px. */
  point: number[];
}

export interface DumpElement {
  type: string;
  node_id: string | null;
  method: string | null;
  /** `has_command('trim') or trim_after`, as embroider() sets it (EL:772-773). */
  trim_after: boolean;
  stop_after: boolean;
  superpath: number[][][][];
  attributes: Record<string, string>;
  style: string | null;
  stroke_width: number | null;
  color: string | null;
  commands: DumpCommand[];
}

export interface DumpGlyph {
  name: string;
  glyph_name: string;
  width: number;
  min_x: number;
  baseline: number;
  bbox: number[] | null;
  commands: unknown[];
  elements: DumpElement[];
}

/** The font-level part of the dump: Font's metadata and its lookups over this variant. */
export interface DumpFontMeta {
  name: string;
  description: string;
  keywords: unknown;
  original_font: string;
  original_font_url: string;
  text_direction: string;
  default_variant: string;
  auto_satin: boolean;
  reversible: boolean;
  letter_case: string;
  default_glyph: string;
  leading: number;
  word_spacing: number;
  horiz_adv_x_default: number | null;
  min_scale: number;
  max_scale: number;
  size: number;
  /** `horiz_adv_x.get(Glyph.name)` per glyph key, where present. */
  horiz_adv_x: Record<string, number>;
  /** `"a b"` → the kerning `_render_glyph` looks up (FO:481-493), non-zero values only. */
  kerning: Record<string, number>;
}

export interface GlyphDump {
  font: string;
  variant: string;
  font_meta?: DumpFontMeta;
  glyphs: DumpGlyph[];
}

export interface VerifyCounts {
  glyphs: number;
  elements: number;
  /** Superpath coordinates pairs compared. */
  points: number;
  /** Satin command points compared. */
  commands: number;
}

export interface VerifyResult {
  mismatches: string[];
  counts: VerifyCounts;
}

const KIND_OF_TYPE: Record<string, BundleElement['kind']> = {
  SatinColumn: 'satin',
  Stroke: 'stroke',
  FillStitch: 'fill',
};

const NAMED_COLOURS: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
};

function colourOf(value: string | null): string | null {
  if (value === null) return null;
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(value)) {
    const [r, g, b] = value.slice(1).toLowerCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return NAMED_COLOURS[value] ?? value;
}

/** `get_param(m, default)` (EL:97-99) of the element's method attribute, as its getter reads it. */
const METHOD: Record<BundleElement['kind'], [string, string]> = {
  satin: ['satin_method', 'satin_column'],
  stroke: ['stroke_method', 'running_stitch'],
  fill: ['fill_method', 'tatami_fill'],
};
function methodOf(el: BundleElement): string {
  const [name, fallback] = METHOD[el.kind];
  return (el.attrs[`inkstitch:${name}`] ?? '').trim() || fallback;
}

const close = (a: number, b: number): boolean =>
  Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= VERIFY_TOLERANCE;

function closeList(
  a: readonly number[] | null | undefined,
  b: readonly number[] | null | undefined,
) {
  if (!a || !b) return a === b || (a == null && b == null);
  return a.length === b.length && a.every((v, i) => close(v, b[i]!));
}

const fmt = (v: unknown): string => JSON.stringify(v);

/**
 * Compares two superpaths point by point. The incoming handle of a subpath's first node and the
 * outgoing handle of its last carry no geometry, and inkex's Z round trip copies node 0 into
 * the last node, so those two handles are not compared. Returns the pairs compared, or an error.
 */
function compareSuperpaths(ours: Superpath, dump: number[][][][]): number | string {
  if (ours.length !== dump.length) return `${ours.length} subpaths, dump ${dump.length}`;
  let points = 0;
  for (let s = 0; s < ours.length; s++) {
    const a = ours[s]!;
    const b = dump[s]!;
    if (a.length !== b.length) return `subpath ${s}: ${a.length} nodes, dump ${b.length}`;
    for (let n = 0; n < a.length; n++) {
      for (let k = 0; k < 3; k++) {
        if ((n === 0 && k === 0) || (n === a.length - 1 && k === 2)) continue;
        const p = a[n]![k]!;
        const q = b[n]![k]!;
        points++;
        if (!closeList(p, q)) return `subpath ${s} node ${n}[${k}]: ${fmt(p)}, dump ${fmt(q)}`;
      }
    }
  }
  return points;
}

function compareElement(
  where: string,
  el: BundleElement,
  d: DumpElement,
  counts: VerifyCounts,
  out: string[],
): void {
  const kind = KIND_OF_TYPE[d.type];
  if (kind !== el.kind) {
    out.push(`${where}: kind ${el.kind}, dump ${d.type}`);
    return;
  }
  if (el.color !== colourOf(d.color)) out.push(`${where}: colour ${el.color}, dump ${d.color}`);

  const keys = [...new Set([...Object.keys(el.attrs), ...Object.keys(d.attributes)])].sort();
  for (const k of keys) {
    if (el.attrs[k] !== d.attributes[k]) {
      out.push(`${where}: ${k} ${fmt(el.attrs[k])}, dump ${fmt(d.attributes[k])}`);
    }
  }

  // the method and the trim and stop flags as Ink/Stitch reads them (#45: the dump carries its
  // own, rather than this file working them out from the attributes again)
  const method = methodOf(el);
  if (method !== d.method) out.push(`${where}: method ${fmt(method)}, dump ${fmt(d.method)}`);
  const trim = d.trim_after;
  const stop = d.stop_after;
  if ((el.trimAfter === true) !== trim)
    out.push(`${where}: trimAfter ${!!el.trimAfter}, dump ${trim}`);
  if ((el.stopAfter === true) !== stop)
    out.push(`${where}: stopAfter ${!!el.stopAfter}, dump ${stop}`);

  // get_command: the first in connector order (SC:1946-1967).
  const first = (c: string) => d.commands.find((x) => x.command === c)?.point;
  const points: [string, number[] | undefined, number[] | undefined][] = [
    ['startingPoint', el.kind === 'satin' ? el.startingPoint : undefined, first('starting_point')],
    ['endingPoint', el.kind === 'satin' ? el.endingPoint : undefined, first('ending_point')],
  ];
  for (const [name, ours, theirs] of points) {
    if (ours === undefined && theirs === undefined) continue;
    counts.commands++;
    if (!ours || !theirs || !closeList(ours, theirs)) {
      out.push(`${where}: ${name} ${fmt(ours)}, dump ${fmt(theirs)}`);
    }
  }

  let superpath: Superpath;
  try {
    superpath = InkPath.parse(el.d).toSuperpath();
  } catch (e) {
    out.push(`${where}: d does not parse (${e instanceof Error ? e.message : String(e)})`);
    return;
  }
  const r = compareSuperpaths(superpath, d.superpath);
  if (typeof r === 'string') out.push(`${where}: superpath ${r}`);
  else counts.points += r;
}

/**
 * Compares the glyphs shipped for (`font`, `variant`) with the dump of that variant. The
 * author-bug overrides are applied to (a copy of) the dump first, as the builder applies them
 * (P4). `keep` filters the dump as the builder's `onlyGlyphs` filtered the built variant.
 */
export function verifyVariant(
  font: string,
  variant: string,
  built: readonly BundleGlyph[],
  dump: GlyphDump,
  keep: (name: string) => boolean = () => true,
): VerifyResult {
  const out: string[] = [];
  const counts: VerifyCounts = { glyphs: 0, elements: 0, points: 0, commands: 0 };
  // #45: a stale override (one that matches no dump glyph) is a mismatch like any other, so the
  // CLI lists it with the rest instead of stopping at the first.
  let glyphs: DumpGlyph[];
  try {
    glyphs = applyAuthorBugOverridesToDump(
      font,
      variant,
      structuredClone(dump.glyphs),
    ) as DumpGlyph[];
  } catch (e) {
    if (!(e instanceof FontBuildError)) throw e;
    out.push(`${font} ${variant}: ${e.detail}`);
    return { mismatches: out, counts };
  }
  const expected = glyphs.filter((g) => keep(g.name));
  // #45: a variant with no glyphs would match an empty dump and verify nothing
  if (built.length === 0) {
    out.push(`${font} ${variant}: no glyphs to verify (dump ${expected.length})`);
    return { mismatches: out, counts };
  }

  const ours = built.map((g) => g.name);
  const theirs = expected.map((g) => g.name);
  if (fmt(ours) !== fmt(theirs)) {
    const missing = theirs.filter((n) => !ours.includes(n));
    const extra = ours.filter((n) => !theirs.includes(n));
    out.push(
      `${font} ${variant}: glyph names or order differ (missing ${fmt(missing)}, extra ${fmt(extra)}, ours ${ours.length}, dump ${theirs.length})`,
    );
    return { mismatches: out, counts };
  }

  built.forEach((g, i) => {
    const d = expected[i]!;
    const where = `${font} ${variant} ${fmt(g.name)}`;
    counts.glyphs++;
    if (d.glyph_name !== d.name) {
      out.push(`${where}: glyph_name ${fmt(d.glyph_name)} differs from the key`);
    }
    if (!close(g.width, d.width)) out.push(`${where}: width ${g.width}, dump ${d.width}`);
    if (!close(g.minX, d.min_x)) out.push(`${where}: minX ${g.minX}, dump ${d.min_x}`);
    if (!close(g.baseline, d.baseline))
      out.push(`${where}: baseline ${g.baseline}, dump ${d.baseline}`);
    if (!closeList(g.bbox, d.bbox)) out.push(`${where}: bbox ${fmt(g.bbox)}, dump ${fmt(d.bbox)}`);
    if (g.elements.length !== d.elements.length) {
      out.push(`${where}: ${g.elements.length} elements, dump ${d.elements.length}`);
      return;
    }
    g.elements.forEach((el, j) => {
      counts.elements++;
      compareElement(`${where} element ${j}`, el, d.elements[j]!, counts, out);
    });
  });
  return { mismatches: out, counts };
}

function keywordList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === 'string') {
    return v
      .split(',')
      .map((k) => k.trim())
      .filter((k) => k !== '');
  }
  return [];
}

/**
 * Compares the font metadata with each variant dump's `font_meta`: the scalar fields, and for
 * every ordered pair and every name of that variant's shipped glyphs, the kerning and the
 * advance the runtime will look up against those upstream looks up.
 */
export function verifyFontMeta(
  meta: FontMeta,
  dumps: readonly { dump: GlyphDump; shipped: readonly string[] }[],
): string[] {
  const out: string[] = [];
  for (const { dump, shipped } of dumps) {
    const where = `${meta.id} ${dump.variant}`;
    const m = dump.font_meta;
    if (!m) {
      out.push(`${where}: the dump has no font_meta (regenerate with the current dump_glyphs.py)`);
      continue;
    }
    const scalars: [string, unknown, unknown][] = [
      ['name', meta.name, m.name],
      ['description', meta.description, m.description],
      ['keywords', meta.keywords, keywordList(m.keywords)],
      ['originalFont', meta.originalFont, m.original_font],
      ['originalFontUrl', meta.originalFontUrl, m.original_font_url],
      ['reversible', meta.reversible, m.reversible],
      ['letterCase', meta.letterCase, m.letter_case],
      ['defaultGlyph', meta.defaultGlyph, m.default_glyph],
      ['leadingPx', meta.leadingPx, m.leading],
      ['wordSpacingPx', meta.wordSpacingPx, m.word_spacing],
      ['horizAdvXDefault', meta.horizAdvXDefault, m.horiz_adv_x_default],
      ['minScale', meta.minScale, m.min_scale],
      ['maxScale', meta.maxScale, m.max_scale],
      ['sizeMM', meta.sizeMM, m.size],
      ['auto_satin', false, m.auto_satin],
      ['text_direction', 'ltr', m.text_direction],
      ['default_variant', 'ltr', m.default_variant],
    ];
    for (const [name, ours, theirs] of scalars) {
      if (fmt(ours) !== fmt(theirs))
        out.push(`${where}: ${name} ${fmt(ours)}, dump ${fmt(theirs)}`);
    }
    let kerningErrors = 0;
    for (const a of shipped) {
      const ours = meta.horizAdvX[a] ?? null;
      const theirs = m.horiz_adv_x[a] ?? null;
      if (ours !== theirs) out.push(`${where}: horizAdvX[${fmt(a)}] ${ours}, dump ${theirs}`);
      for (const b of shipped) {
        const key = `${a} ${b}`;
        const k1 = meta.kerning[key] ?? 0;
        const k2 = m.kerning[key] ?? 0;
        if (k1 !== k2 && kerningErrors++ < 5)
          out.push(`${where}: kerning[${fmt(key)}] ${k1}, dump ${k2}`);
      }
    }
    if (kerningErrors > 5) out.push(`${where}: ${kerningErrors - 5} more kerning differences`);
  }
  // Every stored pair names two shipped glyphs (of either variant: P12 prunes on the union).
  const shippedAll = [...new Set(dumps.flatMap((d) => d.shipped))];
  const reachable = new Set(shippedAll.flatMap((a) => shippedAll.map((b) => `${a} ${b}`)));
  for (const key of Object.keys(meta.kerning)) {
    if (!reachable.has(key)) out.push(`${meta.id}: kerning ${fmt(key)} names an unshipped glyph`);
  }
  return out;
}
