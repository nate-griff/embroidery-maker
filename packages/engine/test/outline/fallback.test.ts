// The GEOS fallback (K§3.3): when constrainautor throws, analyseOutline triangulates with
// GEOSConstrainedDelaunayTriangulation instead and finds the same skeleton.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Geom } from '../../src/geometry/geos';
import { analyseOutline, loadOutlineLibs } from '../../src/outline';
import { useCountingGeom } from '../helpers/countingGeom';
import * as S from './shapes';

vi.mock('@kninnug/constrainautor', () => ({
  default: class {
    constructor() {
      throw new Error('Constraining edge intersects point');
    }
  },
}));

const ctx = useCountingGeom();
beforeAll(async () => {
  await loadOutlineLibs();
});

/** The counting Geom, also counting constrainedDelaunay calls. */
function spied(): { geom: Geom; calls: () => number } {
  let n = 0;
  const g = ctx.geom();
  const geom = new Proxy(g, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver) as unknown;
      if (prop !== 'constrainedDelaunay' || typeof v !== 'function') return v;
      return (...args: unknown[]) => {
        n++;
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { geom, calls: () => n };
}

describe('analyseOutline with constrainautor failing', () => {
  it('falls back to GEOS and still finds the bar, T, X and ring skeletons', () => {
    const { geom, calls } = spied();
    const real = (rings: typeof S.BAR) =>
      analyseOutline(rings, geom).parts[0]!.limbs.filter((l) => !l.spur);

    const bar = real(S.BAR);
    expect(bar).toHaveLength(1);
    expect(bar[0]!.ends?.map((e) => e.kind)).toEqual(['terminal', 'terminal']);
    expect(Math.abs(bar[0]!.lengthMM - 18)).toBeLessThanOrEqual(0.5);

    const t = analyseOutline(S.T_SHAPE, geom).parts[0]!;
    expect(t.nodes).toHaveLength(1);
    expect(t.nodes[0]!.limbs).toHaveLength(3);

    const x = analyseOutline(S.X_SHAPE, geom).parts[0]!;
    expect(x.nodes).toHaveLength(1);
    expect(x.nodes[0]!.limbs).toHaveLength(4);

    const ring = real(S.RING);
    expect(ring).toHaveLength(1);
    expect(ring[0]!.ends).toBeNull();

    expect(calls()).toBe(4);
  });
});
