import { describe, expect, it } from 'vitest';
import { adjustShapeForPullCompensation } from '../../src/fill/pullComp';
import type { Geom } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import { useCountingGeom } from '../helpers/countingGeom';
import { loadTrace, polygonFromTrace, toPt, type TPt } from './traceFixtures';

const counter = useCountingGeom();
const geom = (): Geom => counter.geom();
const p = (x: number, y: number): Pt => ({ x, y });

function expectRings(ours: Pt[][], theirs: TPt[][], tol: number): void {
  expect(ours.map((r) => r.length)).toEqual(theirs.map((r) => r.length));
  for (let r = 0; r < theirs.length; r++) {
    for (let i = 0; i < theirs[r]!.length; i++) {
      expect(Math.abs(ours[r]![i]!.x - theirs[r]![i]![0]), `ring ${r} x ${i}`).toBeLessThanOrEqual(
        tol,
      );
      expect(Math.abs(ours[r]![i]!.y - theirs[r]![i]![1]), `ring ${r} y ${i}`).toBeLessThanOrEqual(
        tol,
      );
    }
  }
}

describe('adjustShapeForPullCompensation against the Ink/Stitch trace', () => {
  it('reproduces the pull-compensated heart (pullcomp)', () => {
    const g = geom();
    const t = loadTrace('pullcomp');
    const { angle, row_spacing, pull_compensation_px, pull_compensation_percent } = t.input.params;
    const shape = polygonFromTrace(g, t);
    try {
      const out = adjustShapeForPullCompensation(
        g,
        shape,
        angle,
        row_spacing,
        pull_compensation_px,
        pull_compensation_percent,
      );
      try {
        expectRings(g.rings(out), t.adjustedShape!, 1e-7);
      } finally {
        g.dispose(out);
      }
    } finally {
      g.dispose(shape);
    }
  });

  it('keeps and smooths a hole big enough to survive (holes helper)', () => {
    const g = geom();
    const a = loadTrace('holes').helpers!.adjust!;
    const [shell, ...holes] = a.polygon;
    const shape = g.polygon(
      shell!.map(toPt),
      holes.map((h) => h.map(toPt)),
    );
    try {
      const out = adjustShapeForPullCompensation(g, shape, a.angle, a.rowSpacing, a.px, a.percent);
      try {
        expect(a.rings.length).toBe(2);
        expectRings(g.rings(out), a.rings, 1e-7);
      } finally {
        g.dispose(out);
      }
    } finally {
      g.dispose(shape);
    }
  });
});

describe('adjustShapeForPullCompensation', () => {
  it('returns the input shape when the grating has no rows (a shape between rows)', () => {
    const g = geom();
    // thinner than one row spacing and placed between two row lines: no row hits it
    const sliver = g.polygon([p(0, 0.3), p(20, 0.3), p(20, 0.6), p(0, 0.6)]);
    try {
      const out = adjustShapeForPullCompensation(g, sliver, 0, 1, [1, 1], [0, 0]);
      try {
        expect(g.rings(out)).toEqual(g.rings(sliver));
      } finally {
        g.dispose(out);
      }
    } finally {
      g.dispose(sliver);
    }
  });
});
