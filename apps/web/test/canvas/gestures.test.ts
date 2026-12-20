import { beforeEach, describe, expect, it } from 'vitest';
import { Gestures, type PtrEvent } from '../../src/canvas/gestures';
import { handlePoints } from '../../src/canvas/draw';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import { layoutView, toScreen, type View } from '../../src/canvas/view';
import { hoopById, type ShapeObject, type TextObject } from '../../src/doc/model';
import { resetEditor, useEditor } from '../../src/state/store';
import { bitmapObj } from './bitmapObj';

const measure: TextMeasurer = { width: (t) => t.length * 50 };
const st = () => useEditor.getState();
const hoop = () => hoopById(st().doc.hoop);

const shape = (x = 0, y = 0, over: Partial<ShapeObject> = {}): Omit<ShapeObject, 'id'> => ({
  type: 'shape',
  x,
  y,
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

let view: View;
let g: Gestures;
const ev = (id: number, [sx, sy]: [number, number], over: Partial<PtrEvent> = {}): PtrEvent => ({
  id,
  sx,
  sy,
  shift: false,
  mod: false,
  pointerType: 'mouse',
  ...over,
});
const at = (x: number, y: number): [number, number] => toScreen(view, x, y);
const touch = (id: number, p: [number, number]) => ev(id, p, { pointerType: 'touch' });

/** Undo until the stack is empty; returns how many steps there were. */
function undoCount(): number {
  let n = 0;
  while (st().canUndo) {
    st().undo();
    n++;
  }
  return n;
}

beforeEach(() => {
  localStorage.clear();
  resetEditor();
  view = layoutView(
    { w: 800, h: 600, s: 1, ox: 0, oy: 0, zoom: 1, panX: 0, panY: 0, coarse: false },
    hoop(),
  );
  const a = st();
  g = new Gestures({
    get: () => useEditor.getState(),
    actions: a,
    view: () => view,
    setView: (v) => (view = v),
    measure,
  });
});

const obj = (id: number) => st().doc.objects.find((o) => o.id === id)!;

describe('gestures', () => {
  it('moves a shape by the drag in mm as one undo step', () => {
    const id = st().addObject(shape(10, 10));
    st().clearSel();
    const start = at(10, 10);
    g.down(ev(1, start));
    expect(g.active).toBe(false);
    g.move(ev(1, [start[0] + 15, start[1] + 20]));
    expect(g.active).toBe(true);
    g.move(ev(1, [start[0] + 30, start[1] + 40]));
    g.up(ev(1, [start[0] + 30, start[1] + 40]));
    expect(g.active).toBe(false);
    expect(g.guides).toEqual([]);
    expect(st().sel).toBe(id);
    expect(obj(id).x).toBeCloseTo(10 + 30 / view.s, 6);
    expect(obj(id).y).toBeCloseTo(10 + 40 / view.s, 6);
    expect(undoCount()).toBe(2); // the add, and exactly one for the drag
    expect(st().doc.objects).toHaveLength(0);
  });

  it('two separate drags are two undo steps', () => {
    const id = st().addObject(shape(10, 10));
    for (const dx of [20, -50]) {
      const p = at(obj(id).x, obj(id).y);
      g.down(ev(1, p));
      g.move(ev(1, [p[0] + dx, p[1]]));
      g.up(ev(1, [p[0] + dx, p[1]]));
    }
    expect(undoCount()).toBe(3);
  });

  it('rotates from the pointer angle and snaps to right angles', () => {
    const id = st().addObject(shape());
    const o = obj(id);
    const rot = handlePoints(view, o, measure).rotate;
    const centre = at(0, 0);
    g.down(ev(1, rot));
    // The handle is straight above the centre; swing it to the right: +90 degrees.
    const r = Math.hypot(rot[0] - centre[0], rot[1] - centre[1]);
    g.move(ev(1, [centre[0] + r, centre[1] - 1])); // about 89.8 degrees: snaps to 90
    expect(obj(id)).toMatchObject({ rot: 90 });
    const a = (40 * Math.PI) / 180; // 40 degrees clockwise from straight up: no snap
    g.move(ev(1, [centre[0] + r * Math.sin(a), centre[1] - r * Math.cos(a)]));
    g.up(ev(1, rot));
    expect(obj(id)).toMatchObject({ rot: 40 });
    expect(undoCount()).toBe(2);
  });

  it('scales text with the corner handle and clamps the size at 400', () => {
    const id = st().addObject(text());
    const o = obj(id);
    const sc = handlePoints(view, o, measure).scale;
    g.down(ev(1, sc));
    g.move(ev(1, [sc[0] * 3, sc[1] * 3]));
    g.up(ev(1, sc));
    expect((obj(id) as TextObject).size).toBe(400);
    expect((obj(id) as TextObject)._fit).toBe(0);
  });

  it('clamps shape w and h between 3 and 800 when scaling', () => {
    const id = st().addObject(shape());
    const sc = handlePoints(view, obj(id), measure).scale;
    const c = at(0, 0);
    g.down(ev(1, sc));
    g.move(ev(1, [c[0] + 0.5, c[1]]));
    g.up(ev(1, sc));
    expect(obj(id)).toMatchObject({ w: 3, h: 3 });
  });

  it('a picture size drag is one undo step, and undo puts its size back (#89)', () => {
    const { id: _id, ...pic } = bitmapObj(4, 4, new Array(16).fill(0), { mmW: 40 });
    void _id;
    const id = st().addObject(pic);
    st().setSel([id]);
    const sc = handlePoints(view, obj(id), measure).scale;
    g.down(ev(1, sc));
    g.move(ev(1, [sc[0] + 20, sc[1] + 20]));
    g.move(ev(1, [sc[0] + 40, sc[1] + 40]));
    g.up(ev(1, [sc[0] + 40, sc[1] + 40]));
    const grown = (obj(id) as { mmW: number }).mmW;
    expect(grown).toBeGreaterThan(40);
    st().undo();
    expect((obj(id) as { mmW: number }).mmW).toBe(40);
    st().redo();
    expect((obj(id) as { mmW: number }).mmW).toBe(grown);
  });

  it('shift-click on a second object makes multi hold both', () => {
    const a = st().addObject(shape(-30, 0));
    const b = st().addObject(shape(30, 0));
    st().setSel([a]);
    g.down(ev(1, at(30, 0), { shift: true }));
    g.up(ev(1, at(30, 0)));
    expect(st().multi.sort()).toEqual([a, b].sort());
    expect(st().sel).toBeNull();
    // shift-click again removes it
    g.down(ev(1, at(30, 0), { mod: true }));
    g.up(ev(1, at(30, 0)));
    expect(st().sel).toBe(a);
  });

  it('moves a multi-selection together and scales the group from the corner', () => {
    const a = st().addObject(shape(-20, 0));
    const b = st().addObject(shape(20, 0));
    st().setSel([a, b]);
    const p = at(-20, 0);
    g.down(ev(1, p));
    g.move(ev(1, [p[0] + 20, p[1]]));
    g.up(ev(1, [p[0] + 20, p[1]]));
    expect(obj(b).x).toBeCloseTo(20 + 20 / view.s, 6);
    expect(obj(a).x).toBeCloseTo(-20 + 20 / view.s, 6);
    expect(obj(a).y).toBe(0);
  });

  it('group scale scales positions and sizes about the group centre', () => {
    const a = st().addObject(shape(-20, 0));
    const b = st().addObject(shape(20, 0));
    st().setSel([a, b]);
    const ctr = at(0, 0);
    // The multi handle sits just outside the union's bottom right corner.
    const corner = at(30, 10);
    const h: [number, number] = [corner[0] + 8, corner[1] + 8];
    g.down(ev(1, h));
    const d = Math.hypot(h[0] - ctr[0], h[1] - ctr[1]);
    g.move(ev(1, [ctr[0] + (h[0] - ctr[0]) * 2, ctr[1] + (h[1] - ctr[1]) * 2]));
    g.up(ev(1, h));
    expect(d).toBeGreaterThan(0);
    expect(obj(b).x).toBeCloseTo(40, 0);
    expect(obj(a).x).toBeCloseTo(-40, 0);
    expect(obj(a)).toMatchObject({ w: 40, h: 40 });
  });

  it('a tap on empty space clears the selection; a pan drag does not', () => {
    const id = st().addObject(shape());
    const empty = at(45, 60);
    g.down(ev(1, empty));
    g.up(ev(1, empty));
    expect(st().sel).toBeNull();

    st().setSel([id]);
    const before = view.panX;
    g.down(ev(1, empty));
    g.move(ev(1, [empty[0] + 40, empty[1] + 10]));
    g.up(ev(1, [empty[0] + 40, empty[1] + 10]));
    expect(st().sel).toBe(id);
    expect(view.panX).toBeCloseTo(before + 40, 9);
    expect(view.panY).toBeCloseTo(10, 9);
    expect(view.ox).toBeCloseTo(400 + 40, 9);
  });

  it('a tap leaves a multi-selection alone (legacy clears only sel)', () => {
    const a = st().addObject(shape(-30, 0));
    const b = st().addObject(shape(30, 0));
    st().setSel([a, b]);
    const empty = at(45, 60);
    g.down(ev(1, empty));
    g.up(ev(1, empty));
    expect(st().multi).toHaveLength(2);
  });

  it('a touch wobble under the move threshold selects without moving', () => {
    const id = st().addObject(shape(10, 10));
    st().clearSel();
    const p = at(10, 10);
    g.down(touch(1, p));
    g.move(touch(1, [p[0] + 2, p[1] + 2])); // 2.8 px: under legacy's 3 px
    g.up(touch(1, [p[0] + 2, p[1] + 2]));
    expect(st().sel).toBe(id);
    expect(obj(id).x).toBe(10);
    expect(undoCount()).toBe(1); // only the add
  });

  it('a second touch during a drag stops the object and zooms; undo is clean', () => {
    const id = st().addObject(shape(10, 10));
    const p = at(10, 10);
    g.down(touch(1, p));
    g.move(touch(1, [p[0] + 20, p[1]]));
    expect(obj(id).x).not.toBe(10);
    const q: [number, number] = [p[0] + 100, p[1]];
    g.down(touch(2, q));
    expect(obj(id).x).toBe(10); // the half-made drag is undone
    expect(g.active).toBe(true);
    const z0 = view.zoom;
    g.move(touch(2, [q[0] + 100, q[1]])); // fingers twice as far apart
    expect(view.zoom).toBeCloseTo(z0 * 2.25, 6); // fingers 80 px apart, now 180
    expect(view.zoom).toBeGreaterThan(z0);
    g.move(touch(1, [p[0] + 50, p[1]]));
    expect(obj(id).x).toBe(10);
    g.up(touch(2, q));
    g.up(touch(1, p));
    expect(g.active).toBe(false);
    expect(st().canRedo).toBe(false);
    expect(undoCount()).toBe(1);
  });

  it('a pinch cancels only its own drag step, not an earlier one it finds on top', () => {
    const id = st().addObject(shape(10, 10));
    st().change('earlier', (d) => void (d.objects.find((o) => o.id === id)!.y = 3));
    const p = at(10, 10);
    g.down(touch(1, p));
    g.move(touch(1, [p[0] + 20, p[1]]));
    // Something else slips a step on top of the drag's entry (the old second-finger Undo race).
    st().change('foreign', (d) => void (d.objects.find((o) => o.id === id)!.y = 4));
    g.down(touch(2, [p[0] + 100, p[1]]));
    expect(obj(id).y).toBe(4); // the foreign step stays
    expect(st().canUndo).toBe(true);
    st().undo();
    expect(obj(id).y).toBe(3); // and it can still be undone, unlike a popped one
  });

  it('lost capture with no pointerup ends the drag, so nothing stays busy (#30)', () => {
    const id = st().addObject(shape(10, 10));
    const p = at(10, 10);
    g.down(ev(1, p));
    g.move(ev(1, [p[0] + 20, p[1]]));
    expect(g.active).toBe(true);
    g.lost(ev(1, [p[0] + 20, p[1]]));
    expect(g.active).toBe(false);
    expect(obj(id).x).not.toBe(10); // like pointercancel: the move so far stays, as one step
    expect(undoCount()).toBe(2);
  });

  it('lost capture after a pointerup leaves the next gesture alone (#30)', () => {
    st().addObject(shape(10, 10));
    const p = at(10, 10);
    g.down(ev(1, p));
    g.up(ev(1, p));
    g.down(ev(2, p));
    g.move(ev(2, [p[0] + 20, p[1]]));
    g.lost(ev(1, p)); // the first press's capture tail, arriving late
    expect(g.active).toBe(true);
    g.up(ev(2, [p[0] + 20, p[1]]));
    g.lost(ev(2, [p[0] + 20, p[1]]));
    expect(g.active).toBe(false);
  });

  it('a primary press after a lost pointerup is a single press, not a pinch (#30)', () => {
    const id = st().addObject(shape(10, 10));
    st().clearSel();
    const p = at(10, 10);
    g.down(touch(1, [p[0] + 200, p[1] + 150])); // this finger's lift is never seen
    g.down(ev(2, p, { pointerType: 'touch', primary: true }));
    g.move(ev(2, [p[0] + 20, p[1]], { pointerType: 'touch', primary: true }));
    expect(obj(id).x).not.toBe(10); // it moved the shape instead of zooming
    g.up(ev(2, [p[0] + 20, p[1]], { pointerType: 'touch', primary: true }));
    expect(g.active).toBe(false);
    // a second finger (not primary) still pinches
    const z0 = view.zoom;
    g.down(ev(3, p, { pointerType: 'touch', primary: true }));
    g.down(ev(4, [p[0] + 80, p[1]], { pointerType: 'touch', primary: false }));
    g.move(ev(4, [p[0] + 180, p[1]], { pointerType: 'touch', primary: false }));
    expect(view.zoom).toBeGreaterThan(z0);
  });

  it('a drag with a long pause is still one undo step', () => {
    const id = st().addObject(shape(10, 10));
    const p = at(10, 10);
    const real = Date.now;
    let t = real();
    Date.now = () => t;
    try {
      g.down(ev(1, p));
      g.move(ev(1, [p[0] + 20, p[1]]));
      t += 2000;
      g.move(ev(1, [p[0] + 40, p[1]]));
      g.up(ev(1, [p[0] + 40, p[1]]));
    } finally {
      Date.now = real;
    }
    expect(obj(id).x).toBeCloseTo(10 + 40 / view.s, 6);
    expect(undoCount()).toBe(2);
  });

  it('wheel zooms about the pointer', () => {
    const p: [number, number] = [500, 200];
    const w0 = [(p[0] - view.ox) / view.s, (p[1] - view.oy) / view.s];
    g.wheel(p[0], p[1], -200);
    expect(view.zoom).toBeGreaterThan(1);
    expect((p[0] - view.ox) / view.s).toBeCloseTo(w0[0]!, 6);
    expect((p[1] - view.oy) / view.s).toBeCloseTo(w0[1]!, 6);
  });

  it('four pen taps then a tap on the first point add one custom shape', () => {
    st().setTool('pen');
    const pts: [number, number][] = [
      [-20, -20],
      [20, -20],
      [20, 20],
      [-20, 20],
    ];
    for (const [x, y] of pts) {
      const p = at(x, y);
      g.down(ev(1, p));
      g.up(ev(1, p));
    }
    expect(st().pen).toHaveLength(4);
    expect(st().doc.objects).toHaveLength(0);
    const first = at(-20, -20);
    g.down(ev(1, [first[0] + 3, first[1]]));
    g.up(ev(1, [first[0] + 3, first[1]]));
    expect(st().doc.objects).toHaveLength(1);
    expect(st().doc.objects[0]).toMatchObject({ type: 'shape', kind: 'custom' });
    expect(st().pen).toEqual([]);
  });

  it('does nothing on a press in the brush tool', () => {
    st().addObject(shape());
    st().setTool('brush');
    const p = at(0, 0);
    g.down(ev(1, p));
    g.move(ev(1, [p[0] + 30, p[1]]));
    g.up(ev(1, p));
    expect(g.active).toBe(false);
    expect(obj(1)).toMatchObject({ x: 0 });
  });
});
