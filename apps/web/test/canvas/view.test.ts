import { describe, expect, it } from 'vitest';
import { hoopById } from '../../src/doc/model';
import {
  layoutView,
  toMM,
  toScreen,
  zoomAt,
  zoomFit,
  ZOOM_STEP,
  type View,
} from '../../src/canvas/view';

const medium = hoopById('medium'); // 100 x 130 mm
const base = (over: Partial<View> = {}): View =>
  layoutView(
    { w: 800, h: 600, s: 1, ox: 0, oy: 0, zoom: 1, panX: 0, panY: 0, coarse: false, ...over },
    medium,
  );

describe('view', () => {
  it('fits the medium hoop in 800 x 600 with legacy padding', () => {
    // pad 40, topR 40, botR 28: base = min((800 - 80) / 100, (600 - 40 - 28 - 40) / 130) = 492 / 130
    // cy0 = 40 + (600 - 68) / 2 = 306
    const v = base();
    expect(v.s).toBeCloseTo(492 / 130, 12);
    expect(v.ox).toBe(400);
    expect(v.oy).toBe(306);
  });

  it('uses the touch padding and the phone bottom room', () => {
    // coarse: pad 30; width 600 < 680 so botR 62. base = min(540 / 100, (800 - 40 - 62 - 30) / 130)
    const v = layoutView(
      { w: 600, h: 800, s: 1, ox: 0, oy: 0, zoom: 1, panX: 0, panY: 0, coarse: true },
      medium,
    );
    expect(v.s).toBeCloseTo(Math.min(5.4, 668 / 130), 12);
    expect(v.oy).toBeCloseTo(40 + (800 - 40 - 62) / 2, 12);
  });

  it('zoomAt keeps the point under the cursor at the same mm', () => {
    const v = base();
    const [sx, sy] = [250, 180];
    const before = toMM(v, sx, sy);
    const z = zoomAt(v, medium, sx, sy, ZOOM_STEP);
    expect(z.zoom).toBeCloseTo(ZOOM_STEP, 12);
    const after = toMM(z, sx, sy);
    expect(after[0]).toBeCloseTo(before[0], 9);
    expect(after[1]).toBeCloseTo(before[1], 9);
    // and a re-layout from the stored zoom and pan agrees
    const again = layoutView(z, medium);
    expect(again.s).toBeCloseTo(z.s, 12);
    expect(again.ox).toBeCloseTo(z.ox, 9);
    expect(again.oy).toBeCloseTo(z.oy, 9);
  });

  it('keeps the zoom within 0.5 to 12 after 20 steps either way', () => {
    let v = base();
    for (let i = 0; i < 20; i++) v = zoomAt(v, medium, 300, 300, ZOOM_STEP);
    expect(v.zoom).toBe(12);
    for (let i = 0; i < 40; i++) v = zoomAt(v, medium, 300, 300, 1 / ZOOM_STEP);
    expect(v.zoom).toBe(0.5);
  });

  it('zoomFit restores zoom 1 and no pan', () => {
    const z = zoomAt(base(), medium, 100, 100, 3);
    const f = zoomFit(z, medium);
    expect(f).toEqual(base());
  });

  it('toMM undoes toScreen', () => {
    const v = zoomAt(base(), medium, 120, 90, 2.2);
    for (const p of [
      [0, 0],
      [-31.5, 44.25],
      [50, -65],
    ] as const) {
      const [sx, sy] = toScreen(v, p[0], p[1]);
      const [x, y] = toMM(v, sx, sy);
      expect(x).toBeCloseTo(p[0], 9);
      expect(y).toBeCloseTo(p[1], 9);
    }
  });
});
