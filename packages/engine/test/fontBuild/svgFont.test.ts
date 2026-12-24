import { describe, expect, it } from 'vitest';
import { extractGlyphs, readFontSvg, type RawNode } from '../../scripts/fonts/svgFont';

// Expected values follow Ink/Stitch v3.3.0 FontVariant/Glyph on inkex 1.4.1 (Python is never
// run by these tests).

const NS =
  'xmlns="http://www.w3.org/2000/svg" ' +
  'xmlns:svg="http://www.w3.org/2000/svg" ' +
  'xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" ' +
  'xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" ' +
  'xmlns:xlink="http://www.w3.org/1999/xlink" ' +
  'xmlns:inkstitch="http://inkstitch.org/namespace"';

function svg(rootAttrs: string, body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg ${rootAttrs} ${NS}>\n${body}\n</svg>\n`;
}

function layer(name: string, content: string, attrs = ''): string {
  return (
    `<g inkscape:groupmode="layer" inkscape:label="GlyphLayer-${name}" ` +
    `style="display:none" ${attrs}>${content}</g>`
  );
}

const BASELINE_80 =
  '<sodipodi:namedview id="nv"><sodipodi:guide position="0,80" orientation="0,1" ' +
  'inkscape:label="baseline" id="g1"/></sodipodi:namedview>';

function paths(node: RawNode): RawNode[] {
  const out: RawNode[] = [];
  const walk = (n: RawNode): void => {
    for (const c of n.children) {
      if (c.tag === 'path') out.push(c);
      walk(c);
    }
  };
  walk(node);
  return out;
}

function close(actual: number, expected: number, tol = 1e-12): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);
}

describe('readFontSvg namespaces (#45)', () => {
  it('refuses a prefix that names another namespace, on the root or on any element below it', () => {
    expect(() =>
      readFontSvg(svg('xmlns:inkstitch2="x"', layer('A', '<path id="p" d="M 0 0 L 5 0"/>'))),
    ).not.toThrow();
    const nested = layer(
      'A',
      '<g xmlns:inkstitch="http://example.com/other"><path id="p" d="M 0 0 L 5 0"/></g>',
    );
    expect(() => readFontSvg(svg('', nested))).toThrow(/prefix inkstitch names http:\/\/example/);
    // the same namespace declared again below the root is fine
    const same = layer(
      'A',
      '<g xmlns:inkstitch="http://inkstitch.org/namespace"><path id="p" d="M 0 0 L 5 0"/></g>',
    );
    expect(() => readFontSvg(svg('', same))).not.toThrow();
  });

  it('refuses an element below the root that moves the default namespace off SVG', () => {
    const body = layer('A', '<g xmlns="http://example.com/x"><path id="p" d="M 0 0 L 5 0"/></g>');
    expect(() => readFontSvg(svg('', body))).toThrow(/default namespace/);
  });
});

describe('extractGlyphs', () => {
  it('bakes the layer transform, reads the baseline guide and moves to the origin', () => {
    const font = readFontSvg(
      svg(
        'height="100"',
        BASELINE_80 +
          layer('A', '<path id="p" d="M 0 0 L 5 0 L 5 -10"/>', 'transform="translate(10.03125,0)"'),
      ),
    );
    const [a, ...rest] = extractGlyphs(font);
    expect(rest).toHaveLength(0);
    expect(a!.name).toBe('A');
    // '.6g' writes 10.03125 as 10.0312 (round half to even) when the transform is baked.
    expect(a!.minX).toBe(10.0312);
    close(a!.width, 5);
    expect(a!.baseline).toBe(20);
    expect(paths(a!.group)[0]!.attrs.d).toBe('M 0 -20 L 5 -20 L 5 -30');
    expect(a!.bbox).toEqual([0, -30, 5, -20]);
    expect(a!.commands).toEqual([]);
  });

  it('applies the viewBox scale through the "%f" and ".6g" round trips', () => {
    const font = readFontSvg(
      svg(
        'width="100mm" height="100mm" viewBox="0 0 100 100"',
        layer('B', '<path d="M 1 0 L 2 0"/>'),
      ),
    );
    expect(font.viewBoxTransform).toEqual([3.779528, 0, 0, 3.779528, 0, 0]);
    const [b] = extractGlyphs(font);
    close(b!.minX, 3.77953);
    close(b!.width, 3.77953);
    expect(b!.baseline).toBe(0);
    const d = paths(b!.group)[0]!.attrs.d!;
    expect(d.startsWith('M 0 0 ')).toBe(true);
    expect(d).toBe('M 0 0 L 3.77953 0');
  });

  it('maps a command symbol through its connector and leaves the connector out of the width', () => {
    const font = readFontSvg(
      svg(
        'width="200" height="200"',
        layer(
          'C',
          '<path id="p1" d="M 2 0 L 10 0"/>' +
            '<use id="u1" xlink:href="#inkstitch_ending_point" x="12" y="3"/>' +
            '<path id="c1" d="M 12 3 L 90 40" inkscape:connector-type="polyline" ' +
            'inkscape:connection-start="#u1" inkscape:connection-end="#p1"/>',
        ),
      ),
    );
    const [c] = extractGlyphs(font);
    expect(c!.minX).toBe(2);
    expect(c!.width).toBe(8);
    expect(c!.bbox).toEqual([0, 0, 8, 0]);
    expect(c!.commands).toEqual([{ symbol: 'ending_point', target: 'p1', x: 10, y: 3 }]);
    // The connector moves with the glyph although it is not in the width.
    const connector = paths(c!.group).find((p) => p.attrs.id === 'c1')!;
    expect(connector.attrs.d).toBe('M 10 3 L 88 40');
  });

  it('strips the GlyphLayer- prefix, normalises names to NFC and keeps document order', () => {
    const font = readFontSvg(
      svg(
        'width="100" height="100"',
        layer('A', '<path d="M 0 0 L 1 0"/>') +
          layer('Th', '<path d="M 0 0 L 2 0"/>') +
          layer('é', '<path d="M 0 0 L 3 0"/>'),
      ),
    );
    const glyphs = extractGlyphs(font);
    expect(glyphs.map((g) => g.name)).toEqual(['A', 'Th', 'é']);
    // The layer becomes a plain group: no groupmode, no display, label without the prefix.
    const th = glyphs[1]!.group;
    expect(th.tag).toBe('g');
    expect(th.attrs['inkscape:groupmode']).toBeUndefined();
    expect(th.attrs.style).toBeUndefined();
    expect(th.attrs['inkscape:label']).toBe('Th');
  });

  it('reads the Ink/Stitch svg version from the metadata', () => {
    const body = layer('A', '<path d="M 0 0 L 1 0"/>');
    expect(readFontSvg(svg('width="10" height="10"', body)).svgVersion).toBe(0);
    const v3 = svg(
      'width="10" height="10"',
      '<metadata><inkstitch:inkstitch_svg_version>3</inkstitch:inkstitch_svg_version></metadata>' +
        body,
    );
    expect(readFontSvg(v3).svgVersion).toBe(3);
  });

  it('keeps the first position and the last glyph of a repeated name (upstream quirk)', () => {
    const font = readFontSvg(
      svg(
        'width="100" height="100"',
        layer('A', '<path d="M 0 0 L 1 0"/>') +
          layer('B', '<path d="M 0 0 L 2 0"/>') +
          layer('A', '<path d="M 0 0 L 7 0"/>'),
      ),
    );
    const glyphs = extractGlyphs(font);
    expect(glyphs.map((g) => g.name)).toEqual(['A', 'B']);
    expect(glyphs[0]!.width).toBe(7);
  });

  it('finds glyph layers nested in other groups and composes the parent transforms', () => {
    const font = readFontSvg(
      svg(
        'width="100" height="100"',
        '<g id="outer" transform="translate(100,0)">' +
          '<g transform="scale(2)">' +
          layer('N', '<path d="M 0 0 L 2 0"/>', 'transform="translate(5,1)"') +
          '</g></g>',
      ),
    );
    const [n] = extractGlyphs(font);
    expect(n!.name).toBe('N');
    expect(n!.minX).toBe(110);
    expect(n!.width).toBe(4);
    expect(paths(n!.group)[0]!.attrs.d).toBe('M 0 2 L 4 2');
  });

  it('rounds a group transform to .6g before its descendants read it (inkex write-back)', () => {
    // inkex parses a transform attribute on its first read and writes str() of it back, so
    // the group sees translate(-215.04787, -348) and the path inside it translate(-215.048, -348).
    const font = readFontSvg(
      svg(
        'width="1000" height="1000"',
        `<g inkscape:groupmode="layer" inkscape:label="GlyphLayer-R" style="display:none;fill:none; stroke : #000 ;">` +
          '<g transform="translate(-215.04787,-348)">' +
          '<path d="M 212.49999,650.99998 177.83735,628.85014 141.5,629.26471"/></g></g>',
      ),
    );
    const [r] = extractGlyphs(font);
    expect(r!.minX).toBe(-73.548);
    close(r!.width, 70.99999);
    expect(paths(r!.group)[0]!.attrs.d).toBe('M 71 303 L 36.3373 280.85 L 0 281.265');
    // style.pop('display') re-serialises the layer style.
    expect(r!.group.attrs.style).toBe('fill:none;stroke:#000');
  });

  it('writes the viewBox scale with "%f", rounding an exact tie half to even', () => {
    const font = readFontSvg(
      svg(
        'width="0.0078125" height="0.0078125" viewBox="0 0 1 1"',
        layer('T', '<path d="M 1000 0 L 2000 0"/>'),
      ),
    );
    expect(font.viewBoxTransform).toEqual([0.007812, 0, 0, 0.007812, 0, 0]);
    const [t] = extractGlyphs(font);
    expect(t!.minX).toBe(7.81201);
    close(t!.width, 7.81199);
    expect(paths(t!.group)[0]!.attrs.d).toBe('M 0 0 L 7.81199 0');
  });

  it('rounds a transform on the root svg to .6g, as inkex writes it back (#45)', () => {
    // Ink/Stitch's dump of the same file: min_x 13.4568, width 10.000000000000002, baseline 20
    const font = readFontSvg(
      svg(
        'width="100" height="100" transform="matrix(1.0000012345 0 0 1 0.1234567891 -0.98765432101)"',
        BASELINE_80 +
          layer(
            'N',
            '<g transform="translate(3.333333333,0)"><path d="M 10 0 L 20 0 L 20 10"/></g>',
          ),
      ),
    );
    const [n] = extractGlyphs(font);
    expect(n!.minX).toBe(13.4568);
    close(n!.width, 10);
    expect(paths(n!.group)[0]!.attrs.d).toBe('M 0 -20.9877 L 10 -20.9877 L 10 -10.9877');
  });

  it('parses every guide, as get_guides does, so a broken one breaks the font as upstream (#45)', () => {
    const font = (guides: string): string =>
      svg(
        'width="100" height="100"',
        `<sodipodi:namedview id="nv">${guides}</sodipodi:namedview>` +
          layer('N', '<path d="M 10 0 L 20 0 L 20 10"/>'),
      );
    const baseline =
      '<sodipodi:guide position="0,80" orientation="0,1" inkscape:label="baseline" id="g1"/>';
    // no orientation: AttributeError in every Glyph, so Ink/Stitch loads no glyph at all
    const noOrientation = font(
      `<sodipodi:guide position="5,50" inkscape:label="xheight" id="g0"/>${baseline}`,
    );
    expect(extractGlyphs(readFontSvg(noOrientation))).toEqual([]);
    // one number: Point(*floats) raises TypeError, which nothing catches
    const short = font(
      `${baseline}<sodipodi:guide position="7" orientation="0,1" inkscape:label="caps" id="g2"/>`,
    );
    expect(() => extractGlyphs(readFontSvg(short))).toThrow(/guide position/);
    // well-formed guides with other labels are read and left alone; the first baseline counts
    const others = font(
      '<sodipodi:guide position="0,10" orientation="0,1" inkscape:label="caps" id="g0"/>' +
        baseline +
        '<sodipodi:guide position="0,50" orientation="0,1" inkscape:label="baseline" id="g3"/>',
    );
    expect(paths(extractGlyphs(readFontSvg(others))[0]!.group)[0]!.attrs.d).toBe(
      'M 0 -20 L 10 -20 L 10 -10',
    );
  });

  it('skips a glyph with no paths, as the ValueError upstream catches', () => {
    const font = readFontSvg(
      svg(
        'width="100" height="100"',
        layer('A', '<path d="M 0 0 L 1 0"/>') + layer('empty', '') + layer('B', '<path d=""/>'),
      ),
    );
    expect(extractGlyphs(font).map((g) => g.name)).toEqual(['A']);
  });
});
