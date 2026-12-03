import { describe, expect, it } from 'vitest';
import { cloneDoc, cloneObjects } from '../../src/doc/clone';
import type { BitmapObject } from '../../src/doc/model';
import { bitmapObj } from '../canvas/bitmapObj';
import { docOf, square } from '../plan/fixtures';

describe('cloneObjects', () => {
  it("shares a picture's labels, frozen, and copies the rest", () => {
    const o = bitmapObj(2, 2, [0, 1, -1, 1]);
    const [c] = cloneObjects([o]) as [BitmapObject];
    expect(c.labels).toBe(o.labels);
    expect(Object.isFrozen(c.labels)).toBe(true);
    expect(c).not.toBe(o);
    expect(c.palette).not.toBe(o.palette);
    expect(c.palette).toEqual(o.palette);
    expect(Object.keys(c)).toEqual(Object.keys(o));
  });

  it('every copy of a doc with a picture carries the same labels array', () => {
    const doc = docOf([square(), bitmapObj(2, 2, [0, 1, -1, 1], { id: 3 })]);
    const a = cloneDoc(doc).objects[1] as BitmapObject;
    const b = cloneDoc(cloneDoc(doc)).objects[1] as BitmapObject;
    expect(a.labels).toBe(b.labels);
  });
});
