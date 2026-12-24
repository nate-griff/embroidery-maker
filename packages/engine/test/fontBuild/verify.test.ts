import { describe, expect, it } from 'vitest';
import { InkPath } from '../../scripts/fonts/inkex';
import {
  verifyFontMeta,
  verifyVariant,
  type DumpElement,
  type DumpFontMeta,
  type DumpGlyph,
  type GlyphDump,
} from '../../scripts/fonts/verify';
import type { BundleElement, BundleGlyph, FontMeta } from '../../src/lettering/bundle';

// The verifier compares what buildFont ships with the Python glyph dump (dump_glyphs.py). These
// dumps are hand-made in the dump's shape; Python never runs here.

const SATIN: BundleElement = {
  kind: 'satin',
  d: 'M 0 0 C 1 0 2 1 2 2 M 4 0 L 4 2',
  color: '#000000',
  attrs: { 'inkstitch:satin_column': 'true' },
  endingPoint: [1, 2],
};
const RUN: BundleElement = {
  kind: 'stroke',
  d: 'M 0 0 L 5 0 L 5 5 Z',
  color: '#ff0000',
  attrs: {},
  trimAfter: true,
};

function glyph(name: string, elements: BundleElement[], width = 10): BundleGlyph {
  return { name, width, minX: 1.5, baseline: 20, bbox: [0, -10, 10, 0], elements };
}

const TYPE = { satin: 'SatinColumn', stroke: 'Stroke', fill: 'FillStitch' } as const;

function dumpElement(el: BundleElement): DumpElement {
  const commands: DumpElement['commands'] = [];
  if (el.kind === 'satin' && el.startingPoint) {
    commands.push({
      command: 'starting_point',
      target_point: [...el.startingPoint],
      point: [...el.startingPoint],
    });
  }
  if (el.kind === 'satin' && el.endingPoint) {
    commands.push({
      command: 'ending_point',
      target_point: [...el.endingPoint],
      point: [...el.endingPoint],
    });
  }
  if (el.trimAfter) commands.push({ command: 'trim', target_point: [0, 0], point: [0, 0] });
  if (el.stopAfter) commands.push({ command: 'stop', target_point: [0, 0], point: [0, 0] });
  return {
    type: TYPE[el.kind],
    node_id: 'n',
    method: { satin: 'satin_column', stroke: 'running_stitch', fill: 'tatami_fill' }[el.kind],
    trim_after: el.trimAfter === true,
    stop_after: el.stopAfter === true,
    superpath: InkPath.parse(el.d).toSuperpath(),
    attributes: { ...el.attrs },
    style: null,
    stroke_width: 1,
    color: el.color,
    commands,
  };
}

function dumpGlyph(g: BundleGlyph): DumpGlyph {
  return {
    name: g.name,
    glyph_name: g.name,
    width: g.width,
    min_x: g.minX,
    baseline: g.baseline,
    bbox: [...g.bbox],
    commands: [],
    elements: g.elements.map(dumpElement),
  };
}

function dumpOf(glyphs: BundleGlyph[], font = 'f', variant = 'ltr'): GlyphDump {
  return { font, variant, glyphs: glyphs.map(dumpGlyph) };
}

const BUILT = [glyph('A', [SATIN, RUN]), glyph('B', [RUN])];

describe('verifyVariant', () => {
  it('passes an exact match and counts what it checked', () => {
    const r = verifyVariant('f', 'ltr', BUILT, dumpOf(BUILT));
    expect(r.mismatches).toEqual([]);
    expect(r.counts.glyphs).toBe(2);
    expect(r.counts.elements).toBe(3);
    expect(r.counts.commands).toBe(1);
    expect(r.counts.points).toBeGreaterThan(0);
  });

  it('flags names and order', () => {
    const dump = dumpOf([BUILT[1]!, BUILT[0]!]);
    expect(verifyVariant('f', 'ltr', BUILT, dump).mismatches.join('\n')).toMatch(/order/);
  });

  it('allows 1e-9 px on numbers and flags more', () => {
    const near = dumpOf(BUILT);
    near.glyphs[0]!.width += 5e-10;
    near.glyphs[0]!.bbox![2]! += 5e-10;
    near.glyphs[0]!.elements[0]!.superpath[0]![1]![1]![0]! += 5e-10;
    expect(verifyVariant('f', 'ltr', BUILT, near).mismatches).toEqual([]);

    for (const change of [
      (d: GlyphDump) => (d.glyphs[0]!.min_x += 2e-9),
      (d: GlyphDump) => (d.glyphs[0]!.baseline += 2e-9),
      (d: GlyphDump) => (d.glyphs[1]!.bbox![0]! -= 2e-9),
      (d: GlyphDump) => (d.glyphs[0]!.elements[0]!.superpath[0]![1]![0]![1]! += 2e-9),
      (d: GlyphDump) => (d.glyphs[0]!.elements[0]!.commands[0]!.point[0]! += 2e-9),
    ]) {
      const far = dumpOf(BUILT);
      change(far);
      expect(verifyVariant('f', 'ltr', BUILT, far).mismatches).toHaveLength(1);
    }
  });

  it('ignores the handles outside a subpath (the Z round trip copies node 0)', () => {
    const dump = dumpOf(BUILT);
    const sub = dump.glyphs[1]!.elements[0]!.superpath[0]!;
    sub[sub.length - 1]![2] = [99, 99];
    sub[0]![0] = [-99, -99];
    expect(verifyVariant('f', 'ltr', BUILT, dump).mismatches).toEqual([]);
  });

  it('flags kind, colour, attributes, element count and command flags', () => {
    const cases: ((d: GlyphDump) => void)[] = [
      (d) => (d.glyphs[0]!.elements[1]!.type = 'FillStitch'),
      (d) => (d.glyphs[0]!.elements[1]!.color = '#ff0001'),
      (d) => (d.glyphs[0]!.elements[0]!.attributes['inkstitch:zigzag_spacing_mm'] = '0.4'),
      (d) => d.glyphs[0]!.elements.pop(),
      (d) => (d.glyphs[1]!.elements[0]!.trim_after = false),
      (d) => (d.glyphs[0]!.elements[0]!.commands = []),
      (d) => (d.glyphs[0]!.elements[0]!.type = 'Clone'),
    ];
    for (const change of cases) {
      const dump = dumpOf(BUILT);
      change(dump);
      expect(verifyVariant('f', 'ltr', BUILT, dump).mismatches.length).toBeGreaterThan(0);
    }
  });

  it('reads colour names and #rgb as the classifier does', () => {
    const dump = dumpOf(BUILT);
    dump.glyphs[0]!.elements[0]!.color = 'black';
    dump.glyphs[0]!.elements[1]!.color = '#F00';
    expect(verifyVariant('f', 'ltr', BUILT, dump).mismatches).toEqual([]);
  });

  it("takes the dump's trim and stop flags, and the first ending_point", () => {
    const dump = dumpOf(BUILT);
    const run = dump.glyphs[1]!.elements[0]!;
    run.commands = [];
    run.attributes['inkstitch:trim_after'] = 'True';
    run.trim_after = true;
    const built = [BUILT[0]!, glyph('B', [{ ...RUN, attrs: { 'inkstitch:trim_after': 'True' } }])];
    const satin = dump.glyphs[0]!.elements[0]!;
    satin.commands.push({ command: 'ending_point', target_point: [7, 7], point: [7, 7] });
    expect(verifyVariant('f', 'ltr', built, dump).mismatches).toEqual([]);
  });

  it("compares the method and the trim and stop flags with Ink/Stitch's own (#45)", () => {
    const flags = dumpOf(BUILT);
    flags.glyphs[1]!.elements[0]!.trim_after = false;
    flags.glyphs[0]!.elements[0]!.stop_after = true;
    expect(verifyVariant('f', 'ltr', BUILT, flags).mismatches).toEqual([
      expect.stringContaining('stopAfter false, dump true'),
      expect.stringContaining('trimAfter true, dump false'),
    ]);
    const method = dumpOf(BUILT);
    method.glyphs[0]!.elements[0]!.method = 'e_stitch';
    expect(verifyVariant('f', 'ltr', BUILT, method).mismatches).toEqual([
      expect.stringContaining('method "satin_column", dump "e_stitch"'),
    ]);
    // an empty attribute reads as the default, as get_param's `value or default` does
    const blank = [glyph('A', [{ ...SATIN, attrs: { 'inkstitch:satin_method': ' ' } }])];
    expect(verifyVariant('f', 'ltr', blank, dumpOf(blank)).mismatches).toEqual([]);
  });

  it('applies the author-bug overrides to the dump (milli_marif_bold glyph 2)', () => {
    const built = [glyph('1', [RUN]), glyph('2', [{ ...SATIN }])];
    const dump = dumpOf(built, 'milli_marif_bold');
    const two = dump.glyphs[1]!.elements[0]!;
    two.attributes['inkstitch:stop_after'] = 'true';
    two.commands.push({ command: 'stop', target_point: [0, 0], point: [0, 0] });
    two.stop_after = true;
    expect(verifyVariant('milli_marif_bold', 'ltr', built, dump).mismatches).toEqual([]);
    expect(verifyVariant('f', 'ltr', built, dumpOf(built)).mismatches).toEqual([]);
  });

  it('lists a stale author-bug override as a mismatch instead of throwing (#45)', () => {
    // milli_marif_bold's override names glyph 2; this dump has no such glyph
    const built = [glyph('1', [RUN])];
    const r = verifyVariant('milli_marif_bold', 'ltr', built, dumpOf(built, 'milli_marif_bold'));
    expect(r.mismatches).toHaveLength(1);
    expect(r.mismatches[0]).toMatch(/^milli_marif_bold ltr: author-bug override matches no glyph/);
  });

  it('flags a variant with no glyphs rather than verifying it vacuously (#45)', () => {
    const r = verifyVariant('f', 'ltr', [], dumpOf([]));
    expect(r.mismatches).toEqual(['f ltr: no glyphs to verify (dump 0)']);
    expect(r.counts.glyphs).toBe(0);
  });

  it('verifies an rtl variant like ltr, glyph by glyph (#45)', () => {
    const r = verifyVariant('f', 'rtl', BUILT, dumpOf(BUILT, 'f', 'rtl'));
    expect(r.mismatches).toEqual([]);
    expect(r.counts.glyphs).toBe(BUILT.length);
    const off = dumpOf(BUILT, 'f', 'rtl');
    off.glyphs[0]!.width += 1;
    expect(verifyVariant('f', 'rtl', BUILT, off).mismatches.join('\n')).toMatch(/^f rtl /);
  });

  it('compares a pruned variant with the dump filtered the same way', () => {
    const r = verifyVariant('f', 'ltr', [BUILT[1]!], dumpOf(BUILT), (n) => n === 'B');
    expect(r.mismatches).toEqual([]);
  });

  it('flags a dump glyph whose Glyph.name differs from its key', () => {
    const dump = dumpOf(BUILT);
    dump.glyphs[0]!.glyph_name = 'other';
    expect(verifyVariant('f', 'ltr', BUILT, dump).mismatches.join('\n')).toMatch(/glyph_name/);
  });
});

const META: FontMeta = {
  bundleVersion: 1,
  id: 'f',
  name: 'F',
  description: 'd',
  keywords: ['satin'],
  license: 'SIL Open Font License v1.1',
  commercialUse: true,
  noDerivatives: false,
  originalFont: 'o',
  originalFontUrl: 'u',
  reversible: true,
  letterCase: '',
  defaultGlyph: ' ',
  leadingPx: 100,
  wordSpacingPx: 20,
  horizAdvX: { A: 30 },
  horizAdvXDefault: null,
  kerning: { 'A B': 3 },
  minScale: 0.8,
  maxScale: 2,
  sizeMM: 16,
};

const DUMP_META: DumpFontMeta = {
  name: 'F',
  description: 'd',
  keywords: ['satin'],
  original_font: 'o',
  original_font_url: 'u',
  text_direction: 'ltr',
  default_variant: 'ltr',
  auto_satin: false,
  reversible: true,
  letter_case: '',
  default_glyph: ' ',
  leading: 100,
  word_spacing: 20,
  horiz_adv_x_default: null,
  min_scale: 0.8,
  max_scale: 2,
  size: 16,
  horiz_adv_x: { A: 30 },
  kerning: { 'A B': 3 },
};

describe('verifyFontMeta', () => {
  const dump = (meta: DumpFontMeta): GlyphDump => ({ ...dumpOf(BUILT), font_meta: meta });

  it('passes when every lookup over the shipped names agrees', () => {
    expect(verifyFontMeta(META, [{ dump: dump(DUMP_META), shipped: ['A', 'B'] }])).toEqual([]);
  });

  it('flags a kerning, advance or metadata difference', () => {
    for (const change of [
      { kerning: { 'A B': 3, 'B A': 1 } },
      { kerning: {} },
      { horiz_adv_x: {} },
      { leading: 120 },
      { word_spacing: 22 },
      { horiz_adv_x_default: 45 },
      { size: 17 },
      { letter_case: 'upper' },
      { default_glyph: '?' },
      { reversible: false },
      { auto_satin: true },
    ] as Partial<DumpFontMeta>[]) {
      const errors = verifyFontMeta(META, [
        { dump: dump({ ...DUMP_META, ...change }), shipped: ['A', 'B'] },
      ]);
      expect(errors.length, JSON.stringify(change)).toBeGreaterThan(0);
    }
  });

  it('flags a dump without font metadata', () => {
    expect(verifyFontMeta(META, [{ dump: dumpOf(BUILT), shipped: ['A', 'B'] }]).length).toBe(1);
  });
});
