import { beforeAll, describe, expect, it } from 'vitest';
import type { Geom } from '../../src/index';
import { assemblePlan, CORPUS_FRAME } from '../../src/index';
import { DEFAULT_SATIN } from '../../src/satin/types';
import { DEFAULT_STROKE } from '../../src/elements/stroke';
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
});
