import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Gestures } from '../src/canvas/gestures';
import { layoutView, toScreen, type View } from '../src/canvas/view';
import { hoopById, type ShapeObject } from '../src/doc/model';
import { installKeyboard } from '../src/keyboard';
import { resetEditor, useEditor } from '../src/state/store';

const st = () => useEditor.getState();
const shape = (x = 0, y = 0): Omit<ShapeObject, 'id'> => ({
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
});

let remove: () => void;
let busy = false;
const key = (k: string, over: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, cancelable: true, bubbles: true, ...over });
  window.dispatchEvent(e);
  return e;
};
const obj = (id: number) => st().doc.objects.find((o) => o.id === id)!;

beforeEach(() => {
  localStorage.clear();
  resetEditor();
  document.body.innerHTML = '';
  busy = false;
  remove = installKeyboard(window, () => busy);
});
afterEach(() => remove());

describe('installKeyboard', () => {
  it('Ctrl+Z undoes and prevents the default; Meta works too', () => {
    st().addObject(shape());
    const e = key('z', { ctrlKey: true });
    expect(st().doc.objects).toHaveLength(0);
    expect(e.defaultPrevented).toBe(true);
    key('y', { metaKey: true });
    expect(st().doc.objects).toHaveLength(1);
  });

  it('Shift+Ctrl+Z redoes', () => {
    st().addObject(shape());
    key('z', { ctrlKey: true });
    key('z', { ctrlKey: true, shiftKey: true });
    expect(st().doc.objects).toHaveLength(1);
  });

  it('ignores undo while typing in a textarea, and does not preventDefault', () => {
    st().addObject(shape());
    const t = document.body.appendChild(document.createElement('textarea'));
    t.focus();
    const e = key('z', { ctrlKey: true });
    expect(st().doc.objects).toHaveLength(1);
    expect(e.defaultPrevented).toBe(false);
  });

  it('ignores undo while a modal is open', () => {
    st().addObject(shape());
    const m = document.body.appendChild(document.createElement('div'));
    m.className = 'modal';
    key('z', { ctrlKey: true });
    expect(st().doc.objects).toHaveLength(1);
    m.hidden = true;
    key('z', { ctrlKey: true });
    expect(st().doc.objects).toHaveLength(0);
  });

  it('Delete removes the selection; Backspace in the name input does not', () => {
    st().addObject(shape());
    const i = document.body.appendChild(document.createElement('input'));
    i.type = 'text';
    i.focus();
    key('Backspace');
    expect(st().doc.objects).toHaveLength(1);
    i.blur();
    key('Delete');
    expect(st().doc.objects).toHaveLength(0);
  });

  it('Escape clears the selection and the pen points', () => {
    st().addObject(shape());
    st().setTool('pen');
    st().addPenPoint(1, 2);
    st().setSel([1]);
    key('Escape');
    expect(st().sel).toBeNull();
    expect(st().pen).toEqual([]);
  });

  it('three ArrowRight presses move 3 mm in one undo step', () => {
    const id = st().addObject(shape(10, 10));
    for (let i = 0; i < 3; i++) key('ArrowRight');
    expect(obj(id).x).toBe(13);
    st().undo();
    expect(obj(id).x).toBe(10);
    expect(st().doc.objects).toHaveLength(1); // that was one step; the add is still there
  });

  it('Shift+ArrowUp moves -5 mm in y', () => {
    const id = st().addObject(shape(0, 10));
    key('ArrowUp', { shiftKey: true });
    expect(obj(id).y).toBe(5);
  });

  it('arrows do nothing with no single selection', () => {
    st().addObject(shape());
    st().clearSel();
    const e = key('ArrowLeft');
    expect(e.defaultPrevented).toBe(false);
  });

  it('arrows on a selection whose object is gone move nothing and add no undo step (#28)', () => {
    st().addObject(shape());
    // the selection points at an id the design no longer has
    useEditor.setState({ sel: 999 });
    const undoBefore = st().canUndo;
    const doc = st().doc;
    const e = key('ArrowRight');
    expect(e.defaultPrevented).toBe(false);
    expect(st().doc).toBe(doc);
    expect(st().canUndo).toBe(undoBefore);
    st().undo(); // the add, not an empty nudge step
    expect(st().doc.objects).toHaveLength(0);
  });

  it('stands down while a gesture drag is active, until the pointer is up', () => {
    const id = st().addObject(shape(10, 10));
    let view: View = layoutView(
      { w: 800, h: 600, s: 1, ox: 0, oy: 0, zoom: 1, panX: 0, panY: 0, coarse: false },
      hoopById(st().doc.hoop),
    );
    const g = new Gestures({
      get: () => useEditor.getState(),
      actions: st(),
      view: () => view,
      setView: (v) => (view = v),
      measure: { width: (t) => t.length * 50 },
    });
    remove();
    remove = installKeyboard(window, () => g.active);
    const [sx, sy] = toScreen(view, 10, 10);
    const ev = (x: number, y: number) => ({
      id: 1,
      sx: x,
      sy: y,
      shift: false,
      mod: false,
      pointerType: 'mouse' as const,
    });
    g.down(ev(sx, sy));
    g.move(ev(sx + 20, sy + 20));
    expect(g.active).toBe(true);
    key('z', { ctrlKey: true });
    key('Delete');
    expect(st().doc.objects).toHaveLength(1);
    g.up(ev(sx + 20, sy + 20));
    expect(obj(id).x).not.toBe(10);
    key('z', { ctrlKey: true }); // undoes the drag now
    expect(obj(id).x).toBe(10);
  });
});
