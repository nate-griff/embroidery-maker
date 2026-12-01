import { describe, expect, it } from 'vitest';
import {
  CORPUS_FRAME,
  DEFAULT_FILL,
  DEFAULT_FRAME,
  PathEdge,
  PIXELS_PER_MM,
} from '../../src/fill/types';

describe('fill frames and defaults', () => {
  it('has the F§0 frames', () => {
    expect(DEFAULT_FRAME).toEqual({ originMM: { x: 0, y: 0 }, pxPerMM: 96 / 25.4 });
    expect(CORPUS_FRAME).toEqual({ originMM: { x: -50, y: -50 }, pxPerMM: 3.779528 });
    expect(PIXELS_PER_MM).toBe(96 / 25.4);
  });
  it('has the F§1 defaults, frozen', () => {
    expect(DEFAULT_FILL.runningStitchToleranceMM).toBe(0.2);
    expect(DEFAULT_FILL.rowSpacingMM).toBe(0.25);
    expect(DEFAULT_FILL.maxStitchLengthMM).toBe(4);
    expect(DEFAULT_FILL.staggers).toBe(4);
    expect(DEFAULT_FILL.underlayAnglesDeg).toBeNull();
    expect(Object.isFrozen(DEFAULT_FILL.pullCompMM)).toBe(true);
    expect(Object.isFrozen(DEFAULT_FILL.lockStart)).toBe(true);
  });
});

describe('PathEdge (TF:38-70)', () => {
  const a = [1, 2] as const;
  const b = [3, 4] as const;
  it('classifies keys by prefix', () => {
    for (const k of ['outline', 'outline-3', 'extra', 'extra-1', 'initial', 'outline-start2']) {
      const e = new PathEdge([a, b], k);
      expect(e.isOutline(), k).toBe(true);
      expect(e.isSegment(), k).toBe(false);
    }
    const seg = new PathEdge([a, b], 'segment');
    expect(seg.isSegment() && seg.isOriginalSegment() && !seg.isOutline()).toBe(true);
    const seg3 = new PathEdge([a, b], 'segment-3');
    expect(seg3.isSegment() && !seg3.isOriginalSegment()).toBe(true);
    const collapsed = new PathEdge([a, b], 'collapsed');
    expect(collapsed.isSegment() || collapsed.isOutline()).toBe(false);
  });
  it('compares nodes in either order and the key', () => {
    const e = new PathEdge([a, b], 'outline');
    expect(e.equals(new PathEdge([b, a], 'outline'))).toBe(true);
    expect(e.equals(new PathEdge([a, b], 'extra'))).toBe(false);
    expect(e.equals(new PathEdge([a, [3, 5]], 'outline'))).toBe(false);
    expect(new PathEdge([[0, 1], b], 'x').equals(new PathEdge([b, [-0, 1]], 'x'))).toBe(true);
  });
});
