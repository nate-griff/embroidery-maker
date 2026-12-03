import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fillParamsFor, satinParamsFor } from '../../src/design/fabric-map';
import { FABRICS } from '../../src/design/fabrics';
import { hoopById } from '../../src/design/hoops';
import { importLegacyV1 } from '../../src/design/legacy';
import type { DesignDoc, ShapeObject } from '../../src/design/types';
import { exportInkstitchSvg, toInkstitchSvg } from '../../src/export/inkstitchSvg';
import { readEmbroidery } from '../../src/formats/index';
import { loadGeometry } from '../../src/geometry/geos';
import { checkPlanSafety } from '../../src/safety/checks';
import { assemblePlan } from '../../src/stitchPlan/assemble';
import { parseFixture, type FixtureElement } from '../corpus/loadFixture';
import { elementGroups } from '../corpus/compare';
import { legacyDesign } from '../design/legacyFixture';

const REPO = resolve(fileURLToPath(import.meta.url), '../../../../..');

const shape = (o: Partial<ShapeObject>): ShapeObject => ({
  id: 1,
  type: 'shape',
  kind: 'square',
  x: 0,
  y: 0,
  rot: 0,
  w: 20,
  h: 10,
  color: [200, 30, 40],
  filled: true,
  outline: false,
  outlineColor: [20, 20, 20],
  outlineW: 2,
  ...o,
});
const docOf = (objects: DesignDoc['objects'], extra: Partial<DesignDoc> = {}): DesignDoc => ({
  app: 'embroidery-maker',
  v: 4,
  name: 'Test',
  hoop: 'medium',
  fabric: 'woven',
  objects,
  ...extra,
});
const sample = () => importLegacyV1(legacyDesign()).doc;
/**
 * Read an export back with the corpus loader, which takes only 100 mm fixtures centred on (50, 50):
 * the hoop-sized header becomes 100 mm and the design layer moves by (50 - w/2, 50 - h/2), so the
 * loader's hoop-centred coordinates are the design's own mm.
 */
function elements(svg: string): FixtureElement[] {
  const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)!;
  const [w, h] = [Number(m[1]), Number(m[2])];
  const fixed = svg
    .replace(/width="[\d.]+mm"/, 'width="100mm"')
    .replace(/height="[\d.]+mm"/, 'height="100mm"')
    .replace(/viewBox="[^"]*"/, 'viewBox="0 0 100 100"')
    .replace(
      '<g id="design"',
      `<g transform="translate(${50 - w / 2} ${50 - h / 2})"><g id="design"`,
    )
    .replace('</svg>', '</g></svg>')
    .replace(/<\/g>\n<\/svg>/, '</g>\n</svg>');
  return parseFixture(fixed, 'export').elements;
}

describe('Ink/Stitch SVG export', () => {
  it('carries the svg version Ink/Stitch v3.3.0 expects, so it opens without the dialog', () => {
    const svg = toInkstitchSvg(sample());
    expect(svg).toMatch(/<inkstitch:inkstitch_svg_version>4<\/inkstitch:inkstitch_svg_version>/);
    expect(svg).toContain('xmlns:inkstitch="http://inkstitch.org/namespace"');
    // tools/inkstitch/run.sh refuses files without it; it is the same check.
    expect(svg).toMatch(/viewBox="0 0 145 255"/);
  });

  it('exports the sample design: shapes as paths, the rest listed', () => {
    const { svg, notes } = exportInkstitchSvg(sample());
    expect(notes).toEqual([
      { code: 'text-not-exported', objectId: 1 },
      { code: 'unknown-shape', objectId: 2 }, // the heart is library art: the caller draws it
      { code: 'object-not-exported', objectId: 6 },
      { code: 'stitches-not-exported', objectId: 7 },
    ]);
    // Towel: edgeRun, so each fill gets a holding line first; the band is a satin column.
    expect(elements(svg).map((e) => e.kind)).toEqual(['stroke', 'fill', 'stroke', 'fill', 'satin']);
  });

  it('writes the fabric map params, which read back as the same params', () => {
    const doc = docOf([shape({ density: 'dense' })], { fabric: 'knit' });
    // Knit runs a holding line first (edgeRun); the fill follows it.
    const els = elements(toInkstitchSvg(doc));
    expect(els.map((e) => e.kind)).toEqual(['stroke', 'fill']);
    const fill = els[1];
    if (fill?.kind !== 'fill') throw new Error('no fill');
    const want = fillParamsFor(FABRICS.knit, 'dense');
    for (const k of [
      'rowSpacingMM',
      'maxStitchLengthMM',
      'pullCompMM',
      'fillUnderlay',
      'underlayRowSpacingMM',
      'underlayMaxStitchLengthMM',
      'underlayInsetMM',
      'angleDeg',
    ] as const)
      expect(fill.params[k], k).toEqual(
        typeof want[k] === 'number' ? Math.round((want[k] as number) * 1e4) / 1e4 : want[k],
      );
  });

  it('places shapes in hoop-centred mm, rotated and flipped like the canvas', () => {
    const doc = docOf([shape({ x: 10, y: -5, rot: 90, w: 20, h: 10 })]);
    const [fill] = elements(toInkstitchSvg(doc));
    if (fill?.kind !== 'fill') throw new Error('no fill');
    const xs = fill.rings[0]!.map((p) => p.x);
    const ys = fill.rings[0]!.map((p) => p.y);
    // 20 x 10 turned 90°: 10 wide, 20 tall, centred on (10, -5).
    expect(Math.min(...xs)).toBeCloseTo(5, 6);
    expect(Math.max(...xs)).toBeCloseTo(15, 6);
    expect(Math.min(...ys)).toBeCloseTo(-15, 6);
    expect(Math.max(...ys)).toBeCloseTo(5, 6);
  });

  it('places an asymmetric shape like the canvas: flip, then rotate, then move', () => {
    // A triangle pointing right (tip at local x = +w/2), turned 90° clockwise: the tip points down
    // (+y); flipped first, it points up.
    const tri = (flip: boolean) =>
      docOf([
        shape({
          kind: 'custom',
          pts: [
            [0.5, 0],
            [-0.5, -0.5],
            [-0.5, 0.5],
          ],
          w: 20,
          h: 10,
          x: 10,
          y: -5,
          rot: 90,
          flip,
        }),
      ]);
    const tip = (d: DesignDoc) => {
      const [f] = elements(toInkstitchSvg(d));
      if (f?.kind !== 'fill') throw new Error('no fill');
      return f.rings[0]![0]!;
    };
    expect(tip(tri(false)).x).toBeCloseTo(10, 6);
    expect(tip(tri(false)).y).toBeCloseTo(5, 6);
    expect(tip(tri(true)).y).toBeCloseTo(-15, 6);
  });

  it('runs the holding line round separate islands, and skips small shapes', () => {
    const islands = shape({
      kind: 'custom',
      w: 30,
      h: 10,
      rings: [
        [
          [-0.5, -0.5],
          [-0.2, -0.5],
          [-0.2, 0.5],
          [-0.5, 0.5],
        ],
        [
          [0.2, -0.5],
          [0.5, -0.5],
          [0.5, 0.5],
          [0.2, 0.5],
        ],
      ],
    });
    expect(
      elements(toInkstitchSvg(docOf([islands], { fabric: 'knit' }))).map((e) => e.kind),
    ).toEqual(['stroke', 'fill']);
    const tiny = shape({ w: 2, h: 2 });
    expect(elements(toInkstitchSvg(docOf([tiny], { fabric: 'knit' }))).map((e) => e.kind)).toEqual([
      'fill',
    ]);
    // A ring with a big hole: 100 - 81 = 19 mm², still over 6.
    const ring = shape({
      kind: 'custom',
      w: 10,
      h: 10,
      rings: [
        [
          [-0.5, -0.5],
          [0.5, -0.5],
          [0.5, 0.5],
          [-0.5, 0.5],
        ],
        [
          [-0.45, -0.45],
          [0.45, -0.45],
          [0.45, 0.45],
          [-0.45, 0.45],
        ],
      ],
    });
    expect(elements(toInkstitchSvg(docOf([ring], { fabric: 'knit' }))).map((e) => e.kind)).toEqual([
      'stroke',
      'fill',
    ]);
  });

  it('writes the band rails open, as Ink/Stitch wants satin rails', () => {
    const svg = toInkstitchSvg(docOf([shape({ kind: 'band', stitch: 'satin', w: 40, h: 40 })]));
    const d = /<path id="o1-satin" d="([^"]*)"/.exec(svg)![1]!;
    expect(d).not.toContain('Z');
  });

  it('turns stitch choices and borders into the right elements', () => {
    const doc = docOf([
      shape({ id: 1, stitch: 'outline' }),
      shape({ id: 2, outline: true, outlineW: 1.2, outlineColor: [20, 20, 20] }),
      shape({ id: 3, stitch: 'satin' }),
      shape({ id: 4, stitch: 'applique' }),
      shape({ id: 5, kind: 'band', stitch: 'satin', w: 40, h: 40, inner: 0.8 }),
      shape({ id: 6, hidden: true }),
    ]);
    const { svg, notes } = exportInkstitchSvg(doc);
    expect(notes).toEqual([
      { code: 'satin-as-fill', objectId: 3 },
      { code: 'applique-as-fill', objectId: 4 },
    ]);
    const els = elements(svg);
    // The border is a one-path satin column: Ink/Stitch converts it by its stroke width (checked in
    // the Ink/Stitch test below); our port and its loader read a one-path satin as a stroke.
    expect(els.map((e) => e.kind)).toEqual(['stroke', 'fill', 'stroke', 'fill', 'fill', 'satin']);
    const border = /<path id="o2-border0"[^>]*>/.exec(svg)![0];
    expect(border).toContain('inkstitch:satin_column="true"');
    expect(border).toContain('stroke-width:1.2"');
    const pull = satinParamsFor(FABRICS.woven, 'normal', 1.2).pullCompMM[0];
    expect(border).toContain(`inkstitch:pull_compensation_mm="${pull}"`);
    expect(border).toContain('inkstitch:center_walk_underlay="true"');
    const band = els[5]!;
    if (band.kind !== 'satin') throw new Error('no band');
    expect(band.subpaths).toHaveLength(6); // two rails and four rungs
  });

  it('splits a border wider than the fabric satin limit', () => {
    const svg = toInkstitchSvg(docOf([shape({ outline: true, outlineW: 8 })], { fabric: 'towel' }));
    expect(svg).toContain('inkstitch:max_stitch_length_mm="5"');
  });

  it('groups by colour in stitch order, a returning colour in a new group', () => {
    const red: [number, number, number] = [200, 30, 40];
    const blue: [number, number, number] = [40, 90, 200];
    const svg = toInkstitchSvg(
      docOf([
        shape({ id: 1, color: red }),
        shape({ id: 2, color: red }),
        shape({ id: 3, color: blue }),
        shape({ id: 4, color: red }),
      ]),
    );
    const groups = [...svg.matchAll(/<g id="color-\d+" inkscape:label="(#[0-9a-f]{6})">/g)].map(
      (m) => m[1],
    );
    // Red, red (one group), blue, red again (a new group).
    expect(groups).toEqual(['#c81e28', '#285ac8', '#c81e28']);
  });

  it('uses the caller outline for library shapes', () => {
    const doc = docOf([shape({ kind: 'diamond' })]);
    expect(exportInkstitchSvg(doc).notes).toEqual([{ code: 'unknown-shape', objectId: 1 }]);
    const { svg, notes } = exportInkstitchSvg(doc, {
      shapeOutline: (o, c) => {
        if (o.kind !== 'diamond') return false;
        c.moveTo(0, -o.h / 2);
        c.lineTo(o.w / 2, 0);
        c.lineTo(0, o.h / 2);
        c.lineTo(-o.w / 2, 0);
        c.closePath();
        return true;
      },
    });
    expect(notes).toEqual([]);
    expect(elements(svg)[0]!.kind).toBe('fill');
  });

  it('escapes the design name', () => {
    const svg = toInkstitchSvg(docOf([], { name: 'José & "Ava" <3\u0001' }));
    expect(svg).not.toContain('\u0001');
    const odd = toInkstitchSvg(docOf([], { name: 'a\ud800b\uffffc💖' }));
    expect(odd).toContain('<title>abc💖</title>');
    expect(svg).toContain('José &#38; &#34;Ava&#34; &#60;3');
    expect(() => elements(svg)).not.toThrow();
  });

  it('stitches with our engine into a plan inside the hoop', async () => {
    const geom = await loadGeometry();
    const doc = sample();
    const groups = elementGroups(elements(toInkstitchSvg(doc)), geom).flat();
    const plan = assemblePlan(groups);
    expect(plan.records.filter((r) => r.cmd === 'stitch').length).toBeGreaterThan(500);
    const res = checkPlanSafety(plan, { hoop: hoopById(doc.hoop) });
    expect(res.summary.outside).toBe(false);
  });
});

const INKSTITCH = process.env.INKSTITCH ?? '/opt/inkstitch/bin/inkstitch';
describe.skipIf(!existsSync(INKSTITCH))('Ink/Stitch reopens the export (local only)', () => {
  it('runs Ink/Stitch v3.3.0 headless on the export and gets a valid file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'em-export-'));
    try {
      const doc = docOf(
        [
          shape({
            id: 1,
            kind: 'custom',
            smooth: true,
            w: 40,
            h: 30,
            pts: [
              [-0.5, -0.5],
              [0.5, -0.3],
              [0.2, 0.5],
              [-0.4, 0.3],
            ],
          }),
          shape({
            id: 2,
            kind: 'band',
            stitch: 'satin',
            w: 50,
            h: 50,
            inner: 0.85,
            color: [40, 90, 200],
          }),
          shape({
            id: 3,
            kind: 'circle',
            w: 20,
            h: 20,
            y: 30,
            outline: true,
            outlineW: 1.5,
            color: [240, 150, 180],
          }),
          shape({
            id: 4,
            kind: 'square',
            w: 15,
            h: 15,
            y: -35,
            stitch: 'outline',
            color: [45, 140, 60],
          }),
        ],
        { fabric: 'knit' },
      );
      const svgPath = join(dir, 'export.svg');
      const out = join(dir, 'export.dst');
      writeFileSync(svgPath, toInkstitchSvg(doc));
      execFileSync('bash', [join(REPO, 'tools/inkstitch/run.sh'), svgPath, 'dst', out], {
        env: { ...process.env, INKSTITCH },
        timeout: 240_000,
        stdio: 'pipe',
      });
      const plan = readEmbroidery('export.dst', new Uint8Array(readFileSync(out)));
      const stitches = plan.records.filter((r) => r.cmd === 'stitch').length;
      expect(stitches).toBeGreaterThan(1000);
      // Colour changes: red fill, blue satin, pink fill then its dark border, green outline.
      expect(plan.records.filter((r) => r.cmd === 'color').length).toBe(4);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);
});
