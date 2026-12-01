// Issue #19: rail and rung classification must scale to long rails (Stage 5b generates them).
// Before the segment index, two 10k-vertex rails took about 15 s to classify, since every
// intersects / intersectionPoints / nearestPoints call scanned all segment pairs.
import { describe, expect, it } from 'vitest';
import { firstStitchApprox, stitchSatin } from '../../src/elements/satin';
import type { Pt } from '../../src/geometry/point';
import type { Subpath } from '../../src/geometry/svgPath';
import type { Thread } from '../../src/plan/types';
import { DEFAULT_SATIN } from '../../src/satin/types';

const color: Thread = { rgb: [200, 30, 40], name: 'red' };
const sp = (pts: readonly Pt[]): Subpath => ({
  start: pts[0]!,
  segments: pts.slice(1).map((to) => ({ kind: 'line' as const, to })),
  closed: false,
});

/** Two wavy rails 4 mm apart, 200 mm long, `n` vertices each, and `rungs` rungs across both. */
function longSatin(n: number, rungs: number): Subpath[] {
  const L = 200;
  const wave = (x: number): number => Math.sin(x / 7) * 2;
  const r1: Pt[] = [];
  const r2: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * L;
    r1.push({ x, y: wave(x) });
    r2.push({ x, y: wave(x) + 4 });
  }
  const out = [sp(r1), sp(r2)];
  for (let k = 0; k < rungs; k++) {
    const x = ((k + 0.5) / rungs) * L;
    out.push(
      sp([
        { x, y: wave(x) - 1 },
        { x: x + 0.1, y: wave(x) + 5 },
      ]),
    );
  }
  return out;
}

describe('long satin rails (issue #19)', () => {
  it('classifies two 10k-vertex rails with 100 rungs in under 1 s', () => {
    const subpaths = longSatin(10_000, 100);
    const t0 = performance.now();
    const first = firstStitchApprox(subpaths, DEFAULT_SATIN);
    const ms = performance.now() - t0;
    expect(first).toEqual({ x: 0, y: 0 });
    expect(ms).toBeLessThan(1000);
  }, 60_000);

  // the whole element path also cuts sections (nearestPoints, intersectionPoints and the linear
  // `project` per rung and rail) and stitches: about 0.5 s here, 15.5 s before the index; the
  // looser bound keeps a loaded machine from flaking while still catching a quadratic scan
  it('stitches the same satin (classify, sections, stitches) in under 2 s', () => {
    const subpaths = longSatin(10_000, 100);
    const t0 = performance.now();
    const { groups, diagnostics } = stitchSatin(subpaths, DEFAULT_SATIN, color);
    const ms = performance.now() - t0;
    expect(diagnostics).toEqual([]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.stitches.length).toBeGreaterThan(1000);
    expect(ms).toBeLessThan(2000);
  }, 60_000);
});
