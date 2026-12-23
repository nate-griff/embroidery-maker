import { describe, expect, it } from 'vitest';
import { InvalidDesignError } from '../../src/errors';
import { importLegacyV1 } from '../../src/design/legacy';
import { readDesignFile, writeDesignFile } from '../../src/design/file';
import { decodeLabels } from '../../src/design/rle';
import { DESIGN_VERSION, type DesignObject, type StitchesObject } from '../../src/design/types';
import { BITMAP_PIXELS, legacyDesign, legacyStitchesObject } from './legacyFixture';

const byId = (objects: DesignObject[], id: number) => objects.find((o) => o.id === id)!;

describe('legacy v1 import', () => {
  it('imports every object of the legacy sample design', () => {
    const { doc, notes } = importLegacyV1(legacyDesign());
    expect(doc).toMatchObject({
      app: 'embroidery-maker',
      v: DESIGN_VERSION,
      name: 'Legacy sample',
      hoop: 'oval',
      fabric: 'towel',
    });
    expect(doc.objects.map((o) => o.type)).toEqual([
      'text',
      'shape',
      'shape',
      'shape',
      'shape',
      'bitmap',
      'stitches',
    ]);
    expect(notes).toEqual([]);
    expect(byId(doc.objects, 1)).toMatchObject({
      text: 'Ava',
      font: 'fredoka',
      stitch: 'satin',
      density: 'dense',
      clearUnder: 'box',
    });
    expect(byId(doc.objects, 4)).toMatchObject({ traced: true });
    expect((byId(doc.objects, 4) as { rings: unknown[] }).rings).toHaveLength(2);
  });

  it('keeps the RLE bitmap and decodes to the same pixels', () => {
    const { doc } = importLegacyV1(legacyDesign());
    const bmp = byId(doc.objects, 6);
    if (bmp.type !== 'bitmap') throw new Error('not a bitmap');
    expect([...decodeLabels(bmp.labels, bmp.w * bmp.h)]).toEqual(BITMAP_PIXELS);
  });

  it('keeps the legacy sample plan byte for byte as a stitches object', () => {
    const { doc } = importLegacyV1(legacyDesign());
    const st = byId(doc.objects, 7) as StitchesObject;
    const src = legacyStitchesObject();
    // Byte for byte as written to the file (legacy rounding leaves -0, which JSON writes as 0).
    expect(JSON.stringify(st.data)).toBe(JSON.stringify(src.data));
    expect(st.colors).toEqual(src.colors);
    expect(st.data.length % 3).toBe(0);
    expect(st.data.filter((_, i) => i % 3 === 2 && st.data[i] === 3)).toHaveLength(2);
  });

  it('round-trips: import, write, read gives the same document', () => {
    const { doc } = importLegacyV1(legacyDesign());
    const again = readDesignFile(writeDesignFile(doc));
    expect(again.notes).toEqual([]);
    expect(again.doc).toEqual(doc);
    expect(writeDesignFile(again.doc)).toBe(writeDesignFile(doc));
  });

  it('accepts the JSON text as well as the parsed file', () => {
    expect(importLegacyV1(JSON.stringify(legacyDesign())).doc).toEqual(
      importLegacyV1(legacyDesign()).doc,
    );
  });

  it('drops runtime keys and keeps unknown legacy fields', () => {
    const d = legacyDesign();
    const objs = d.objects as Record<string, unknown>[];
    objs[1]!.clearUnderFuture = 'x';
    const { doc } = importLegacyV1(d);
    expect(byId(doc.objects, 5)).not.toHaveProperty('_tag');
    expect(byId(doc.objects, 2)).toHaveProperty('clearUnderFuture', 'x');
  });

  it('fills legacy defaults like loadData', () => {
    const { doc } = importLegacyV1({
      app: 'embroidery-maker',
      objects: [{ type: 'text', x: 0, y: 0, size: 20 }],
    });
    expect(doc).toMatchObject({ name: 'My design', hoop: 'medium', fabric: 'woven' });
    expect(doc.objects[0]).toMatchObject({
      id: 1,
      rot: 0,
      text: '',
      font: 'fredoka',
      color: [200, 30, 40],
      arch: 0,
      filled: true,
      outline: false,
      outlineColor: [20, 20, 20],
      outlineW: 1.5,
      shadow: false,
      shadowColor: [20, 20, 20],
    });
    const odd = importLegacyV1({ app: 'embroidery-maker', hoop: 'huge', fabric: 'silk' }).doc;
    expect(odd).toMatchObject({ hoop: 'medium', fabric: 'woven', objects: [] });
  });

  it('repairs duplicate and missing ids', () => {
    const t = (id?: number) => ({ type: 'text', id, x: 0, y: 0, size: 10 });
    const { doc, notes } = importLegacyV1({
      app: 'embroidery-maker',
      objects: [t(3), t(3), t(undefined), t(-1)],
    });
    const ids = doc.objects.map((o) => o.id);
    expect(ids[0]).toBe(3);
    expect(new Set(ids).size).toBe(4);
    for (const id of ids) expect(Number.isInteger(id) && id > 0).toBe(true);
    expect(notes.filter((n) => n.code === 'id-replaced')).toHaveLength(3);
  });

  it('repairs bitmap runs that do not add up, and says so', () => {
    const d = legacyDesign();
    const bmp = (d.objects as Record<string, unknown>[])[5]!;
    bmp.labels = [0, 5];
    const { doc, notes } = importLegacyV1(d);
    const out = byId(doc.objects, 6);
    if (out.type !== 'bitmap') throw new Error('not a bitmap');
    expect(out.labels).toEqual([0, 5, -1, 19]);
    expect(notes).toEqual([{ code: 'bitmap-repaired', index: 5, id: 6 }]);
  });

  it('marks a Drawing from before the marker by its old name, and keeps a marker given (#110)', () => {
    const bmp = (o: Record<string, unknown>) => ({
      type: 'bitmap',
      x: 0,
      y: 0,
      w: 2,
      h: 2,
      mmW: 9,
      palette: [],
      labels: [-1, 4],
      ...o,
    });
    const { doc } = readDesignFile(
      JSON.stringify({
        app: 'embroidery-maker',
        v: 4,
        objects: [
          bmp({ id: 1, name: 'Drawing' }),
          bmp({ id: 2, name: 'Picture' }),
          bmp({ id: 3, name: 'Drawing', drawing: false }),
          bmp({ id: 4, name: 'Zeichnung', drawing: true }),
          bmp({ id: 5, name: 'Picture', drawing: 'yes' }),
        ],
      }),
    );
    expect(doc.objects.map((o) => (o as { drawing?: boolean }).drawing)).toEqual([
      true,
      undefined,
      false,
      true,
      undefined,
    ]);
    expect(readDesignFile(writeDesignFile(doc)).doc).toEqual(doc);
  });

  it('drops objects of unknown type and names them', () => {
    const { doc, notes } = importLegacyV1({
      app: 'embroidery-maker',
      objects: [
        { type: 'sticker', id: 4, x: 0, y: 0 },
        { type: 'text', x: 0, y: 0, size: 9 },
      ],
    });
    expect(doc.objects.map((o) => o.type)).toEqual(['text']);
    expect(notes).toEqual([
      { code: 'unknown-object', index: 0, id: 4, detail: 'sticker' },
      { code: 'id-replaced', index: 1, id: 1 },
    ]);
  });

  it('rounds and clamps colours', () => {
    const { doc } = importLegacyV1({
      app: 'embroidery-maker',
      objects: [{ type: 'text', x: 0, y: 0, size: 9, color: [300, -4, 12.6] }],
    });
    expect(doc.objects[0]).toMatchObject({ color: [255, 0, 13] });
  });

  it('rejects what cannot be drawn or stitched', () => {
    const bad = (o: unknown) => () => importLegacyV1({ app: 'embroidery-maker', objects: [o] });
    for (const o of [
      'not an object',
      { type: 'text', x: 'a', y: 0, size: 9 },
      { type: 'text', x: 0, y: 0 },
      { type: 'text', x: 0, y: 0, size: 0 },
      { type: 'text', x: 0, y: 0, size: 9, rot: 'x' },
      { type: 'shape', x: 0, y: 0, w: null, h: 4, kind: 'heart' },
      { type: 'shape', x: 0, y: 0, w: 4, h: 4 },
      { type: 'bitmap', x: 0, y: 0, w: 2, h: 2, mmW: 9, palette: [], labels: [0] },
      { type: 'bitmap', x: 0, y: 0, w: 2.5, h: 2, mmW: 9, palette: [], labels: [0, 5] },
      { type: 'bitmap', x: 0, y: 0, w: 2, h: 2, palette: [], labels: [0, 4] },
      { type: 'stitches', x: 0, y: 0, data: [0, 0], colors: [], baseW: 1, baseH: 1 },
      { type: 'stitches', x: 0, y: 0, data: [0, 0, 7], colors: [], baseW: 1, baseH: 1 },
      { type: 'stitches', x: 0, y: 0, data: [0, 0, 0], colors: [[1, 2]], baseW: 1, baseH: 1 },
    ])
      expect(bad(o), JSON.stringify(o)).toThrow(InvalidDesignError);
  });

  it('rejects oversized pictures and labels outside the palette', () => {
    const bmp = (o: Record<string, unknown>) => () =>
      importLegacyV1({
        app: 'embroidery-maker',
        objects: [{ type: 'bitmap', x: 0, y: 0, mmW: 9, palette: [[1, 2, 3]], ...o }],
      });
    expect(bmp({ w: 100000, h: 100000, labels: [0, 1e10] })).toThrow(InvalidDesignError);
    expect(bmp({ w: 100000, h: 100000, labels: [0, 5] })).toThrow(InvalidDesignError);
    expect(bmp({ w: 2, h: 1, labels: [5, 2] })).toThrow(InvalidDesignError);
    expect(bmp({ w: 2, h: 1, labels: [0, 1, -1, 1] })).not.toThrow();
  });

  it('rejects a custom shape with no usable points, and notes dropped geometry', () => {
    const custom = (o: Record<string, unknown>) =>
      importLegacyV1({
        app: 'embroidery-maker',
        objects: [{ type: 'shape', kind: 'custom', x: 0, y: 0, w: 5, h: 5, ...o }],
      });
    expect(() => custom({})).toThrow(InvalidDesignError);
    expect(() =>
      custom({
        pts: [
          [0, 0],
          [1, 1],
        ],
      }),
    ).toThrow(InvalidDesignError);
    expect(() => custom({ pts: 'x' })).toThrow(InvalidDesignError);
    const ok = custom({
      pts: 'x',
      rings: [
        [
          [0, 0],
          [0.5, 0],
          [0, 0.5],
        ],
      ],
    });
    expect(ok.doc.objects[0]).not.toHaveProperty('pts');
    expect(ok.notes).toContainEqual({ code: 'field-dropped', index: 0, id: 1, detail: 'pts' });
  });

  it('pads missing thread colours of a stitches object', () => {
    const { doc } = importLegacyV1({
      app: 'embroidery-maker',
      objects: [
        {
          type: 'stitches',
          x: 0,
          y: 0,
          data: [0, 0, 0, 0, 0, 3, 1, 1, 0],
          colors: [],
          baseW: 1,
          baseH: 1,
        },
      ],
    });
    expect((doc.objects[0] as StitchesObject).colors).toEqual([
      [128, 128, 128],
      [128, 128, 128],
    ]);
  });

  it('never repeats an id, even after a huge one', () => {
    const t = (id: number) => ({ type: 'text', id, x: 0, y: 0, size: 9 });
    const { doc } = importLegacyV1({
      app: 'embroidery-maker',
      objects: [t(Number.MAX_VALUE), t(2 ** 60), t(5)],
    });
    const ids = doc.objects.map((o) => o.id);
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(Number.isSafeInteger(id)).toBe(true);
  });

  it('replaces negative widths and drops a negative radius', () => {
    const { doc } = importLegacyV1({
      app: 'embroidery-maker',
      objects: [{ type: 'text', x: 0, y: 0, size: 9, outlineW: -2, radius: -5, spacing: -1 }],
    });
    expect(doc.objects[0]).toMatchObject({ outlineW: 1.5, spacing: -1 });
    expect(doc.objects[0]).not.toHaveProperty('radius');
  });

  it('copies geometry and removes -0 from it, so the document round-trips', () => {
    const pts = [
      [-0, 0.5],
      [0.5, -0],
      [0, -0.5],
    ];
    const file = {
      app: 'embroidery-maker',
      objects: [{ type: 'shape', kind: 'custom', x: 0, y: 0, w: 5, h: 5, pts, arch: -0 }],
    };
    const { doc } = importLegacyV1(file);
    const out = doc.objects[0] as unknown as { pts: number[][]; arch: number };
    expect(Object.is(out.pts[0]![0], 0)).toBe(true);
    expect(Object.is(out.arch, 0)).toBe(true);
    expect(out.pts).not.toBe(pts);
    expect(readDesignFile(writeDesignFile(doc)).doc).toEqual(doc);
  });

  it('rejects files that are not designs', () => {
    for (const f of ['not json', '[]', '{}', '{"app":"other"}', null, 7])
      expect(() => importLegacyV1(f)).toThrow(InvalidDesignError);
  });
});
