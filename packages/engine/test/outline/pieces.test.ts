import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import type { GeomHandle } from '../../src/geometry/geos';
import { nonzeroUnion } from '../../src/geometry/nonzero';
import type { Pt } from '../../src/geometry/point';
import { intersectionPoints, polylineLength, project } from '../../src/geometry/polyline';
import { stitchSatin } from '../../src/elements/satin';
import type { Subpath } from '../../src/geometry/svgPath';
import {
  analyseOutline,
  loadOutlineLibs,
  OUTLINE_DEFAULTS,
  planPieces,
  type OutlineMode,
  type Piece,
  type Skeleton,
} from '../../src/outline';
import {
  arcLengths,
  inRing,
  pointAt,
  polygonDistance,
  segmentDistance,
} from '../../src/outline/pieceGeometry';
import { cleanRungs } from '../../src/outline/pieceRails';
import { PIECE_CONSTANTS } from '../../src/outline/params';
import { dropFillSlivers } from '../../src/outline/pieces';
import { classifySatin } from '../../src/satin/rails';
import { flattenedSections } from '../../src/satin/sections';
import { DEFAULT_SATIN } from '../../src/satin/types';
import { useCountingGeom } from '../helpers/countingGeom';
import * as S from './shapes';

const ctx = useCountingGeom();
beforeAll(async () => {
  await loadOutlineLibs();
});

const WOVEN = 6.5;
const TOWEL = 5;
const EXT = OUTLINE_DEFAULTS.rungExtendMM;
const OVERLAP = OUTLINE_DEFAULTS.junctionOverlapMM;

type Satin = Extract<Piece, { kind: 'satin' }>;
type Fill = Extract<Piece, { kind: 'fill' }>;
type Run = Extract<Piece, { kind: 'run' }>;

const p = (x: number, y: number): Pt => ({ x, y });
const satins = (ps: Piece[]): Satin[] => ps.filter((q): q is Satin => q.kind === 'satin');
const fills = (ps: Piece[]): Fill[] => ps.filter((q): q is Fill => q.kind === 'fill');
const runs = (ps: Piece[]): Run[] => ps.filter((q): q is Run => q.kind === 'run');
const len = (r: [Pt, Pt]): number => Math.hypot(r[1].x - r[0].x, r[1].y - r[0].y);
const midOf = (r: [Pt, Pt]): Pt => p((r[0].x + r[1].x) / 2, (r[0].y + r[1].y) / 2);
const inPolygon = (q: Pt, r: Pt[]): boolean => {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!;
    const b = r[j]!;
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x)
      inside = !inside;
  }
  return inside;
};
const segDist = (q: Pt, a: Pt, b: Pt): number => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(a.x + t * dx - q.x, a.y + t * dy - q.y);
};
const line = (pts: Pt[]): Subpath => ({
  start: pts[0]!,
  segments: pts.slice(1).map((to) => ({ kind: 'line' as const, to })),
  closed: false,
});

interface Planned {
  sk: Skeleton;
  pieces: Piece[];
  d: number;
}

function plan(rings: Pt[][], opts: { satMaxMM?: number; mode?: OutlineMode } = {}): Planned {
  const g = ctx.geom();
  const sk = analyseOutline(rings, g);
  const pieces = planPieces(sk, { satMaxMM: opts.satMaxMM ?? WOVEN, mode: opts.mode ?? 'auto' }, g);
  validate(pieces);
  return { sk, pieces, d: sk.parts[0]?.densifyMM ?? 0.25 };
}

/** The invariants every satin must keep (brief, "The rules"), checked on every plan in this file. */
function validate(pieces: Piece[]): void {
  for (const q of pieces) {
    if (q.kind === 'run') {
      expect(q.polyline.length).toBeGreaterThanOrEqual(2);
      continue;
    }
    if (q.kind === 'fill') {
      expect(q.rings.length).toBeGreaterThanOrEqual(1);
      continue;
    }
    const [r0, r1] = q.rails;
    for (const r of q.rails) {
      expect(r.length).toBeGreaterThanOrEqual(2);
      // open: the rail does not end where it starts
      expect(r[0]!.x === r[r.length - 1]!.x && r[0]!.y === r[r.length - 1]!.y).toBe(false);
      for (const v of r) expect(Number.isFinite(v.x) && Number.isFinite(v.y)).toBe(true);
    }
    expect(q.rungs.length).toBeGreaterThanOrEqual(3);
    // Every rung crosses each rail exactly once: the check classifySatin makes (rails.ts:197-199).
    for (const rung of q.rungs) {
      expect(intersectionPoints(rung, r0)).toHaveLength(1);
      expect(intersectionPoints(rung, r1)).toHaveLength(1);
    }
    const c = classifySatin([line(r0), line(r1), ...q.rungs.map((r) => line(r))], DEFAULT_SATIN);
    expect(c.rails).not.toBeNull();
    expect(c.diagnostics.map((x) => x.code)).toEqual([]);
    expect(Number.isFinite(q.widthMM) && q.widthMM > 0).toBe(true);
  }
}

/** A GEOS polygon of what the pieces cover: satin sections (as the satin port cuts them) and fills. */
function coverage(pieces: Piece[]): (g: ReturnType<typeof ctx.geom>) => GeomHandle {
  return (g) => {
    let acc = g.emptyCollection();
    const add = (h: GeomHandle): void => {
      const v = g.makeValid(h);
      const next = g.union(acc, v);
      g.dispose(h, v, acc);
      acc = next;
    };
    for (const q of pieces) {
      if (q.kind === 'fill') {
        add(g.polygon(q.rings[0]!, q.rings.slice(1)));
      } else if (q.kind === 'satin') {
        for (const [a, b] of flattenedSections(q.rails, q.rungs, [0, 0])) {
          if (a.length + b.length >= 3) add(g.polygon([...a, ...[...b].reverse()]));
        }
      }
    }
    return acc;
  };
}

/** IoU of the pieces' coverage with the outline `rings`, optionally both clipped to a box. */
function iou(rings: Pt[][], pieces: Piece[], box?: [number, number, number, number]): number {
  const g = ctx.geom();
  const owned: GeomHandle[] = [];
  try {
    // the outline as analyseOutline reads it: the nonzero union of the rings
    let shape = g.multiPolygon(nonzeroUnion(rings, g));
    let cov = coverage(pieces)(g);
    owned.push(shape, cov);
    if (box !== undefined) {
      const b = g.polygon(S.rect(box[0], box[1], box[2] - box[0], box[3] - box[1]));
      owned.push(b);
      shape = g.intersection(shape, b);
      cov = g.intersection(cov, b);
      owned.push(shape, cov);
    }
    const inter = g.intersection(shape, cov);
    const uni = g.union(shape, cov);
    owned.push(inter, uni);
    return g.area(inter) / g.area(uni);
  } finally {
    g.dispose(...owned);
  }
}

describe('planPieces: synthetic shapes (K§5.1), woven satMax 6.5', () => {
  it('bar 2 × 20: one satin, every rung 2 + 2 × rungExtendMM ± d', () => {
    const { pieces, d } = plan(S.BAR);
    expect(pieces.map((q) => q.kind)).toEqual(['satin']);
    const [s] = satins(pieces) as [Satin];
    for (const r of s.rungs) expect(Math.abs(len(r) - (2 + 2 * EXT))).toBeLessThanOrEqual(d);
    expect(Math.abs(s.widthMM - 2)).toBeLessThanOrEqual(d);
    expect(s.part).toBe(0);
    // the square ends are covered: the satin reaches both end edges
    expect(iou(S.BAR, pieces)).toBeGreaterThan(0.97);
  });

  it('ring: one satin whose open rails overlap past the cut', () => {
    const { pieces, d } = plan(S.RING);
    expect(pieces.map((q) => q.kind)).toEqual(['satin']);
    const [s] = satins(pieces) as [Satin];
    for (const r of s.rails) {
      // The rail starts at the cut and runs on past it: its start lies on its own last stretch.
      const tail = r.slice(-Math.ceil((OVERLAP + 2 * d) / (d / 4)));
      const onTail = tail.some((v) => Math.hypot(v.x - r[0]!.x, v.y - r[0]!.y) < 1e-9);
      expect(onTail).toBe(true);
      const ringLen = polylineLength(r);
      const radius = Math.hypot(r[0]!.x, r[0]!.y);
      const overlap = ringLen - 2 * Math.PI * radius;
      expect(overlap).toBeGreaterThan(OVERLAP * 0.5);
      expect(overlap).toBeLessThan(OVERLAP * 1.5 + 2 * d);
    }
    expect(iou(S.RING, pieces)).toBeGreaterThan(0.97);
  });

  describe('a 1 mm ring with a 0.4 mm dip (review fix round 1)', () => {
    /** Outer r 5, inner r 4 except r 4.6 over ±`deg`° round 90°; `shift` rotates vertex 0. */
    const dipRing = (deg: number, shift = 0): Pt[][] => {
      const inner: Pt[] = [];
      for (let i = 0; i < 360; i++) {
        const at = (((-(i + shift) % 360) + 360) % 360) as number;
        const r = Math.abs(at - 90) <= deg ? 4.6 : 4;
        const a = (at * Math.PI) / 180;
        inner.push(p(r * Math.cos(a), r * Math.sin(a)));
      }
      const outer = S.circle(0, 0, 5, 360);
      return [[...outer.slice(shift), ...outer.slice(0, shift)], inner];
    };
    /** Whether `q` lies in the dip's sector (the step faces included). */
    const inDip = (q: Pt, deg: number): boolean =>
      Math.abs((Math.atan2(q.y, q.x) * 180) / Math.PI - 90) <= deg + 1;
    const kinds = (ps: Piece[]): string[] => ps.map((q) => q.kind).sort();

    for (const mode of ['auto', 'satin'] as const) {
      for (const deg of [3, 4]) {
        it(`±${deg}° dip, mode ${mode}: one satin cut at the thinnest chord, rails overlapping 0.3 mm`, () => {
          const rings = dipRing(deg);
          const { pieces, d } = plan(rings, { mode });
          expect(fills(pieces)).toHaveLength(0);
          expect(satins(pieces)).toHaveLength(1);
          // a dip under 1.5 mm long is too short to be its own run: it merges into the satin
          expect(runs(pieces).every((r) => polylineLength(r.polyline) < 1)).toBe(true);
          const [s] = satins(pieces) as [Satin];
          // the cut is the thinnest chord: in the dip, 0.4 mm across
          expect(inDip(s.rails[0][0]!, deg) && inDip(s.rails[1][0]!, deg)).toBe(true);
          expect(
            Math.hypot(s.rails[0][0]!.x - s.rails[1][0]!.x, s.rails[0][0]!.y - s.rails[1][0]!.y),
          ).toBeCloseTo(0.4, 1);
          for (const r of s.rails) {
            // the rail comes back to its start and runs on by loopOverlapMM
            const back = r.findIndex((v, k) => k > 0 && v.x === r[0]!.x && v.y === r[0]!.y);
            expect(back).toBeGreaterThan(0);
            const overlap = polylineLength(r.slice(back));
            expect(overlap).toBeGreaterThan(OVERLAP * 0.5);
            expect(overlap).toBeLessThan(OVERLAP * 1.5 + 2 * d);
          }
          expect(iou(rings, pieces)).toBeGreaterThan(0.9);
        });
      }

      it(`±5° dip, mode ${mode}: the dip is long enough to be a run, the rest one satin`, () => {
        const rings = dipRing(5);
        const { pieces } = plan(rings, { mode });
        expect(fills(pieces)).toHaveLength(0);
        expect(satins(pieces)).toHaveLength(1);
        const dipRun = runs(pieces).filter((r) => polylineLength(r.polyline) >= 1);
        expect(dipRun).toHaveLength(1);
        expect(dipRun[0]!.polyline.some((v) => inDip(v, 5))).toBe(true);
        // the satin's rails end where the run ends, at both ends (within half the ring's width)
        const [s] = satins(pieces) as [Satin];
        const tips = [
          dipRun[0]!.polyline[0]!,
          dipRun[0]!.polyline[dipRun[0]!.polyline.length - 1]!,
        ];
        for (const r of s.rails) {
          for (const end of [r[0]!, r[r.length - 1]!]) {
            expect(Math.min(...tips.map((t) => Math.hypot(t.x - end.x, t.y - end.y)))).toBeLessThan(
              0.6,
            );
          }
        }
        expect(iou(rings, pieces)).toBeGreaterThan(0.9);
      });

      it(`mode ${mode}: the outcome does not depend on where the ring's vertex 0 falls`, () => {
        for (const deg of [3, 4, 5]) {
          const base = kinds(plan(dipRing(deg), { mode }).pieces);
          for (const shift of [37, 90, 181, 270]) {
            expect(kinds(plan(dipRing(deg, shift), { mode }).pieces)).toEqual(base);
          }
        }
      });
    }
  });

  it('T: the crossbar is one satin through the node; the stem ends inside it', () => {
    const { pieces, d } = plan(S.T_SHAPE);
    expect(fills(pieces)).toHaveLength(0);
    const ss = satins(pieces);
    expect(ss).toHaveLength(2);
    const isBar = (s: Satin): boolean => s.rails.every((r) => r.every((v) => v.y <= 2 + 1e-9));
    const bar = ss.filter(isBar);
    expect(bar).toHaveLength(1);
    const xs = bar[0]!.rails.flat().map((v) => v.x);
    expect(Math.min(...xs)).toBeCloseTo(0, 6);
    expect(Math.max(...xs)).toBeCloseTo(20, 6);
    const stem = ss.find((s) => !isBar(s))!;
    // the stem's last rung (towards the crossbar) lies junctionOverlapMM ± d inside it (y < 2)
    const ends = [stem.rungs[0]!, stem.rungs[stem.rungs.length - 1]!];
    const top = ends.reduce((a, b) => (midOf(a).y < midOf(b).y ? a : b));
    expect(Math.abs(2 - midOf(top).y - OVERLAP)).toBeLessThanOrEqual(d);
    expect(iou(S.T_SHAPE, pieces)).toBeGreaterThan(0.95);
  });

  it('X: one diagonal is a single satin, the other is two', () => {
    const { pieces } = plan(S.X_SHAPE);
    expect(fills(pieces)).toHaveLength(0);
    const ss = satins(pieces);
    expect(ss).toHaveLength(3);
    const span = (s: Satin): number => polylineLength(s.rails[0]);
    const sorted = [...ss].sort((a, b) => span(b) - span(a));
    expect(span(sorted[0]!)).toBeGreaterThan(18);
    for (const half of sorted.slice(1)) expect(span(half)).toBeLessThan(11);
    // the two halves lie on the other diagonal: one in the x < y half-plane, one in x > y
    const side = (s: Satin): number => Math.sign(s.rails[0][0]!.x - s.rails[0][0]!.y);
    expect(new Set(sorted.slice(1).map(side)).size).toBe(2);
    expect(iou(S.X_SHAPE, pieces)).toBeGreaterThan(0.95);
  });

  it('Y: a fill at the fork and three satins ending at it', () => {
    const { pieces, sk } = plan(S.Y_SHAPE);
    const ff = fills(pieces);
    expect(ff).toHaveLength(1);
    expect(satins(pieces)).toHaveLength(3);
    // the fill sits on the fork node
    const node = sk.parts[0]!.nodes[0]!;
    const xs = ff[0]!.rings[0]!.map((v) => v.x);
    const ys = ff[0]!.rings[0]!.map((v) => v.y);
    expect(node.center.x).toBeGreaterThan(Math.min(...xs));
    expect(node.center.x).toBeLessThan(Math.max(...xs));
    expect(node.center.y).toBeGreaterThan(Math.min(...ys));
    expect(node.center.y).toBeLessThan(Math.max(...ys));
    // each satin's end nearest the fork reaches into the fill
    for (const s of satins(pieces)) {
      const ends = [s.rungs[0]!, s.rungs[s.rungs.length - 1]!].map(midOf);
      const near = Math.min(
        ...ends.map((e) => Math.hypot(e.x - node.center.x, e.y - node.center.y)),
      );
      expect(near).toBeLessThan(2);
    }
    expect(iou(S.Y_SHAPE, pieces)).toBeGreaterThan(0.95);
  });

  it('a ring of mixed classes is opened at a class change, where its pieces butt-join (#57)', () => {
    // outer r 11, hole r 9.4 moved 1.3 to the right: 0.3 wide on the right (under satinFloor, a
    // run), 2.9 wide on the left (satin)
    const rings = [S.circle(0, 0, 11, 360, true), S.circle(1.3, 0, 9.4, 300, false)];
    const { pieces, d } = plan(rings);
    expect(pieces.map((q) => q.kind).sort()).toEqual(['run', 'satin']);
    const s = satins(pieces)[0]!;
    const run = runs(pieces)[0]!;
    // The run spans from one of the satin's end rungs to the other and goes no further: its ends
    // sit on the end rungs' midpoints (within d), not inside the satin (no overlap at the opening).
    const ends = [s.rungs[0]!, s.rungs[s.rungs.length - 1]!].map(midOf);
    const runEnds = [run.polyline[0]!, run.polyline[run.polyline.length - 1]!];
    for (const q of runEnds) {
      expect(Math.min(...ends.map((m) => Math.hypot(m.x - q.x, m.y - q.y)))).toBeLessThanOrEqual(d);
    }
    for (const v of run.polyline)
      expect(v.x).toBeGreaterThan(Math.min(...ends.map((m) => m.x)) - d);
  });

  it('S-curve: one satin, rungs denser at the bends than at the middle', () => {
    const { pieces } = plan(S.S_CURVE);
    expect(pieces.map((q) => q.kind)).toEqual(['satin']);
    const [s] = satins(pieces) as [Satin];
    const mids = s.rungs.map(midOf);
    const gaps = mids.slice(1).map((m, i) => ({
      at: p((m.x + mids[i]!.x) / 2, (m.y + mids[i]!.y) / 2),
      gap: Math.hypot(m.x - mids[i]!.x, m.y - mids[i]!.y),
    }));
    const near = (q: Pt, c: Pt, r: number): boolean => Math.hypot(q.x - c.x, q.y - c.y) < r;
    const bend = gaps.filter((g) => near(g.at, p(5, -5), 2) || near(g.at, p(15, 5), 2));
    const middle = gaps.reduce((a, b) =>
      Math.hypot(a.at.x - 10, a.at.y) < Math.hypot(b.at.x - 10, b.at.y) ? a : b,
    );
    expect(bend.length).toBeGreaterThan(0);
    expect(Math.min(...bend.map((g) => g.gap))).toBeLessThan(middle.gap);
    expect(iou(S.S_CURVE, pieces)).toBeGreaterThan(0.95);
  });

  it('taper 3 → 0.3: satin then run, split where the width crosses 0.6 mm ± 10%', () => {
    const { pieces, d } = plan(S.TAPER);
    expect(pieces.map((q) => q.kind)).toEqual(['satin', 'run']);
    const [s] = satins(pieces) as [Satin];
    const [r] = runs(pieces) as [Run];
    // the satin's thin end: its rung nearest the tip, without the rung extensions
    const thin = [s.rungs[0]!, s.rungs[s.rungs.length - 1]!].reduce((a, b) =>
      midOf(a).x > midOf(b).x ? a : b,
    );
    const w = len(thin) - 2 * EXT;
    expect(w).toBeGreaterThanOrEqual(0.6 * 0.9);
    expect(w).toBeLessThanOrEqual(0.6 * 1.1);
    // the run starts where the satin stops and goes on to the tip
    const xs = r.polyline.map((v) => v.x);
    expect(Math.abs(Math.min(...xs) - midOf(thin).x)).toBeLessThanOrEqual(2 * d);
    expect(Math.max(...xs)).toBeGreaterThan(19.5);
  });

  it('square 10 × 10 with towel satMax 5: one fill piece', () => {
    const { pieces } = plan(S.SQUARE, { satMaxMM: TOWEL });
    expect(pieces.map((q) => q.kind)).toEqual(['fill']);
    expect(iou(S.SQUARE, pieces)).toBeGreaterThan(0.99);
  });

  it('sliver 0.2 mm: one run piece', () => {
    const { pieces } = plan(S.SLIVER);
    expect(pieces.map((q) => q.kind)).toEqual(['run']);
    const xs = runs(pieces)[0]!.polyline.map((v) => v.x);
    expect(Math.min(...xs)).toBeLessThan(0.3);
    expect(Math.max(...xs)).toBeGreaterThan(9.7);
  });

  it('square with a hole: no rail or rung crosses the hole', () => {
    const { pieces } = plan(S.SQUARE_WITH_HOLE);
    expect(pieces.length).toBeGreaterThan(0);
    const g = ctx.geom();
    const hole = g.polygon(S.rect(3, 3, 4, 4));
    // a rung may poke rungExtendMM past its rail into the hole, never further
    const core = g.buffer(hole, -(EXT + 1e-6));
    try {
      for (const s of satins(pieces)) {
        for (const pl of [...s.rails, ...s.rungs]) {
          const h = g.lineString(pl);
          expect(g.intersects(h, core)).toBe(false);
          g.dispose(h);
        }
      }
    } finally {
      g.dispose(hole, core);
    }
    expect(iou(S.SQUARE_WITH_HOLE, pieces)).toBeGreaterThan(0.95);
  });

  it('every piece names its part', () => {
    const { pieces } = plan([S.rect(0, 0, 20, 2), S.rect(0, 10, 20, 2)]);
    expect(pieces.map((q) => q.part).sort()).toEqual([0, 1]);
  });
});

describe('planPieces: modes', () => {
  it('mode fill: one fill per part', () => {
    const rings = [S.rect(0, 0, 20, 2), ...S.T_SHAPE.map((r) => r.map((v) => p(v.x + 30, v.y)))];
    const { pieces, sk } = plan(rings, { mode: 'fill' });
    expect(sk.parts).toHaveLength(2);
    expect(pieces.map((q) => [q.kind, q.part])).toEqual([
      ['fill', 0],
      ['fill', 1],
    ]);
  });

  it('mode satin: a stroke wider than satMax stays satin (auto makes it fill)', () => {
    const wide = [S.rect(0, 0, 30, 7)];
    expect(plan(wide).pieces.map((q) => q.kind)).toEqual(['fill']);
    const { pieces } = plan(wide, { mode: 'satin' });
    expect(pieces.map((q) => q.kind)).toEqual(['satin']);
    expect(satins(pieces)[0]!.widthMM).toBeGreaterThan(WOVEN);
  });

  it('mode satin: a bar 9 wide, past the ±10% band round satMax, stays one satin (#57)', () => {
    // The 7 mm bar above sits inside the hysteresis band (7 / 6.5 = 1.08); this one is clear of it.
    const wide = [S.rect(0, 0, 30, 9)];
    expect(plan(wide).pieces.map((q) => q.kind)).toEqual(['fill']);
    const ss = satins(plan(wide, { mode: 'satin' }).pieces);
    expect(ss).toHaveLength(1);
    expect(ss[0]!.widthMM).toBeGreaterThan(1.1 * WOVEN);
  });

  it('mode satin on the 10 × 10 square: it has no real limb, so it stays a fill (controller ruling)', () => {
    // The brief asks for satin pieces wider than satMax here, but the square's skeleton is four
    // corner spurs round one node (no real limb), and a part with no real limb is a fill blob.
    const { pieces } = plan(S.SQUARE, { mode: 'satin' });
    expect(pieces.map((q) => q.kind)).toEqual(['fill']);
  });

  it('mode satin: a stroke under satinFloor is still a run (#57)', () => {
    expect(plan(S.SLIVER, { mode: 'satin' }).pieces.map((q) => q.kind)).toEqual(['run']);
  });

  it('mode satin: a stroke 3 wide then 9 wide stays one satin (#57)', () => {
    const rings = [S.rect(0, 0, 20, 3), S.rect(20, -3, 20, 9)];
    expect(plan(rings, { mode: 'satin' }).pieces.map((q) => q.kind)).toEqual(['satin']);
  });

  it('mode satin: the Y fork still becomes a fill', () => {
    const { pieces } = plan(S.Y_SHAPE, { mode: 'satin' });
    expect(fills(pieces)).toHaveLength(1);
    expect(satins(pieces)).toHaveLength(3);
  });
});

describe('planPieces: the Auto rule (K§3.7)', () => {
  it('per glyph: p10 width > satMax gives one fill for the part', () => {
    const { pieces } = plan([S.rect(0, 0, 40, 8)]);
    expect(pieces.map((q) => q.kind)).toEqual(['fill']);
  });

  it('per segment: a stroke 3 wide then 9 wide splits into satin and fill, overlapping', () => {
    // p90 > satMax and p10 < satMax: neither per-glyph rule applies
    const rings = [S.rect(0, 0, 20, 3), S.rect(20, -3, 20, 9)];
    const { pieces, d } = plan(rings);
    expect(pieces.map((q) => q.kind).sort()).toEqual(['fill', 'satin']);
    const s = satins(pieces)[0]!;
    const f = fills(pieces)[0]!;
    // the satin's end rung nearest the fill lies junctionOverlapMM (± d) inside it
    const ends = [s.rungs[0]!, s.rungs[s.rungs.length - 1]!].map(midOf);
    const end = ends.reduce((a, b) => (a.x > b.x ? a : b));
    const insideFill = f.rings.reduce((acc, r) => acc !== inPolygon(end, r), false);
    expect(insideFill).toBe(true);
    const depth = Math.min(
      ...f.rings.flatMap((r) => r.map((v, i) => segDist(end, v, r[(i + 1) % r.length]!))),
    );
    expect(Math.abs(depth - OVERLAP)).toBeLessThanOrEqual(d);
    expect(iou(rings, pieces)).toBeGreaterThan(0.95);
  });

  it('R11: a mostly narrow stroke flaring wider than satMax makes the flare fill', () => {
    // p90 <= satMax: 4 mm wide for 70 mm, flaring smoothly to 8 mm over 10 mm, then 8 mm for 4 mm
    // more (wider than satMax for its last 7.75 mm, 9% of its length). Under K§3.7 step 1's "all satin when p90 <= satMax" the whole
    // stroke stayed satin and the flare got 8 mm stitches (Task 9 I1).
    const top: Pt[] = [];
    const bottom: Pt[] = [];
    for (let i = 0; i <= 336; i++) {
      const x = i * 0.25;
      const h = (4 + 4 * Math.min(1, Math.max(0, (x - 70) / 10))) / 2;
      top.push(p(x, -h));
      bottom.push(p(x, h));
    }
    const rings = [[...top, ...bottom.reverse()]];
    const { pieces } = plan(rings);
    expect(fills(pieces).length).toBeGreaterThanOrEqual(1);
    for (const s of satins(pieces)) expect(s.widthMM).toBeLessThanOrEqual(WOVEN);
    expect(iou(rings, pieces)).toBeGreaterThan(0.9);
  });

  it('R11: no satin chord is wider than satMax in Auto (the upper hysteresis edge is satMax)', () => {
    // a bar 1.08 × satMax wide, inside the old +10% band
    const { pieces } = plan([S.rect(0, 0, 3, 30), S.rect(3, 0, 30, WOVEN * 1.08)]);
    for (const s of satins(pieces)) expect(s.widthMM).toBeLessThanOrEqual(WOVEN);
  });

  it('hysteresis: widths wobbling round satMax do not flicker', () => {
    // a stroke whose width wobbles ±3% round satMax: one kind of piece, not a patchwork
    const c: Pt[] = [];
    const top: Pt[] = [];
    for (let i = 0; i <= 80; i++) {
      const x = i * 0.5;
      const h = (WOVEN * (1 + 0.03 * Math.sin(i * 1.3))) / 2;
      top.push(p(x, -h));
      c.push(p(x, h));
    }
    const rings = [[...top, ...c.reverse()]];
    const { pieces } = plan(rings);
    expect(new Set(pieces.map((q) => q.kind)).size).toBe(1);
  });
});

/** `g` with one operation failing on its `n`-th call (1-based), as a GEOS failure would. */
function failing(
  g: ReturnType<typeof ctx.geom>,
  op: string,
  n: number,
): ReturnType<typeof ctx.geom> {
  let calls = 0;
  return new Proxy(g, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver) as unknown;
      if (prop !== op || typeof v !== 'function') return v;
      return (...args: unknown[]) => {
        if (++calls === n) throw new Error(`GEOS ${op} failed`);
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}

describe('planPieces: junctions, bends, blobs and spurs', () => {
  it('a corner junction that dissolves leaves no uncovered stretch (L 5 wide)', () => {
    const rings = [S.rect(0, 0, 5, 20), S.rect(0, 15, 20, 5)];
    const { pieces, sk, d } = plan(rings);
    // the joined limb has a stretch with no chords across it (the dissolved junction)
    const limb = sk.parts[0]!.limbs.find((l) => !l.spur)!;
    const gap = Math.max(
      ...limb.chords
        .slice(1)
        .map((c, i) =>
          Math.hypot(c.mid.x - limb.chords[i]!.mid.x, c.mid.y - limb.chords[i]!.mid.y),
        ),
    );
    expect(gap).toBeGreaterThan(4 * d);
    expect(satins(pieces)).toHaveLength(1);
    expect(iou(rings, pieces)).toBeGreaterThanOrEqual(OUTLINE_DEFAULTS.coverageIouMin);
    // and the corner itself is covered, not cut off
    expect(iou(rings, pieces, [0, 13, 7, 20])).toBeGreaterThanOrEqual(
      OUTLINE_DEFAULTS.coverageIouMin,
    );
  });

  it('a thick bent stroke whose corner dissolves is covered round the bend', () => {
    const rings = [S.barBetween(p(0, 0), p(10, 6), 4), S.barBetween(p(10, 6), p(20, 0), 4)];
    const { pieces, sk, d } = plan(rings);
    const limb = sk.parts[0]!.limbs.find((l) => !l.spur)!;
    const gap = Math.max(
      ...limb.chords
        .slice(1)
        .map((c, i) =>
          Math.hypot(c.mid.x - limb.chords[i]!.mid.x, c.mid.y - limb.chords[i]!.mid.y),
        ),
    );
    expect(gap).toBeGreaterThan(4 * d);
    expect(iou(rings, pieces)).toBeGreaterThanOrEqual(OUTLINE_DEFAULTS.coverageIouMin);
    expect(iou(rings, pieces, [6, 2, 14, 10])).toBeGreaterThanOrEqual(
      OUTLINE_DEFAULTS.coverageIouMin,
    );
  });

  it('a bend tighter than 30° splits into two satins that overlap by 0.3 mm', () => {
    // a V: two 1.5-wide arms meeting at 20°
    const a = (20 * Math.PI) / 180 / 2;
    const tip = p(0, 0);
    const rings = [
      S.barBetween(p(-12 * Math.sin(a), -12 * Math.cos(a)), tip, 1.5),
      S.barBetween(p(12 * Math.sin(a), -12 * Math.cos(a)), tip, 1.5),
    ];
    const { pieces, d } = plan(rings);
    const ss = satins(pieces);
    expect(ss).toHaveLength(2);
    // they share the bend: the end rungs nearest the tip overlap along the stroke
    const lowest = ss.map((s) => {
      const ends = [s.rungs[0]!, s.rungs[s.rungs.length - 1]!].map(midOf);
      return ends.reduce((x, y) => (x.y > y.y ? x : y));
    });
    expect(Math.abs(lowest[0]!.y - lowest[1]!.y)).toBeLessThan(OVERLAP + 4 * d);
    // #57: they really overlap (a butt join or a gap has no shared area)
    const g = ctx.geom();
    const [c0, c1] = ss.map((q) => coverage([q])(g));
    const shared = g.intersection(c0!, c1!);
    try {
      expect(g.area(shared)).toBeGreaterThan(0);
    } finally {
      g.dispose(c0!, c1!, shared);
    }
    expect(iou(rings, pieces)).toBeGreaterThanOrEqual(OUTLINE_DEFAULTS.coverageIouMin);
  });

  it('a full stop (a small round dot, all spurs) is a fill, or a run when tiny', () => {
    expect(plan([S.circle(0, 0, 0.8, 24)]).pieces.map((q) => q.kind)).toEqual(['fill']);
    expect(plan([S.circle(0, 0, 5, 126)]).pieces.map((q) => q.kind)).toEqual(['fill']);
    // a dot 0.8 mm across: under the area of a satinFloor-wide stroke round it, so a run
    expect(plan([S.circle(0, 0, 0.4, 24)]).pieces.map((q) => q.kind)).toEqual(['run']);
  });

  it('never makes a satin from a spur, and absorbs corner spurs into the stem', () => {
    const { pieces, sk } = plan(S.I_SHAPE);
    expect(sk.parts[0]!.limbs.filter((l) => l.spur).length).toBeGreaterThan(0);
    expect(pieces.map((q) => q.kind)).toEqual(['satin']);
    // the square ends are stitched square: the satin reaches the four corners
    expect(iou(S.I_SHAPE, pieces)).toBeGreaterThan(0.97);
  });

  it('a stroke ending in a wide block of spurs: no wide satin, the block is filled', () => {
    // a 3-wide stroke into a 6 × 9 block whose skeleton is only spurs at the end
    const rings = [S.rect(0, 0, 20, 3), S.rect(20, -3, 6, 9)];
    const { pieces } = plan(rings);
    const ss = satins(pieces);
    expect(ss).toHaveLength(1);
    expect(ss[0]!.widthMM).toBeLessThanOrEqual(WOVEN);
    expect(ss[0]!.rungs.every((r) => len(r) <= 3 + 2 * EXT + 0.5)).toBe(true);
    expect(fills(pieces).length).toBeGreaterThan(0);
    expect(iou(rings, pieces, [20, -3, 26, 6])).toBeGreaterThanOrEqual(0.95);
    expect(iou(rings, pieces)).toBeGreaterThanOrEqual(0.95);
  });

  it('a thin spur no piece covers is a run along it (#57)', () => {
    // a 3-wide bar with a pin 0.3 wide sticking 0.75 mm out of its square end, on its centre line:
    // a spur narrower than satinFloor that the satin's end does not reach
    const pin = [p(19.9, 1.35), p(20.5, 1.35), p(20.75, 1.5), p(20.5, 1.65), p(19.9, 1.65)];
    const rings = [S.rect(0, 0, 20, 3), pin];
    const { pieces, sk } = plan(rings);
    const thin = sk.parts[0]!.limbs.filter(
      (l) => l.spur && l.medianWidthMM < OUTLINE_DEFAULTS.satinFloorMM,
    );
    expect(thin.length).toBeGreaterThan(0);
    expect(pieces.map((q) => q.kind).sort()).toEqual(['run', 'satin']);
    const run = runs(pieces)[0]!;
    // the run lies along the pin's centre line, past the bar's end
    for (const v of run.polyline) {
      expect(Math.abs(v.y - 1.5)).toBeLessThan(0.15);
      expect(v.x).toBeGreaterThan(19.5);
      expect(v.x).toBeLessThan(20.8);
    }
  });

  it('a thin spur with one chord, which simplifies to one point, is dropped, not a one-point run (#57)', () => {
    // a 0.3-wide nub poking 0.25 mm out of the bar's bottom edge near its end leaves thin spurs
    // of a single chord each that no piece reaches: a run along one would be a single point
    const nub = [p(19.3, 0.1), p(19.6, 0.1), p(19.45, -0.25)];
    const rings = [S.rect(0, 0, 20, 3), nub];
    const { pieces, sk, d } = plan(rings); // plan() checks every run has at least two points
    const satin = satins(pieces);
    expect(satin).toHaveLength(1);
    const cover = [[...satin[0]!.rails[0], ...[...satin[0]!.rails[1]].reverse()]];
    const lone = sk.parts[0]!.limbs.filter(
      (l) =>
        l.spur &&
        l.chords.length === 1 &&
        l.medianWidthMM < OUTLINE_DEFAULTS.satinFloorMM &&
        polygonDistance(l.chords[0]!.mid, cover) > Math.max(d, l.maxWidthMM / 2),
    );
    expect(lone.length).toBeGreaterThan(0);
    expect(pieces.map((q) => q.kind)).toEqual(['satin']);
  });

  it('a GEOS failure while filling stranded spurs frees what was made (#57)', () => {
    // the wide block of spurs above: its residue fill unions every piece's cover
    const rings = [S.rect(0, 0, 20, 3), S.rect(20, -3, 6, 9)];
    const g = ctx.geom();
    const sk = analyseOutline(rings, g);
    for (const op of ['union', 'makeValid', 'difference', 'buffer']) {
      for (let n = 1; n <= 12; n++) {
        const before = ctx.live();
        try {
          planPieces(sk, { satMaxMM: WOVEN, mode: 'auto' }, failing(g, op, n));
        } catch (e) {
          expect((e as Error).message).toBe(`GEOS ${op} failed`);
        }
        expect(ctx.live(), `${op} #${n}`).toBe(before);
      }
    }
  });

  it('a pointed terminal: the rails meet at the apex and classifySatin accepts it', () => {
    // a 2-wide bar with a pointed end (a triangle tip)
    const rings = [[p(0, 0), p(15, 0), p(18, 1), p(15, 2), p(0, 2)]];
    const { pieces } = plan(rings);
    const s = satins(pieces)[0]!;
    const atTip = (r: Pt[]): boolean =>
      [r[0]!, r[r.length - 1]!].some((v) => Math.hypot(v.x - 18, v.y - 1) < 1e-9);
    expect(atTip(s.rails[0])).toBe(true);
    expect(atTip(s.rails[1])).toBe(true);
    expect(iou(rings, pieces)).toBeGreaterThan(0.95);
  });

  it('a cupped (concave) end: the end rung moves inward until its midpoint is inside', () => {
    // A 3-wide bar whose right end is cupped 0.4 mm deep: the rung between the rail ends would
    // span the cup, its midpoint outside the outline.
    const cup: Pt[] = [];
    for (let i = 0; i <= 12; i++) {
      const y = (3 * i) / 12;
      cup.push(p(20 - 0.4 * Math.sin((Math.PI * y) / 3), y));
    }
    const rings = [[p(0, 0), ...cup, p(0, 3)]];
    const { pieces } = plan(rings);
    const s = satins(pieces);
    expect(s).toHaveLength(1);
    for (const r of s[0]!.rungs) expect(inPolygon(midOf(r), rings[0]!)).toBe(true);
    expect(iou(rings, pieces)).toBeGreaterThan(0.95);
  });

  it('a satin whose rails wrap a Q tail becomes fill, not stitches across the notch', () => {
    // Bebas Neue's Q at 60 mm. The tail's junction joins through (two spurs), so the bowl is one
    // loop limb whose outer rail walks round the tail while the inner rail stays put: straight
    // stitches between them there would cross the notch beside the tail, outside the letter.
    const rings = (
      [
        [
          [9.09, 23.25],
          [8.019, 23.187],
          [7.057, 22.999],
          [6.204, 22.685],
          [5.46, 22.245],
          [4.824, 21.68],
          [4.298, 20.989],
          [3.879, 20.172],
          [3.57, 19.23],
          [2.599, 19.545],
          [1.545, 19.77],
          [0.409, 19.905],
          [-0.81, 19.95],
          [-1.989, 19.907],
          [-3.097, 19.777],
          [-4.134, 19.562],
          [-5.1, 19.26],
          [-5.994, 18.872],
          [-6.818, 18.397],
          [-7.569, 17.837],
          [-8.25, 17.19],
          [-8.855, 16.464],
          [-9.379, 15.667],
          [-9.822, 14.799],
          [-10.185, 13.86],
          [-10.467, 12.849],
          [-10.669, 11.767],
          [-10.79, 10.614],
          [-10.83, 9.39],
          [-10.83, -12.69],
          [-10.79, -13.914],
          [-10.669, -15.068],
          [-10.467, -16.149],
          [-10.185, -17.16],
          [-9.822, -18.099],
          [-9.379, -18.968],
          [-8.855, -19.764],
          [-8.25, -20.49],
          [-7.569, -21.137],
          [-6.818, -21.697],
          [-5.994, -22.172],
          [-5.1, -22.56],
          [-4.134, -22.862],
          [-3.097, -23.077],
          [-1.989, -23.207],
          [-0.81, -23.25],
          [0.369, -23.207],
          [1.477, -23.077],
          [2.514, -22.862],
          [3.48, -22.56],
          [4.374, -22.172],
          [5.198, -21.697],
          [5.949, -21.137],
          [6.63, -20.49],
          [7.235, -19.764],
          [7.759, -18.968],
          [8.202, -18.099],
          [8.565, -17.16],
          [8.847, -16.149],
          [9.049, -15.068],
          [9.17, -13.914],
          [9.21, -12.69],
          [9.21, 9.39],
          [9.181, 10.417],
          [9.094, 11.396],
          [8.948, 12.329],
          [8.745, 13.215],
          [8.483, 14.054],
          [8.164, 14.846],
          [7.786, 15.592],
          [7.35, 16.29],
          [7.541, 16.564],
          [7.755, 16.785],
          [7.991, 16.954],
          [8.25, 17.07],
          [8.91, 17.205],
          [9.81, 17.25],
          [10.83, 17.25],
          [10.83, 23.25],
          [9.09, 23.25],
        ],
        [
          [-0.81, 13.95],
          [-0.008, 13.885],
          [0.686, 13.691],
          [1.274, 13.368],
          [1.755, 12.915],
          [2.129, 12.333],
          [2.396, 11.621],
          [2.557, 10.78],
          [2.61, 9.81],
          [2.61, -13.11],
          [2.557, -14.08],
          [2.396, -14.921],
          [2.129, -15.633],
          [1.755, -16.215],
          [1.274, -16.668],
          [0.686, -16.991],
          [-0.008, -17.185],
          [-0.81, -17.25],
          [-1.612, -17.185],
          [-2.306, -16.991],
          [-2.894, -16.668],
          [-3.375, -16.215],
          [-3.749, -15.633],
          [-4.016, -14.921],
          [-4.177, -14.08],
          [-4.23, -13.11],
          [-4.23, 9.81],
          [-4.177, 10.78],
          [-4.016, 11.621],
          [-3.749, 12.333],
          [-3.375, 12.915],
          [-2.894, 13.368],
          [-2.306, 13.691],
          [-1.612, 13.885],
          [-0.81, 13.95],
        ],
      ] as [number, number][][]
    ).map((r) => r.map(([x, y]) => p(x, y)));
    const { sk, pieces, d } = plan(rings);
    expect(sk.parts[0]!.limbs.filter((l) => !l.spur)).toHaveLength(1);
    const outside = (q: Pt): number => {
      if (rings.filter((r) => inPolygon(q, r)).length % 2 === 1) return 0;
      let best = Infinity;
      for (const r of rings) {
        for (let i = 0; i < r.length; i++) {
          const a = r[i]!;
          const b = r[(i + 1) % r.length]!;
          const ab = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
          if (ab === 0) continue;
          const t = Math.max(
            0,
            Math.min(1, ((q.x - a.x) * (b.x - a.x) + (q.y - a.y) * (b.y - a.y)) / ab),
          );
          best = Math.min(
            best,
            Math.hypot(q.x - a.x - t * (b.x - a.x), q.y - a.y - t * (b.y - a.y)),
          );
        }
      }
      return best;
    };
    // Straight lines between the rails at equal fractions of their lengths stay within d of it.
    let worst = 0;
    for (const s of satins(pieces)) {
      const [r0, r1] = s.rails;
      const s0 = arcLengths(r0);
      const s1 = arcLengths(r1);
      for (let t = 0; t <= 1; t += 0.002) {
        const u = pointAt(r0, s0, t * s0[s0.length - 1]!);
        const v = pointAt(r1, s1, t * s1[s1.length - 1]!);
        for (let k = 1; k < 40; k++) {
          worst = Math.max(
            worst,
            outside(p(u.x + ((v.x - u.x) * k) / 40, u.y + ((v.y - u.y) * k) / 40)),
          );
        }
      }
    }
    expect(worst).toBeLessThanOrEqual(d);
    expect(iou(rings, pieces)).toBeGreaterThan(0.9);
  });

  it('is deterministic', () => {
    const a = plan(S.Y_SHAPE).pieces;
    const b = plan(S.Y_SHAPE).pieces;
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('every coordinate is finite on every synthetic shape', () => {
    for (const rings of [
      S.BAR,
      S.RING,
      S.T_SHAPE,
      S.X_SHAPE,
      S.Y_SHAPE,
      S.S_CURVE,
      S.TAPER,
      S.SQUARE,
      S.SLIVER,
      S.SQUARE_WITH_HOLE,
      S.I_SHAPE,
      S.CIRCLE_R5,
    ]) {
      const { pieces } = plan(rings);
      const json = JSON.stringify(pieces);
      expect(json).not.toMatch(/null|NaN|Infinity/);
    }
  });

  it('rejects a bad satMax', () => {
    const g = ctx.geom();
    const sk = analyseOutline(S.BAR, g);
    expect(() => planPieces(sk, { satMaxMM: Number.NaN, mode: 'auto' }, g)).toThrow(
      /outline: bad satMax/,
    );
    expect(() => planPieces(sk, { satMaxMM: 0, mode: 'auto' }, g)).toThrow(/outline: bad satMax/);
  });

  it('rejects a bad mode and a bad param (#57)', () => {
    const g = ctx.geom();
    const sk = analyseOutline(S.BAR, g);
    const bad = 'satins' as OutlineMode;
    expect(() => planPieces(sk, { satMaxMM: 6.5, mode: bad }, g)).toThrow(InvalidPlanError);
    expect(() => planPieces(sk, { satMaxMM: 6.5, mode: bad }, g)).toThrow(/outline: bad mode/);
    expect(() =>
      planPieces(sk, { satMaxMM: 6.5, mode: 'auto', params: { satinFloorMM: -1 } }, g),
    ).toThrow(/outline: bad parameter satinFloorMM/);
  });
});

describe('rungs at the rail ends (Task 9 I5)', () => {
  // press-start-2p `1` at 8 mm: the first chord of the stem lies across the rails' very starts.
  const ONE = [
    [p(-3, 3.5), p(-3, 2.5), p(-1, 2.5), p(-1, -1.5), p(-2, -1.5), p(-2, -2.5), p(-1, -2.5)],
    [p(-1, -3.5), p(1, -3.5), p(1, 2.5), p(3, 2.5), p(3, 3.5)],
  ].flat();

  it('crosses no rail within 1e-3 mm of its end, so the satin stitches the same wherever it sits', () => {
    const { pieces } = plan([ONE]);
    expect(satins(pieces).length).toBeGreaterThan(0);
    for (const q of satins(pieces)) {
      for (const r of q.rungs) {
        for (const rail of q.rails) {
          const h = intersectionPoints(r, rail);
          expect(h.length).toBe(1);
          const t = project(rail, h[0]!);
          expect(t).toBeGreaterThan(1e-3);
          expect(t).toBeLessThan(polylineLength(rail) - 1e-3);
        }
      }
      const stitchesAt = (dy: number): Pt[] => {
        const mv = (pts: Pt[]): Subpath => line(pts.map((u) => p(u.x, u.y + dy)));
        const sub = [mv(q.rails[0]), mv(q.rails[1]), ...q.rungs.map((r) => mv(r))];
        const res = stitchSatin(sub, DEFAULT_SATIN, { rgb: [0, 0, 0], name: 'b' });
        return res.groups[0]!.stitches.map((u) => p(u.x, u.y - dy));
      };
      const a = stitchesAt(0);
      const b = stitchesAt(1);
      expect(b.length).toBe(a.length);
      a.forEach((u, k) => {
        expect(b[k]!.x).toBeCloseTo(u.x, 6);
        expect(b[k]!.y).toBeCloseTo(u.y, 6);
      });
    }
  });
});

describe('rungs where a rail passes twice (Task 9 I5)', () => {
  it('drops a rung that meets a rail at a point the rail runs back through', () => {
    // Rail 0 runs right along y = 0, then back below and up to touch (2, 0) again: the satin port
    // would project the x = 2 rung onto either pass by rounding, which moves with the glyph
    // (lobster's word at woven-min: its A stitched 4.28 or 7.51 mm long by where it sat).
    const rails: [Pt[], Pt[]] = [
      [p(0, 0), p(4, 0), p(4, -2), p(3, -1), p(2, 0), p(1, -1), p(0, -2)],
      [p(0, 2), p(4, 2)],
    ];
    const rung = (x: number): [Pt, Pt] => [p(x, -0.3), p(x, 2.3)];
    expect(intersectionPoints(rung(2), rails[0])).toHaveLength(1);
    expect(cleanRungs(rails, [rung(1), rung(2), rung(3)])).toEqual([rung(1), rung(3)]);
  });
});

describe('rails bridging a junction (Task 9 fix round 1)', () => {
  it('keeps every satin rail within d of the outline', () => {
    // mountains-of-christmas A at 60 mm (the glyph's rings, mm): a straight rail bridging the
    // apex cut 0.28 mm into the counter, past d, so the rung ends beyond it fell outside the glyph.
    const rings = (
      JSON.parse(
        readFileSync(
          new URL('./fixtures/mountains-of-christmas-A-60mm.json', import.meta.url),
          'utf8',
        ),
      ) as [number, number][][]
    ).map((r) => r.map(([x, y]) => p(x, y)));
    const { sk, pieces, d } = plan(rings);
    const outline = sk.parts.map((q) => q.polygon);
    const edges = outline.flatMap((q) => [q.shell, ...q.holes]);
    const inside = (q: Pt): boolean =>
      outline.some((o) => inRing(q, o.shell) && !o.holes.some((h) => inRing(q, h)));
    const away = (q: Pt): number =>
      Math.min(
        ...edges.flatMap((r) => r.map((a, i) => segmentDistance(q, a, r[(i + 1) % r.length]!))),
      );
    expect(satins(pieces).length).toBeGreaterThan(0);
    let worst = 0;
    for (const q of satins(pieces)) {
      for (const rail of q.rails) {
        for (let k = 1; k < rail.length; k++) {
          const a = rail[k - 1]!;
          const b = rail[k]!;
          const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (d / 8));
          for (let j = 1; j < n; j++) {
            const m = p(a.x + ((b.x - a.x) * j) / n, a.y + ((b.y - a.y) * j) / n);
            if (!inside(m)) worst = Math.max(worst, away(m));
          }
        }
      }
    }
    expect(worst).toBeLessThanOrEqual(d);
  });
});

describe('dropFillSlivers (#161)', () => {
  // frijole towel 2 × min `O`: a 9.4 × 0.2 mm triangle among the part's pieces
  const sliver: Pt[] = [
    { x: 79.0483, y: 138.703 },
    { x: 79.188, y: 138.523 },
    { x: 69.9505, y: 140.8395 },
  ];
  const fill = (ring: Pt[]): Piece => ({ kind: 'fill', rings: [ring], angleDeg: 0, part: 1 });
  const big = fill(S.rect(60, 120, 15, 15));
  const small = fill(S.rect(85, 120, 1, 1)); // mean width 0.5 mm
  const run: Piece = {
    kind: 'run',
    polyline: [
      { x: 0, y: 0 },
      { x: 5, y: 0 },
    ],
    part: 1,
  };

  it('drops a fill sliver from a part with other pieces, and keeps a small piece that is not thin', () => {
    expect(PIECE_CONSTANTS.sliverFillWidthMM).toBe(0.1);
    expect(dropFillSlivers([big, fill(sliver), small])).toEqual([big, small]);
    expect(dropFillSlivers([fill(sliver), run])).toEqual([run]);
  });

  it('keeps the slivers when they are all the part has (the part still stitches)', () => {
    expect(dropFillSlivers([fill(sliver)])).toEqual([fill(sliver)]);
    expect(dropFillSlivers([fill(sliver), fill(sliver)])).toHaveLength(2);
  });
});
