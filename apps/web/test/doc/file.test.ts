import { DESIGN_VERSION, InvalidDesignError } from '@em/engine';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DesignFileError,
  fromDesignDoc,
  parseDesign,
  serializeDesign,
  toDesignDoc,
} from '../../src/doc/file';
import { finishPen, newShape, newText } from '../../src/canvas/objects';
import { SHAPE_KINDS } from '../../src/canvas/shapes';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import { stitchesFromPlan } from '../../src/doc/stitchFile';
import {
  emptyDoc,
  hoopById,
  type DesignObject,
  type LocalDesignDoc,
  type ShapeObject,
  type TextObject,
} from '../../src/doc/model';

const text: TextObject = {
  id: 1,
  type: 'text',
  x: 1,
  y: 2,
  rot: 0,
  flip: false,
  text: 'Hello',
  font: 'fredoka',
  size: 20,
  color: [200, 30, 40],
  arch: 0,
  filled: true,
  outline: false,
  outlineColor: [20, 20, 20],
  outlineW: 1.5,
  shadow: false,
  shadowColor: [20, 20, 20],
};
const shape: ShapeObject = {
  id: 2,
  type: 'shape',
  x: -3,
  y: 4,
  rot: 15,
  flip: false,
  kind: 'heart',
  w: 40,
  h: 36,
  color: [245, 130, 30],
  filled: true,
  outline: false,
  outlineColor: [20, 20, 20],
  outlineW: 2,
};
const doc = (): LocalDesignDoc => ({
  ...emptyDoc(),
  name: 'Test',
  hoop: 'oval',
  fabric: 'knit',
  objects: [structuredClone(text), structuredClone(shape)],
});
const fixture = readFileSync(join(process.cwd(), 'test/fixtures/legacy-design.json'), 'utf8');
const legacy = () =>
  JSON.parse(fixture) as { objects: Record<string, unknown>[] } & Record<string, unknown>;
const legacyText = () => fixture;
const ofType = (type: string) => legacy().objects.find((o) => o.type === type)!;
const withFont = (font: string) => {
  const d = legacy();
  d.objects = [{ ...(d.objects.find((o) => o.type === 'text') as object), font }];
  return JSON.stringify(d);
};

describe('design file (v4)', () => {
  it('writes v 4 with the legacy top-level keys', () => {
    const o = JSON.parse(serializeDesign(doc())) as Record<string, unknown>;
    expect(Object.keys(o).sort()).toEqual(['app', 'fabric', 'hoop', 'name', 'objects', 'v']);
    expect(o.app).toBe('embroidery-maker');
    expect(o.v).toBe(DESIGN_VERSION);
    expect(o.v).toBe(4);
  });

  it('round-trips text, shape, bitmap and stitches', () => {
    const d: LocalDesignDoc = {
      ...doc(),
      objects: [
        structuredClone(text),
        structuredClone(shape),
        { ...ofType('bitmap'), id: 3 } as never,
        { ...ofType('stitches'), id: 4 } as never,
      ],
    };
    const first = parseDesign(serializeDesign(d));
    expect(first.notes).toEqual([]);
    expect(first.from).toBe(4);
    expect(first.doc).toEqual(d);
    const again = parseDesign(serializeDesign(first.doc));
    expect(again.doc).toEqual(first.doc);
    const types = first.doc.objects.map((o) => o.type);
    expect(types).toEqual(['text', 'shape', 'bitmap', 'stitches']);
  });

  it('opens what Save writes for every new object the app makes (#70)', () => {
    const m: TextMeasurer = { width: (t) => t.length * 10 };
    const hoop = hoopById('medium');
    const made: Omit<DesignObject, 'id'>[] = [
      newText(hoop, [200, 30, 40], m),
      ...SHAPE_KINDS.map((k) => newShape(k, hoop, [45, 140, 60])),
      finishPen(
        [
          [0, 0],
          [10, 2],
          [4, 9],
        ],
        true,
        [40, 90, 200],
      )!,
      stitchesFromPlan(
        {
          records: [
            { cmd: 'stitch', x: 0, y: 0 },
            { cmd: 'color', x: 0, y: 0 },
            { cmd: 'stitch', x: 30, y: 40 },
          ],
          threads: [],
        },
        'rose',
        false,
      )!,
    ];
    for (const [i, o] of made.entries()) {
      const d: LocalDesignDoc = { ...doc(), objects: [{ ...o, id: i + 1 } as DesignObject] };
      const { doc: back, notes } = parseDesign(serializeDesign(d));
      expect(notes, o.type).toEqual([]);
      expect(back, `${o.type} ${'kind' in o ? o.kind : ''}`).toEqual(fromDesignDoc(toDesignDoc(d)));
    }
  });

  it('strips underscore keys', () => {
    const d = doc();
    d.objects = [{ ...text, _fit: 30 }];
    const out = JSON.parse(serializeDesign(d)) as { objects: Record<string, unknown>[] };
    expect(out.objects[0]).not.toHaveProperty('_fit');
    expect(out.objects[0]).toHaveProperty('text', 'Hello');
  });

  it('toDesignDoc and fromDesignDoc convert both ways', () => {
    const d = { ...doc(), objects: [{ ...text, _fit: 30 }] };
    const dd = toDesignDoc(d);
    expect(dd).toMatchObject({ app: 'embroidery-maker', v: DESIGN_VERSION, name: 'Test' });
    expect(dd.objects[0]).not.toHaveProperty('_fit');
    expect(fromDesignDoc(dd)).toEqual({ ...d, objects: [text] });
  });

  it('opens the legacy v1 fixture with its bitmap and stitches intact', () => {
    const { doc: opened, from } = parseDesign(legacyText());
    expect(from).toBe(1);
    const b = opened.objects.find((o) => o.type === 'bitmap');
    const s = opened.objects.find((o) => o.type === 'stitches');
    expect(b).toMatchObject({
      w: ofType('bitmap').w,
      h: ofType('bitmap').h,
      palette: ofType('bitmap').palette,
      labels: ofType('bitmap').labels,
    });
    expect(s).toMatchObject({
      data: ofType('stitches').data,
      colors: ofType('stitches').colors,
      baseW: ofType('stitches').baseW,
      baseH: ofType('stitches').baseH,
    });
    expect(JSON.parse(serializeDesign(opened)).v).toBe(4);
  });

  it('a well-formed legacy file round-trips whole once opened: saved and opened again, nothing changes (#98)', () => {
    const first = parseDesign(legacyText());
    expect(first.doc.objects).toHaveLength(legacy().objects.length);
    const again = parseDesign(serializeDesign(first.doc));
    expect(again.from).toBe(4);
    expect(again.notes).toEqual([]);
    expect(again.doc).toEqual(first.doc);
  });

  it('round-trips a pen shape with holes (rings) and a band (inner) (#28)', () => {
    const rings: [number, number][][] = [
      [
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.5, 0.5],
        [-0.5, 0.5],
      ],
      [
        [-0.2, -0.2],
        [0.2, -0.2],
        [0, 0.2],
      ],
    ];
    const d: LocalDesignDoc = {
      ...doc(),
      objects: [
        { ...shape, id: 5, kind: 'custom', pts: rings[0], rings, smooth: false },
        { ...shape, id: 6, kind: 'band', inner: 0.6 },
      ],
    };
    const opened = parseDesign(serializeDesign(d)).doc;
    expect(opened.objects[0]).toMatchObject({ kind: 'custom', rings, smooth: false });
    expect(opened.objects[1]).toMatchObject({ kind: 'band', inner: 0.6 });
    expect(parseDesign(serializeDesign(opened)).doc).toEqual(opened);
  });

  it('replaces an unknown font with fredoka and says so once', () => {
    const { doc: opened, notes } = parseDesign(withFont('comic-zz'));
    expect((opened.objects[0] as { font: string }).font).toBe('fredoka');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ code: 'font-replaced', from: 'comic-zz', to: 'fredoka' });
  });

  it('opens a v2 file', () => {
    const d = { ...legacy(), v: 2, name: 'Two' };
    const r = parseDesign(JSON.stringify(d));
    expect(r.from).toBe(2);
    expect(r.doc.name).toBe('Two');
  });

  it('fills defaults', () => {
    expect(parseDesign('{"app":"embroidery-maker","v":1}').doc.objects).toEqual([]);
    const odd = parseDesign('{"app":"embroidery-maker","v":1,"fabric":"silk","hoop":"huge"}').doc;
    expect(odd.fabric).toBe('woven');
    expect(odd.hoop).toBe('medium');
  });

  it('refuses what the engine refuses, with the engine error as the cause', () => {
    const inf = JSON.stringify({
      app: 'embroidery-maker',
      v: 1,
      objects: [{ ...text, size: 0 }],
    }).replace('"size":0', '"size":1e999');
    const bad = [
      '{"app":"embroidery-maker","v":5}',
      'not json',
      '{}',
      '{"app":"other"}',
      JSON.stringify({ app: 'embroidery-maker', v: 1, objects: [{ ...text, x: 'abc' }] }),
      inf,
      // a position past what a number can hold reads as Infinity
      JSON.stringify({ app: 'embroidery-maker', v: 4, objects: [{ ...text, x: 0 }] }).replace(
        '"x":0',
        '"x":1e999',
      ),
    ];
    for (const b of bad) {
      let err: unknown;
      try {
        parseDesign(b);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(DesignFileError);
      expect((err as Error).cause).toBeInstanceOf(InvalidDesignError);
    }
  });
});
