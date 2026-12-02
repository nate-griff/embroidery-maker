import { beforeAll, describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import type { Pt } from '../../src/geometry/point';
import {
  analyseOutline,
  loadOutlineLibs,
  OUTLINE_DEFAULTS,
  type Limb,
  type Skeleton,
  type SkeletonPart,
} from '../../src/outline';
import { useCountingGeom } from '../helpers/countingGeom';
import * as S from './shapes';

const ctx = useCountingGeom();
beforeAll(async () => {
  await loadOutlineLibs();
});

const real = (part: SkeletonPart): Limb[] => part.limbs.filter((l) => !l.spur);
const one = (sk: Skeleton): SkeletonPart => {
  expect(sk.parts).toHaveLength(1);
  return sk.parts[0]!;
};

describe('OUTLINE_DEFAULTS (K§3.5)', () => {
  it('holds every value of the brief', () => {
    expect(OUTLINE_DEFAULTS).toEqual({
      hugRatio: 1.1,
      spurRatio: 2.0,
      spurMinMM: 0.8,
      pairTurnDeg: 45,
      pairWidthRatio: 1.5,
      junctionOverlapMM: 0.3,
      junctionFillAreaFactor: 1.5,
      satinFloorMM: 0.6,
      rungSpacingMM: 1.5,
      rungTurnDeg: 15,
      rungExtendMM: 0.1,
      serifSatinLenMM: 1.2,
      minPartAreaMM2: 0.09,
      coverageIouMin: 0.9,
      coverageStrayMaxMM2: 1,
      coverageStrayMaxShare: 0.02,
      densifyMinMM: 0.08,
      densifyMaxMM: 0.25,
      maxPointsPerPart: 20000,
      maxTrianglesPerCall: 2000000,
    });
    expect(Object.isFrozen(OUTLINE_DEFAULTS)).toBe(true);
  });
});

describe('analyseOutline', () => {
  it('bar 2 × 20: one non-spur limb with terminal ends, widths 2 ± d, length ≈ 20 − 2', () => {
    const part = one(analyseOutline(S.BAR, ctx.geom()));
    const d = part.densifyMM;
    expect(d).toBe(0.25);
    const limbs = real(part);
    expect(limbs).toHaveLength(1);
    const [stem] = limbs as [Limb];
    expect(stem.ends?.map((e) => e.kind)).toEqual(['terminal', 'terminal']);
    for (const c of stem.chords) expect(Math.abs(c.widthMM - 2)).toBeLessThanOrEqual(d);
    expect(Math.abs(stem.lengthMM - 18)).toBeLessThanOrEqual(2 * d);
    expect(part.nodes).toHaveLength(0);
    // every chord's `a` end lies on the same side of the bar
    expect(new Set(stem.chords.map((c) => c.a.y))).toEqual(new Set([2]));
  });

  it('ring: one closed loop limb', () => {
    const part = one(analyseOutline(S.RING, ctx.geom()));
    expect(part.limbs).toHaveLength(1);
    expect(part.limbs[0]!.ends).toBeNull();
    expect(part.limbs[0]!.lengthMM).toBeCloseTo(2 * Math.PI * 10, 0);
    expect(part.nodes).toHaveLength(0);
  });

  it('T: one junction node with 3 limbs', () => {
    const part = one(analyseOutline(S.T_SHAPE, ctx.geom()));
    expect(part.nodes).toHaveLength(1);
    expect(part.nodes[0]!.limbs).toHaveLength(3);
    expect(real(part)).toHaveLength(3);
    for (const id of part.nodes[0]!.limbs) {
      expect(part.limbs[id]!.ends?.some((e) => e.kind === 'junction' && e.node === 0)).toBe(true);
    }
  });

  it('X: the centre junction triangles merge into 1 node with 4 limbs', () => {
    const part = one(analyseOutline(S.X_SHAPE, ctx.geom()));
    expect(part.nodes).toHaveLength(1);
    expect(part.nodes[0]!.tris.length).toBeGreaterThanOrEqual(2);
    expect(part.nodes[0]!.limbs).toHaveLength(4);
    expect(real(part)).toHaveLength(4);
  });

  it('I with square ends: 1 non-spur limb, the 4 corner spurs marked and merged into its caps', () => {
    const part = one(analyseOutline(S.I_SHAPE, ctx.geom()));
    const limbs = real(part);
    expect(limbs).toHaveLength(1);
    const spurs = part.limbs.filter((l) => l.spur);
    expect(spurs).toHaveLength(4);
    expect(part.nodes).toHaveLength(0);
    // each cap: two spurs end at the stem's terminal triangle
    const capTris = limbs[0]!.ends!.map((e) => (e.kind === 'terminal' ? e.tri : -1));
    for (const tri of capTris) {
      const atCap = spurs.filter((s) =>
        s.ends!.some((e) => e.kind === 'terminal' && e.tri === tri),
      );
      expect(atCap).toHaveLength(2);
    }
  });

  it('keeps a large junction with two real limbs as a node instead of joining through it', () => {
    // A 9 × 9 block on a 30 × 3 bar: the block's corners are spurs, so only the two bar limbs are
    // real there. The block is far over junctionFillAreaFactor × w², so it stays a node (K§3.4
    // step 7 makes it a fill); joined through, the satin's rails would wrap round the block.
    const part = one(analyseOutline([S.rect(0, 0, 30, 3), S.rect(10.5, 3, 9, 9)], ctx.geom()));
    const limbs = real(part);
    expect(limbs).toHaveLength(2);
    expect(part.nodes).toHaveLength(1);
    const node = part.nodes[0]!;
    for (const l of limbs) {
      expect(l.ends?.filter((e) => e.kind === 'junction' && e.node === 0)).toHaveLength(1);
      expect(node.limbs).toContain(l.id);
    }
    const w = (limbs[0]!.medianWidthMM + limbs[1]!.medianWidthMM) / 2;
    expect(node.areaMM2).toBeGreaterThan(OUTLINE_DEFAULTS.junctionFillAreaFactor * w * w);
  });

  it('still joins two limbs through a small corner junction (an L)', () => {
    const part = one(analyseOutline([S.rect(0, 0, 20, 2), S.rect(0, 0, 2, 20)], ctx.geom()));
    expect(real(part)).toHaveLength(1);
    expect(part.nodes).toHaveLength(0);
    expect(real(part)[0]!.lengthMM).toBeGreaterThan(30);
  });

  it('taper 3 → 0.3: chord widths fall monotonically from the wide end', () => {
    const part = one(analyseOutline(S.TAPER, ctx.geom()));
    const [limb] = real(part) as [Limb];
    let w = limb.chords.map((c) => c.widthMM);
    if (w[0]! < w[w.length - 1]!) w = w.reverse();
    // median of 5 (the K§3.4 step 8 smoothing); allow float noise
    const smooth = w.map((_, i) => {
      const win = w.slice(Math.max(0, i - 2), i + 3).sort((a, b) => a - b);
      return win[Math.floor(win.length / 2)]!;
    });
    for (let i = 1; i < smooth.length; i++)
      expect(smooth[i]!).toBeLessThanOrEqual(smooth[i - 1]! + 1e-9);
    expect(w[0]!).toBeGreaterThan(2.5);
    expect(w[w.length - 1]!).toBeLessThan(0.6);
  });

  it('drops a dot of 0.05 mm² as tiny-part, and a hole under the minimum as hole-too-small', () => {
    const dot = analyseOutline(S.DOT, ctx.geom());
    expect(dot.parts).toHaveLength(0);
    expect(dot.dropped).toHaveLength(1);
    expect(dot.dropped[0]!.reason).toBe('tiny-part');
    expect(dot.dropped[0]!.areaMM2).toBeCloseTo(0.05, 2);

    const pin = analyseOutline(
      [S.rect(0, 0, 10, 10), S.rect(5, 5, 0.2, 0.2).reverse()],
      ctx.geom(),
    );
    expect(pin.dropped.map((x) => x.reason)).toEqual(['hole-too-small']);
    expect(pin.parts[0]!.polygon.holes).toHaveLength(0);
  });

  it('ear-hug: a circle of r 5 has no junction node with the rule, and some without it', () => {
    const withRule = one(analyseOutline(S.CIRCLE_R5, ctx.geom()));
    expect(withRule.densifyMM).toBe(0.25);
    expect(withRule.nodes).toHaveLength(0);
    const without = one(analyseOutline(S.CIRCLE_R5, ctx.geom(), { hugRatio: 0 }));
    expect(without.nodes.length).toBeGreaterThan(0);
  });

  it('is deterministic: two runs give deep-equal output', () => {
    for (const shape of [
      S.T_SHAPE,
      S.X_SHAPE,
      S.Y_SHAPE,
      S.S_CURVE,
      S.SQUARE_WITH_HOLE,
      S.CIRCLE_R5,
    ]) {
      expect(analyseOutline(shape, ctx.geom())).toEqual(analyseOutline(shape, ctx.geom()));
    }
  });

  it('throws "outline too complex:" for a 60,000-vertex polygon', () => {
    expect(() => analyseOutline(S.manyVertices(60_000), ctx.geom())).toThrow(InvalidPlanError);
    expect(() => analyseOutline(S.manyVertices(60_000), ctx.geom())).toThrow(
      /^outline too complex:/,
    );
  });

  it('throws "outline too complex:" past the triangle budget', () => {
    expect(() => analyseOutline(S.BAR, ctx.geom(), { maxTrianglesPerCall: 100 })).toThrow(
      /^outline too complex:/,
    );
  });

  const all: [string, Pt[][]][] = [
    ['bar', S.BAR],
    ['ring', S.RING],
    ['T', S.T_SHAPE],
    ['X', S.X_SHAPE],
    ['Y', S.Y_SHAPE],
    ['S-curve', S.S_CURVE],
    ['taper', S.TAPER],
    ['square', S.SQUARE],
    ['sliver', S.SLIVER],
    ['square with hole', S.SQUARE_WITH_HOLE],
    ['I', S.I_SHAPE],
    ['circle', S.CIRCLE_R5],
  ];

  it.each(all)('%s: every chord coordinate and width is finite', (_, shape) => {
    const sk = analyseOutline(shape, ctx.geom());
    expect(sk.parts.length).toBeGreaterThan(0);
    for (const part of sk.parts) {
      for (const l of part.limbs) {
        expect(l.chords.length).toBeGreaterThan(0);
        for (const c of l.chords) {
          for (const v of [c.a.x, c.a.y, c.b.x, c.b.y, c.mid.x, c.mid.y, c.widthMM]) {
            expect(Number.isFinite(v)).toBe(true);
          }
        }
        for (const v of [l.lengthMM, l.medianWidthMM, l.maxWidthMM])
          expect(Number.isFinite(v)).toBe(true);
      }
    }
  });

  it.each(all)('%s: every chord midpoint is inside the polygon', (_, shape) => {
    const g = ctx.geom();
    for (const part of analyseOutline(shape, g).parts) {
      const poly = g.polygon(part.polygon.shell, part.polygon.holes);
      const prep = g.prepare(poly);
      try {
        for (const l of part.limbs) {
          for (const c of l.chords) {
            const pt = g.point(c.mid);
            try {
              expect(g.preparedContains(prep, pt)).toBe(true);
            } finally {
              g.dispose(pt);
            }
          }
        }
      } finally {
        g.disposePrepared(prep);
        g.dispose(poly);
      }
    }
  });

  it('keeps every limb and node index consistent', () => {
    for (const [, shape] of all) {
      for (const part of analyseOutline(shape, ctx.geom()).parts) {
        part.limbs.forEach((l, i) => expect(l.id).toBe(i));
        part.nodes.forEach((n, i) => {
          expect(n.id).toBe(i);
          expect(n.tris).toEqual([...n.tris].sort((a, b) => a - b));
          expect(n.areaMM2).toBeGreaterThan(0);
        });
        for (const l of part.limbs) {
          for (const c of l.chords) expect(c.tri).toBeLessThan(part.triangles.length);
          for (const e of l.ends ?? []) {
            if (e.kind === 'junction') expect(part.nodes[e.node]!.limbs).toContain(l.id);
            else expect(e.tri).toBeLessThan(part.triangles.length);
          }
        }
      }
    }
  });

  it('treats a square with a hole as one loop round the hole', () => {
    const part = one(analyseOutline(S.SQUARE_WITH_HOLE, ctx.geom()));
    const limbs = real(part);
    expect(limbs).toHaveLength(1);
    expect(limbs[0]!.ends).toBeNull();
    expect(part.polygon.holes).toHaveLength(1);
  });

  it('rejects non-finite coordinates and bad parameters with InvalidPlanError', () => {
    expect(() =>
      analyseOutline(
        [
          [
            { x: 0, y: 0 },
            { x: Number.NaN, y: 1 },
            { x: 1, y: 1 },
          ],
        ],
        ctx.geom(),
      ),
    ).toThrow(InvalidPlanError);
    expect(() => analyseOutline(S.BAR, ctx.geom(), { spurRatio: Number.NaN })).toThrow(
      InvalidPlanError,
    );
    expect(() => analyseOutline(S.BAR, ctx.geom(), { hugRatio: -1 })).toThrow(InvalidPlanError);
    expect(() => analyseOutline(S.BAR, ctx.geom(), { densifyMinMM: 0 })).toThrow(InvalidPlanError);
    expect(() => analyseOutline(S.BAR, ctx.geom(), { maxPointsPerPart: 1.5 })).toThrow(
      InvalidPlanError,
    );
  });

  it('gives no parts for empty or degenerate input', () => {
    expect(analyseOutline([], ctx.geom())).toEqual({ parts: [], dropped: [] });
    expect(
      analyseOutline(
        [
          [
            { x: 0, y: 0 },
            { x: 1, y: 1 },
            { x: 2, y: 2 },
          ],
        ],
        ctx.geom(),
      ),
    ).toEqual({
      parts: [],
      dropped: [],
    });
  });

  it('splits disjoint shapes into parts ordered by minX', () => {
    const sk = analyseOutline([S.rect(30, 0, 20, 2), ...S.BAR], ctx.geom());
    expect(sk.parts).toHaveLength(2);
    expect(Math.min(...sk.parts[0]!.polygon.shell.map((q) => q.x))).toBe(0);
    expect(Math.min(...sk.parts[1]!.polygon.shell.map((q) => q.x))).toBe(30);
  });
});

describe('a constraint constrainautor cannot finish', () => {
  // Oswald's '7' (em units, y down) at a 50 mm size: its long, densified diagonals sent
  // constrainautor 4.1.0's constrainOne into an endless flip loop. The step budget turns that into
  // a throw, so the GEOS fallback triangulates it.
  const SEVEN: Pt[] = [
    [0.065, 0],
    [0.228, 0],
    [0.404, -0.695],
    [0.404, -0.81],
    [0.02, -0.81],
    [0.02, -0.683],
    [0.241, -0.683],
  ].map(([x, y]) => ({ x: x! * 50, y: y! * 50 }));

  it("finishes oswald '7' at 50 mm through the fallback", () => {
    const part = one(analyseOutline([SEVEN], ctx.geom(), { densifyMaxMM: 0.25 }));
    expect(part.triangles.length).toBeGreaterThan(0);
    // The bar turning into the diagonal stroke, about 6 mm wide.
    const limbs = real(part);
    expect(limbs.length).toBeGreaterThanOrEqual(1);
    for (const l of limbs) expect(l.medianWidthMM).toBeGreaterThan(4);
  });
});
