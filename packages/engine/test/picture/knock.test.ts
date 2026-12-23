import { describe, expect, it } from 'vitest';
import { encodeLabels } from '../../src/design/rle';
import type { BitmapObject } from '../../src/design/types';
import type { Pt } from '../../src/geometry/point';
import { KNOCK, knockLabels, knockMask, tracedDropped, type Knock } from '../../src/picture/knock';

const W = 40;
const H = 40;
/** A label map of one background label 1 over everything, with `paint` writing other pixels. */
const grid = (paint: (set: (x: number, y: number, v: number) => void) => void): Int32Array => {
  const lab = new Int32Array(W * H).fill(1);
  paint((x, y, v) => {
    lab[y * W + x] = v;
  });
  return lab;
};
const hitRect = (x0: number, y0: number, x1: number, y1: number): Uint8Array => {
  const m = new Uint8Array(W * H);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * W + x] = 1;
  return m;
};
const count = (m: Uint8Array): number => m.reduce((n, v) => n + v, 0);

describe('knockMask', () => {
  it('keeps the legacy thresholds in one place', () => {
    expect(KNOCK).toEqual({
      lettersGrowMM: 0.7,
      boxPadMinMM: 0.8,
      boxPadFrac: 0.12,
      specInside: 0.3,
      specMaxBox: 3,
      haloInside: 0.5,
      haloPx: 2,
    });
  });

  it('letters clears exactly the hit', () => {
    const hit = hitRect(10, 10, 20, 20);
    const m = knockMask(
      grid(() => {}),
      W,
      H,
      hit,
      'letters',
      1e9,
    );
    expect(Array.from(m)).toEqual(Array.from(hit));
  });

  it('box also clears a half-inside speck, keeps a big half-inside region, clears a near speck', () => {
    // hit is x 10..19, y 10..19
    // the hit is x 10..19, y 10..19
    const lab = grid((set) => {
      // a big region (label 3, 100 px), half inside: x 10..29, y 10..14
      for (let y = 10; y < 15; y++) for (let x = 10; x < 30; x++) set(x, y, 3);
      // a 6-pixel speck (label 2), half inside: x 17..22, y 17
      for (let x = 17; x < 23; x++) set(x, 17, 2);
      // a 3-pixel speck (label 4) 1 px outside the hit: x 10..12, y 9
      for (let x = 10; x < 13; x++) set(x, 9, 4);
    });
    const hit = hitRect(10, 10, 20, 20);
    const m = knockMask(lab, W, H, hit, 'box', 50);
    const at = (x: number, y: number) => m[y * W + x];
    for (let x = 17; x < 23; x++) expect(at(x, 17)).toBe(1); // speck cleared whole
    expect(at(28, 12)).toBe(0); // the big region's far half stays
    for (let x = 10; x < 13; x++) expect(at(x, 9)).toBe(1); // halo speck within 2 px
    expect(count(m)).toBeGreaterThan(count(hit));
  });
});

describe('tracedDropped (I2: one true-area rule for the board and the planner)', () => {
  const P = (x: number, y: number): Pt => ({ x, y });
  const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [
    P(x0, y0),
    P(x1, y0),
    P(x1, y1),
    P(x0, y1),
  ];
  // an L, arms 2 wide: true area 76, bounding box 20 x 20 = 400
  const L: Pt[] = [P(0, 0), P(20, 0), P(20, 2), P(2, 2), P(2, 20), P(0, 20)];
  const box = rect(-1, -1, 9, 9); // 100 mm2, covers 32 mm2 of the L

  it('judges a concave shape by its true area, not its bounding box', () => {
    // true: covered 32 >= 30% of 76 and 76 <= 3 x 100, so it goes; by bounding boxes it would stay (400 > 300)
    expect(tracedDropped([L], box, 100)).toBe(true);
  });

  it('keeps a shape the box covers under 30% of', () => {
    expect(tracedDropped([L], rect(-1, -1, 3, 3), 16)).toBe(false);
  });

  it('keeps a shape more than 3 times the box even when the box covers it', () => {
    expect(tracedDropped([rect(0, 0, 10, 10)], rect(-1, -1, 11, 11), 20)).toBe(false);
  });

  it('subtracts holes from both areas, whichever way the rings wind', () => {
    // a 10 x 10 plate with a 8 x 8 hole: true area 36; the box covers the left half
    const ring = rect(0, 0, 10, 10);
    const hole = rect(1, 1, 9, 9).reverse();
    // the box covers 50 - 32 = 18 mm2 of it: 18 >= 0.3 * 36 and 36 <= 3 * 72, so it goes
    expect(tracedDropped([ring, hole], rect(-1, -1, 5, 11), 72)).toBe(true);
    // the plate alone (no hole) is 100 mm2 and 50 covered, but 100 > 3 * 24: it stays
    expect(tracedDropped([ring], rect(-1, -1, 5, 11), 24)).toBe(false);
  });

  it('counts the covered area through a hole', () => {
    const ring = rect(0, 0, 10, 10);
    const hole = rect(1, 1, 9, 9);
    // the box lies wholly inside the hole: nothing covered
    expect(tracedDropped([ring, hole], rect(3, 3, 7, 7), 16)).toBe(false);
  });
});

describe('knockLabels (#90: the planner side of clearing a picture)', () => {
  /** A `w` × `h` px picture, 1 px per mm, centred on the hoop, from a label map. */
  const pic = (lab: ArrayLike<number>, w: number, h: number, over: Partial<BitmapObject> = {}) =>
    ({
      id: 1,
      type: 'bitmap',
      x: 0,
      y: 0,
      rot: 0,
      w,
      h,
      mmW: w,
      palette: [
        [0, 0, 0],
        [200, 0, 0],
        [0, 200, 0],
        [0, 0, 200],
      ],
      labels: encodeLabels(lab),
      ...over,
    }) as BitmapObject;
  const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
  const cols = (lab: Int32Array, w: number, row: number) =>
    Array.from(lab.slice(row * w, row * w + w));

  it('clears the pixels under the region in a turned picture: the hoop top is a 90° picture’s left', () => {
    // 4 x 2 px; turned 90°, it stands 2 wide and 4 tall, and its local x runs down the hoop
    const o = pic(new Array(8).fill(0), 4, 2, { rot: 90 });
    const top: Knock = { mode: 'letters', region: [rect(-5, -5, 5, 0)], boxAreaMM2: 50 };
    const lab = knockLabels(o, [top]);
    expect(cols(lab, 4, 0)).toEqual([-1, -1, 0, 0]);
    expect(cols(lab, 4, 1)).toEqual([-1, -1, 0, 0]);
  });

  it('clears the mirrored pixels of a flipped picture', () => {
    const o = pic(new Array(8).fill(0), 4, 2, { flip: true });
    const left: Knock = { mode: 'letters', region: [rect(-5, -5, 0, 5)], boxAreaMM2: 50 };
    expect(cols(knockLabels(o, [left]), 4, 0)).toEqual([0, 0, -1, -1]);
    expect(cols(knockLabels(pic(new Array(8).fill(0), 4, 2), [left]), 4, 0)).toEqual([
      -1, -1, 0, 0,
    ]);
  });

  it('a moved and turned picture still clears what lies under the region in the hoop', () => {
    // 4 x 2 px at (10, 0), turned 180°: its local left half lies at hoop x 10..12
    const o = pic(new Array(8).fill(0), 4, 2, { x: 10, rot: 180 });
    const right: Knock = { mode: 'letters', region: [rect(10, -5, 20, 5)], boxAreaMM2: 50 };
    expect(cols(knockLabels(o, [right]), 4, 1)).toEqual([-1, -1, 0, 0]);
  });

  it('box clears whole specks mostly under it and halos hugging what went; far specks stay', () => {
    // 40 x 20 px over hoop x -20..20, y -10..10. The box covers hoop x 10..20 (columns 30 to 39).
    const w = 40;
    const h = 20;
    const lab = new Int32Array(w * h).fill(0);
    const set = (x0: number, y0: number, x1: number, y1: number, v: number) => {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) lab[y * w + x] = v;
    };
    set(28, 5, 30, 7, 1); // a 3 x 3 speck, a third of it under the box
    set(28, 12, 28, 18, 2); // a thin line two columns from the box: a halo
    set(2, 2, 3, 3, 3); // a far speck
    const o = pic(lab, w, h);
    // the box's own area sets the biggest speck that goes: 3 x 20 mm² = 60 px here
    const box: Knock = { mode: 'box', region: [rect(10, -10, 20, 10)], boxAreaMM2: 20 };
    const out = knockLabels(o, [box]);
    const at = (x: number, y: number) => out[y * w + x];
    expect(at(35, 10)).toBe(-1); // under the box
    for (let y = 5; y <= 7; y++) for (let x = 28; x <= 30; x++) expect(at(x, y)).toBe(-1);
    for (let y = 12; y <= 18; y++) expect(at(28, y)).toBe(-1);
    expect(at(2, 2)).toBe(3);
    expect(at(3, 3)).toBe(3);
    // the big background region is far over the speck limit, so only its part under the box goes
    expect(at(20, 10)).toBe(0);
    expect(at(29, 0)).toBe(0);
    // with letters, the same region clears only the pixels under it
    const letters = knockLabels(o, [{ ...box, mode: 'letters' }]);
    expect(letters[5 * w + 28]).toBe(1);
    expect(letters[12 * w + 28]).toBe(2);
    expect(letters[5 * w + 30]).toBe(-1);
  });

  it('a bigger box lets a bigger speck go: the limit is 3 × the biggest box', () => {
    const w = 40;
    const h = 20;
    const lab = new Int32Array(w * h).fill(0);
    for (let y = 2; y <= 11; y++) for (let x = 26; x <= 33; x++) lab[y * w + x] = 1; // 80 px
    const o = pic(lab, w, h);
    const region = [rect(10, -10, 20, 10)];
    const small: Knock = { mode: 'box', region, boxAreaMM2: 20 };
    const big: Knock = { mode: 'box', region: [rect(19, 9, 20, 10)], boxAreaMM2: 30 };
    expect(knockLabels(o, [small])[2 * w + 26]).toBe(1); // 80 px > 60: kept outside the box
    expect(knockLabels(o, [small, big])[2 * w + 26]).toBe(-1); // 80 px <= 90: the whole speck goes
  });
});
