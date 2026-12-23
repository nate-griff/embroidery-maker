import { decodeLabels } from '@em/engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decoded, paintPreview } from '../../src/canvas/bitmap';
import { Gestures, type PtrEvent } from '../../src/canvas/gestures';
import { DRAW_PX_PER_MM } from '../../src/canvas/paint';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import { layoutView, toScreen, type View } from '../../src/canvas/view';
import {
  hoopById,
  type BitmapObject,
  type RGB,
  type ShapeObject,
  type TextObject,
} from '../../src/doc/model';
import { resetEditor, useEditor } from '../../src/state/store';
import { strings } from '../../src/strings';
import { getSource, setSource, clearSources } from '../../src/state/pictureSources';
import { bitmapObj } from './bitmapObj';

const measure: TextMeasurer = { width: (t) => t.length * 50 };
const st = () => useEditor.getState();
const hoop = () => hoopById(st().doc.hoop);

let view: View;
let g: Gestures;
const ev = (id: number, [sx, sy]: [number, number]): PtrEvent => ({
  id,
  sx,
  sy,
  shift: false,
  mod: false,
  pointerType: 'mouse',
});
const at = (x: number, y: number): [number, number] => toScreen(view, x, y);

/** One pointer stroke through the points (mm): down, moves, up. */
function stroke(...pts: [number, number][]) {
  const [first, ...rest] = pts;
  g.down(ev(1, at(...first!)));
  for (const p of rest) g.move(ev(1, at(...p)));
  g.up(ev(1, at(...(pts[pts.length - 1] ?? first!))));
}
const tap = (x: number, y: number) => stroke([x, y]);

function undoCount(): number {
  let n = 0;
  while (st().canUndo) {
    st().undo();
    n++;
  }
  return n;
}

const bitmaps = () => st().doc.objects.filter((o): o is BitmapObject => o.type === 'bitmap');
const pixels = (o: BitmapObject) => Array.from(decodeLabels(o.labels, o.w * o.h));
const painted = (o: BitmapObject) => pixels(o).filter((l) => l >= 0).length;
/** Hide or lock an object (one undo step). */
const flag = (id: number, k: 'hidden' | 'locked') =>
  st().change(null, (d) => {
    const o = d.objects.find((q) => q.id === id) as Record<string, unknown> | undefined;
    if (o) o[k] = true;
  });

/** Add a picture without leaving the Select tool's selection behind. */
const addBitmap = (o: BitmapObject): number => {
  const { id: _id, ...rest } = o;
  void _id;
  const id = st().addObject(rest);
  st().clearSel();
  return id;
};

const shape = (over: Partial<ShapeObject> = {}): Omit<ShapeObject, 'id'> => ({
  type: 'shape',
  x: 0,
  y: 0,
  rot: 0,
  kind: 'square',
  w: 20,
  h: 20,
  color: [1, 2, 3],
  filled: true,
  outline: false,
  outlineColor: [0, 0, 0],
  outlineW: 1.5,
  ...over,
});
const text = (): Omit<TextObject, 'id'> => ({
  type: 'text',
  x: 0,
  y: 0,
  rot: 0,
  text: 'Hi',
  font: 'fredoka',
  size: 380,
  color: [1, 2, 3],
  arch: 0,
  filled: true,
  outline: false,
  outlineColor: [0, 0, 0],
  outlineW: 1.5,
  shadow: false,
  shadowColor: [0, 0, 0],
});

const BLUE: RGB = [10, 40, 220];
const GREEN: RGB = [20, 200, 60];

beforeEach(() => {
  localStorage.clear();
  resetEditor();
  view = layoutView(
    { w: 800, h: 600, s: 1, ox: 0, oy: 0, zoom: 1, panX: 0, panY: 0, coarse: false },
    hoop(),
  );
  g = new Gestures({
    get: () => useEditor.getState(),
    actions: st(),
    view: () => view,
    setView: (v) => (view = v),
    measure,
  });
});

describe('brush', () => {
  it('the first stroke on an empty hoop creates a Drawing at 4 px/mm covering the hoop', () => {
    expect(DRAW_PX_PER_MM).toBe(4);
    st().setTool('brush');
    st().setColor(BLUE);
    stroke([0, 0], [10, 0]);
    const list = bitmaps();
    expect(list).toHaveLength(1);
    const d = list[0]!;
    expect(d.name).toBe('Drawing');
    expect(d.drawing).toBe(true); // the marker the bucket goes by, not the name (#110)
    expect(d.w).toBe(Math.round(hoop().w * 4));
    expect(d.h).toBe(Math.round(hoop().h * 4));
    expect(d.mmW).toBe(hoop().w);
    expect([d.x, d.y, d.rot]).toEqual([0, 0, 0]);
    expect(d.palette).toEqual([BLUE]);
    expect(Object.isFrozen(d.labels)).toBe(true);
    const px = pixels(d);
    expect(new Set(px)).toEqual(new Set([-1, 0]));
    // the pixel under the start of the stroke is painted
    expect(px[Math.floor(d.h / 2) * d.w + Math.floor(d.w / 2)]).toBe(0);
    expect(st().drawId).toBe(d.id);
    expect(st().tool).toBe('brush');
  });

  it('paints a round dab the size of the brush', () => {
    st().setTool('brush');
    st().setBrush(10); // 10 mm across = 40 px
    tap(0, 0);
    const d = bitmaps()[0]!;
    const n = painted(d);
    expect(n).toBeGreaterThan(Math.PI * 20 * 20 * 0.95);
    expect(n).toBeLessThan(Math.PI * 20 * 20 * 1.05);
  });

  it('a second stroke paints into the same Drawing; a new colour joins its palette', () => {
    st().setTool('brush');
    st().setColor(BLUE);
    stroke([-20, 0], [-10, 0]);
    st().setColor(GREEN);
    stroke([20, 0], [30, 0]);
    expect(bitmaps()).toHaveLength(1);
    expect(bitmaps()[0]!.palette).toEqual([BLUE, GREEN]);
    expect(new Set(pixels(bitmaps()[0]!))).toEqual(new Set([-1, 0, 1]));
  });

  it('a hidden or locked Drawing is left alone: the next stroke starts a new one (#88)', () => {
    st().setTool('brush');
    stroke([-20, 0], [-10, 0]);
    const first = bitmaps()[0]!;
    const before = first.labels;
    flag(first.id, 'locked');
    stroke([20, 0], [30, 0]);
    expect(bitmaps()).toHaveLength(2);
    expect(bitmaps().find((o) => o.id === first.id)!.labels).toBe(before);
  });

  it('painting over a wizard picture keeps its original for Change colors & shapes (#86)', () => {
    clearSources();
    const a = addBitmap(bitmapObj(20, 20, Array(400).fill(0), { mmW: 20 }));
    const old = bitmaps()[0]!.labels;
    const src = { ops: [] } as never;
    const newer = { ops: [{ rgb: [1, 2, 3] }] } as never;
    setSource(a, src, old);
    setSource(a, newer); // a newer original, as after an "Update picture" that was undone
    st().setTool('eraser');
    tap(0, 0);
    const now = bitmaps()[0]!.labels;
    expect(now).not.toBe(old);
    expect(getSource(a, now)).toBe(src);
    clearSources();
  });

  it('choosing Brush again, then stroking, makes a second Drawing', () => {
    st().setTool('brush');
    stroke([0, 0], [5, 0]);
    st().setTool('select');
    st().setTool('brush');
    expect(st().drawId).toBeNull();
    stroke([0, 20], [5, 20]);
    expect(bitmaps()).toHaveLength(2);
    expect(bitmaps()[0]!.id).not.toBe(bitmaps()[1]!.id);
  });

  it('one stroke is one undo step, and undo brings back the exact previous labels array', () => {
    st().setTool('brush');
    stroke([0, 0], [10, 0]);
    const first = bitmaps()[0]!.labels;
    const firstCopy = [...first];
    stroke([0, 10], [10, 10], [20, 10]);
    expect(bitmaps()[0]!.labels).not.toBe(first);
    expect(first).toEqual(firstCopy); // never edited in place
    st().undo();
    expect(bitmaps()[0]!.labels).toBe(first);
    expect(undoCount()).toBe(1); // only the first stroke is left
    expect(bitmaps()).toHaveLength(0);
  });

  it('never edits the stored labels in place, and does not touch a picture that is not the Drawing', () => {
    const id = addBitmap(bitmapObj(4, 4, Array(16).fill(0), { name: 'Photo' }));
    const stored = st().doc.objects.find((o) => o.id === id) as BitmapObject;
    const before = [...stored.labels];
    st().setTool('brush');
    stroke([0, 0], [3, 3]);
    expect(bitmaps()).toHaveLength(2);
    expect([...(bitmaps()[0]!.labels as number[])]).toEqual(before);
    expect(bitmaps()[1]!.name).toBe('Drawing');
  });

  it('a stroke that paints nothing leaves no step and no Drawing behind', () => {
    st().setTool('brush');
    tap(500, 500); // far outside the hoop
    expect(bitmaps()).toHaveLength(0);
    expect(st().canUndo).toBe(false);
  });

  it('the stroke is live: nothing is in the doc labels until the pointer lifts', () => {
    st().setTool('brush');
    g.down(ev(1, at(0, 0)));
    g.move(ev(1, at(10, 0)));
    expect(g.active).toBe(true);
    expect(st().busy || g.active).toBe(true);
    g.up(ev(1, at(10, 0)));
    expect(g.active).toBe(false);
    expect(painted(bitmaps()[0]!)).toBeGreaterThan(0);
  });

  it('a second finger drops the stroke without a trace', () => {
    st().setTool('brush');
    g.down(ev(1, at(0, 0)));
    g.move(ev(1, at(10, 0)));
    g.down(ev(2, at(30, 30)));
    g.up(ev(2, at(30, 30)));
    g.up(ev(1, at(10, 0)));
    expect(bitmaps()).toHaveLength(0);
    expect(st().canUndo).toBe(false);
  });
});

describe('live preview', () => {
  afterEach(() => vi.restoreAllMocks());

  it('the board draws a working picture while the stroke is on, and drops it on lift', () => {
    const puts: [number, number][] = [];
    const ctx = {
      drawImage: () => undefined,
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (_: unknown, x: number, y: number) => puts.push([x, y]),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      ctx as unknown as CanvasRenderingContext2D,
    );
    st().setTool('brush');
    g.down(ev(1, at(0, 0)));
    const id = st().drawId!;
    expect(paintPreview.has(id)).toBe(true);
    expect(puts.length).toBeGreaterThan(0);
    // the stored picture is still empty until the pointer lifts
    expect(painted(bitmaps()[0]!)).toBe(0);
    g.up(ev(1, at(0, 0)));
    expect(paintPreview.has(id)).toBe(false);
    expect(painted(bitmaps()[0]!)).toBeGreaterThan(0);
  });
});

describe('the live brush preview failing (#110)', () => {
  it('warns once, drops the preview and still commits the stroke', () => {
    // the picture is made (the first createImageData, for the label canvas), then drawing fails
    let made = 0;
    const ctx = {
      drawImage: () => undefined,
      createImageData: (w: number, h: number) => {
        if (made++) throw new Error('boom');
        return { data: new Uint8ClampedArray(w * h * 4) };
      },
      putImageData: () => undefined,
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      ctx as unknown as CanvasRenderingContext2D,
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    st().setTool('brush');
    g.down(ev(1, at(0, 0)));
    const id = st().drawId!;
    g.move(ev(1, at(2, 0)));
    g.move(ev(1, at(4, 0)));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(paintPreview.has(id)).toBe(false);
    g.up(ev(1, at(4, 0)));
    expect(painted(bitmaps()[0]!)).toBeGreaterThan(0);
  });
});

describe('eraser', () => {
  it('clears pixels on every picture it touches, as one undo step', () => {
    const a = addBitmap(bitmapObj(20, 20, Array(400).fill(0), { mmW: 20, x: -4 }));
    const b = addBitmap(bitmapObj(20, 20, Array(400).fill(1), { mmW: 20, x: 4 }));
    st().setTool('eraser');
    st().setEraser(6);
    stroke([0, 0], [0, 4]);
    const get = (id: number) => bitmaps().find((o) => o.id === id)!;
    expect(painted(get(a))).toBeLessThan(400);
    expect(painted(get(b))).toBeLessThan(400);
    expect(undoCount()).toBe(3); // the two adds and one stroke
    expect(bitmaps()).toHaveLength(0);
  });

  it('leaves hidden and locked pictures alone (#88)', () => {
    const a = addBitmap(bitmapObj(20, 20, Array(400).fill(0), { mmW: 20 }));
    const b = addBitmap(bitmapObj(20, 20, Array(400).fill(1), { mmW: 20 }));
    const c = addBitmap(bitmapObj(20, 20, Array(400).fill(1), { mmW: 20 }));
    flag(a, 'hidden');
    flag(b, 'locked');
    const get = (id: number) => bitmaps().find((o) => o.id === id)!;
    const before = [get(a).labels, get(b).labels];
    st().setTool('eraser');
    st().setEraser(6);
    stroke([0, 0], [0, 4]);
    expect(get(a).labels).toBe(before[0]);
    expect(get(b).labels).toBe(before[1]);
    expect(painted(get(c))).toBeLessThan(400);
  });

  it('leaves a picture it never touches as it was', () => {
    const a = addBitmap(bitmapObj(20, 20, Array(400).fill(0), { mmW: 20, x: -50 }));
    const stored = bitmaps()[0]!.labels;
    st().setTool('eraser');
    tap(30, 30);
    expect(bitmaps().find((o) => o.id === a)!.labels).toBe(stored);
    expect(st().canUndo).toBe(true); // just the add
    st().undo();
    expect(st().canUndo).toBe(false);
  });
});

describe('paint bucket', () => {
  /** 12 x 2 pixels over 60 mm: the left half is colour 0, the right half colour 1. */
  const twoRegions = () =>
    addBitmap(
      bitmapObj(
        12,
        2,
        [...[0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1], ...[0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]],
        {
          mmW: 60,
        },
      ),
    );

  it('fills only the tapped region and adds the colour to the palette once', () => {
    twoRegions();
    st().setTool('bucket');
    st().setColor(BLUE);
    tap(-20, 0);
    let o = bitmaps()[0]!;
    expect(o.palette).toEqual([[200, 30, 40], [10, 20, 30], BLUE]);
    expect(pixels(o)).toEqual([
      ...[2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1],
      ...[2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1],
    ]);
    tap(20, 0);
    o = bitmaps()[0]!;
    expect(o.palette).toHaveLength(3); // the same colour is not added twice
    expect(new Set(pixels(o))).toEqual(new Set([2]));
  });

  it('is one undo step and leaves the old labels array as it was', () => {
    twoRegions();
    const before = bitmaps()[0]!.labels;
    st().setTool('bucket');
    st().setColor(BLUE);
    tap(-20, 0);
    expect(bitmaps()[0]!.labels).not.toBe(before);
    st().undo();
    expect(bitmaps()[0]!.labels).toBe(before);
    expect(bitmaps()[0]!.palette).toHaveLength(2);
  });

  it('does not fill a hidden or locked Drawing (#88)', () => {
    st().setTool('brush');
    stroke([-20, 0], [-10, 0]);
    const d = bitmaps()[0]!;
    flag(d.id, 'locked');
    const before = d.labels;
    st().setTool('bucket');
    st().setColor(GREEN);
    tap(20, 20);
    expect(bitmaps()[0]!.labels).toBe(before);
  });

  it('a tap with the colour already there changes nothing and makes no step', () => {
    twoRegions();
    const before = bitmaps()[0]!.labels;
    st().setTool('bucket');
    st().setColor([200, 30, 40]); // the left region's own colour
    tap(-20, 0);
    expect(bitmaps()[0]!.labels).toBe(before);
    expect(undoCount()).toBe(1); // only the add
  });

  it('a tap 3 pixels off a picture still fills it', () => {
    // 40 x 40 pixels over 10 mm; the middle 8 x 8 pixels are painted (columns 16 to 23)
    const px = Array<number>(1600).fill(-1);
    for (let y = 16; y < 24; y++) for (let x = 16; x < 24; x++) px[y * 40 + x] = 0;
    addBitmap(bitmapObj(40, 40, px, { mmW: 10 }));
    st().setTool('bucket');
    st().setColor(GREEN);
    tap(-5 + (13 + 0.5) / 4, 0); // column 13: 3 pixels left of the paint
    const o = bitmaps()[0]!;
    expect(o.palette[2]).toEqual(GREEN);
    expect(painted(o)).toBe(64);
    expect(new Set(pixels(o))).toEqual(new Set([-1, 2]));
  });

  it('on the Drawing, fills the empty area without searching for paint', () => {
    st().setTool('brush');
    st().setColor(BLUE);
    tap(0, 0);
    st().setTool('bucket');
    st().setColor(GREEN);
    tap(40, 40); // empty, nowhere near the dab
    const d = bitmaps()[0]!;
    const px = pixels(d);
    expect(px.filter((l) => l === 1).length).toBeGreaterThan(d.w * d.h * 0.9);
    expect(px.filter((l) => l === 0).length).toBeGreaterThan(0); // the dab stays
  });

  it('goes by the Drawing marker, not the name: a picture named Drawing is not the Drawing (#110)', () => {
    // a 10 x 10 picture over 20 mm, empty but for its middle pixel
    const px = Array<number>(100).fill(-1);
    px[55] = 0;
    addBitmap(bitmapObj(10, 10, px, { mmW: 20, name: 'Drawing' }));
    const before = bitmaps()[0]!.labels;
    st().setTool('bucket');
    st().setColor(GREEN);
    tap(-9, -9); // an empty corner: only the Drawing is found by its bounds there
    expect(bitmaps()[0]!.labels).toBe(before);
    st().change(null, (d) => {
      (d.objects[0] as BitmapObject).drawing = true;
    });
    tap(-9, -9);
    const o = bitmaps()[0]!;
    expect(painted(o)).toBe(100);
    expect(o.palette[pixels(o)[0]!]).toEqual(GREEN);
  });

  it('recolours a filled shape, and an unfilled shape through its outline colour', () => {
    const a = st().addObject(shape());
    st().setTool('bucket');
    st().setColor(BLUE);
    tap(0, 0);
    expect(st().doc.objects.find((o) => o.id === a)).toMatchObject({ color: BLUE });
    st().change(null, (d) => {
      (d.objects[0] as ShapeObject).filled = false;
    });
    st().setColor(GREEN);
    tap(0, 0);
    expect(st().doc.objects[0]).toMatchObject({ color: BLUE, outlineColor: GREEN });
  });

  it('recolours words', () => {
    st().addObject(text());
    st().setTool('bucket');
    st().setColor(GREEN);
    tap(0, 0);
    expect(st().doc.objects[0]).toMatchObject({ color: GREEN });
  });

  it('erase: removes words with the toast, and Undo brings them back', () => {
    st().addObject(text());
    st().setTool('bucket');
    st().setBucketMode('erase');
    tap(0, 0);
    expect(st().doc.objects).toHaveLength(0);
    expect(st().toast?.text).toBe(strings.paint.removed);
    st().undo();
    expect(st().doc.objects).toHaveLength(1);
  });

  it('erase: a shape with a fill and an outline loses its fill first', () => {
    st().addObject(shape({ outline: true }));
    st().setTool('bucket');
    st().setBucketMode('erase');
    tap(0, 0);
    expect(st().doc.objects[0]).toMatchObject({ filled: false, outline: true });
  });

  it('erase: a shape with no fill to take away is removed', () => {
    st().addObject(shape({ filled: false, outline: true }));
    st().addObject(shape({ x: 50 }));
    st().setTool('bucket');
    st().setBucketMode('erase');
    tap(0, 0);
    tap(50, 0);
    expect(st().doc.objects).toHaveLength(0);
  });

  it('erase: clears the whole region of a picture, leaving the others', () => {
    addBitmap(
      bitmapObj(
        12,
        2,
        [...[0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1], ...[0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]],
        {
          mmW: 60,
        },
      ),
    );
    st().setTool('bucket');
    st().setBucketMode('erase');
    tap(20, 0);
    expect(pixels(bitmaps()[0]!)).toEqual([
      ...[0, 0, 0, 0, 0, 0, -1, -1, -1, -1, -1, -1],
      ...[0, 0, 0, 0, 0, 0, -1, -1, -1, -1, -1, -1],
    ]);
  });

  it('a tap on nothing does nothing', () => {
    st().setTool('bucket');
    tap(0, 0);
    st().setBucketMode('erase');
    tap(0, 0);
    expect(st().canUndo).toBe(false);
  });

  it('decoded() of a committed picture reads the new pixels', () => {
    st().setTool('brush');
    tap(0, 0);
    const d = bitmaps()[0]!;
    expect(decoded(d).filter((l) => l >= 0).length).toBe(painted(d));
  });
});
