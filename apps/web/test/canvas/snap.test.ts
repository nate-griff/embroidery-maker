import { describe, expect, it } from 'vitest';
import { snapAngle, snapMove } from '../../src/canvas/snap';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import { hoopById, type ShapeObject } from '../../src/doc/model';
import { layoutView, type View } from '../../src/canvas/view';

const fake: TextMeasurer = { width: (t) => t.length * 50 };
const hoop = hoopById('medium');
const view: View = layoutView(
  { w: 800, h: 600, s: 1, ox: 0, oy: 0, zoom: 1, panX: 0, panY: 0, coarse: false },
  hoop,
);
const box = (over: Partial<ShapeObject> = {}): ShapeObject => ({
  id: 1,
  type: 'shape',
  x: 0,
  y: 0,
  rot: 0,
  kind: 'square',
  w: 10,
  h: 10,
  color: [0, 0, 0],
  filled: true,
  outline: false,
  outlineColor: [0, 0, 0],
  outlineW: 1,
  ...over,
});

describe('snapMove', () => {
  it('snaps to the hoop centre within 7 screen px and returns a guide', () => {
    const r = snapMove(box({ y: 20 }), 5 / view.s, 0, [], hoop, view, fake);
    expect(r.x).toBeCloseTo(0, 9);
    expect(r.guides).toEqual([{ x: 0, y: null }]);
  });

  it('does not snap 9 screen px away', () => {
    const dx = 9 / view.s;
    const r = snapMove(box(), dx, 20, [], hoop, view, fake);
    expect(r.x).toBeCloseTo(dx, 9);
    expect(r.guides).toEqual([]);
  });

  it('snaps to another object edge and to the hoop edge', () => {
    const other = box({ id: 2, x: 30, y: 40 }); // left edge at 25
    const r = snapMove(box({ x: 10 }), 9.9, 0, [other], hoop, view, fake); // right edge 24.9 -> 25
    expect(r.x).toBeCloseTo(10, 9);
    expect(r.guides[0]!.x).toBeCloseTo(25, 9);
    const edge = snapMove(box(), 0, hoop.h / 2 - 5 + 0.5, [], hoop, view, fake); // bottom edge 0.5 mm shy
    expect(edge.y).toBeCloseTo(hoop.h / 2 - 5, 9);
  });

  it('ignores hidden objects', () => {
    const other = box({ id: 2, x: 30, hidden: true });
    const r = snapMove(box({ x: 10, y: 20 }), 9.9, 0, [other], hoop, view, fake);
    expect(r.guides).toEqual([]);
  });
});

describe('snapAngle', () => {
  it('snaps within 5 degrees to the right angles', () => {
    expect(snapAngle(87)).toBe(90);
    expect(snapAngle(80)).toBe(80);
    expect(snapAngle(-178)).toBe(-180);
    expect(snapAngle(3)).toBe(0);
  });
});
