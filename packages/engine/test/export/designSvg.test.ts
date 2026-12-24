import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  DESIGN_APP,
  DESIGN_VERSION,
  type BitmapObject,
  type DesignDoc,
  type DesignObject,
  type ShapeObject,
  type StitchesObject,
  type TextObject,
} from '../../src/design/types';
import { planDesign, planObjects } from '../../src/designPlan/plan';
import { stitchElements, type EngineElement } from '../../src/elements/sequence';
import { planDesignSvg } from '../../src/export/designSvg';
import { elementsToPaths, type SvgSink } from '../../src/export/elementsSvg';
import { DEFAULT_FRAME } from '../../src/fill/types';
import { readEmbroidery } from '../../src/formats/index';
import { loadGeometry } from '../../src/geometry/geos';
import { loadOutlineLibs } from '../../src/outline';
import type { RGB, StitchPlan } from '../../src/plan/types';
import { parseFixture, type FixtureElement } from '../corpus/loadFixture';
import { diskFonts } from '../designPlan/fonts';
import { readBack } from './readBack';

const REPO = resolve(fileURLToPath(import.meta.url), '../../../../..');
const TIMEOUT = 120_000;
beforeAll(async () => {
  await loadGeometry();
  await loadOutlineLibs();
}, TIMEOUT);

const RED: RGB = [200, 0, 0];
const BLUE: RGB = [0, 0, 200];
const GREEN: RGB = [20, 150, 60];

const doc = (objects: DesignObject[]): DesignDoc => ({
  app: DESIGN_APP,
  v: DESIGN_VERSION,
  name: 'Ann & co',
  hoop: 'medium',
  fabric: 'woven',
  objects,
});
const shape = (id: number, over: Partial<ShapeObject>): ShapeObject => ({
  id,
  type: 'shape',
  kind: 'square',
  x: 0,
  y: 0,
  rot: 0,
  w: 20,
  h: 20,
  color: GREEN,
  filled: true,
  outline: false,
  outlineColor: BLUE,
  outlineW: 2,
  ...over,
});
const text = (id: number, over: Partial<TextObject>): TextObject => ({
  id,
  type: 'text',
  text: 'Ann',
  font: 'fredoka',
  size: 18,
  color: RED,
  arch: 0,
  filled: true,
  outline: false,
  outlineColor: BLUE,
  outlineW: 1.5,
  shadow: false,
  shadowColor: BLUE,
  x: 0,
  y: 0,
  rot: 0,
  ...over,
});
const bitmap = (id: number): BitmapObject => ({
  id,
  type: 'bitmap',
  x: 0,
  y: 30,
  rot: 0,
  w: 2,
  h: 2,
  palette: [RED],
  labels: [0, 4],
  mmW: 10,
});
const stitchFile = (id: number): StitchesObject => ({
  id,
  type: 'stitches',
  x: 0,
  y: 0,
  rot: 0,
  data: [-50, 0, 1, -30, 0, 0, -10, 0, 0, 10, 0, 0, 30, 0, 0, 50, 0, 0],
  colors: [RED],
  baseW: 10,
  baseH: 1,
  scale: 1,
});

/** legacy text with an outline, Ink/Stitch text, a bordered square and an appliqué circle. */
const design = (): DesignDoc =>
  doc([
    text(1, { text: 'Ann', font: 'fredoka', y: -40, outline: true }),
    text(2, { text: 'Hi', font: 'geneva_rounded', y: -15, color: BLUE }),
    shape(3, { y: 12, outline: true, outlineW: 2 }),
    shape(4, { kind: 'circle', y: 42, w: 30, h: 30, stitch: 'applique', color: RED }),
  ]);
const opts = { fonts: diskFonts };

/** The `<path .../>` elements of an SVG, in document order. */
const paths = (svg: string): string[] => svg.match(/<path\b[^>]*\/>/g) ?? [];

describe('elementsToPaths', () => {
  const collect = (es: EngineElement[]) => {
    const out: { color: RGB; xml: string }[] = [];
    let n = 0;
    const sink: SvgSink = { id: () => `p${n++}`, add: (color, xml) => out.push({ color, xml }) };
    elementsToPaths(es, sink);
    return out;
  };

  it('writes a satin as one path of its subpaths with its params, and the element flags', async () => {
    const planned = await planObjects(doc([shape(1, { outline: true, outlineW: 2 })]), opts);
    const es = planned[0]!.elements;
    const satin = es.find((e) => e.kind === 'satin');
    if (satin?.kind !== 'satin') throw new Error('no satin in a 2 mm border');
    const [out] = collect([{ ...satin, stopAfter: true, trimAfter: true }]);
    expect(out!.xml).toContain('inkstitch:satin_column="True"');
    expect(out!.xml).toContain('inkstitch:stop_after="True"');
    expect(out!.xml).toContain('inkstitch:trim_after="True"');
    expect(out!.xml).toContain('id="p0"');
    expect(out!.color).toEqual(satin.color.rgb);
    // one M per subpath: rails, then rungs
    expect(out!.xml.match(/M /g)!.length).toBe(satin.subpaths.length);
  });

  it('writes params that read back as the same params', async () => {
    const planned = await planObjects(design(), opts);
    const es = planned.flatMap((p) => p.elements);
    const xml = collect(es)
      .map((p) => p.xml)
      .join('\n');
    const svg = `<svg width="100mm" height="100mm" viewBox="0 0 100 100"><g transform="translate(50 50)">${xml}</g></svg>`;
    const back = parseFixture(svg, 'params').elements;
    expect(back.map((e) => e.kind)).toEqual(es.map((e) => e.kind));
    back.forEach((b, i) => {
      const e = es[i]!;
      // the command points are left out (Ink/Stitch keeps them as symbols); nearest-point off
      // gives the same rail-end start and end
      const want =
        e.kind === 'satin' && e.startCommandPoint
          ? { ...e.params, startAtNearestPoint: false, endAtNearestPoint: false }
          : e.params;
      expect(b.params, `element ${i} (${e.kind})`).toEqual(want);
    });
  });
});

describe('planDesignSvg', () => {
  it(
    'carries the svg version Ink/Stitch v3.3.0 expects and the hoop as the page',
    async () => {
      const { svg } = await planDesignSvg(design(), opts);
      expect(svg).toMatch(/<inkstitch:inkstitch_svg_version>4<\/inkstitch:inkstitch_svg_version>/);
      expect(svg).toContain('xmlns:inkstitch="http://inkstitch.org/namespace"');
      expect(svg).toContain('viewBox="0 0 100 130"');
      expect(svg).toContain('<title>Ann &#38; co</title>');
    },
    TIMEOUT,
  );

  it(
    'reads back as the planned elements, which stitch',
    async () => {
      const d = design();
      const planned = await planObjects(d, opts);
      const want = planned.flatMap((p) => p.elements);
      const { svg, notes } = await planDesignSvg(d, opts);
      expect(notes).toEqual([]);
      const back = readBack(svg);
      expect(back.length).toBe(want.length);
      expect(back.map((e) => e.kind)).toEqual(want.map((e) => e.kind));
      expect(new Set(want.map((e) => e.kind))).toEqual(new Set(['satin', 'fill', 'stroke']));
      // in place: each element's first point is the planned one, to the 1e-4 mm the file keeps
      const first = (e: EngineElement | FixtureElement) =>
        e.kind === 'satin'
          ? e.subpaths[0]!.start
          : e.kind === 'fill'
            ? e.rings[0]![0]!
            : e.polylines[0]![0]!;
      back.forEach((b, i) => {
        expect(first(b).x).toBeCloseTo(first(want[i]!).x, 3);
        expect(first(b).y).toBeCloseTo(first(want[i]!).y, 3);
      });
      const groups = stitchElements(back, await loadGeometry(), DEFAULT_FRAME);
      groups.forEach((g, i) =>
        expect(
          g.reduce((n, x) => n + x.stitches.length, 0),
          `element ${i} (${back[i]!.kind})`,
        ).toBeGreaterThan(0),
      );
    },
    TIMEOUT,
  );

  it(
    'writes borders and appliqué as satin columns, the appliqué runs with a stop after each',
    async () => {
      const { svg } = await planDesignSvg(
        doc([shape(4, { kind: 'circle', w: 30, h: 30, stitch: 'applique', color: RED })]),
        opts,
      );
      const ps = paths(svg);
      expect(ps.length).toBeGreaterThan(2);
      expect(ps[0]).toContain('inkstitch:stop_after="True"');
      expect(ps[1]).toContain('inkstitch:stop_after="True"');
      expect(ps[0]).toContain('inkstitch:stroke_method="running_stitch"');
      for (const p of ps.slice(2)) expect(p).not.toContain('stop_after');
      // the 3 mm edge is a satin column (#44), not a fill
      expect(ps.slice(2).some((p) => p.includes('inkstitch:satin_column="True"'))).toBe(true);

      const border = await planDesignSvg(doc([shape(3, { outline: true, outlineW: 2 })]), opts);
      const satins = paths(border.svg).filter((p) => p.includes('satin_column'));
      expect(satins.length).toBeGreaterThan(0);
      for (const p of satins) expect(p).toContain('inkstitch:satin_column="True"');
    },
    TIMEOUT,
  );

  it(
    'groups by colour in stitch order, and each text object as a group of paths',
    async () => {
      const { svg } = await planDesignSvg(design(), opts);
      const colours = [...svg.matchAll(/<g id="color-\d+" inkscape:label="(#[0-9a-f]{6})"/g)].map(
        (m) => m[1],
      );
      // Ann's outline in blue (under the letters), Ann in red, Hi in blue, the square's green
      // fill, its blue border, the red appliqué
      expect(colours).toEqual(['#0000c8', '#c80000', '#0000c8', '#14963c', '#0000c8', '#c80000']);
      expect(svg).toMatch(/<g id="o1-text-0" inkscape:label="Ann">/);
      expect(svg).toMatch(/<g id="o1-text-1" inkscape:label="Ann">/);
      expect(svg).toMatch(/<g id="o2-text-0" inkscape:label="Hi">/);
      // shapes stay plain paths
      expect(svg).not.toMatch(/<g id="o3/);
    },
    TIMEOUT,
  );

  it(
    'exports a pen-drawn custom shape with corners as straight lines (#44)',
    async () => {
      const pts: [number, number][] = [
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.2, 0.5],
        [-0.3, 0.1],
      ];
      const d = doc([shape(1, { kind: 'custom', pts, smooth: false, w: 30, h: 30 })]);
      const { svg, notes } = await planDesignSvg(d, opts);
      expect(notes).toEqual([]);
      expect(paths(svg)).toHaveLength(1);
      const back = readBack(svg);
      const el = back[0]!;
      if (el.kind !== 'fill') throw new Error(`expected a fill, got ${el.kind}`);
      // the corners stay sharp: each is a point of the ring, and every point is on an edge
      const corners = pts.map(([x, y]) => ({ x: x * 30, y: y * 30 }));
      const ring = el.rings[0]!;
      for (const c of corners)
        expect(ring.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < 1e-3)).toBe(true);
      const onEdge = (p: { x: number; y: number }) =>
        corners.some((a, i) => {
          const b = corners[(i + 1) % corners.length]!;
          const [dx, dy] = [b.x - a.x, b.y - a.y];
          const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy);
          const q = { x: a.x + t * dx, y: a.y + t * dy };
          return t > -1e-6 && t < 1 + 1e-6 && Math.hypot(p.x - q.x, p.y - q.y) < 1e-3;
        });
      for (const p of ring) expect(onEdge(p)).toBe(true);
      const groups = stitchElements(back, await loadGeometry(), DEFAULT_FRAME);
      expect(groups[0]!.reduce((n, g) => n + g.stitches.length, 0)).toBeGreaterThan(0);
    },
    TIMEOUT,
  );

  it(
    'puts a border the colour of its fill in the same colour group as the fill (#44)',
    async () => {
      const { svg } = await planDesignSvg(
        doc([shape(1, { outline: true, outlineW: 2, outlineColor: GREEN })]),
        opts,
      );
      const colours = [...svg.matchAll(/<g id="color-\d+" inkscape:label="(#[0-9a-f]{6})"/g)];
      expect(colours.map((m) => m[1])).toEqual(['#14963c']);
      const ps = paths(svg);
      expect(ps.some((p) => p.includes('inkstitch:fill_method'))).toBe(true);
      expect(ps.some((p) => p.includes('inkstitch:satin_column="True"'))).toBe(true);
    },
    TIMEOUT,
  );

  it(
    "writes knit's holding line as a running stitch path before the fill, as the 6a export does",
    async () => {
      const knit: DesignDoc = { ...doc([shape(1, { w: 30, h: 30 })]), fabric: 'knit' };
      const ps = paths((await planDesignSvg(knit, opts)).svg);
      expect(ps[0]).toContain('inkstitch:stroke_method="running_stitch"');
      expect(ps[0]).toContain('inkstitch:running_stitch_length_mm="2.5"');
      expect(ps[0]).toContain('inkstitch:bean_stitch_repeats="0"');
      expect(ps[0]).toContain('stroke:#14963c');
      expect(ps[1]).toContain('fill:#14963c');
      // the same square on woven: the fill alone
      const woven = paths((await planDesignSvg({ ...knit, fabric: 'woven' }, opts)).svg);
      expect(woven).toHaveLength(ps.length - 1);
      expect(woven[0]).toContain('inkstitch:fill_method');
    },
    TIMEOUT,
  );

  it(
    "notes a shape with no area as 6a's empty-shape, but not one with nothing asked of it",
    async () => {
      const { notes } = await planDesignSvg(
        doc([
          shape(1, { w: 0, h: 0 }),
          shape(2, { w: 0, h: 0, filled: false, outline: false }),
          shape(3, {}),
        ]),
        opts,
      );
      expect(notes).toEqual([{ code: 'empty-shape', objectId: 1 }]);
    },
    TIMEOUT,
  );

  it(
    "keeps a line break in a text's label",
    async () => {
      const { svg } = await planDesignSvg(doc([text(1, { text: 'Ann\nBo' })]), opts);
      expect(svg).toMatch(/<g id="o1-text-0" inkscape:label="Ann&#10;Bo">/);
    },
    TIMEOUT,
  );

  it(
    'exports pictures, skips stitch files with a note, and hidden objects silently',
    async () => {
      const { svg, notes } = await planDesignSvg(
        doc([
          bitmap(1),
          stitchFile(2),
          shape(3, { hidden: true }),
          shape(4, {}),
          text(5, { font: 'no-such-font' }),
        ]),
        opts,
      );
      expect(notes).toEqual([
        { code: 'stitches-not-exported', objectId: 2 },
        { code: 'text-not-exported', objectId: 5 },
      ]);
      expect(svg).toContain('id="o1-0"'); // the picture's traced region
      expect(svg).toContain('id="o4-0"');
      expect(svg).not.toContain('id="o2-');
    },
    TIMEOUT,
  );
});

const INKSTITCH = process.env.INKSTITCH ?? '/opt/inkstitch/bin/inkstitch';
describe.skipIf(!existsSync(INKSTITCH))('Ink/Stitch reopens the design export (local only)', () => {
  it('runs Ink/Stitch v3.3.0 headless on the export and gets our stitches and stops', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'em-design-export-'));
    try {
      const svgPath = join(dir, 'design.svg');
      const out = join(dir, 'design.dst');
      writeFileSync(svgPath, (await planDesignSvg(design(), opts)).svg);
      execFileSync('bash', [join(REPO, 'tools/inkstitch/run.sh'), svgPath, 'dst', out], {
        env: { ...process.env, INKSTITCH },
        timeout: 240_000,
        stdio: 'pipe',
      });
      const plan = readEmbroidery('design.dst', new Uint8Array(readFileSync(out)));
      const count = (p: StitchPlan, cmd: string) => p.records.filter((r) => r.cmd === cmd).length;
      const ours = (await planDesign(design(), opts)).plan;
      // Ink/Stitch stitches the same elements: about our stitch count (4015 against 3958 here)
      expect(count(plan, 'stitch')).toBeGreaterThan(count(ours, 'stitch') * 0.9);
      expect(count(plan, 'stitch')).toBeLessThan(count(ours, 'stitch') * 1.1);
      // DST keeps a stop as a colour change: the appliqué's two stops survive the round trip
      expect(count(plan, 'color')).toBe(count(ours, 'color') + count(ours, 'stop'));
      // ...and they fall where ours do (#66): each colour change or stop comes after the same
      // stitch of the same element. DST is written about the design's centre, so positions are
      // compared after the offset of the first change; counts drift with Ink/Stitch's own travel.
      const events = (p: StitchPlan, cmds: string[]) => {
        let n = 0;
        let last = { x: 0, y: 0 };
        const out: { cmd: string; stitches: number; at: { x: number; y: number } }[] = [];
        for (const r of p.records) {
          if (r.cmd === 'stitch') {
            n++;
            last = r;
          }
          if (cmds.includes(r.cmd)) out.push({ cmd: r.cmd, stitches: n, at: last });
        }
        return out;
      };
      const ourEvents = events(ours, ['color', 'stop']);
      const inkEvents = events(plan, ['color']);
      expect(inkEvents).toHaveLength(ourEvents.length);
      expect(ourEvents.slice(-2).map((e) => e.cmd)).toEqual(['stop', 'stop']);
      const dx = inkEvents[0]!.at.x - ourEvents[0]!.at.x;
      const dy = inkEvents[0]!.at.y - ourEvents[0]!.at.y;
      ourEvents.forEach((e, k) => {
        const ink = inkEvents[k]!;
        // within 1 mm (records are 0.1 mm) of our stitch before it
        expect(Math.hypot(ink.at.x - dx - e.at.x, ink.at.y - dy - e.at.y)).toBeLessThanOrEqual(10);
        expect(ink.stitches).toBeGreaterThan(e.stitches * 0.9);
        expect(ink.stitches).toBeLessThan(e.stitches * 1.1);
      });
      // the placement line between the appliqué's two stops is the same run
      const between = (es: { stitches: number }[]) => es.at(-1)!.stitches - es.at(-2)!.stitches;
      expect(Math.abs(between(inkEvents) - between(ourEvents))).toBeLessThanOrEqual(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);
});
