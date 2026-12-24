// Stage 8a engine hooks for the UI: plan once and assemble or export, the yield point, the fill
// rule option (with union) and Ink/Stitch letters without GEOS.
import { beforeAll, describe, expect, it } from 'vitest';
import {
  DESIGN_APP,
  DESIGN_VERSION,
  type DesignDoc,
  type DesignObject,
  type ShapeObject,
  type TextObject,
} from '../../src/design/types';
import { assembleDesign, planDesign, planObjects } from '../../src/designPlan/plan';
import { inkstitchTextLetters } from '../../src/designPlan/text';
import type { PlanOptions, PlanSignal } from '../../src/designPlan/types';
import type { EngineElement } from '../../src/elements/sequence';
import { designSvgFrom, planDesignSvg } from '../../src/export/designSvg';
import type { ShapeOutline } from '../../src/export/shapeOutline';
import { loadGeometry } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import { loadOutlineLibs } from '../../src/outline';
import type { RGB, StitchPlan } from '../../src/plan/types';
import { diskFonts } from './fonts';

const TIMEOUT = 60_000;
beforeAll(async () => {
  await loadGeometry();
  await loadOutlineLibs();
}, TIMEOUT);

const RED: RGB = [200, 0, 0];
const BLUE: RGB = [0, 0, 200];

const doc = (objects: DesignObject[]): DesignDoc => ({
  app: DESIGN_APP,
  v: DESIGN_VERSION,
  name: 'hooks',
  hoop: 'medium',
  fabric: 'woven',
  objects,
});
const shape = (id: number, over: Partial<ShapeObject> = {}): ShapeObject => ({
  id,
  type: 'shape',
  kind: 'square',
  x: -25,
  y: 0,
  rot: 0,
  w: 10,
  h: 10,
  color: RED,
  filled: true,
  outline: false,
  outlineColor: BLUE,
  outlineW: 1.5,
  ...over,
});
const text = (id: number, over: Partial<TextObject> = {}): TextObject => ({
  id,
  type: 'text',
  text: 'AB',
  font: 'caffeine_KOR',
  size: 15,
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

/** A square, "AB" in caffeine_KOR, a legacy-font text, and a hidden square. */
const design = (): DesignDoc =>
  doc([
    shape(1),
    text(2, { y: -20 }),
    text(3, { text: 'Mo', font: 'fredoka', size: 12, y: 20 }),
    shape(4, { x: 25, hidden: true }),
  ]);
const opts = (over: Partial<PlanOptions> = {}): PlanOptions => ({ fonts: diskFonts, ...over });

const needles = (plan: StitchPlan): Pt[] =>
  plan.records
    .filter((r) => r.cmd === 'stitch' || r.cmd === 'jump')
    .map((r) => ({ x: r.x / 10, y: r.y / 10 }));
const inBox = (ps: Pt[], x0: number, y0: number, x1: number, y1: number): number =>
  ps.filter((p) => p.x > x0 && p.x < x1 && p.y > y0 && p.y < y1).length;

describe('plan once, then assemble or export', () => {
  it(
    'assembleDesign reproduces planDesign',
    async () => {
      const d = design();
      const o = opts();
      const once = await assembleDesign(d, await planObjects(d, o), o);
      expect(once).toEqual(await planDesign(d, o));
      expect(once.plan.records.length).toBeGreaterThan(100);
    },
    TIMEOUT,
  );

  it(
    'designSvgFrom reproduces planDesignSvg',
    async () => {
      const d = design();
      const o = opts();
      const from = designSvgFrom(d, await planObjects(d, o));
      const whole = await planDesignSvg(d, o);
      expect(from.svg).toBe(whole.svg);
      expect(from.notes).toEqual(whole.notes);
    },
    TIMEOUT,
  );
});

describe('yieldEvery', () => {
  it(
    'runs before each object and before stitching',
    async () => {
      const d = design();
      const visible = d.objects.filter((o) => !o.hidden).length;
      let n = 0;
      await planDesign(
        d,
        opts({
          yieldEvery: () => {
            n++;
            return Promise.resolve();
          },
        }),
      );
      expect(n).toBe(visible + 1);
    },
    TIMEOUT,
  );

  it(
    'a signal aborted inside yieldEvery rejects',
    async () => {
      const signal: { aborted: boolean } & PlanSignal = { aborted: false };
      let n = 0;
      const yieldEvery = (): Promise<void> => {
        if (++n === 2) signal.aborted = true;
        return Promise.resolve();
      };
      await expect(planDesign(design(), opts({ signal, yieldEvery }))).rejects.toMatchObject({
        name: 'AbortError',
      });
      expect(n).toBe(2);
    },
    TIMEOUT,
  );

  it(
    'a signal aborted in the yield before stitching rejects from assembleDesign',
    async () => {
      const d = design();
      const planned = await planObjects(d, opts());
      const signal = { aborted: false };
      const yieldEvery = (): Promise<void> => {
        signal.aborted = true;
        return Promise.resolve();
      };
      await expect(assembleDesign(d, planned, { signal, yieldEvery })).rejects.toMatchObject({
        name: 'AbortError',
      });
    },
    TIMEOUT,
  );
});

describe('heartbeat (#97)', () => {
  it(
    'is called before each legacy-font letter stitched, and not for one already stitched',
    async () => {
      // a size no other test uses, so every letter is a cache miss the first time
      const d = doc([text(1, { text: 'Wxyz', font: 'fredoka', size: 13.37 })]);
      let n = 0;
      const o = opts({ heartbeat: () => void n++ });
      await planObjects(d, o);
      expect(n).toBe(4);
      n = 0;
      await planObjects(d, o);
      expect(n).toBe(0);
      // Sews best letters stitch as digitized, with no per-letter work to report
      await planObjects(doc([text(2, { size: 13.37 })]), o);
      expect(n).toBe(0);
    },
    TIMEOUT,
  );

  // #148: assembly stitched every element in one go with no heartbeat, and a shape's outline beat
  // once for the whole object, so a design of a few big fills could look hung on a slow phone
  it(
    'is called before each element and through each fill pass while a design is assembled',
    async () => {
      const d = doc([shape(1, { w: 40, h: 40 }), text(2, { y: -20 })]);
      const planned = await planObjects(d, opts());
      const elements = planned.flatMap((p) => p.elements);
      const fills = elements.filter((e) => e.kind === 'fill').length;
      expect(fills).toBeGreaterThan(0);
      let n = 0;
      const beating = await assembleDesign(d, planned, opts({ heartbeat: () => void n++ }));
      // one before each element, and at least seven through each fill's first tatami pass
      expect(n).toBeGreaterThanOrEqual(elements.length + 7 * fills);
      // it changes nothing that is stitched
      expect(beating).toEqual(await assembleDesign(d, planned, opts()));
    },
    TIMEOUT,
  );

  it(
    "is called through a shape's outline pieces and fill steps",
    async () => {
      const d = doc([shape(1, { w: 40, h: 40 })]);
      let n = 0;
      const beating = await planObjects(d, opts({ heartbeat: () => void n++ }));
      // the piece, then at least seven steps of its fill's first tatami pass
      expect(n).toBeGreaterThanOrEqual(8);
      expect(beating).toEqual(await planObjects(d, opts()));
    },
    TIMEOUT,
  );
});

describe('shape fill rule', () => {
  /** Square A (x -8..2) clockwise and square B (x -2..8) counter-clockwise, overlapping in -2..2. */
  const twoSquares: ShapeOutline = (o, s) => {
    if (o.kind === 'two-squares') {
      s.moveTo(-8, -5);
      s.lineTo(2, -5);
      s.lineTo(2, 5);
      s.lineTo(-8, 5);
      s.closePath();
      s.moveTo(-2, -5);
      s.lineTo(-2, 5);
      s.lineTo(8, 5);
      s.lineTo(8, -5);
      s.closePath();
      return true;
    }
    if (o.kind === 'nested-squares') {
      s.rect(-10, -10, 20, 20);
      s.rect(-4, -4, 8, 8);
      return true;
    }
    return false;
  };
  const plan = (kind: string, rule: 'evenodd' | 'nonzero' | 'union') =>
    planDesign(doc([shape(1, { kind, x: 0, stitch: 'fill' })]), {
      fonts: diskFonts,
      shapeOutline: twoSquares,
      shapeFillRule: () => rule,
    });

  it(
    'union fills overlapping parts',
    async () => {
      const nz = needles((await plan('two-squares', 'nonzero')).plan);
      const un = needles((await plan('two-squares', 'union')).plan);
      expect(nz.length).toBeGreaterThan(0);
      expect(inBox(nz, -1, -1, 1, 1)).toBe(0);
      expect(inBox(un, -1, -1, 1, 1)).toBeGreaterThan(0);
    },
    TIMEOUT,
  );

  it(
    'evenodd makes a hole',
    async () => {
      const eo = needles((await plan('nested-squares', 'evenodd')).plan);
      expect(eo.length).toBeGreaterThan(0);
      expect(inBox(eo, -1, -1, 1, 1)).toBe(0);
      const un = needles((await plan('nested-squares', 'union')).plan);
      expect(inBox(un, -1, -1, 1, 1)).toBeGreaterThan(0);
    },
    TIMEOUT,
  );
});

/** The box of the elements' vertices (fill rings, stroke lines, satin path ends). */
function vertexBox(es: EngineElement[]): [number, number, number, number] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (p: Pt) => {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  };
  for (const e of es) {
    if (e.kind === 'fill') e.rings.forEach((r) => r.forEach(add));
    else if (e.kind === 'stroke') e.polylines.forEach((l) => l.forEach(add));
    else for (const sp of e.subpaths) [sp.start, ...sp.segments.map((g) => g.to)].forEach(add);
  }
  return [x0, y0, x1, y1];
}

describe('inkstitchTextLetters', () => {
  it(
    'matches planText',
    async () => {
      const font = await diskFonts.inkstitch('caffeine_KOR');
      const t = text(1);
      const [planned] = await planObjects(doc([t]), opts());
      const letters = inkstitchTextLetters(font, t);
      expect(letters.elements.length).toBeGreaterThan(0);
      expect(letters.elements).toEqual(planned!.elements);
      expect(letters.elements.every((e) => e.color.rgb.join() === t.color.join())).toBe(true);
      const [x0, y0, x1, y1] = vertexBox(letters.elements);
      expect(Math.abs(x0 + x1) / 2).toBeLessThan(1e-6);
      expect(Math.abs(y0 + y1) / 2).toBeLessThan(1e-6);
    },
    TIMEOUT,
  );

  it(
    'arches without GEOS, as planText does',
    async () => {
      const font = await diskFonts.inkstitch('caffeine_KOR');
      const t = text(1, { text: 'AB\nCD', arch: 60 });
      const [planned] = await planObjects(doc([t]), opts());
      const letters = inkstitchTextLetters(font, t);
      expect(letters.elements.length).toBeGreaterThan(0);
      expect(letters.elements).toEqual(planned!.elements);
      // any Python line break joins into the one arched line, so GEOS is never needed
      const joined = inkstitchTextLetters(font, text(1, { text: 'AB CD', arch: 60 })).elements;
      for (const br of ['\r', '\r\n', '\u2028', '\n\n'])
        expect(
          inkstitchTextLetters(font, text(1, { text: `AB${br}CD`, arch: 60 })).elements,
          JSON.stringify(br),
        ).toEqual(
          br === '\n\n'
            ? inkstitchTextLetters(font, text(1, { text: 'AB  CD', arch: 60 })).elements
            : joined,
        );
    },
    TIMEOUT,
  );
});
