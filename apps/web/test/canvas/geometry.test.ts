import { describe, expect, it, vi } from 'vitest';
import { inkTextShape } from '../../src/canvas/inkText';
import { ensureFont, inkFont } from '../../src/canvas/fonts';
import { diskFetch } from '../plan/diskFetch';
import { inkObj } from './inkObj';
import { stitchesObj } from './stitchesObj';
import {
  aabb,
  hit,
  objBox,
  selectionBox,
  toLocal,
  toWorld,
  topHit,
  unionBox,
} from '../../src/canvas/geometry';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import type { DesignObject, ShapeObject, TextObject } from '../../src/doc/model';

vi.mock('../../src/fonts/load', async (orig) => {
  const m = await orig<typeof import('../../src/fonts/load')>();
  return { ...m, loadInkstitchFont: (id: string) => m.loadInkstitchFont(id, diskFetch) };
});

const fake: TextMeasurer = { width: (t) => t.length * 50 };

const shape = (over: Partial<ShapeObject> = {}): ShapeObject => ({
  id: 1,
  type: 'shape',
  x: 0,
  y: 0,
  rot: 0,
  kind: 'square',
  w: 10,
  h: 20,
  color: [0, 0, 0],
  filled: true,
  outline: false,
  outlineColor: [0, 0, 0],
  outlineW: 2,
  ...over,
});

describe('geometry', () => {
  it('toWorld(toLocal(p)) round-trips with rotation and flip', () => {
    const o = shape({ x: 12, y: -7, rot: 37, flip: true });
    for (const [x, y] of [
      [0, 0],
      [30, 5],
      [-8.5, 22],
    ] as const) {
      const [lx, ly] = toLocal(o, x, y);
      const [wx, wy] = toWorld({ ...o, flip: false }, o.flip ? -lx : lx, ly);
      expect(wx).toBeCloseTo(x, 9);
      expect(wy).toBeCloseTo(y, 9);
    }
  });

  it('flip mirrors local x', () => {
    expect(toLocal(shape({ flip: true }), 3, 4)).toEqual([-3, 4]);
  });

  it('objBox adds half the outline width on each side of a shape', () => {
    expect(objBox(shape({ outline: true, outlineW: 2 }), fake)).toEqual({ w: 12, h: 22 });
    expect(objBox(shape(), fake)).toEqual({ w: 10, h: 20 });
  });

  it('hit is true at the centre and false 1 mm outside the box', () => {
    const o = shape({ x: 5, y: 5 });
    expect(hit(o, 5, 5, fake)).toBe(true);
    expect(hit(o, 5 + 5 + 1, 5, fake)).toBe(false);
    expect(hit(o, 5, 5 + 10 + 1, fake)).toBe(false);
    expect(hit(o, 5 + 5 + 0.5, 5, fake)).toBe(false);
    expect(hit(o, 5 + 5 - 0.5, 5, fake)).toBe(true);
  });

  it('pad widens the hit zone', () => {
    const o = shape();
    expect(hit(o, 6, 0, fake)).toBe(false);
    expect(hit(o, 6, 0, fake, 2)).toBe(true);
  });

  it('hit follows rotation', () => {
    const o = shape({ rot: 90 }); // 10 x 20 turned: now 20 wide, 10 tall in the world
    expect(hit(o, 9, 0, fake)).toBe(true);
    expect(hit(o, 0, 9, fake)).toBe(false);
  });

  it('an unknown object type never hits, and hidden objects are skipped', () => {
    const op = { id: 9, type: 'mystery', x: 0, y: 0 } as unknown as DesignObject;
    expect(hit(op, 0, 0, fake)).toBe(false);
    const hidden = shape({ id: 2, hidden: true });
    expect(topHit([hidden], 0, 0, fake)).toBeNull();
  });

  it('topHit returns the last (front-most) hit', () => {
    const a = shape({ id: 1 });
    const b = shape({ id: 2, x: 2 });
    const far = shape({ id: 3, x: 100 });
    expect(topHit([a, b, far], 1, 0, fake)?.id).toBe(2);
    expect(topHit([b, a], 1, 0, fake)?.id).toBe(1);
    expect(topHit([a, b, far], 50, 50, fake)).toBeNull();
  });

  it('aabb of a 90 degree rotated 10 x 20 shape is 20 x 10', () => {
    const [x0, y0, x1, y1] = aabb(shape({ rot: 90 }), fake);
    expect(x1 - x0).toBeCloseTo(20, 9);
    expect(y1 - y0).toBeCloseTo(10, 9);
  });

  it('unionBox spans every object', () => {
    const u = unionBox([shape({ x: -50 }), shape({ id: 2, x: 50, y: 30 })], fake);
    expect(u).toEqual([-55, -10, 55, 40]);
  });

  it('text uses its layout box', () => {
    const t: TextObject = {
      id: 1,
      type: 'text',
      x: 0,
      y: 0,
      rot: 0,
      text: 'AB',
      font: 'fredoka',
      size: 20,
      color: [0, 0, 0],
      arch: 0,
      filled: true,
      outline: false,
      outlineColor: [0, 0, 0],
      outlineW: 1.5,
      shadow: false,
      shadowColor: [0, 0, 0],
    };
    expect(objBox(t, fake)).toMatchObject({ w: 21, h: 19 });
    expect(hit(t, 10, 0, fake)).toBe(true);
    expect(hit(t, 11, 0, fake)).toBe(false);
  });

  describe('Sews best text', () => {
    it('uses the fallback layout until the font loads, then the engine letters', async () => {
      const before = objBox(inkObj(), fake); // the placement fallback (fake measurer)
      await ensureFont('caffeine_KOR');
      const font = inkFont('caffeine_KOR')!;
      const s = inkTextShape(inkObj(), font);
      expect(objBox(inkObj(), fake)).toEqual({ w: s.w, h: s.h, cx: s.cx, cy: s.cy });
      expect(objBox(inkObj(), fake)).not.toEqual(before);
    });

    it('hits inside the letters box and misses outside', async () => {
      await ensureFont('caffeine_KOR');
      const b = objBox(inkObj(), fake);
      expect(hit(inkObj(), b.cx!, b.cy!, fake)).toBe(true);
      expect(hit(inkObj(), b.cx! + b.w / 2 + 1, b.cy!, fake)).toBe(false);
    });
  });
});

describe('selectionBox (#125)', () => {
  it("takes in a Sews best word's outline band and shadow; the plain box is unchanged", async () => {
    await ensureFont('caffeine_KOR');
    const plain = inkObj();
    const b = objBox(plain, { width: (t) => t.length * 50 });
    expect(selectionBox(plain, { width: (t) => t.length * 50 })).toEqual(b);
    const o = inkObj({ outline: true, outlineW: 2, shadow: true });
    const s = selectionBox(o, { width: (t) => t.length * 50 });
    // the band reaches 1 mm past each side; the shadow moves 0.056 x 20 right and 0.08 x 20 down
    expect(s.w).toBeCloseTo(b.w + 2 + 1.12, 6);
    expect(s.h).toBeCloseTo(b.h + 2 + 1.6, 6);
    expect(s.cx).toBeCloseTo((b.cx || 0) + 0.56, 6);
    expect(s.cy).toBeCloseTo((b.cy || 0) + 0.8, 6);
    // and the hit test uses it: a point just past the letters' right edge now hits
    const x = (b.cx || 0) + b.w / 2 + 1.5;
    expect(hit(plain, x, b.cy || 0, { width: (t) => t.length * 50 })).toBe(false);
    expect(hit(o, x, b.cy || 0, { width: (t) => t.length * 50 })).toBe(true);
  });
});

describe('hit on stitches', () => {
  it('finds the object by its scaled box', () => {
    const o = stitchesObj(); // 6 x 3 mm
    expect(hit(o, 0, 0, fake)).toBe(true);
    expect(hit(o, 3, 0, fake)).toBe(true);
    expect(hit(o, 4, 0, fake)).toBe(false);
    expect(hit(o, 0, 2.5, fake)).toBe(false);
    expect(topHit([o], 0, 0, fake)).toBe(o);
  });

  it('follows a rotated object', () => {
    const o = stitchesObj({ rot: 90 });
    expect(hit(o, 0, 2.9, fake)).toBe(true);
    expect(hit(o, 2.9, 0, fake)).toBe(false);
  });
});
