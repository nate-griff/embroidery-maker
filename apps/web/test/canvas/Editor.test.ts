import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserPath } from '../../src/canvas/browserPath';
import { Editor } from '../../src/canvas/Editor';
import { knockersAbove, setUnplannedFonts, setUnplannedWords } from '../../src/canvas/knock';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import { ZOOM_STEP } from '../../src/canvas/view';
import { usePlan } from '../../src/plan/store';
import type { PlanResult } from '@em/engine';
import type { DesignObject } from '../../src/doc/model';
import { resetEditor, useEditor } from '../../src/state/store';
import { ensureFonts } from '../../src/canvas/fonts';
import { recordingContext, type Recorder } from './recordingContext';

vi.mock('../../src/canvas/fonts', async (orig) => ({
  ...(await orig<typeof import('../../src/canvas/fonts')>()),
  ensureFonts: vi.fn(async () => true),
}));

const measure: TextMeasurer = { width: (t) => t.length * 50 };

let canvas: HTMLCanvasElement;
let rec: Recorder;
let frames: (() => void)[];
let editor: Editor | null;

const raf = (cb: () => void) => frames.push(cb);
const runFrame = () => frames.splice(0).forEach((f) => f());
const make = () => {
  editor = new Editor(canvas, { context: () => rec.ctx, measure, raf });
  runFrame(); // the first draw
  rec.calls.length = 0;
  return editor;
};

beforeEach(() => {
  localStorage.clear();
  resetEditor();
  frames = [];
  editor = null;
  canvas = document.createElement('canvas');
  Object.defineProperty(canvas, 'clientWidth', { value: 300, configurable: true });
  Object.defineProperty(canvas, 'clientHeight', { value: 200, configurable: true });
  rec = recordingContext(measure);
  vi.stubGlobal('devicePixelRatio', 2);
});

afterEach(() => {
  editor?.destroy();
  vi.unstubAllGlobals();
  usePlan.setState({ key: null, status: 'idle', result: null });
  setUnplannedFonts([]);
  setUnplannedWords([]);
});

describe('Editor', () => {
  it('sizes the backing store by the device pixel ratio', () => {
    make();
    expect(canvas.width).toBe(600);
    expect(canvas.height).toBe(400);
    expect(editor!.view()).toMatchObject({ w: 300, h: 200 });
  });

  it('draws in CSS px under a dpr transform', () => {
    make();
    useEditor.getState().setGrid(false);
    runFrame();
    expect(rec.of('setTransform')[0]!.args).toEqual([2, 0, 0, 2, 0, 0]);
    expect(rec.of('fillRect').length).toBeGreaterThan(0);
  });

  it('a store change schedules one draw; two changes before the frame still draw once', () => {
    make();
    useEditor.getState().setName('a');
    useEditor.getState().setName('b');
    expect(frames).toHaveLength(1);
    runFrame();
    expect(rec.of('setTransform')).toHaveLength(1);
  });

  it('a ready plan whose letter style failed stops those words clearing the board, and redraws (#90)', () => {
    make();
    const words = { type: 'text', id: 2, font: 'pacificlo', text: 'Hi', clearUnder: 'box' };
    const objs = [{ type: 'bitmap', id: 1 }, words] as unknown as DesignObject[];
    expect(knockersAbove(objs, 0).map((t) => t.id)).toEqual([2]);
    const ready = (fonts: string[]) =>
      usePlan.setState({
        key: 'k',
        status: 'ready',
        result: {
          warnings: fonts.map((font) => ({ code: 'font-unavailable', objectId: 2, font })),
        } as unknown as PlanResult,
      });
    // a plan in progress says nothing about the fonts
    usePlan.setState({ key: 'k', status: 'working', result: null });
    expect(frames).toHaveLength(0);
    ready(['pacificlo']);
    expect(knockersAbove(objs, 0)).toEqual([]);
    expect(frames).toHaveLength(1);
    runFrame();
    // the same answer again: nothing to redraw; a later working plan keeps it
    ready(['pacificlo']);
    usePlan.setState({ key: 'k2', status: 'working', result: null });
    expect(frames).toHaveLength(0);
    expect(knockersAbove(objs, 0)).toEqual([]);
    // the font loads in the next plan: the words clear again
    ready([]);
    expect(knockersAbove(objs, 0).map((t) => t.id)).toEqual([2]);
    expect(frames).toHaveLength(1);
    // after destroy, a plan no longer reaches this board
    runFrame();
    editor!.destroy();
    ready(['pacificlo']);
    expect(frames).toHaveLength(0);
  });

  it('a ready plan that could not plan a knocking word stops it clearing the board, and redraws (#90)', () => {
    make();
    const words = { type: 'text', id: 2, font: 'bebas', text: 'Hi', clearUnder: 'letters' };
    const objs = [{ type: 'bitmap', id: 1 }, words] as unknown as DesignObject[];
    const ready = (ids: number[]) =>
      usePlan.setState({
        key: 'k',
        status: 'ready',
        result: {
          warnings: ids.map((objectId) => ({
            code: 'object-not-planned',
            objectId,
            reason: 'too-complex',
          })),
        } as unknown as PlanResult,
      });
    expect(knockersAbove(objs, 0).map((t) => t.id)).toEqual([2]);
    ready([2]);
    expect(knockersAbove(objs, 0)).toEqual([]);
    expect(frames).toHaveLength(1);
    runFrame();
    // the same answer again, or a plan in progress: nothing to redraw, the answer stays
    ready([2]);
    usePlan.setState({ key: 'k2', status: 'working', result: null });
    expect(frames).toHaveLength(0);
    expect(knockersAbove(objs, 0)).toEqual([]);
    // another object not planned leaves these words clearing again
    ready([7]);
    expect(knockersAbove(objs, 0).map((t) => t.id)).toEqual([2]);
    expect(frames).toHaveLength(1);
  });

  it('destroy unsubscribes: a later change schedules and draws nothing', () => {
    make();
    editor!.destroy();
    useEditor.getState().setName('c');
    expect(frames).toHaveLength(0);
    expect(rec.calls).toHaveLength(0);
  });

  it('re-lays out when the hoop changes', () => {
    make();
    const before = editor!.view().s;
    useEditor.getState().setHoop('jumbo');
    expect(editor!.view().s).not.toBe(before);
  });

  it('a hoop change resets zoom and pan (legacy L3228)', () => {
    make();
    editor!.zoomIn();
    editor!.zoomIn();
    expect(editor!.view().zoom).not.toBe(1);
    useEditor.getState().setHoop('jumbo');
    expect(editor!.view()).toMatchObject({ zoom: 1, panX: 0, panY: 0 });
  });

  it('zoomIn, zoomOut and fit move the zoom by one step and back', () => {
    make();
    editor!.zoomIn();
    expect(editor!.view().zoom).toBeCloseTo(ZOOM_STEP, 6);
    editor!.zoomOut();
    expect(editor!.view().zoom).toBeCloseTo(1, 6);
    editor!.zoomIn();
    editor!.fit();
    expect(editor!.view()).toMatchObject({ zoom: 1, panX: 0, panY: 0 });
  });

  it('marks the store busy while a drag is in progress, so Undo stands down', () => {
    const st = useEditor.getState();
    const id = st.addObject({
      type: 'shape',
      x: 0,
      y: 0,
      rot: 0,
      kind: 'square',
      w: 40,
      h: 40,
      color: [1, 2, 3],
      filled: true,
      outline: false,
      outlineColor: [0, 0, 0],
      outlineW: 1.5,
    });
    st.clearSel();
    make();
    const v = editor!.view();
    const sx = v.ox;
    const sy = v.oy;
    const fire = (type: string, x: number, y: number) =>
      canvas.dispatchEvent(
        Object.assign(new Event(type, { bubbles: true }), {
          pointerId: 1,
          pointerType: 'mouse',
          button: 0,
          clientX: x,
          clientY: y,
          shiftKey: false,
          ctrlKey: false,
          metaKey: false,
        }),
      );
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 200 }) as DOMRect;
    fire('pointerdown', sx, sy);
    fire('pointermove', sx + 30, sy + 30);
    expect(useEditor.getState().busy).toBe(true);
    useEditor.getState().undo(); // a second finger on Undo
    expect(useEditor.getState().doc.objects.some((o) => o.id === id)).toBe(true);
    fire('pointerup', sx + 30, sy + 30);
    expect(useEditor.getState().busy).toBe(false);
  });

  it('lost pointer capture without a pointerup ends the drag, so Undo comes back (#30)', () => {
    const st = useEditor.getState();
    st.addObject({
      type: 'shape',
      x: 0,
      y: 0,
      rot: 0,
      kind: 'square',
      w: 40,
      h: 40,
      color: [1, 2, 3],
      filled: true,
      outline: false,
      outlineColor: [0, 0, 0],
      outlineW: 1.5,
    });
    st.clearSel();
    make();
    const v = editor!.view();
    const fire = (type: string, x: number, y: number) =>
      canvas.dispatchEvent(
        Object.assign(new Event(type, { bubbles: true }), {
          pointerId: 1,
          pointerType: 'touch',
          isPrimary: true,
          button: 0,
          clientX: x,
          clientY: y,
          shiftKey: false,
          ctrlKey: false,
          metaKey: false,
        }),
      );
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 200 }) as DOMRect;
    fire('pointerdown', v.ox, v.oy);
    fire('pointermove', v.ox + 30, v.oy + 30);
    expect(useEditor.getState().busy).toBe(true);
    fire('lostpointercapture', v.ox + 30, v.oy + 30);
    expect(useEditor.getState().busy).toBe(false);
  });

  const square = () =>
    useEditor.getState().addObject({
      type: 'shape',
      x: 0,
      y: 0,
      rot: 0,
      kind: 'square',
      w: 40,
      h: 40,
      color: [1, 2, 3],
      filled: true,
      outline: false,
      outlineColor: [0, 0, 0],
      outlineW: 1.5,
    });
  const fireAt = (type: string, x: number, y: number, extra: Record<string, unknown> = {}) =>
    canvas.dispatchEvent(
      Object.assign(new Event(type, { bubbles: true }), {
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
        button: 0,
        clientX: x,
        clientY: y,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        ...extra,
      }),
    );

  it('forwards a press to the gestures in board px, and captures the pointer (#26)', () => {
    const id = square();
    useEditor.getState().clearSel();
    make();
    // the canvas sits 10, 20 px into the page: the press is turned into board px first
    canvas.getBoundingClientRect = () =>
      ({ left: 10, top: 20, width: 300, height: 200 }) as DOMRect;
    const capture = vi.fn();
    canvas.setPointerCapture = capture;
    const v = editor!.view();
    fireAt('pointerdown', v.ox + 10, v.oy + 20);
    fireAt('pointerup', v.ox + 10, v.oy + 20);
    expect(capture).toHaveBeenCalledWith(1);
    expect(useEditor.getState().sel).toBe(id);
    expect(frames).toHaveLength(1);
  });

  it('a press with a button other than the main one is not forwarded (#26)', () => {
    square();
    useEditor.getState().clearSel();
    make();
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 200 }) as DOMRect;
    const v = editor!.view();
    fireAt('pointerdown', v.ox, v.oy, { button: 2 });
    fireAt('pointerup', v.ox, v.oy, { button: 2 });
    expect(useEditor.getState().sel).toBeNull();
  });

  it('pointerleave drops the brush circle at the pointer (#26)', () => {
    make();
    useEditor.getState().setTool('brush');
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 200 }) as DOMRect;
    runFrame();
    rec.calls.length = 0;
    fireAt('pointermove', 123, 77);
    runFrame();
    const at = (c: { args: unknown[] }) => c.args[0] === 123 && c.args[1] === 77;
    expect(rec.of('arc').some(at)).toBe(true);
    rec.calls.length = 0;
    canvas.dispatchEvent(new Event('pointerleave'));
    expect(frames).toHaveLength(1);
    runFrame();
    expect(rec.of('arc').some(at)).toBe(false);
  });

  it('with no 2D context it lays out, takes events and draws nothing, without throwing (#26)', () => {
    square();
    editor = new Editor(canvas, { context: () => null, measure, raf });
    expect(() => runFrame()).not.toThrow();
    expect(canvas.width).toBe(600);
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 200 }) as DOMRect;
    const v = editor.view();
    expect(() => {
      fireAt('pointerdown', v.ox, v.oy);
      fireAt('pointermove', v.ox + 20, v.oy);
      fireAt('pointerup', v.ox + 20, v.oy);
      editor!.zoomIn();
      runFrame();
    }).not.toThrow();
    expect(useEditor.getState().doc.objects[0]!.x).not.toBe(0);
  });

  it('re-sizes the backing store when the device pixel ratio changes (#26)', () => {
    const queries: { media: string; on: Set<() => void> }[] = [];
    vi.stubGlobal('matchMedia', (media: string) => {
      const q = {
        media,
        matches: false,
        on: new Set<() => void>(),
        addEventListener: (_t: string, f: () => void) => q.on.add(f),
        removeEventListener: (_t: string, f: () => void) => q.on.delete(f),
      };
      queries.push(q);
      return q;
    });
    make();
    const watch = queries.filter((q) => q.media.startsWith('(resolution'));
    expect(watch.map((q) => q.media)).toEqual(['(resolution: 2dppx)']);
    vi.stubGlobal('devicePixelRatio', 3);
    for (const f of [...watch[0]!.on]) f();
    expect(canvas.width).toBe(900);
    expect(canvas.height).toBe(600);
    expect(frames).toHaveLength(1);
    // the old query is let go and the new ratio is watched
    expect(watch[0]!.on.size).toBe(0);
    const next = queries.filter((q) => q.media === '(resolution: 3dppx)');
    expect(next).toHaveLength(1);
    expect(next[0]!.on.size).toBe(1);
    editor!.destroy();
    expect(next[0]!.on.size).toBe(0);
  });

  it('the wheel zooms and its default is prevented', () => {
    make();
    const e = new WheelEvent('wheel', { deltaY: -100, cancelable: true });
    canvas.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(editor!.view().zoom).toBeGreaterThan(1);
  });
});

describe('browserPath', () => {
  class FakePath {
    added: { p: FakePath; m: unknown }[] = [];
    constructor(public d?: string) {}
    addPath(p: FakePath, m: unknown) {
      this.added.push({ p, m });
    }
  }
  class FakeMatrix {
    constructor(public init: number[]) {}
  }
  beforeEach(() => {
    vi.stubGlobal('Path2D', FakePath);
    vi.stubGlobal('DOMMatrix', FakeMatrix);
  });

  it('returns the plain path when there is no map', () => {
    const p = browserPath('M0 0L1 1') as unknown as FakePath;
    expect(p.d).toBe('M0 0L1 1');
    expect(p.added).toEqual([]);
  });

  it('adds the path into a new one through a matrix [sx 0 0 sy tx ty]', () => {
    const p = browserPath('M0 0L1 1', { sx: 2, sy: 3, tx: 4, ty: 5 }) as unknown as FakePath;
    expect(p.d).toBeUndefined();
    expect(p.added).toHaveLength(1);
    expect(p.added[0]!.p.d).toBe('M0 0L1 1');
    expect((p.added[0]!.m as FakeMatrix).init).toEqual([2, 0, 0, 3, 4, 5]);
  });

  it('tries a font that failed to load again on the next change, not every frame', async () => {
    const load = vi.mocked(ensureFonts);
    load.mockClear();
    load.mockResolvedValueOnce(false);
    const st = useEditor.getState();
    st.addObject({
      type: 'text',
      x: 0,
      y: 0,
      rot: 0,
      flip: false,
      text: 'Hi',
      font: 'caffeine_KOR',
      size: 20,
      color: [0, 0, 0],
      arch: 0,
      filled: true,
      outline: false,
      outlineColor: [0, 0, 0],
      outlineW: 1.5,
      shadow: false,
      shadowColor: [0, 0, 0],
    });
    make();
    await Promise.resolve();
    await Promise.resolve();
    expect(load).toHaveBeenCalledTimes(1);
    runFrame();
    runFrame();
    expect(load).toHaveBeenCalledTimes(1); // frames do not retry
    useEditor.getState().setName('again'); // a change does
    await Promise.resolve();
    await Promise.resolve();
    expect(load).toHaveBeenCalledTimes(2);
    useEditor.getState().setName('and again'); // it loaded, so no more
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('tries a font that failed to load again when the browser comes back online (#126)', async () => {
    const load = vi.mocked(ensureFonts);
    load.mockClear();
    load.mockResolvedValueOnce(false);
    useEditor.getState().addObject({
      type: 'text',
      x: 0,
      y: 0,
      rot: 0,
      flip: false,
      text: 'Hi',
      font: 'caffeine_KOR',
      size: 20,
      color: [0, 0, 0],
      arch: 0,
      filled: true,
      outline: false,
      outlineColor: [0, 0, 0],
      outlineW: 1.5,
      shadow: false,
      shadowColor: [0, 0, 0],
    });
    make();
    await Promise.resolve();
    await Promise.resolve();
    expect(load).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('online'));
    await Promise.resolve();
    await Promise.resolve();
    expect(load).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new Event('online')); // it loaded, so no more
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('a change that keeps the objects list (a tool) does not look through the objects (#26)', () => {
    const load = vi.mocked(ensureFonts);
    load.mockClear();
    load.mockResolvedValue(true);
    make();
    const objects = useEditor.getState().doc.objects;
    const spy = vi.spyOn(objects, Symbol.iterator);
    useEditor.getState().setTool('shape');
    expect(useEditor.getState().doc.objects).toBe(objects);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
