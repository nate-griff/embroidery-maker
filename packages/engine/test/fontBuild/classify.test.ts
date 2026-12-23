import { describe, expect, it } from 'vitest';
import { classifyGlyph, glyphLayerAncestors } from '../../scripts/fonts/classify';
import {
  FontBuildError,
  migrateElementAttrs,
  parseStyle,
  styleToString,
} from '../../scripts/fonts/migrate';
import { extractGlyphs, readFontSvg, type RawNode } from '../../scripts/fonts/svgFont';
import { isTruthyParam } from '../../src/elements/attributes';
import { fillParamsFromAttributes } from '../../src/elements/fill';
import { satinParamsFromAttributes } from '../../src/elements/satin';
import type { BundleElement } from '../../src/lettering/bundle';

// Expected values follow Ink/Stitch v3.3.0 (lib/update.py, lib/lettering/font.py _set_style,
// lib/elements/utils/nodes.py) on inkex 1.4.1. Python is never run by these tests.

const NS =
  'xmlns="http://www.w3.org/2000/svg" ' +
  'xmlns:svg="http://www.w3.org/2000/svg" ' +
  'xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" ' +
  'xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" ' +
  'xmlns:xlink="http://www.w3.org/1999/xlink" ' +
  'xmlns:inkstitch="http://inkstitch.org/namespace"';

function fontXml(version: number | null, body: string): string {
  const meta =
    version === null
      ? ''
      : `<metadata><inkstitch:inkstitch_svg_version>${version}</inkstitch:inkstitch_svg_version></metadata>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg height="100" ${NS}>${meta}${body}</svg>\n`;
}

function layer(content: string, name = 'A', attrs = ''): string {
  return (
    `<g inkscape:groupmode="layer" inkscape:label="GlyphLayer-${name}" ` +
    `style="display:none" ${attrs}>${content}</g>`
  );
}

/** Classifies the only glyph of a one-layer font. */
function classify(version: number | null, content: string, layerAttrs = ''): BundleElement[] {
  const svg = readFontSvg(fontXml(version, layer(content, 'A', layerAttrs)));
  const [glyph] = extractGlyphs(svg);
  return classifyGlyph(glyph!, svg.svgVersion, { font: 'testfont', variant: 'ltr', ancestors: [] });
}

function failure(fn: () => unknown): FontBuildError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(FontBuildError);
    return e as FontBuildError;
  }
  throw new Error('expected a FontBuildError');
}

/** Expects a FontBuildError that names the font, variant, glyph and the given detail. */
function expectUnported(version: number | null, content: string, detail: RegExp): void {
  const err = failure(() => classify(version, content));
  expect(err.message).toContain('testfont');
  expect(err.message).toContain('ltr');
  expect(err.message).toContain('"A"');
  expect(err.message).toMatch(detail);
}

const SATIN2 = 'd="M 0 0 L 0 10 M 2 0 L 2 10" style="fill:none;stroke:#000000"';
const SATIN_ATTR = 'inkstitch:satin_column="true"';
const RUN = 'style="fill:none;stroke:#000000"';

/** A command symbol at (x, y) joined to `target` by a connector, in a group of its own. */
function command(symbol: string, id: string, target: string, x: number, y: number): string {
  return (
    `<g><path id="c${id}" d="M ${x} ${y} L 0 0" style="fill:none;stroke:#000000" ` +
    `inkscape:connector-type="polyline" inkscape:connection-start="#u${id}" ` +
    `inkscape:connection-end="#${target}"/>` +
    `<use id="u${id}" xlink:href="#inkstitch_${symbol}" x="${x}" y="${y}"/></g>`
  );
}

describe('classifyGlyph: migration', () => {
  it('turns off nearest-point start and end on satins from svg version 1, not version 4', () => {
    const [v1, ...rest1] = classify(1, `<path id="s" ${SATIN2} ${SATIN_ATTR}/>`);
    expect(rest1).toHaveLength(0);
    expect(v1!.kind).toBe('satin');
    expect(v1!.attrs['inkstitch:start_at_nearest_point']).toBe('False');
    expect(v1!.attrs['inkstitch:end_at_nearest_point']).toBe('False');
    const p1 = satinParamsFromAttributes(v1!.attrs);
    expect(p1.startAtNearestPoint).toBe(false);
    expect(p1.endAtNearestPoint).toBe(false);

    const [v4] = classify(4, `<path id="s" ${SATIN2} ${SATIN_ATTR}/>`);
    expect(v4!.kind).toBe('satin');
    expect(v4!.attrs).toEqual({ 'inkstitch:satin_column': 'true' });
    const p4 = satinParamsFromAttributes(v4!.attrs);
    expect(p4.startAtNearestPoint).toBe(true);
    expect(p4.endAtNearestPoint).toBe(true);
  });

  it('gives version-3 fills a 3 mm max stitch length and renames auto_fill', () => {
    const [fill] = classify(3, '<path id="f" d="M 0 0 L 9 0 L 9 9 Z" style="fill:#000000"/>');
    expect(fill!.kind).toBe('fill');
    expect(fill!.attrs['inkstitch:max_stitch_length_mm']).toBe('3');
    expect(fillParamsFromAttributes(fill!.attrs).maxStitchLengthMM).toBe(3);

    const [kept] = classify(
      3,
      '<path id="f" d="M 0 0 L 9 0 L 9 9 Z" inkstitch:max_stitch_length_mm="2.5"/>',
    );
    expect(fillParamsFromAttributes(kept!.attrs).maxStitchLengthMM).toBe(2.5);

    const [renamed] = classify(
      3,
      '<path id="f" d="M 0 0 L 9 0 L 9 9 Z" inkstitch:fill_method="auto_fill"/>',
    );
    expect(renamed!.attrs['inkstitch:fill_method']).toBe('tatami_fill');
    expect(fillParamsFromAttributes(renamed!.attrs).fillMethod).toBe('tatami_fill');
  });

  it('rejects auto_fill="false" (it becomes legacy_fill)', () => {
    expectUnported(
      3,
      '<path id="f" d="M 0 0 L 9 0 L 9 9 Z" inkstitch:auto_fill="false"/>',
      /legacy_fill/,
    );
  });

  it('migrates with the source document styles above the glyph layer', () => {
    // In the font file the layer sits in a group with fill:none, so the migration sees no
    // fill; the copied glyph is classified without that group, so it fills (black).
    const xml = fontXml(
      3,
      '<g id="outer" style="fill:none">' +
        layer('<path id="f" d="M 0 0 L 9 0 L 9 9 Z" style="stroke:none"/>') +
        '</g>',
    );
    const svg = readFontSvg(xml);
    const [glyph] = extractGlyphs(svg);
    const ancestors = glyphLayerAncestors(svg).get('A')!;
    expect(ancestors.map((n) => n.attrs.id ?? n.tag)).toEqual(['svg', 'outer']);

    const [inSource] = classifyGlyph(glyph!, 3, { ancestors });
    expect(inSource!.kind).toBe('fill');
    expect(inSource!.color).toBe('#000000');
    expect(inSource!.attrs['inkstitch:max_stitch_length_mm']).toBeUndefined();

    const [alone] = classifyGlyph(glyph!, 3, { ancestors: [] });
    expect(alone!.attrs['inkstitch:max_stitch_length_mm']).toBe('3');
  });

  it('rejects legacy commands in a file older than version 3 and unversioned files', () => {
    expectUnported(
      2,
      `<path id="s" ${SATIN2} ${SATIN_ATTR}/>` + command('trim', '1', 's', 1, 1),
      /version 2/,
    );
    expectUnported(null, `<path id="p" d="M 0 0 L 9 0" ${RUN}/>`, /version 0/);
  });
});

describe('migrateElementAttrs', () => {
  const node = (attrs: Record<string, string>, tag = 'path'): RawNode => ({
    tag,
    attrs,
    children: [],
  });

  it('runs every step above the file version', () => {
    const n = node({ id: 'p', 'inkstitch:ties': 'True', 'inkstitch:fill_method': '0' });
    migrateElementAttrs(n, 0, true, false);
    expect(n.attrs).toEqual({
      id: 'p',
      'inkstitch:ties': '0',
      'inkstitch:fill_method': 'tatami_fill',
      'inkstitch:running_stitch_length_mm': '1.5',
      'inkstitch:max_stitch_length_mm': '3',
    });
  });

  it('halves a zigzag pull compensation into stroke_pull_compensation_mm (version 3)', () => {
    const n = node({
      'inkstitch:stroke_method': 'zigzag_stitch',
      'inkstitch:pull_compensation_mm': '0.5',
    });
    migrateElementAttrs(n, 2, false, true);
    expect(n.attrs['inkstitch:stroke_pull_compensation_mm']).toBe('0.25');
  });

  it('reads stroke_method through the getter cache (upstream quirk)', () => {
    // _update_to_one sets zigzag_stitch, but _update_to_three's get_param('stroke_method',
    // None) returns the value cached by _update_to_one's get_int_param: None.
    const n = node({ 'inkstitch:pull_compensation_mm': '0.5' });
    migrateElementAttrs(n, 0, false, true);
    expect(n.attrs['inkstitch:stroke_method']).toBe('zigzag_stitch');
    expect(n.attrs['inkstitch:stroke_pull_compensation_mm']).toBeUndefined();
  });

  it('leaves version-4 files alone and rejects legacy embroider_ params', () => {
    const n = node({ 'inkstitch:satin_column': 'true' });
    migrateElementAttrs(n, 4, true, true);
    expect(n.attrs).toEqual({ 'inkstitch:satin_column': 'true' });
    expect(() => migrateElementAttrs(node({ embroider_zigzag: '1' }), 0, true, true)).toThrow(
      FontBuildError,
    );
  });
});

describe('parseStyle (inkex Style, #45)', () => {
  it('splits at top-level semicolons, keeping quoted and bracketed ones, values trimmed', () => {
    const s = parseStyle(` fill : #fff ; font-family:'a;b' ; stroke:url(#x;y);;`);
    expect([...s]).toEqual([
      ['fill', '#fff'],
      ['font-family', "'a;b'"],
      ['stroke', 'url(#x;y)'],
    ]);
    expect(styleToString(s)).toBe("fill:#fff;font-family:'a;b';stroke:url(#x;y)");
  });

  it('keeps a repeated name at its first place with its last value, and drops a part with no colon', () => {
    expect([...parseStyle('a:1;b:2;a:3;junk')]).toEqual([
      ['a', '3'],
      ['b', '2'],
    ]);
    expect(parseStyle(undefined).size).toBe(0);
    expect(parseStyle('').size).toBe(0);
  });

  it('throws FontBuildError for what the emulation does not support', () => {
    const cases: [string, RegExp][] = [
      ['font-family:"a\\b"', /escape in a string/],
      ["font-family:'a\nb'", /escape in a string/],
      ['stroke:url(#x))', /unbalanced \)/],
      ['fill:#000 !important', /!important/],
      ['fill:#000/* c */', /comment/],
      ['fill:#000;\\66ill:red', /: \\/],
      ['fill:{x}', /: \{/],
      ['fill:[x]', /: \[/],
      ["font-family:'a", /unterminated/],
      ['stroke:url(#x', /unterminated/],
      ['1fill:#000', /name "1fill"/],
      ['fill:', /empty fill/],
      ['marker:url(#m)', /the marker shorthand/],
    ];
    for (const [style, message] of cases) {
      expect(() => parseStyle(style), style).toThrow(FontBuildError);
      expect(() => parseStyle(style), style).toThrow(message);
    }
  });
});

describe('classifyGlyph: style and classification', () => {
  it('refuses an element marked sew_stack_only (#45)', () => {
    expect(() =>
      classify(
        4,
        `<path id="s" d="M 0 0 L 0 10" style="fill:none;stroke:#000000" inkstitch:sew_stack_only="True"/>`,
      ),
    ).toThrow(/sew_stack_only is not ported/);
    // a false flag is no sew-stack element
    expect(
      classify(
        4,
        `<path id="s" d="M 0 0 L 0 10" style="fill:none;stroke:#000000" inkstitch:sew_stack_only="False"/>`,
      ),
    ).toHaveLength(1);
  });

  it('applies _set_style: a one-subpath satin with fill:none is a 1px running stroke', () => {
    const [el, ...rest] = classify(
      4,
      `<path id="s" d="M 0 0 L 0 10" style="fill:none;stroke:#000000;stroke-width:3mm" ${SATIN_ATTR}/>`,
    );
    expect(rest).toHaveLength(0);
    expect(el!.kind).toBe('stroke');
  });

  it('keeps the stroke width when fill:none is inherited, not on the path', () => {
    // _set_style reads the path's own style attribute only.
    const [el] = classify(
      4,
      `<g style="fill:none"><path id="s" d="M 0 0 L 0 10" style="stroke:#000000;stroke-width:3mm" ${SATIN_ATTR}/></g>`,
    );
    expect(el!.kind).toBe('satin');
  });

  it('reads colours and orders fill and satin by stroke_first', () => {
    const [red, ...rest] = classify(
      4,
      '<path id="f" d="M 0 0 L 9 0 L 9 9 Z" style="fill:#ff0000;stroke:none"/>',
    );
    expect(rest).toHaveLength(0);
    expect(red!.kind).toBe('fill');
    expect(red!.color).toBe('#ff0000');

    const both = classify(
      4,
      `<path id="b" d="M 0 0 L 0 10 M 2 0 L 2 10" style="fill:#00F;stroke:green" ${SATIN_ATTR} inkstitch:stroke_first="true"/>`,
    );
    expect(both.map((e) => e.kind)).toEqual(['satin', 'fill']);
    expect(both.map((e) => e.color)).toEqual(['#008000', '#0000ff']);
    expect(isTruthyParam(both[0]!.attrs['inkstitch:stroke_first']!)).toBe(true);

    const [black] = classify(4, '<path id="n" d="M 0 0 L 9 0 L 9 9 Z"/>');
    expect(black!.kind).toBe('fill');
    expect(black!.color).toBe('#000000');
  });

  it('honours presentation attributes, inheritance and the later duplicate', () => {
    const [attr] = classify(4, '<path id="f" d="M 0 0 L 9 0 L 9 9 Z" fill="#ff0000"/>');
    expect(attr!.color).toBe('#ff0000');
    const [inline] = classify(
      4,
      '<path id="f" d="M 0 0 L 9 0 L 9 9 Z" fill="#ff0000" style="fill:blue"/>',
    );
    expect(inline!.color).toBe('#0000ff');
    const [inherited] = classify(4, '<g fill="white"><path id="f" d="M 0 0 L 9 0 L 9 9 Z"/></g>');
    expect(inherited!.color).toBe('#ffffff');
    const [explicit] = classify(
      4,
      '<g style="fill:white"><path id="f" d="M 0 0 L 9 0 L 9 9 Z" style="fill:inherit"/></g>',
    );
    expect(explicit!.color).toBe('#ffffff');
    const [later] = classify(
      4,
      '<path id="f" d="M 0 0 L 9 0 L 9 9 Z" style="fill:red;fill:#123"/>',
    );
    expect(later!.color).toBe('#112233');
    expect(classify(4, '<path id="f" d="M 0 0 L 9 0 L 9 9 Z" style="fill-opacity:0"/>')).toEqual(
      [],
    );
  });

  it('accepts quoted strings and the font and text-decoration shorthands', () => {
    const [el] = classify(
      4,
      `<path id="f" d="M 0 0 L 9 0 L 9 9 Z" style="font-feature-settings:'a;b', 'c';text-decoration:none;font:12px serif;-inkscape-font-specification:Amita;fill:#ff0000"/>`,
    );
    expect(el!.color).toBe('#ff0000');
  });

  it('skips pattern markers, display:none, connectors and ignored objects', () => {
    const kept = `<path id="k" d="M 0 0 L 9 0" ${RUN}/>`;
    const els = classify(
      4,
      kept +
        '<path id="m" d="M 0 0 L 9 9" style="fill:none;stroke:#000000;marker-start:url(#inkstitch-pattern-marker)"/>' +
        '<path id="h" d="M 0 0 L 9 9" style="display:none;fill:none;stroke:#000000"/>' +
        '<path id="h2" d="M 0 0 L 9 9" display="none"/>' +
        '<g style="display:none"><path id="h3" d="M 0 0 L 9 9"/></g>' +
        '<path id="i" d="M 0 0 L 9 9" inkstitch:ignore_object="true"/>' +
        '<path id="t" d="M 0 0 L 9 9" inkscape:connector-type="polyline"/>',
    );
    expect(els.map((e) => e.d)).toEqual(['M 0 0 L 9 0']);
  });

  it('walks nested groups in post-order (document order of the paths)', () => {
    const els = classify(
      4,
      `<path id="a" d="M 0 0 L 1 0" ${RUN}/>` +
        `<g><g><path id="b" d="M 0 0 L 2 0" ${RUN}/></g><path id="c" d="M 0 0 L 3 0" ${RUN}/></g>` +
        `<path id="d" d="M 0 0 L 4 0" ${RUN}/>`,
    );
    expect(els.map((e) => e.d)).toEqual([
      'M 0 0 L 1 0',
      'M 0 0 L 2 0',
      'M 0 0 L 3 0',
      'M 0 0 L 4 0',
    ]);
  });

  it('writes the superpath as absolute M/L/C/Z', () => {
    const [el] = classify(4, '<path id="f" d="m 0 0 h 10 v 5 c 0 1 -1 2 -2 2 z"/>');
    expect(el!.d).toBe('M 0 0 L 10 0 L 10 5 C 10 6 9 7 8 7 Z');
  });

  it('builds a satin that carries a stale stroke_method (violin_serif)', () => {
    const [el] = classify(
      4,
      `<path id="s" ${SATIN2} ${SATIN_ATTR} inkstitch:stroke_method="zigzag_stitch"/>`,
    );
    expect(el!.kind).toBe('satin');
  });
});

describe('classifyGlyph: commands and flags', () => {
  it('sets trimAfter and stopAfter from attributes and commands', () => {
    const els = classify(
      4,
      `<path id="a" d="M 0 0 L 1 0" ${RUN} inkstitch:trim_after="true"/>` +
        `<path id="b" d="M 0 0 L 2 0" ${RUN}/>` +
        command('trim', '1', 'b', 2, 2) +
        `<path id="c" d="M 0 0 L 3 0" ${RUN} inkstitch:stop_after="yes"/>` +
        `<path id="e" d="M 0 0 L 4 0" ${RUN}/>` +
        command('stop', '2', 'e', 3, 3) +
        `<path id="f" d="M 0 0 L 5 0" ${RUN} inkstitch:trim_after="false"/>`,
    );
    expect(els.map((e) => [e.trimAfter, e.stopAfter])).toEqual([
      [true, undefined],
      [true, undefined],
      [undefined, true],
      [undefined, true],
      [undefined, undefined],
    ]);
  });

  it('puts satin start and end points at the command positions after the move', () => {
    // The layer moves right by 10: min_x 10 goes to 0, and the commands move with it.
    const [el] = classify(
      4,
      `<path id="s" d="M 10 0 L 10 10 M 12 0 L 12 10" style="fill:none;stroke:#000000" ${SATIN_ATTR}/>` +
        command('starting_point', '1', 's', 11, -3) +
        command('ending_point', '2', 's', 11.5, 13),
    );
    expect(el!.kind).toBe('satin');
    if (el!.kind !== 'satin') return;
    expect(el!.startingPoint).toEqual([1, -3]);
    expect(el!.endingPoint).toEqual([1.5, 13]);
    expect(el!.d).toBe('M 0 0 L 0 10 M 2 0 L 2 10');
  });

  it('takes the first ending_point in connector order (upstream quirk: two on one satin)', () => {
    // Connector order decides, not the order of the use elements (barstitch_regular Ë).
    const [el] = classify(
      4,
      `<path id="s" ${SATIN2} ${SATIN_ATTR}/>` +
        '<path id="cB" d="M 1 9 L 0 0" style="fill:none;stroke:#000000" inkscape:connection-start="#uB" inkscape:connection-end="#s"/>' +
        '<path id="cA" d="M 1 1 L 0 0" style="fill:none;stroke:#000000" inkscape:connection-start="#uA" inkscape:connection-end="#s"/>' +
        '<use id="uA" xlink:href="#inkstitch_ending_point" x="1" y="1"/>' +
        '<use id="uB" xlink:href="#inkstitch_ending_point" x="1" y="9"/>',
    );
    expect(el!.kind === 'satin' && el!.endingPoint).toEqual([1, 9]);
  });

  it('reads a command whose symbol is at the connector end (symbol_is_end)', () => {
    const [el] = classify(
      4,
      `<path id="s" ${SATIN2} ${SATIN_ATTR}/>` +
        '<path id="c" d="M 0 0 L 1 2" style="fill:none;stroke:#000000" inkscape:connection-start="#s" inkscape:connection-end="#u"/>' +
        '<use id="u" xlink:href="#inkstitch_starting_point-3" x="1" y="2"/>',
    );
    expect(el!.kind === 'satin' && el!.startingPoint).toEqual([1, 2]);
  });

  it('passes over connectors upstream cannot parse, and commands on what does not stitch', () => {
    // A connector to a symbol in another glyph (barstitch_regular É) is no command, nor is the
    // symbol left behind when its connector points out of the glyph (cyrillic "A"); a command
    // on a hidden path or a group does nothing.
    const els = classify(
      4,
      `<path id="s" ${SATIN2} ${SATIN_ATTR}/>` +
        '<path id="c" d="M 0 0 L 1 2" style="fill:none;stroke:#000000" inkscape:connection-start="#elsewhere" inkscape:connection-end="#s"/>' +
        '<use id="lone" xlink:href="#inkstitch_ending_point" x="5" y="5"/>' +
        '<path id="c2" d="M 5 5 L 1 2" style="fill:none;stroke:#000000" inkscape:connection-start="#lone" inkscape:connection-end="#gone"/>' +
        '<path id="h" d="M 0 0 L 9 9" style="display:none"/>' +
        command('ending_point', '1', 'h', 1, 1) +
        `<g id="grp"><path id="p" d="M 0 0 L 1 0" ${RUN}/></g>` +
        command('trim', '2', 'grp', 1, 1),
    );
    expect(els.map((e) => e.kind)).toEqual(['satin', 'stroke']);
    expect(els[0]!.kind === 'satin' && els[0]!.endingPoint).toBeUndefined();
    expect(els[1]!.trimAfter).toBeUndefined();
  });
});

describe('classifyGlyph: unported content', () => {
  it('throws a FontBuildError naming the font, variant, glyph and node', () => {
    const err = failure(() =>
      classify(4, '<path id="pX" d="M 0 0 L 9 0 L 9 9 Z" inkstitch:fill_method="meander_fill"/>'),
    );
    expect(err.message).toBe(
      'font testfont, variant ltr, glyph "A", node pX: fill_method "meander_fill" is not ported',
    );
  });

  it.each([
    ['a clip-path attribute', '<path id="p" d="M 0 0 L 9 0 L 9 9 Z" clip-path="url(#c)"/>', /clip/],
    [
      'a clip-path style',
      '<path id="p" d="M 0 0 L 9 0 L 9 9 Z" style="clip-path:url(#c)"/>',
      /clip/,
    ],
    [
      'a clipPath element',
      '<clipPath id="c"><path id="cp" d="M 0 0 L 1 1"/></clipPath><path id="p" d="M 0 0 L 9 0 L 9 9 Z"/>',
      /clip/,
    ],
    [
      'a fill method',
      '<path id="p" d="M 0 0 L 9 0 L 9 9 Z" inkstitch:fill_method="guided_fill"/>',
      /fill_method/,
    ],
    [
      'a stroke method',
      `<path id="p" d="M 0 0 L 9 0" ${RUN} inkstitch:stroke_method="ripple_stitch"/>`,
      /stroke_method/,
    ],
    [
      'a satin method',
      `<path id="p" ${SATIN2} ${SATIN_ATTR} inkstitch:satin_method="cross"/>`,
      /satin_method/,
    ],
    [
      'a start command on a stroke',
      `<path id="p" d="M 0 0 L 9 0" ${RUN}/>` + command('starting_point', '1', 'p', 1, 1),
      /starting_point/,
    ],
    [
      'an end command on a fill',
      '<path id="p" d="M 0 0 L 9 0 L 9 9 Z"/>' + command('ending_point', '1', 'p', 1, 1),
      /ending_point/,
    ],
    [
      'an unknown command',
      `<path id="p" ${SATIN2} ${SATIN_ATTR}/>` + command('autoroute_start', '1', 'p', 1, 1),
      /autoroute_start/,
    ],
    [
      'a standalone command that is not ported',
      `<path id="p" d="M 0 0 L 9 0" ${RUN}/><use id="u" xlink:href="#inkstitch_ignore_layer" x="0" y="0"/>`,
      /command/,
    ],
    [
      'a rect',
      '<path id="p" d="M 0 0 L 9 0"/><rect id="r" x="0" y="0" width="5" height="5"/>',
      /rect/,
    ],
    ['a circle', '<path id="p" d="M 0 0 L 9 0"/><circle id="r" cx="0" cy="0" r="5"/>', /circle/],
    ['a clone', '<path id="p" d="M 0 0 L 9 0"/><use id="u" xlink:href="#p" x="0" y="0"/>', /clone/],
    ['an rgb() colour', '<path id="p" d="M 0 0 L 9 0 L 9 9 Z" style="fill:rgb(1,2,3)"/>', /colour/],
    [
      'currentColor',
      `<path id="p" d="M 0 0 L 9 0" style="fill:none;stroke:currentColor"/>`,
      /colour/,
    ],
    ['a gradient', '<path id="p" d="M 0 0 L 9 0 L 9 9 Z" style="fill:url(#g)"/>', /colour/],
    ['a colour name', '<path id="p" d="M 0 0 L 9 0 L 9 9 Z" fill="orange"/>', /colour/],
    [
      '!important',
      '<path id="p" d="M 0 0 L 9 0 L 9 9 Z" style="fill:red !important"/>',
      /important/,
    ],
    [
      'a style comment',
      '<path id="p" d="M 0 0 L 9 0 L 9 9 Z" style="fill:red/* x */"/>',
      /comment/,
    ],
    [
      'the marker shorthand',
      '<path id="p" d="M 0 0 L 9 0 L 9 9 Z" style="marker:url(#inkstitch-pattern-marker)"/>',
      /marker/,
    ],
  ])('%s', (_name, content, detail) => {
    expectUnported(4, content, detail);
  });
});
