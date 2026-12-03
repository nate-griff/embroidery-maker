import { describe, expect, it } from 'vitest';
import type { Pt } from '../../src/geometry/point';
import { KNOCK, knockMask, tracedDropped } from '../../src/picture/knock';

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
