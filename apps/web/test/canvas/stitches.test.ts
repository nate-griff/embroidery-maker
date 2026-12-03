import { describe, expect, it } from 'vitest';
import { drawObject, type DrawDeps } from '../../src/canvas/draw';
import { hit, topHit } from '../../src/canvas/geometry';
import { drawStitches, stitchPathData } from '../../src/canvas/stitches';
import type { TextMeasurer } from '../../src/canvas/textLayout';
import { stitchesObj } from './stitchesObj';
import { recordingContext } from './recordingContext';

const measure: TextMeasurer = { width: (t) => t.length * 5 };

const nums = (d: string) => d.match(/[ML]|-?[\d.]+/g)!.map((t) => (/[ML]/.test(t) ? t : +t));

describe('stitchPathData', () => {
  it('turns jumps, trims and colour changes into move/line commands, one string per colour', () => {
    const blocks = stitchPathData(stitchesObj());
    expect(blocks).toHaveLength(2);
    expect(nums(blocks[0]!)).toEqual(['M', 0, 0, 'L', 1, 0, 'L', 2, 0, 'M', 3, 1, 'L', 4, 1]);
    expect(nums(blocks[1]!)).toEqual(['M', 0, 0, 'L', 0, 2]);
  });
});

describe('drawStitches', () => {
  const make = () => {
    const calls: string[] = [];
    const deps: DrawDeps = {
      measure,
      path: (d) => {
        calls.push(d);
        return {} as Path2D;
      },
    };
    return { calls, deps };
  };

  it('strokes each colour block in its colour, 0.45 / scale wide, black when it has no colour', () => {
    const { deps } = make();
    const o = stitchesObj({ data: [...stitchesObj().data, 0, 0, 3, 5, 5, 0, 6, 6, 0] });
    const r = recordingContext(measure);
    drawStitches(r.ctx, o, deps);
    const strokes = r.of('stroke');
    expect(strokes).toHaveLength(3);
    expect(strokes.map((c) => c.state.strokeStyle)).toEqual([
      'rgb(200,30,40)',
      'rgb(20,80,200)',
      'rgb(0,0,0)',
    ]);
    expect(strokes.every((c) => c.state.lineWidth === 0.45 / 1.5)).toBe(true);
    expect(r.of('scale')[0]!.args).toEqual([1.5, 1.5]);
  });

  it('builds the paths once per data array and path factory', () => {
    const { calls, deps } = make();
    const o = stitchesObj();
    const r = recordingContext(measure);
    drawObject(r.ctx, o, deps);
    expect(calls).toHaveLength(2);
    drawObject(r.ctx, o, deps);
    expect(calls).toHaveLength(2);
    expect(r.of('stroke')).toHaveLength(4);
  });
});

describe('hit on stitches', () => {
  it('finds the object by its scaled box', () => {
    const o = stitchesObj(); // 6 x 3 mm
    expect(hit(o, 0, 0, measure)).toBe(true);
    expect(hit(o, 3, 0, measure)).toBe(true);
    expect(hit(o, 4, 0, measure)).toBe(false);
    expect(hit(o, 0, 2.5, measure)).toBe(false);
    expect(topHit([o], 0, 0, measure)).toBe(o);
  });

  it('follows a rotated object', () => {
    const o = stitchesObj({ rot: 90 });
    expect(hit(o, 0, 2.9, measure)).toBe(true);
    expect(hit(o, 2.9, 0, measure)).toBe(false);
  });
});
