import { beforeAll, describe, expect, it } from 'vitest';
import { importLegacyV1 } from '../../src/design/legacy';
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
import { PlanCache } from '../../src/designPlan/cache';
import { notPlannedReason, planDesign, planObjects } from '../../src/designPlan/plan';
import { InvalidPlanError, PlanAbortedError } from '../../src/errors';
import { planDesignSvg } from '../../src/export/designSvg';
import { defaultShapeOutline, type ShapeOutline } from '../../src/export/shapeOutline';
import type { EngineElement } from '../../src/elements/sequence';
import { combine, inkRegion } from '../../src/designPlan/geometry';
import { knockRegion } from '../../src/picture/knock';
import { traceCacheClear, traceCacheStats } from '../../src/picture/trace';
import { planStats } from '../../src/designPlan/stats';
import type { FontProvider, PlanSignal } from '../../src/designPlan/types';
import { loadGeometry } from '../../src/geometry/geos';
import { loadOutlineLibs } from '../../src/outline';
import { countCommands, threadLengthsMM } from '../../src/plan/stats';
import type { RGB, StitchPlan, StitchRecord } from '../../src/plan/types';
import { legacyDesign } from '../design/legacyFixture';
import { diskFonts } from './fonts';

const TIMEOUT = 60_000;
beforeAll(async () => {
  await loadGeometry();
  await loadOutlineLibs();
}, TIMEOUT);

const RED: RGB = [200, 0, 0];
const BLUE: RGB = [0, 0, 200];
/** No font loads; tests that plan text use `diskFonts`. */
const noFonts: FontProvider = {
  inkstitch: () => Promise.reject(new Error('offline')),
  legacy: () => Promise.reject(new Error('offline')),
};

const doc = (objects: DesignObject[]): DesignDoc => ({
  app: DESIGN_APP,
  v: DESIGN_VERSION,
  name: 'test',
  hoop: 'medium',
  fabric: 'woven',
  objects,
});
const square = (
  id: number,
  x: number,
  color: RGB,
  over: Partial<ShapeObject> = {},
): ShapeObject => ({
  id,
  type: 'shape',
  kind: 'square',
  x,
  y: 0,
  rot: 0,
  w: 10,
  h: 10,
  color,
  filled: true,
  outline: false,
  outlineColor: BLUE,
  outlineW: 1.5,
  ...over,
});
const text = (id: number, over: Partial<TextObject> = {}): TextObject => ({
  id,
  type: 'text',
  text: 'Ann',
  font: 'fredoka',
  size: 20,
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
/** A 10 mm line of 2 mm stitches along y = 0, 0.1 mm units. */
const LINE = [-50, 0, 1, -30, 0, 0, -10, 0, 0, 10, 0, 0, 30, 0, 0, 50, 0, 0];
const stitchFile = (id: number, color: RGB, data = LINE): StitchesObject => ({
  id,
  type: 'stitches',
  x: 0,
  y: 0,
  rot: 0,
  data,
  colors: [color],
  baseW: 10,
  baseH: 1,
  scale: 1,
});

const blocks = (p: StitchPlan): number => p.threads.length;
/** Rounded to 1e-6 (float noise from the transform), with -0 as 0. */
const r6 = (v: number): number => Math.round(v * 1e6) / 1e6 + 0;
/**
 * The LINE file sits in `plan` exactly (a jump to its first point, then its 5 stitches) and a
 * trim comes right before the jump into it and right after its last stitch.
 */
function expectFileCutOff(plan: StitchPlan): void {
  const at = plan.records.findIndex((q) => q.cmd === 'jump' && q.x === -50 && q.y === 0);
  expect(at).toBeGreaterThan(0);
  expect(plan.records.slice(at, at + 6).map(({ x, y, cmd }) => [cmd, r6(x), r6(y)])).toEqual([
    ['jump', -50, 0],
    ['stitch', -30, 0],
    ['stitch', -10, 0],
    ['stitch', 10, 0],
    ['stitch', 30, 0],
    ['stitch', 50, 0],
  ]);
  expect(plan.records[at - 1]!.cmd).toBe('trim');
  expect(plan.records[at + 6]!.cmd).toBe('trim');
}
const opts = { fonts: noFonts };

describe('planDesign', () => {
  it(
    'plans an empty design: no stitches, one minute, no warnings',
    async () => {
      const r = await planDesign(doc([]), opts);
      expect(r.plan.records).toEqual([]);
      expect(r.plan.threads).toEqual([]);
      expect(r.warnings).toEqual([]);
      expect(r.stops).toEqual([]);
      expect(r.stats).toMatchObject({
        stitches: 0,
        trims: 0,
        jumps: 0,
        colors: 0,
        stops: 0,
        threads: [],
        boundsMM: null,
        minutes: 1,
      });
    },
    TIMEOUT,
  );

  it(
    'gives no stitches and no throw for objects that draw nothing (Review Focus 1)',
    async () => {
      const r = await planDesign(
        doc([
          square(1, 0, RED, { hidden: true }),
          text(2, { text: '' }),
          text(3, { text: '   ' }),
          square(4, 0, RED, { w: 0, h: 0 }),
          square(5, 0, RED, {
            kind: 'custom',
            pts: [
              [-0.5, 0],
              [0.5, 0],
            ],
          }),
        ]),
        opts,
      );
      expect(r.plan.records).toEqual([]);
      expect(r.plan.threads).toEqual([]);
      expect(r.stats.stitches).toBe(0);
      expect(r.warnings).toEqual([]);
    },
    TIMEOUT,
  );

  it('rejects with an AbortError when the signal is already aborted (Review Focus 3)', async () => {
    const signal: PlanSignal = { aborted: true };
    await expect(planDesign(doc([square(1, 0, RED)]), { ...opts, signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it(
    'rejects with an AbortError when the signal aborts between objects, never a partial plan',
    async () => {
      let reads = 0;
      const signal: PlanSignal = {
        get aborted() {
          // read 1 on entry, read 2 before the first object, read 3 before the second
          return ++reads > 2;
        },
      };
      await expect(
        planDesign(doc([square(1, -20, RED), square(2, 20, BLUE)]), { ...opts, signal }),
      ).rejects.toMatchObject({ name: 'AbortError' });
      await expect(
        planObjects(doc([square(1, -20, RED)]), { ...opts, signal: { aborted: true } }),
      ).rejects.toMatchObject({ name: 'AbortError' });
    },
    TIMEOUT,
  );

  it(
    'joins same-colour neighbours into one block and keeps layer order across colours (Review Focus 4)',
    async () => {
      const two = await planDesign(doc([square(1, -6, RED), square(2, 6, RED)]), opts);
      expect(blocks(two.plan)).toBe(1);
      const three = await planDesign(
        doc([square(1, -15, RED), square(2, 0, BLUE), square(3, 15, RED)]),
        opts,
      );
      expect(three.plan.threads.map((t) => t.rgb)).toEqual([RED, BLUE, RED]);
      expect(three.stats.colors).toBe(3);
    },
    TIMEOUT,
  );

  it(
    'plans a picture by its traced regions, with the rest (Stage 9)',
    async () => {
      const GREEN: RGB = [0, 150, 0];
      const pic: BitmapObject = { ...bitmap(1), palette: [GREEN] };
      const r = await planDesign(doc([pic, square(2, 0, RED)]), opts);
      const alone = await planDesign(doc([square(2, 0, RED)]), opts);
      // only a planned picture can add its own colour and stitches
      expect(r.plan.threads.map((t) => t.rgb)).toContainEqual(GREEN);
      expect(r.stats.stitches).toBeGreaterThan(alone.stats.stitches);
    },
    TIMEOUT,
  );

  it(
    'reports an appliqué shape stop records as stops at those records (R7)',
    async () => {
      const r = await planDesign(
        doc([square(1, -20, BLUE), square(2, 10, RED, { w: 20, h: 20, stitch: 'applique' })]),
        opts,
      );
      const at = r.plan.records.flatMap((q, i) => (q.cmd === 'stop' ? [i] : []));
      expect(at).toHaveLength(2);
      expect(r.stops).toEqual([
        { kind: 'applique-placement', objectId: 2, afterRecord: at[0] },
        { kind: 'applique-tackdown', objectId: 2, afterRecord: at[1] },
      ]);
      expect(r.stats.stops).toBe(2);
    },
    TIMEOUT,
  );

  it(
    'an appliqué band places and tacks down round its hole too, with the same two stops (#65)',
    async () => {
      // a 40 mm band, hole 0.75: the outer ring at 20 mm from the centre, the hole's at 15 mm
      const band = square(1, 0, RED, { kind: 'band', w: 40, h: 40, stitch: 'applique' });
      const r = await planDesign(doc([band]), opts);
      const at = r.plan.records.flatMap((q, i) => (q.cmd === 'stop' ? [i] : []));
      expect(r.stops.map((s) => s.kind)).toEqual(['applique-placement', 'applique-tackdown']);
      expect(r.stats.stops).toBe(2);
      // records are 0.1 mm: the stitches before each stop reach both rings
      const radii = (from: number, to: number) =>
        r.plan.records
          .slice(from, to)
          .filter((q) => q.cmd === 'stitch')
          .map((q) => Math.hypot(q.x, q.y) / 10);
      for (const [from, to] of [
        [0, at[0]!],
        [at[0]!, at[1]!],
      ] as const) {
        const rs = radii(from, to);
        expect(rs.some((d) => Math.abs(d - 20) < 0.3)).toBe(true);
        expect(rs.some((d) => Math.abs(d - 15) < 0.3)).toBe(true);
      }
    },
    TIMEOUT,
  );

  it(
    'adds a stitch file as it is, in layer order, cut off from same-colour neighbours (R9)',
    async () => {
      const r = await planDesign(
        doc([square(1, 0, RED, { y: -6 }), stitchFile(2, RED), square(3, 0, RED, { y: 6 })]),
        opts,
      );
      expect(blocks(r.plan)).toBe(1);
      expectFileCutOff(r.plan);
    },
    TIMEOUT,
  );

  it(
    'marks lock stitches and stitch-file stitches in masks aligned with the cleaned plan',
    async () => {
      const r = await planDesign(
        doc([square(1, 0, RED, { y: -6 }), stitchFile(2, RED), square(3, 0, RED, { y: 6 })]),
        opts,
      );
      expect(r.stats.safety.removed).toBeGreaterThan(0); // the cleanup moved records about
      expect(r.ties).toHaveLength(r.plan.records.length);
      expect(r.asIs).toHaveLength(r.plan.records.length);
      // the file's 5 stitches (its landing point is the jump), and only they, are asIs
      const file = r.plan.records.flatMap((q, i) => (r.asIs[i] ? [[q.cmd, r6(q.x), r6(q.y)]] : []));
      expect(file).toEqual([-30, -10, 10, 30, 50].map((x) => ['stitch', x, 0]));
      // every lock-stitch record is a stitch, and each square starts and ends with one
      const stitchIdx = r.plan.records.flatMap((q, i) => (q.cmd === 'stitch' ? [i] : []));
      expect(r.ties.every((t, i) => !t || r.plan.records[i]!.cmd === 'stitch')).toBe(true);
      expect(r.ties[stitchIdx[0]!]).toBe(true);
      expect(r.ties[stitchIdx.at(-1)!]).toBe(true);
    },
    TIMEOUT,
  );

  it(
    'cuts off a file that ends in a jump from the same-colour object after it (R9)',
    async () => {
      const r = await planDesign(
        doc([
          square(1, 0, RED, { y: -8 }),
          stitchFile(2, RED, [...LINE, 300, 300, 1]),
          square(3, 0, RED, { y: 8 }),
        ]),
        opts,
      );
      expectFileCutOff(r.plan);
    },
    TIMEOUT,
  );

  it(
    'leaves a stitch file untouched by the tiny-stitch cleanup (R9)',
    async () => {
      // 0.2 mm stitches, under the 0.3 mm cleanup limit
      const data = [-50, 0, 1, -48, 0, 0, -46, 0, 0, -44, 0, 0, 0, 0, 0, 2, 0, 0, 50, 0, 0];
      const r = await planDesign(doc([stitchFile(1, RED, data)]), opts);
      expect(r.plan.records.map(({ x, y, cmd }) => [cmd, r6(x), r6(y)])).toEqual([
        ['jump', -50, 0],
        ['stitch', -48, 0],
        ['stitch', -46, 0],
        ['stitch', -44, 0],
        ['stitch', 0, 0],
        ['stitch', 2, 0],
        ['stitch', 50, 0],
      ]);
      expect(r.warnings).toEqual([]);
      expect(r.stats.safety.removed).toBe(0);
    },
    TIMEOUT,
  );

  it(
    'imports and plans the legacy sample design',
    async () => {
      const { doc: legacy } = importLegacyV1(legacyDesign());
      const r = await planDesign(legacy, { fonts: diskFonts });
      expect(r.stats.stitches).toBeGreaterThan(1000);
      expect(r.stats.colors).toBe(r.plan.threads.length);
      const codes = r.warnings.map((w) => w.code);
      expect(codes).not.toContain('bitmap-not-planned');
      // the heart is a library shape the engine can't draw without the app's outline
      expect(codes).toContain('shape-outline-unknown');
      expect(codes).not.toContain('font-unavailable');
      expect(r.stats.minutes).toBeGreaterThanOrEqual(1);
    },
    TIMEOUT * 3,
  );

  it(
    'gives stats whose thread lengths add up to the plan',
    async () => {
      const r = await planDesign(doc([square(1, -10, RED), square(2, 10, BLUE)]), opts);
      const lengths = threadLengthsMM(r.plan);
      expect(r.stats.threads.map((t) => t.lengthMM)).toEqual(lengths);
      expect(r.stats.threads.map((t) => t.rgb)).toEqual([RED, BLUE]);
      const c = countCommands(r.plan);
      expect(r.stats.threads.reduce((n, t) => n + t.stitches, 0)).toBe(c.stitch);
      expect([r.stats.stitches, r.stats.jumps, r.stats.trims]).toEqual([c.stitch, c.jump, c.trim]);
      const [x0, y0, x1, y1] = r.stats.boundsMM!;
      expect(x0).toBeGreaterThan(-16);
      expect(x1).toBeLessThan(16);
      expect(y0).toBeGreaterThan(-6);
      expect(y1).toBeLessThan(6);
    },
    TIMEOUT,
  );
});

describe('planDesign per object (I2) and the holding line (I1)', () => {
  /** A shape outline that throws `err` for object 2 and draws the others. */
  const throwingFor2 =
    (err: () => Error): ShapeOutline =>
    (o, sink) => {
      if (o.id === 2) throw err();
      return defaultShapeOutline(o, sink);
    };

  it(
    'warns object-not-planned for an object that cannot be planned and plans the rest',
    async () => {
      const d = doc([square(1, -20, RED), square(2, 0, BLUE), square(3, 20, RED)]);
      const o = {
        ...opts,
        shapeOutline: throwingFor2(() => new InvalidPlanError('outline too complex: test')),
      };
      const r = await planDesign(d, o);
      expect(r.warnings).toContainEqual({
        code: 'object-not-planned',
        objectId: 2,
        reason: 'too-complex',
      });
      // 1 and 3 sew, and join into one red block with 2 gone
      expect(r.plan.threads.map((t) => t.rgb)).toEqual([RED]);
      expect(r.stats.stitches).toBeGreaterThan(100);
      const planned = await planObjects(d, o);
      expect(planned.map((p) => p.objectId)).toEqual([1, 2, 3]);
      expect(planned[1]!.elements).toEqual([]);
      const { notes } = await planDesignSvg(d, o);
      expect(notes).toEqual([{ code: 'object-not-exported', objectId: 2 }]);
    },
    TIMEOUT,
  );

  it(
    'says why an object was not planned (#67)',
    async () => {
      const d = doc([square(1, -20, RED), square(2, 0, BLUE)]);
      const o = {
        ...opts,
        shapeOutline: throwingFor2(() => new InvalidPlanError('lineString: x')),
      };
      const r = await planDesign(d, o);
      expect(r.warnings).toContainEqual({
        code: 'object-not-planned',
        objectId: 2,
        reason: 'cannot-stitch',
      });
      const reason = (m: string) => notPlannedReason(new InvalidPlanError(m));
      expect(reason('fill too large: work 5e7 (the limit is 4e+7)')).toBe('too-complex');
      expect(reason('outline too complex: the text needs more than 9 triangles')).toBe(
        'too-complex',
      );
      expect(reason('legacy text: the text is too large (non-finite bounds)')).toBe('too-complex');
      expect(reason('satin: too much work: about 3000000 stitches estimated')).toBe('too-complex');
      expect(reason('running stitch: too much work: about 3000000 stitches estimated')).toBe(
        'too-complex',
      );
      expect(reason('clampPathToPolygon: path has 1 point')).toBe('cannot-stitch');
    },
    TIMEOUT,
  );

  it(
    'still rejects with any other error, and with an AbortError raised inside an object',
    async () => {
      const d = doc([square(1, -20, RED), square(2, 0, BLUE)]);
      await expect(
        planDesign(d, { ...opts, shapeOutline: throwingFor2(() => new TypeError('bug')) }),
      ).rejects.toThrow(TypeError);
      await expect(
        planDesign(d, { ...opts, shapeOutline: throwingFor2(() => new PlanAbortedError()) }),
      ).rejects.toMatchObject({ name: 'AbortError' });
    },
    TIMEOUT,
  );

  it(
    'knit sews a holding line that the Dial-in switch (tuned edgeRun) turns off',
    async () => {
      const knit: DesignDoc = { ...doc([square(1, 0, RED, { w: 30, h: 30 })]), fabric: 'knit' };
      const on = await planDesign(knit, opts);
      const off = await planDesign(knit, { ...opts, tuning: { knit: { edgeRun: false } } });
      // 120 mm round at 2.5 mm: about 48 more stitches
      expect(on.stats.stitches - off.stats.stitches).toBeGreaterThan(40);
      const woven = await planDesign(
        { ...knit, fabric: 'woven' },
        { ...opts, tuning: { woven: { edgeRun: true } } },
      );
      const wovenOff = await planDesign({ ...knit, fabric: 'woven' }, opts);
      expect(woven.stats.stitches - wovenOff.stats.stitches).toBeGreaterThan(40);
    },
    TIMEOUT,
  );
});

describe('planStats', () => {
  const r = (cmd: StitchRecord['cmd'], x = 0, y = 0): StitchRecord => ({ x, y, cmd });
  const summary = { removed: 0, hot: 0, worst: 0, outside: false };

  it('estimates minutes as legacy does', () => {
    // 1300 stitches, 10 trims, 2 colours: 1300 / 650 + 10 × 6 / 60 + 2 × 0.5 = 4
    const records: StitchRecord[] = [r('jump')];
    for (let i = 0; i < 650; i++) records.push(r('stitch', i * 20));
    for (let i = 0; i < 5; i++) records.push(r('trim'));
    records.push(r('color'), r('jump'));
    for (let i = 0; i < 650; i++) records.push(r('stitch', i * 20, 100));
    for (let i = 0; i < 5; i++) records.push(r('trim'));
    const plan: StitchPlan = {
      records,
      threads: [
        { rgb: RED, name: 'red' },
        { rgb: BLUE, name: 'blue' },
      ],
    };
    const s = planStats(plan, summary);
    expect(s).toMatchObject({ stitches: 1300, trims: 10, jumps: 2, colors: 2, minutes: 4 });
    expect(s.threads.map((t) => t.stitches)).toEqual([650, 650]);
    expect(s.threads.map((t) => t.lengthMM)).toEqual(threadLengthsMM(plan));
    expect(s.safety).toBe(summary);
    // 1 stitch, no trims, 1 colour still rounds up to the one-minute floor
    expect(
      planStats({ records: [r('stitch')], threads: [plan.threads[0]!] }, summary).minutes,
    ).toBe(1);
    // 2000 stitches, 3 trims, 1 colour: 3.08 + 0.3 + 0.5 = 3.88, rounds to 4
    const big: StitchRecord[] = Array.from({ length: 2000 }, (_, i) => r('stitch', i));
    big.push(r('trim'), r('trim'), r('trim'));
    expect(planStats({ records: big, threads: [plan.threads[0]!] }, summary).minutes).toBe(4);
  });
});

describe('clear-under (Stage 9 R6)', () => {
  const SIZE = 60;
  const black = (id: number, over: Partial<BitmapObject> = {}): BitmapObject => ({
    id,
    type: 'bitmap',
    x: 0,
    y: 0,
    rot: 0,
    w: 60,
    h: 60,
    palette: [[0, 0, 0]],
    labels: [0, 3600],
    mmW: SIZE,
    ...over,
  });
  const traced = (id: number, w: number): ShapeObject => ({
    ...square(id, 0, RED),
    w,
    h: w,
    kind: 'square',
    traced: true,
  });
  const fopts = { fonts: diskFonts, tuning: undefined } as const;
  /** The ink area (mm²) of `es`: the union of fills, satins and buffered strokes. */
  let gm: Awaited<ReturnType<typeof loadGeometry>>;
  beforeAll(async () => {
    gm = await loadGeometry();
  });
  const area = (es: EngineElement[]): number => {
    const h = combine(gm, inkRegion(es, gm), 'evenodd');
    const v = gm.isEmpty(h) ? 0 : gm.area(h);
    gm.dispose(h);
    return v;
  };
  const stitchesOf = async (objects: DesignObject[], id: number): Promise<number> => {
    const r = await planObjects(doc(objects), fopts);
    return r.find((p) => p.objectId === id)!.elements.length;
  };
  const hi = (over: Partial<TextObject> = {}): TextObject =>
    text(2, { text: 'HI', clearUnder: 'box', ...over });

  it(
    'a box text clears at least its box from the picture under it',
    async () => {
      const geom = await loadGeometry();
      const none = await planObjects(doc([black(1)]), fopts);
      const both = await planObjects(doc([black(1), hi()]), fopts);
      const knock = knockRegion(both[1]!.object as TextObject, both[1]!, geom)!;
      expect(knock.mode).toBe('box');
      expect(area(none[0]!.elements) - area(both[0]!.elements)).toBeGreaterThan(
        knock.boxAreaMM2 * 0.9,
      );
    },
    TIMEOUT,
  );

  it(
    'keep, a missing clearUnder, a hidden text and a text below clear nothing',
    async () => {
      const base = await planObjects(doc([black(1)]), fopts);
      const same = async (objects: DesignObject[]) => {
        const r = await planObjects(doc(objects), fopts);
        expect(r.find((p) => p.objectId === 1)!.elements).toEqual(base[0]!.elements);
      };
      await same([black(1), hi({ clearUnder: 'keep' })]);
      await same([black(1), hi({ clearUnder: undefined })]);
      await same([black(1), hi({ hidden: true })]);
      await same([hi(), black(1)]);
      await same([black(1), hi({ text: '  ' })]);
    },
    TIMEOUT,
  );

  it(
    'letters clear less of a picture than box, and the text is planned the same',
    async () => {
      const none = await planObjects(doc([black(1)]), fopts);
      const box = await planObjects(doc([black(1), hi()]), fopts);
      const letters = await planObjects(doc([black(1), hi({ clearUnder: 'letters' })]), fopts);
      const a = (p: { elements: EngineElement[] }[]) => area(p[0]!.elements);
      expect(a(box)).toBeLessThan(a(none));
      expect(a(letters)).toBeLessThan(a(none));
      expect(a(letters)).toBeGreaterThan(a(box));
      const alone = await planObjects(doc([hi()]), fopts);
      expect(box[1]!.elements).toEqual(alone[0]!.elements);
    },
    TIMEOUT,
  );

  it(
    'a traced shape is dropped under a box when small (4 mm), kept when big (60 mm); letters cut it',
    async () => {
      expect(await stitchesOf([traced(1, 4), hi()], 1)).toBe(0);
      expect(await stitchesOf([traced(1, 60), hi()], 1)).toBeGreaterThan(0);
      const none = await planObjects(doc([traced(1, 60)]), fopts);
      const cut = await planObjects(doc([traced(1, 60), hi({ clearUnder: 'letters' })]), fopts);
      expect(area(cut[0]!.elements)).toBeLessThan(area(none[0]!.elements));
    },
    TIMEOUT,
  );

  it(
    'a big traced shape under a box is not dropped, but has the padded box cut out of it',
    async () => {
      const none = await planObjects(doc([traced(1, 60)]), fopts);
      const box = await planObjects(doc([traced(1, 60), hi()]), fopts);
      expect(box[0]!.elements.length).toBeGreaterThan(0);
      expect(area(box[0]!.elements)).toBeLessThan(area(none[0]!.elements));
    },
    TIMEOUT,
  );

  it(
    'words whose region misses the picture leave it unknocked, so its plain trace is reused (M3)',
    async () => {
      traceCacheClear();
      const base = await planObjects(doc([black(1)]), fopts);
      const s0 = traceCacheStats();
      const far = await planObjects(doc([black(1), hi({ x: 200 }), hi({ id: 3, y: 200 })]), fopts);
      const s1 = traceCacheStats();
      expect(far[0]!.elements).toEqual(base[0]!.elements);
      expect(s1.misses).toBe(s0.misses);
      expect(s1.hits).toBeGreaterThan(s0.hits);
      // one that touches still knocks (and so traces its own labels)
      const near = await planObjects(doc([black(1), hi({ x: 200 }), hi({ id: 3 })]), fopts);
      expect(traceCacheStats().misses).toBeGreaterThan(s1.misses);
      expect(area(near[0]!.elements)).toBeLessThan(area(base[0]!.elements));
    },
    TIMEOUT,
  );

  it(
    'words that miss a traced shape leave it as without them, and it is cached (#89)',
    async () => {
      const none = await planObjects(doc([traced(1, 60)]), fopts);
      const cache = new PlanCache();
      const far = await planObjects(doc([traced(1, 60), hi({ x: 200 })]), { ...fopts, cache });
      expect(far[0]!.elements).toEqual(none[0]!.elements);
      expect(cache.size).toBe(2); // the shape and the words
      // words that touch it still cut it, and it is not cached
      const near = new PlanCache();
      const cut = await planObjects(doc([traced(1, 60), hi()]), { ...fopts, cache: near });
      expect(area(cut[0]!.elements)).toBeLessThan(area(none[0]!.elements));
      expect(near.size).toBe(1);
    },
    TIMEOUT,
  );

  it(
    'a knocking text that cannot be planned clears nothing and warns, and the picture still plans (#90)',
    async () => {
      const base = await planObjects(doc([black(1)]), fopts);
      // a font whose letters throw an InvalidPlanError as soon as they are used
      const broken = new Proxy(
        {},
        {
          get: (_t, k) => {
            if (k === 'then') return undefined; // awaitable as a plain value
            throw new InvalidPlanError('legacy text: the text is too large (non-finite bounds)');
          },
        },
      );
      const fonts: FontProvider = { ...diskFonts, legacy: async () => broken as never };
      const r = await planObjects(doc([black(1), hi(), black(3, { x: 1 })]), { fonts });
      expect(r.map((p) => p.objectId)).toEqual([1, 2, 3]);
      expect(r[0]!.elements).toEqual(base[0]!.elements);
      expect(r[1]!.elements).toEqual([]);
      expect(r[1]!.warnings).toEqual([
        { code: 'object-not-planned', objectId: 2, reason: 'too-complex' },
      ]);
      expect(r[2]!.elements.length).toBeGreaterThan(0);
    },
    TIMEOUT,
  );

  it(
    'a knocking text whose font did not load clears nothing (#90: the board still draws its box)',
    async () => {
      const base = await planObjects(doc([black(1)]), fopts);
      const fonts: FontProvider = { ...diskFonts, legacy: () => Promise.reject(new Error('x')) };
      const r = await planObjects(doc([black(1), hi()]), { fonts });
      expect(r[0]!.elements).toEqual(base[0]!.elements);
      expect(r[1]!.warnings).toContainEqual({
        code: 'font-unavailable',
        objectId: 2,
        font: 'fredoka',
      });
    },
    TIMEOUT,
  );

  it(
    'a text that clears two pictures is planned once and its plan reused for its own turn (#90)',
    async () => {
      let loads = 0;
      const counting: FontProvider = {
        ...diskFonts,
        legacy: (id) => {
          loads++;
          return diskFonts.legacy(id);
        },
      };
      const alone = await planObjects(doc([hi()]), { fonts: counting });
      const once = loads;
      expect(once).toBeGreaterThan(0);
      loads = 0;
      const r = await planObjects(doc([black(1), black(3, { x: 2 }), hi()]), { fonts: counting });
      expect(loads).toBe(once);
      expect(r[2]!.elements).toEqual(alone[0]!.elements);
      const none = await planObjects(doc([black(1)]), fopts);
      for (const i of [0, 1]) expect(area(r[i]!.elements)).toBeLessThan(area(none[0]!.elements));
    },
    TIMEOUT,
  );

  it(
    "a turned or flipped text's box turns with it, and clears the same area of the picture (#90)",
    async () => {
      const geom = await loadGeometry();
      const region = async (t: TextObject) => {
        const p = await planObjects(doc([t]), fopts);
        return knockRegion(t, p[0]!, geom)!;
      };
      const flat = await region(hi());
      const turned = await region(hi({ rot: 90 }));
      const flipped = await region(hi({ flip: true }));
      // the same box, its corners turned a quarter about the text's place
      const turn = (p: { x: number; y: number }) => ({ x: -p.y, y: p.x });
      const key = (ps: { x: number; y: number }[]) =>
        ps.map((p) => `${p.x.toFixed(6)},${p.y.toFixed(6)}`).sort();
      expect(key(turned.region[0]!)).toEqual(key(flat.region[0]!.map(turn)));
      expect(turned.boxAreaMM2).toBeCloseTo(flat.boxAreaMM2, 6);
      // mirrored: x flips sign
      expect(key(flipped.region[0]!)).toEqual(
        key(flat.region[0]!.map((p) => ({ x: -p.x, y: p.y }))),
      );
      // and what they clear of a big picture is the same area
      const big = (over: Partial<BitmapObject> = {}) =>
        black(1, { w: 100, h: 100, labels: [0, 10000], mmW: 100, ...over });
      const none = area((await planObjects(doc([big()]), fopts))[0]!.elements);
      const cleared = async (t: TextObject, over: Partial<BitmapObject> = {}) =>
        none - area((await planObjects(doc([big(over), t]), fopts))[0]!.elements);
      const a = await cleared(hi());
      expect(a).toBeGreaterThan(flat.boxAreaMM2 * 0.9);
      expect(await cleared(hi({ rot: 90 }))).toBeCloseTo(a, -1);
      // a turned and flipped picture under a turned text: the same area again
      expect(await cleared(hi({ rot: 90 }), { rot: 30, flip: true })).toBeCloseTo(a, -1);
    },
    TIMEOUT,
  );

  it(
    'a shape that is not traced is unchanged, and planning stays in layer order',
    async () => {
      const none = await planObjects(doc([square(1, 0, RED)]), fopts);
      const under = await planObjects(doc([square(1, 0, RED), hi()]), fopts);
      expect(under[0]!.elements).toEqual(none[0]!.elements);
      expect(under.map((p) => p.objectId)).toEqual([1, 2]);
    },
    TIMEOUT,
  );
});
