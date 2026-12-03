import { describe, expect, it } from 'vitest';
import { KNOCK, knockMask } from '../../src/picture/knock';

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
