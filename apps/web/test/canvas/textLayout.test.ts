import { describe, expect, it } from 'vitest';
import {
  bumpFontEpoch,
  cachedLayout,
  textLayout,
  type TextMeasurer,
} from '../../src/canvas/textLayout';
import type { TextObject } from '../../src/doc/model';

const fake: TextMeasurer = { width: (text) => text.length * 50 };

const text = (over: Partial<TextObject> = {}): TextObject => ({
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
  ...over,
});

describe('textLayout', () => {
  it('straight line follows the legacy formulas', () => {
    const L = textLayout(text(), fake);
    // k = 0.2, no pad. width("AB") = 100, so left = right = 50 and asc = desc = 45 (legacy fallbacks).
    // w = (50 + 50) * 0.2 + 1 = 21;  h = (45 + 45) * 0.2 + 1 = 19.
    expect(L.straight).toBe(true);
    expect(L.w).toBeCloseTo(21, 9);
    expect(L.h).toBeCloseTo(19, 9);
    expect(L.dx).toBeCloseTo(0, 9);
    expect(L.dy).toBeCloseTo(0, 9);
    expect(L.chars).toEqual([]);
  });

  it('uses the measurer ink bounds when it has them', () => {
    const m: TextMeasurer = {
      width: (t) => t.length * 50,
      bounds: () => ({ asc: 70, desc: 10, left: 40, right: 60 }),
    };
    const L = textLayout(text(), m);
    // w = (40 + 60) * 0.2 + 1 = 21;  h = (70 + 10) * 0.2 + 1 = 17;  dx = -(60 - 40) / 2 * 0.2 = -2;  dy = -(10 - 70) / 2 * 0.2 = 6.
    expect(L.w).toBeCloseTo(21, 9);
    expect(L.h).toBeCloseTo(17, 9);
    expect(L.dx).toBeCloseTo(-2, 9);
    expect(L.dy).toBeCloseTo(6, 9);
  });

  it('outline and shadow add padding', () => {
    const L = textLayout(text({ outline: true, outlineW: 2, shadow: true }), fake);
    // pad = 2 + 20 * 0.08 = 3.6, so w = 21 + 7.2.
    expect(L.w).toBeCloseTo(28.2, 9);
  });

  it('letter spacing places each letter', () => {
    const L = textLayout(text({ spacing: 10 }), fake);
    // Widths 50, 50, gap 10: W = 110, letters at x = -30 and +30; box x -58..58 (3 padding), y -50..50.
    expect(L.chars.map((c) => c.x)).toEqual([-30, 30]);
    expect(L.w).toBeCloseTo(116 * 0.2, 9);
    expect(L.h).toBeCloseTo(100 * 0.2, 9);
  });

  it('a second line grows the height by the legacy line factor (118)', () => {
    const one = textLayout(text({ spacing: 1 }), fake);
    const two = textLayout(text({ text: 'A\nB', spacing: 1 }), fake);
    expect(two.h - one.h).toBeCloseTo(118 * 0.2, 9);
    expect(two.chars.map((c) => c.y)).toEqual([-59, 59]);
  });

  it('arch bends the letters', () => {
    const up = textLayout(text({ arch: 50 }), fake);
    // W = 100, span = pi / 2, R = 63.66: both letters sit at th = +-0.3927, y = R (1 - cos th) = 4.84.
    expect(up.straight).toBe(false);
    expect(up.chars).toHaveLength(2);
    for (const c of up.chars) expect(c.y).toBeCloseTo(4.846, 2);
    expect(up.chars[0]!.x).toBeCloseTo(-up.chars[1]!.x, 9);
    const down = textLayout(text({ arch: -50 }), fake);
    for (const c of down.chars) expect(c.y).toBeCloseTo(-4.846, 2);
  });

  it('a radius lays letters on a circle around the object centre', () => {
    const L = textLayout(text({ arch: 100, radius: 30 }), fake);
    expect(L.chars).toHaveLength(2);
    expect(L.cx).toBeDefined();
    for (const c of L.chars) expect(Math.hypot(c.x, c.y) * 0.2).toBeCloseTo(30, 6);
  });

  it('empty text measures as one space, like legacy, without throwing', () => {
    for (const o of [
      text({ text: '' }),
      text({ text: '', arch: 40 }),
      text({ text: '', spacing: 5 }),
    ]) {
      const L = textLayout(o, fake);
      expect(Number.isFinite(L.w)).toBe(true);
      expect(Number.isFinite(L.h)).toBe(true);
    }
    const straight = textLayout(text({ text: '' }), fake);
    expect(straight.chars).toEqual([]);
    expect(straight.w).toBeCloseTo(11, 9); // width(" ") = 50 -> 50 * 0.2 + 1
  });
});

describe('cachedLayout', () => {
  const counting = () => {
    let calls = 0;
    const m: TextMeasurer = {
      width: (t) => {
        calls++;
        return t.length * 50;
      },
    };
    return { m, calls: () => calls };
  };

  it('lays the same object out once', () => {
    const { m, calls } = counting();
    const o = text();
    const a = cachedLayout(o, m);
    const n = calls();
    expect(n).toBeGreaterThan(0);
    expect(cachedLayout(o, m)).toBe(a);
    expect(calls()).toBe(n);
  });

  it('a clone of the object (as every store edit makes) hits the cache (#26)', () => {
    const { m, calls } = counting();
    const o = text();
    const a = cachedLayout(o, m);
    const n = calls();
    expect(cachedLayout(structuredClone(o), m)).toBe(a);
    expect(cachedLayout({ ...structuredClone(o), x: 40, rot: 90 }, m)).toBe(a); // a move is not a layout change
    expect(calls()).toBe(n);
  });

  it('measures again when a layout field changes', () => {
    const { m, calls } = counting();
    const o = text();
    cachedLayout(o, m);
    const n = calls();
    o.size = 30;
    cachedLayout(o, m);
    expect(calls()).toBeGreaterThan(n);
  });

  it('measures again after the font epoch is bumped', () => {
    const { m, calls } = counting();
    const o = text();
    cachedLayout(o, m);
    const n = calls();
    bumpFontEpoch();
    cachedLayout(o, m);
    expect(calls()).toBeGreaterThan(n);
  });
});
