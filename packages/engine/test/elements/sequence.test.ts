import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Geom } from '../../src/index';
import { assemblePlan, CORPUS_FRAME } from '../../src/index';
import { DEFAULT_SATIN } from '../../src/satin/types';
import { stitchSatin } from '../../src/elements/satin';
import { stitchFill } from '../../src/elements/fill';
import { DEFAULT_FILL } from '../../src/fill/types';
import { DEFAULT_STROKE, stitchStroke } from '../../src/elements/stroke';
import { stitchElements, type EngineElement } from '../../src/elements/sequence';
import { harnessGeometry } from '../corpus/compare';

const color = { rgb: [10, 20, 30] as [number, number, number], name: 'c' };
const P = (x: number, y: number) => ({ x, y });
const stroke = (y: number, over: Partial<EngineElement> = {}): EngineElement =>
  ({
    kind: 'stroke',
    polylines: [[P(0, y), P(10, y)]],
    params: DEFAULT_STROKE,
    color,
    ...over,
  }) as EngineElement;

vi.mock('../../src/elements/stroke', async (orig) => {
  const mod = await orig<typeof import('../../src/elements/stroke')>();
  return { ...mod, stitchStroke: vi.fn(mod.stitchStroke) };
});

const realStitchStroke = (
  await vi.importActual<typeof import('../../src/elements/stroke')>('../../src/elements/stroke')
).stitchStroke;

let geom: Geom;
beforeAll(async () => {
  geom = await harnessGeometry();
});

describe('stitchElements', () => {
  it('trimAfter on the first of two strokes puts a trim between them', () => {
    const groups = stitchElements([stroke(0, { trimAfter: true }), stroke(5)], geom, CORPUS_FRAME);
    const cmds = assemblePlan(groups.flat()).records.map((r) => r.cmd);
    expect(cmds).toContain('trim');
    expect(groups[0]![0]!.trimAfter).toBe(true);
    expect(groups[1]![0]!.trimAfter).toBeUndefined();
  });

  it('stopAfter on a satin yields a stop', () => {
    const sp = (a: ReturnType<typeof P>, b: ReturnType<typeof P>) => ({
      start: a,
      segments: [{ kind: 'line' as const, to: b }],
      closed: false,
    });
    const satin: EngineElement = {
      kind: 'satin',
      subpaths: [sp(P(0, 0), P(20, 0)), sp(P(0, 4), P(20, 4))],
      params: DEFAULT_SATIN,
      color,
      stopAfter: true,
    };
    const groups = stitchElements([satin, stroke(10)], geom, CORPUS_FRAME);
    const last = groups[0]![groups[0]!.length - 1]!;
    expect(last.stopAfter).toBe(true);
    expect(assemblePlan(groups.flat()).records.map((r) => r.cmd)).toContain('stop');
  });

  it('an element with no groups sets nothing', () => {
    const empty = stroke(0, { polylines: [], trimAfter: true });
    expect(stitchElements([empty], geom, CORPUS_FRAME)).toEqual([[]]);
  });

  it('trimAfter and stopAfter go on the last group only', () => {
    const two = (over: Partial<EngineElement>) =>
      stroke(0, {
        polylines: [
          [P(0, 0), P(10, 0)],
          [P(0, 5), P(10, 5)],
        ],
        ...over,
      });
    const [t] = stitchElements([two({ trimAfter: true })], geom, CORPUS_FRAME);
    expect(t).toHaveLength(2);
    expect(t![0]!.trimAfter).toBeUndefined();
    expect(t![1]!.trimAfter).toBe(true);
    const [s] = stitchElements([two({ stopAfter: true })], geom, CORPUS_FRAME);
    expect(s![0]!.stopAfter).toBeUndefined();
    expect(s![1]!.stopAfter).toBe(true);
  });

  it('keeps flags a stitcher already set when the element has none', () => {
    vi.mocked(stitchStroke).mockImplementationOnce((polys, params, c) => {
      const g = realStitchStroke(polys, params, c);
      g[0]!.trimAfter = true;
      g[0]!.stopAfter = true;
      return g;
    });
    const [g] = stitchElements([stroke(0)], geom, CORPUS_FRAME);
    expect(g![0]!.trimAfter).toBe(true);
    expect(g![0]!.stopAfter).toBe(true);
  });

  // #46: these were only covered through the render tests and the text corpus.
  const lineSp = (a: ReturnType<typeof P>, b: ReturnType<typeof P>) => ({
    start: a,
    segments: [{ kind: 'line' as const, to: b }],
    closed: false,
  });

  it("passes a satin's command points to stitchSatin, beside the context it builds", () => {
    const start = P(10, 2);
    const end = P(4, 2);
    const satin: EngineElement = {
      kind: 'satin',
      subpaths: [lineSp(P(0, 0), P(20, 0)), lineSp(P(0, 4), P(20, 4))],
      params: DEFAULT_SATIN,
      color,
      startCommandPoint: start,
      endCommandPoint: end,
    };
    const [g] = stitchElements([satin], geom, CORPUS_FRAME);
    const want = stitchSatin(satin.subpaths, DEFAULT_SATIN, color, {
      startCommandPoint: start,
      endCommandPoint: end,
    }).groups;
    expect(g).toEqual(want);
    expect(g![0]!.stitches[0]).toMatchObject(start);
    // and with an element before it, the previous stitch goes in too
    const [, h] = stitchElements([stroke(-3), satin], geom, CORPUS_FRAME);
    const before = realStitchStroke([[P(0, -3), P(10, -3)]], DEFAULT_STROKE, color);
    const last = before[before.length - 1]!.stitches.at(-1)!;
    expect(h).toEqual(
      stitchSatin(satin.subpaths, DEFAULT_SATIN, color, {
        previousStitch: { x: last.x, y: last.y },
        startCommandPoint: start,
        endCommandPoint: end,
      }).groups,
    );
  });

  it('stitches a fill in the frame given, or at its own grid origin when it has one', () => {
    const rings = [[P(0.13, 0.07), P(9.13, 0.07), P(9.13, 6.07), P(0.13, 6.07)]];
    const fill = (over: Partial<EngineElement> = {}): EngineElement =>
      ({ kind: 'fill', rings, params: DEFAULT_FILL, color, ...over }) as EngineElement;
    const [inFrame] = stitchElements([fill()], geom, CORPUS_FRAME);
    expect(inFrame).toEqual(
      stitchFill(rings, DEFAULT_FILL, color, geom, { frame: CORPUS_FRAME }).groups,
    );
    const origin = P(0.1, 0.11);
    const [own] = stitchElements([fill({ gridOriginMM: origin })], geom, CORPUS_FRAME);
    expect(own).toEqual(
      stitchFill(rings, DEFAULT_FILL, color, geom, {
        frame: { ...CORPUS_FRAME, originMM: origin },
      }).groups,
    );
    // the origin really moves the rows (0.11 mm is not a multiple of the 0.25 mm row spacing)
    expect(own).not.toEqual(inFrame);
  });
});
