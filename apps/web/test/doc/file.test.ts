import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DesignFileError, parseDesign, serializeDesign } from '../../src/doc/file';
import {
  emptyDoc,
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

describe('design file', () => {
  it('round-trips a design', () => {
    expect(parseDesign(serializeDesign(doc()))).toEqual(doc());
  });

  it('matches the legacy shape', () => {
    const o = JSON.parse(serializeDesign(doc())) as Record<string, unknown>;
    expect(Object.keys(o).sort()).toEqual(['app', 'fabric', 'hoop', 'name', 'objects', 'v']);
    expect(o.app).toBe('embroidery-maker');
    expect(o.v).toBe(1);
  });

  it('strips underscore keys', () => {
    const d = doc();
    d.objects = [{ ...text, _fit: 30 }];
    const out = JSON.parse(serializeDesign(d)) as { objects: Record<string, unknown>[] };
    expect(out.objects[0]).not.toHaveProperty('_fit');
    expect(out.objects[0]).toHaveProperty('text', 'Hello');
  });

  it('keeps objects it cannot draw', () => {
    const input = JSON.parse(fixture) as { objects: unknown[] };
    const out = JSON.parse(serializeDesign(parseDesign(fixture))) as { objects: unknown[] };
    expect(out.objects[1]).toEqual(input.objects[1]);
    expect(out.objects[2]).toEqual(input.objects[2]);
    expect((input.objects[1] as { labels: unknown }).labels).toEqual([0, 5, 1, 3, 0, 4]);
  });

  it('fills defaults', () => {
    expect(parseDesign('{"app":"embroidery-maker","v":1}')).toEqual(emptyDoc());
    const odd = parseDesign('{"app":"embroidery-maker","v":1,"fabric":"silk","hoop":"huge"}');
    expect(odd.fabric).toBe('woven');
    expect(odd.hoop).toBe('medium');
  });

  it('repairs ids', () => {
    const o = (id?: number) => ({ ...text, id });
    const raw = JSON.stringify({
      app: 'embroidery-maker',
      v: 1,
      objects: [o(3), o(3), o(undefined)],
    });
    const ids = parseDesign(raw).objects.map((x) => x.id);
    expect(ids[0]).toBe(3);
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(Number.isInteger(id) && id > 0).toBe(true);
  });

  it('rejects foreign files', () => {
    for (const bad of ['not json', '{}', '{"app":"other"}']) {
      expect(() => parseDesign(bad)).toThrow(DesignFileError);
    }
  });

  it('rejects non-finite geometry', () => {
    const wrap = (obj: unknown) =>
      JSON.stringify({ app: 'embroidery-maker', v: 1, objects: [obj] });
    expect(() => parseDesign(wrap({ ...text, x: 'abc' }))).toThrow(DesignFileError);
    // Infinity is not representable in JSON; 1e999 parses to Infinity.
    const inf = wrap({ ...text, size: 0 }).replace('"size":0', '"size":1e999');
    expect(() => parseDesign(inf)).toThrow(DesignFileError);
    expect(() => parseDesign(wrap({ ...shape, w: null }))).toThrow(DesignFileError);
    expect(() => parseDesign(wrap({ type: 'bitmap', id: 1, x: 'a', y: 0 }))).toThrow(
      DesignFileError,
    );
  });
});

describe('design file without a version', () => {
  it('opens a file with no v, or another v, like legacy', () => {
    const noV = parseDesign('{"app":"embroidery-maker","name":"Old"}');
    expect(noV.name).toBe('Old');
    expect(parseDesign('{"app":"embroidery-maker","v":2,"name":"New"}').name).toBe('New');
  });

  it('still writes v:1 on save', () => {
    const out = JSON.parse(serializeDesign(parseDesign('{"app":"embroidery-maker"}'))) as {
      v: number;
    };
    expect(out.v).toBe(1);
  });
});

describe('a file missing the fields drawing reads', () => {
  const parse = (o: unknown) =>
    parseDesign(JSON.stringify({ app: 'embroidery-maker', objects: [o] })).objects[0] as Record<
      string,
      unknown
    >;

  it('gives text and shapes legacy colour defaults and text an empty string', () => {
    const t = parse({ type: 'text', x: 0, y: 0, size: 20 });
    expect(t).toMatchObject({ color: [200, 30, 40], outlineColor: [20, 20, 20], text: '' });
    const s = parse({
      type: 'shape',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      color: 'red',
      outlineColor: [1, 2],
    });
    expect(s).toMatchObject({ color: [200, 30, 40], outlineColor: [20, 20, 20] });
  });

  it('keeps the values a file does have', () => {
    const t = parse({ type: 'text', x: 0, y: 0, size: 20, text: 'Hi', color: [1, 2, 3] });
    expect(t).toMatchObject({ text: 'Hi', color: [1, 2, 3] });
  });

  it('leaves objects it cannot draw untouched', () => {
    const o = { type: 'stitches', x: 0, y: 0, colors: [] };
    expect(parse(o)).toEqual({ ...o, id: 1 });
  });
});
