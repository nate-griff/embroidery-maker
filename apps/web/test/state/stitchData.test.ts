// I1 (Stage 8c fix wave): a stitch object's data keeps its identity through every doc copy, so the
// board's path cache and the plan key's per-list hash keep hitting while you edit.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DrawDeps } from '../../src/canvas/draw';
import { drawStitches } from '../../src/canvas/stitches';
import { cloneDoc } from '../../src/doc/clone';
import { parseDesign, serializeDesign } from '../../src/doc/file';
import type { ShapeObject, StitchesObject } from '../../src/doc/model';
import { planKey } from '../../src/plan/key';
import { resetEditor, useEditor } from '../../src/state/store';
import { newStitchesObj } from '../canvas/stitchesObj';
import { recordingContext } from '../canvas/recordingContext';

const st = () => useEditor.getState();
const measure = { width: (t: string) => t.length * 5 };
const shape: Omit<ShapeObject, 'id'> = {
  type: 'shape',
  x: 30,
  y: 0,
  rot: 0,
  kind: 'circle',
  w: 20,
  h: 20,
  color: [1, 2, 3],
  filled: true,
  outline: false,
  outlineColor: [0, 0, 0],
  outlineW: 1.5,
};

const stitchesIn = () => st().doc.objects.find((o) => o.type === 'stitches') as StitchesObject;

function setup() {
  const sid = st().addObject(newStitchesObj());
  const hid = st().addObject(shape);
  const data = stitchesIn().data;
  return { sid, hid, data };
}

function pathCounter() {
  let n = 0;
  const deps: DrawDeps = {
    measure,
    path: () => {
      n++;
      return {} as Path2D;
    },
  };
  const draw = () => drawStitches(recordingContext(measure).ctx, stitchesIn(), deps);
  return { deps, draw, count: () => n };
}

beforeEach(() => {
  localStorage.clear();
  resetEditor();
});

describe('stitch data identity', () => {
  it('is frozen once on the board', () => {
    const { data } = setup();
    expect(Object.isFrozen(data)).toBe(true);
    expect(() => (data as number[]).push(1)).toThrow();
  });

  it('keeps its identity when you move the stitches, another object, or edit its panel', () => {
    const { sid, hid, data } = setup();
    const at = (id: number) => (d: { objects: { id: number; x: number; y: number }[] }) =>
      d.objects.find((o) => o.id === id)!;
    st().change('move', (d) => void (at(sid)(d).x += 5));
    st().mutate((d) => void (at(sid)(d).x += 5));
    expect(stitchesIn().x).toBe(10);
    expect(stitchesIn().data).toBe(data);
    st().change('move', (d) => void (at(hid)(d).x += 5));
    st().mutate((d) => void (at(hid)(d).y += 5));
    expect(stitchesIn().data).toBe(data);
    st().change(null, (d) => {
      const o = at(sid)(d) as unknown as StitchesObject;
      o.scale = 2;
      o.colors[0] = [9, 9, 9];
    });
    expect(stitchesIn().data).toBe(data);
    expect(stitchesIn().scale).toBe(2);
  });

  it('keeps its identity through undo, redo and duplicate', () => {
    const { sid, data } = setup();
    st().change(null, (d) => void (d.objects.find((o) => o.id === sid)!.x = 40));
    st().undo();
    expect(stitchesIn().x).toBe(0);
    expect(stitchesIn().data).toBe(data);
    st().redo();
    expect(stitchesIn().x).toBe(40);
    expect(stitchesIn().data).toBe(data);
    st().setSel([sid]);
    st().duplicateSelected();
    const copies = st().doc.objects.filter((o) => o.type === 'stitches') as StitchesObject[];
    expect(copies).toHaveLength(2);
    expect(copies[1]!.data).toBe(data);
  });

  it('reuses the cached paths across edits', () => {
    const { sid, hid } = setup();
    const p = pathCounter();
    p.draw();
    const first = p.count();
    expect(first).toBe(2);
    st().change('move', (d) => void (d.objects.find((o) => o.id === sid)!.x += 1));
    p.draw();
    st().mutate((d) => void (d.objects.find((o) => o.id === hid)!.x += 1));
    p.draw();
    st().undo();
    p.draw();
    expect(p.count()).toBe(first);
  });

  it("hashes a list's data once for the plan key, and the key still follows edits", () => {
    const { sid, data } = setup();
    const spy = vi.spyOn(JSON, 'stringify');
    const k1 = planKey(st().doc);
    st().change(null, (d) => void (d.objects.find((o) => o.id === sid)!.x += 1));
    const k2 = planKey(st().doc);
    st().undo();
    const k3 = planKey(st().doc);
    const hashedData = spy.mock.calls.filter((c) => c[0] === data).length;
    spy.mockRestore();
    expect(hashedData).toBeLessThanOrEqual(1);
    expect(k2).not.toBe(k1);
    expect(k3).toBe(k1);
  });

  it('gives equal data in two lists one key, and different data another', () => {
    setup();
    const doc = st().doc;
    const same = {
      ...doc,
      objects: doc.objects.map((o) =>
        o.type === 'stitches' ? { ...o, data: [...(o as StitchesObject).data] } : o,
      ),
    };
    expect(planKey(same)).toBe(planKey(doc));
    const other = {
      ...doc,
      objects: doc.objects.map((o) =>
        o.type === 'stitches' ? { ...o, data: [...(o as StitchesObject).data, 1, 1, 0] } : o,
      ),
    };
    expect(planKey(other)).not.toBe(planKey(doc));
  });
});

describe('history snapshots share no mutable state', () => {
  it('an edit after undo leaves the redo step as it was', () => {
    const { sid } = setup();
    st().change(null, (d) => {
      (d.objects.find((o) => o.id === sid) as unknown as StitchesObject).colors[0] = [7, 7, 7];
    });
    st().undo();
    st().mutate((d) => {
      (d.objects.find((o) => o.id === sid) as unknown as StitchesObject).colors[0] = [1, 1, 1];
    });
    expect(stitchesIn().colors[0]).toEqual([1, 1, 1]);
    st().redo();
    expect(stitchesIn().colors[0]).toEqual([7, 7, 7]);
    st().undo();
    expect(stitchesIn().colors[0]).toEqual([1, 1, 1]);
  });

  it('a copy of the doc shares data but not colours or position', () => {
    setup();
    const doc = st().doc;
    const c = cloneDoc(doc);
    const a = doc.objects[0] as StitchesObject;
    const b = c.objects[0] as StitchesObject;
    expect(b.data).toBe(a.data);
    expect(b.colors).not.toBe(a.colors);
    expect(b.colors[0]).not.toBe(a.colors[0]);
    expect(Object.keys(b)).toEqual(Object.keys(a));
  });
});

describe('persistence', () => {
  it('a saved file reopens with the same stitches, frozen', () => {
    const { data } = setup();
    const { doc } = parseDesign(serializeDesign(st().doc));
    const o = doc.objects.find((q) => q.type === 'stitches') as StitchesObject;
    expect(o.data).toEqual(data);
    expect(Object.isFrozen(o.data)).toBe(true);
    st().loadDoc(doc);
    expect(planKey(st().doc)).toBe(planKey(cloneDoc(doc)));
  });
});
