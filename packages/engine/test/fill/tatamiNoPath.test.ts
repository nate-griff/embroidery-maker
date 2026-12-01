// Ruling R14: when findStitchPath raises NoPathError (the no-underpath branch's shortest path over
// a disconnected composed graph; upstream crashes there), tatamiFill takes the fallback outline
// run. No polygon input reaches that branch (a polygon's fill graph is always connected, and
// graph_make_valid's eulerize rejects a disconnected one first), so this file stubs findStitchPath.

import { describe, expect, it, vi } from 'vitest';
import { fallback, ShapeOutlines } from '../../src/fill/stitchGraph';
import { tatamiFill, type TatamiArgs } from '../../src/fill/tatami';
import type { Geom } from '../../src/geometry/geos';
import { NoPathError } from '../../src/graph/paths';
import { useCountingGeom } from '../helpers/countingGeom';
import { loadTrace, polygonFromTrace, toPt } from './traceFixtures';

const stub = vi.hoisted(() => ({ error: undefined as Error | undefined }));

vi.mock('../../src/fill/path', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../../src/fill/path')>();
  return {
    ...orig,
    findStitchPath: (...args: Parameters<typeof orig.findStitchPath>) => {
      if (stub.error !== undefined) throw stub.error;
      return orig.findStitchPath(...args);
    },
  };
});

const counter = useCountingGeom();
const geom = (): Geom => counter.geom();

function noUnderpathArgs(): TatamiArgs {
  const t = loadTrace('no-underpath');
  const p = t.input.params;
  return {
    angle: p.angle,
    rowSpacing: p.row_spacing,
    endRowSpacing: p.end_row_spacing,
    maxStitchLength: p.max_stitch_length,
    runningStitchLength: p.running_stitch_length,
    runningStitchTolerance: p.running_stitch_tolerance,
    staggers: p.staggers,
    skipLast: p.skip_last,
    start: toPt(t.input.start!),
    end: toPt(t.input.end!),
    underpath: p.underpath,
    gapFillRows: p.gap_fill_rows,
    pullCompPx: p.pull_compensation_px,
    pullCompPercent: p.pull_compensation_percent,
  };
}

describe('tatamiFill when the stitch path has no route (R14)', () => {
  it('takes the fallback outline run on NoPathError', () => {
    const g = geom();
    const t = loadTrace('no-underpath');
    const shape = polygonFromTrace(g, t);
    const outlines = new ShapeOutlines(g, shape);
    stub.error = new NoPathError('No path between source and target.');
    try {
      const a = noUnderpathArgs();
      const want = fallback(g, outlines, a.runningStitchLength, a.runningStitchTolerance);
      expect(tatamiFill(g, shape, a)).toEqual(want);
    } finally {
      stub.error = undefined;
      outlines.dispose();
      g.dispose(shape);
    }
  });

  it('lets any other error through', () => {
    const g = geom();
    const shape = polygonFromTrace(g, loadTrace('no-underpath'));
    stub.error = new Error('boom');
    try {
      expect(() => tatamiFill(g, shape, noUnderpathArgs())).toThrow('boom');
    } finally {
      stub.error = undefined;
      g.dispose(shape);
    }
  });

  it('runs the real path when nothing is stubbed', () => {
    const g = geom();
    const t = loadTrace('no-underpath');
    const shape = polygonFromTrace(g, t);
    try {
      expect(tatamiFill(g, shape, noUnderpathArgs()).length).toBe(t.stitches!.length);
    } finally {
      g.dispose(shape);
    }
  });
});
