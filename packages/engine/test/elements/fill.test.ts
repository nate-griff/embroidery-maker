import { describe, expect, it } from 'vitest';
import {
  buildFillShape,
  fillParamsFromAttributes,
  stitchFill,
  type FillContext,
  type FillResult,
} from '../../src/elements/fill';
import { InvalidPlanError } from '../../src/errors';
import * as engine from '../../src/index';
import {
  CORPUS_FRAME,
  DEFAULT_FILL,
  DEFAULT_FRAME,
  PIXELS_PER_MM,
  type FillParams,
} from '../../src/fill/types';
import type { Geom } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import type { Thread } from '../../src/plan/types';
import { DEFAULT_LOCK, type StitchGroup } from '../../src/stitchPlan/types';
import { loadFixture } from '../corpus/loadFixture';
import { useCountingGeom } from '../helpers/countingGeom';

const counter = useCountingGeom();
const geom = (): Geom => counter.geom();

const P = (x: number, y: number): Pt => ({ x, y });
const color: Thread = { rgb: [20, 90, 200], name: 'blue' };
const params = (over: Partial<FillParams> = {}): FillParams => ({ ...DEFAULT_FILL, ...over });
/** A closed axis-aligned rectangle ring (mm), as flattenSubpath gives it. */
const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [
  P(x0, y0),
  P(x1, y0),
  P(x1, y1),
  P(x0, y1),
  P(x0, y0),
];
const fill = (rings: Pt[][], over: Partial<FillParams> = {}, ctx?: FillContext): FillResult =>
  stitchFill(rings, params(over), color, geom(), ctx);
const last = (g: StitchGroup): Pt => g.stitches[g.stitches.length - 1]!;
const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);
const codes = (r: FillResult): string[] => r.diagnostics.map((d) => d.code);

/** Moves longer than `min` mm, split into mostly-horizontal and mostly-vertical counts. */
function directions(g: StitchGroup, min = 1): { h: number; v: number } {
  let h = 0;
  let v = 0;
  for (let i = 1; i < g.stitches.length; i++) {
    const dx = Math.abs(g.stitches[i]!.x - g.stitches[i - 1]!.x);
    const dy = Math.abs(g.stitches[i]!.y - g.stitches[i - 1]!.y);
    if (Math.hypot(dx, dy) < min) continue;
    if (dx < 1e-6) v++;
    else if (dy < 1e-6) h++;
  }
  return { h, v };
}

function inside(
  g: StitchGroup,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  tol = 1e-6,
): boolean {
  return g.stitches.every(
    (s) => s.x >= x0 - tol && s.x <= x1 + tol && s.y >= y0 - tol && s.y <= y1 + tol,
  );
}

describe('fillParamsFromAttributes', () => {
  const attrs = (o: Record<string, string>): Record<string, string> =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [`inkstitch:${k}`, v]));
  const read = (o: Record<string, string>): FillParams => fillParamsFromAttributes(attrs(o));

  it('gives DEFAULT_FILL for no attributes', () => {
    expect(fillParamsFromAttributes({})).toEqual(DEFAULT_FILL);
  });

  it('floors row spacing and max stitch length at 0.1 mm (FS:361, FS:379)', () => {
    expect(read({ row_spacing_mm: '0.01' }).rowSpacingMM).toBe(0.1);
    expect(read({ row_spacing_mm: '-3' }).rowSpacingMM).toBe(0.1);
    expect(read({ max_stitch_length_mm: '0' }).maxStitchLengthMM).toBe(0.1);
    expect(read({ row_spacing_mm: '0.4', max_stitch_length_mm: '3' })).toMatchObject({
      rowSpacingMM: 0.4,
      maxStitchLengthMM: 3,
    });
  });

  it('floors running stitch length and tolerance at 0.01 px (FS:514, FS:533)', () => {
    const p = read({ running_stitch_length_mm: '0', running_stitch_tolerance_mm: '-1' });
    expect(p.runningStitchLengthMM * PIXELS_PER_MM).toBeCloseTo(0.01, 12);
    expect(p.runningStitchToleranceMM * PIXELS_PER_MM).toBeCloseTo(0.01, 12);
    expect(read({}).runningStitchToleranceMM).toBe(0.2);
  });

  it('reads end row spacing as none when 0 or missing and clamps negatives at 0 (FS:393)', () => {
    expect(read({ end_row_spacing_mm: '0' }).endRowSpacingMM).toBeNull();
    expect(read({ end_row_spacing_mm: '0.5' }).endRowSpacingMM).toBe(0.5);
    expect(read({ end_row_spacing_mm: '-1' }).endRowSpacingMM).toBe(0);
  });

  it('parses fill_underlay_angle with trailing commas, else falls back to the default (FS:694)', () => {
    expect(read({ fill_underlay_angle: '45, -45' }).underlayAnglesDeg).toEqual([45, -45]);
    expect(read({ fill_underlay_angle: ' 45 -45, ' }).underlayAnglesDeg).toEqual([45, -45]);
    expect(read({ fill_underlay_angle: '30' }).underlayAnglesDeg).toEqual([30]);
    // any parse error gives upstream's default [angle + 90], which FillParams spells null
    expect(read({ fill_underlay_angle: 'abc' }).underlayAnglesDeg).toBeNull();
    expect(read({ fill_underlay_angle: '45,-45' }).underlayAnglesDeg).toBeNull();
    expect(read({ fill_underlay_angle: '45  -45' }).underlayAnglesDeg).toBeNull();
    expect(read({ fill_underlay_angle: '' }).underlayAnglesDeg).toBeNull();
  });

  it('reads an underlay row spacing or max stitch length of 0 as the default (FS:722, FS:732)', () => {
    expect(read({ fill_underlay_row_spacing_mm: '0' }).underlayRowSpacingMM).toBeNull();
    expect(read({ fill_underlay_max_stitch_length_mm: '0' }).underlayMaxStitchLengthMM).toBeNull();
    // no floor upstream: a small positive value is kept
    expect(read({ fill_underlay_row_spacing_mm: '0.05' }).underlayRowSpacingMM).toBe(0.05);
    expect(read({ fill_underlay_max_stitch_length_mm: '2' }).underlayMaxStitchLengthMM).toBe(2);
    // deviation: a negative one (upstream loops forever) reads as the default
    expect(read({ fill_underlay_row_spacing_mm: '-1' }).underlayRowSpacingMM).toBeNull();
    expect(read({ fill_underlay_max_stitch_length_mm: '-1' }).underlayMaxStitchLengthMM).toBeNull();
  });

  it('reads the other params of the F§1 table', () => {
    const p = read({
      fill: 'false',
      fill_method: 'contour_fill',
      angle: '30',
      staggers: '2.5',
      skip_last: 'yes',
      underpath: 'no',
      gap_fill_rows: '3',
      pull_compensation_mm: '0.3 -1',
      pull_compensation_percent: '10',
      expand_mm: '-0.5',
      fill_underlay: 'false',
      fill_underlay_inset_mm: '0.4',
      fill_underlay_skip_last: 'true',
      underlay_underpath: 'false',
    });
    expect(p).toMatchObject({
      fill: false,
      fillMethod: 'contour_fill',
      angleDeg: 30,
      staggers: 2.5,
      skipLast: true,
      underpath: false,
      gapFillRows: 3,
      pullCompMM: [0.3, 0],
      pullCompPercent: [10, 10],
      expandMM: -0.5,
      fillUnderlay: false,
      underlayInsetMM: 0.4,
      underlaySkipLast: true,
      underlayUnderpath: false,
    });
    // get_int_param: "2.5" is invalid (default 0); a negative count behaves as 0 upstream
    expect(read({ gap_fill_rows: '2.5' }).gapFillRows).toBe(0);
    expect(read({ gap_fill_rows: '-4' }).gapFillRows).toBe(0);
  });

  it('reads locks, force lock and min jump as satins and strokes do', () => {
    expect(read({ ties: '3' })).toMatchObject({ lockStart: null, lockEnd: null, forceLock: false });
    expect(read({ ties: '1', force_lock_stitches: 'true' })).toMatchObject({
      lockStart: DEFAULT_LOCK,
      lockEnd: DEFAULT_LOCK,
      forceLock: true,
    });
    expect(read({ ties: '2', lock_end: 'star' }).lockStart).toBeNull();
    expect(read({ ties: '2', lock_end: 'star' }).lockEnd?.type).toBe('star');
    expect(read({ min_jump_stitch_length_mm: '1.5' }).minJumpLengthMM).toBe(1.5);
    expect('minJumpLengthMM' in read({})).toBe(false);
    expect(read({ min_stitch_length_mm: '0.5' }).minStitchLengthMM).toBe(0.5);
    expect('minStitchLengthMM' in read({})).toBe(false);
  });
});

describe('buildFillShape', () => {
  const px = (pts: Pt[]): Pt[] => pts.map((q) => P(q.x * PIXELS_PER_MM, q.y * PIXELS_PER_MM));

  it('takes the largest ring as the shell, whatever the order (FS:937)', () => {
    const g = geom();
    const { shape, repaired } = buildFillShape(g, [px(rect(4, 4, 6, 6)), px(rect(0, 0, 10, 10))]);
    try {
      expect(repaired).toBe(false);
      expect(g.typeOf(shape)).toBe('MultiPolygon');
      expect(g.numParts(shape)).toBe(1);
      expect(g.area(shape)).toBeCloseTo(96 * PIXELS_PER_MM ** 2, 6);
    } finally {
      g.dispose(shape);
    }
  });

  it('repairs a "hole" outside its shell into separate islands (FS:950-955)', () => {
    const g = geom();
    const { shape, repaired } = buildFillShape(g, [px(rect(0, 0, 10, 10)), px(rect(20, 0, 28, 8))]);
    try {
      expect(repaired).toBe(true);
      expect(g.numParts(shape)).toBe(2);
    } finally {
      g.dispose(shape);
    }
  });

  it('drops islands of 3 px² or less (FS:950)', () => {
    const g = geom();
    // a 1 x 1 px square and a 2 x 2 px square drawn as one path
    const { shape } = buildFillShape(g, [
      [P(0, 0), P(1, 0), P(1, 1), P(0, 1)],
      [P(10, 0), P(12, 0), P(12, 2), P(10, 2)],
    ]);
    try {
      expect(g.numParts(shape)).toBe(1);
      expect(g.area(shape)).toBeCloseTo(4, 9);
    } finally {
      g.dispose(shape);
    }
  });

  it('gives an empty shape for no rings', () => {
    const g = geom();
    const { shape } = buildFillShape(g, []);
    try {
      expect(g.isEmpty(shape)).toBe(true);
    } finally {
      g.dispose(shape);
    }
  });
});

describe('stitchFill', { timeout: 60_000 }, () => {
  const square = [rect(0, 0, 10, 10)];

  it('stitches a square as [underlay, top] in the colour, underlay at angle + 90°', () => {
    const r = fill(square, { forceLock: true, lockEnd: { ...DEFAULT_LOCK, type: 'star' } });
    expect(r.diagnostics).toEqual([]);
    expect(r.groups).toHaveLength(2);
    const [under, top] = r.groups as [StitchGroup, StitchGroup];
    for (const g of r.groups) {
      expect(g.color).toEqual(color);
      expect(g.stitches.length).toBeGreaterThan(10);
      expect(inside(g, 0, 0, 10, 10)).toBe(true);
      expect(g.lockStart).toEqual(DEFAULT_LOCK);
      expect(g.lockEnd).toEqual({ ...DEFAULT_LOCK, type: 'star' });
    }
    // angle 0: top rows run along x, the underlay's (angle + 90°) along y
    const ud = directions(under);
    const td = directions(top);
    expect(ud.v).toBeGreaterThan(5 * ud.h);
    expect(td.h).toBeGreaterThan(5 * td.v);
    expect(top.forceLock).toBe(true);
    expect(under.forceLock).toBeFalsy();
    // the top starts where the underlay ended
    expect(dist(top.stitches[0]!, last(under))).toBeLessThan(1);
  });

  it('spaces underlay rows at 3 × row spacing when the underlay spacing is 0 or null', () => {
    const viaNull = fill(square, { rowSpacingMM: 0.3 });
    const viaZero = fill(square, { rowSpacingMM: 0.3, underlayRowSpacingMM: 0 });
    expect(viaZero).toEqual(viaNull);
    // vertical underlay rows: their x positions step by 0.9 mm
    const under = viaNull.groups[0]!;
    const xs = new Set<number>();
    for (let i = 1; i < under.stitches.length; i++) {
      const a = under.stitches[i - 1]!;
      const b = under.stitches[i]!;
      if (Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) > 1)
        xs.add(Math.round(a.x * 1e6) / 1e6);
    }
    const sorted = [...xs].sort((a, b) => a - b);
    expect(sorted.length).toBeGreaterThan(5);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i]! - sorted[i - 1]!).toBeCloseTo(0.9, 6);
    // and the underlay max stitch length of 0 is the top's
    expect(fill(square, { underlayMaxStitchLengthMM: 0 })).toEqual(fill(square));
  });

  it('makes one underlay group per underlay angle, then the top', () => {
    const r = fill(square, { underlayAnglesDeg: [45, -45] });
    expect(r.groups).toHaveLength(3);
    expect(r.groups[2]!.forceLock).toBe(false);
    // with force lock, only the top carries it, not either underlay (#34: not only the default)
    const forced = fill(square, { underlayAnglesDeg: [45, -45], forceLock: true });
    expect(forced.groups.map((g) => g.forceLock)).toEqual([false, false, true]);
    expect(fill(square, { fillUnderlay: false }).groups).toHaveLength(1);
  });

  it('carries minJumpLengthMM to every group', () => {
    const r = fill(square, { minJumpLengthMM: 2 });
    expect(r.groups.map((g) => g.minJumpLengthMM)).toEqual([2, 2]);
    expect(fill(square).groups.every((g) => !('minJumpLengthMM' in g))).toBe(true);
    const m = fill(square, { minStitchLengthMM: 0.5 });
    expect(m.groups.map((g) => g.minStitchLengthMM)).toEqual([0.5, 0.5]);
  });

  it('returns nothing for fill: false', () => {
    expect(fill(square, { fill: false })).toEqual({ groups: [], diagnostics: [] });
  });

  it('stitches an unsupported fill method as tatami with a diagnostic', () => {
    const r = fill(square, { fillMethod: 'contour_fill' });
    expect(codes(r)).toEqual(['unsupported-fill-method']);
    expect(r.groups).toEqual(fill(square).groups);
  });

  it('throws InvalidPlanError for non-finite rings, params or context', () => {
    expect(() => fill([[P(0, 0), P(NaN, 0), P(1, 1)]])).toThrow(InvalidPlanError);
    expect(() => fill(square, { rowSpacingMM: NaN })).toThrow(InvalidPlanError);
    expect(() => fill(square, { angleDeg: Infinity })).toThrow(InvalidPlanError);
    expect(() => fill(square, { underlayAnglesDeg: [NaN] })).toThrow(InvalidPlanError);
    expect(() => fill(square, { underlayRowSpacingMM: -1 })).toThrow(InvalidPlanError);
    expect(() => fill(square, { gapFillRows: 1.5 })).toThrow(InvalidPlanError);
    expect(() => fill(square, {}, { previousStitch: P(NaN, 0) })).toThrow(InvalidPlanError);
    expect(() =>
      fill(square, {}, { next: { kind: 'fill', rings: [[P(0, 0), P(1, Infinity), P(1, 1)]] } }),
    ).toThrow(InvalidPlanError);
    expect(() => fill(square, {}, { frame: { originMM: P(0, 0), pxPerMM: 0 } })).toThrow(
      InvalidPlanError,
    );
    // validated even when there is nothing to stitch
    expect(() => fill(square, { fill: false, rowSpacingMM: NaN })).toThrow(InvalidPlanError);
  });

  it('throws the budget error for a fill too large, without leaking', () => {
    expect(() => fill([rect(0, 0, 100, 100)], { underlayRowSpacingMM: 1e-6 })).toThrow(
      /fill too large/,
    );
  });

  // Final review I1: each tatami pass is within budget, but 41 of them are not
  it('holds all the passes of one element to the fill budgets together, before stitching', () => {
    const angles = Array.from({ length: 40 }, (_, i) => i * 4.5);
    const t0 = performance.now();
    expect(() => fill([rect(0, 0, 300, 300)], { underlayAnglesDeg: angles })).toThrow(
      /^fill too large: work .* over 41 passes/,
    );
    expect(performance.now() - t0).toBeLessThan(5000);
    // islands count too: 41 squares of 5 mm, each one cheap
    const many = Array.from({ length: 41 }, (_, i) => rect(i * 7, 0, i * 7 + 5, 5));
    expect(fill(many, { fillUnderlay: false }).groups).toHaveLength(41);
  });

  // Issue #37 (final review I1 residual): before #37 the element budget summed the passes'
  // estimates on the shapes before pull compensation, which multiplies their vertices (a 0.7×
  // heart's 137 become 22 658), so three such hearts without underpath passed it and took 75 s.
  // Issue #41 priced the outline travel by its nodes, which lets 0.7× hearts through (they fill in
  // a few seconds); three 2.5× hearts are each under the budget, but not together.
  it('holds an element to the fill budget after pull compensation', { timeout: 120_000 }, () => {
    const heart = loadFixture('fill-pullcomp').elements.find((e) => e.kind === 'fill');
    if (heart?.kind !== 'fill') throw new Error('fill-pullcomp has no fill');
    const hearts = [0, 1, 2].flatMap((k) =>
      heart.rings.map((r) => r.map((q) => P(q.x * 2.5 + k * 250, q.y * 2.5))),
    );
    const t0 = performance.now();
    expect(() =>
      stitchFill(hearts, { ...heart.params, underpath: false }, color, geom(), {
        frame: CORPUS_FRAME,
      }),
    ).toThrow(/^fill too large: work .* over 6 passes/);
    expect(performance.now() - t0).toBeLessThan(30_000);
  });

  // Issue #37 round 1: the rows × vertices term charged 1.8 units a row per vertex, priced on
  // square holes, where each ring is most of the cost. Pull compensation gives a full-hoop fill
  // ~100 000 vertices on one ring, each ~0.2 µs a row, so these fills were refused at 3 to 6× the
  // limit. Heart: fill-pullcomp (60 mm, 0.3 mm + 10 % pull compensation, underpath, underlay).
  describe('accepts full-hoop pull-compensated fills (issue #37 round 1)', () => {
    const pullcomp = (): { rings: Pt[][]; params: FillParams } => {
      const heart = loadFixture('fill-pullcomp').elements.find((e) => e.kind === 'fill');
      if (heart?.kind !== 'fill') throw new Error('fill-pullcomp has no fill');
      return heart;
    };
    const heartAt = (mm: number): Pt[][] =>
      pullcomp().rings.map((r) => r.map((q) => P((q.x * mm) / 60, (q.y * mm) / 60)));
    const box = (w: number, h: number): Pt[][] => [rect(-w / 2, -h / 2, w / 2, h / 2)];
    const sews = (rings: Pt[][], seconds: number): void => {
      const t0 = performance.now();
      const r = stitchFill(rings, pullcomp().params, color, geom(), { frame: CORPUS_FRAME });
      const ms = performance.now() - t0;
      expect(r.groups.length).toBeGreaterThan(1);
      expect(ms).toBeLessThan(seconds * 1000);
    };
    // measured ~1.8 s and ~1.6 s locally (2026-12-19, issue #41; ~16 s and ~13 s on 2026-12-01);
    // 30 s leaves CI room to run many times slower and still catches a return to the old times
    it('the heart at 150 mm', { timeout: 240_000 }, () => sews(heartAt(150), 30));
    it('a 180 × 130 mm rectangle', { timeout: 240_000 }, () => sews(box(180, 130), 30));
    // 10 teeth of 5 mm on a 10 mm spine: 3640 runs over one ring of 250 000 vertices after pull
    // compensation: it passes the row-only estimate (3.5e7) and takes 53 s without the run recheck;
    // refused in ~1 s locally
    it(
      'but refuses a 100 mm pull-compensated comb once its grating shows the runs',
      { timeout: 240_000 },
      () => {
        const comb: Pt[] = [P(0, 0), P(100, 0), P(100, 10)];
        for (let i = 9; i >= 0; i--)
          comb.push(P(i * 10 + 10, 10), P(i * 10 + 5, 10), P(i * 10 + 5, 100), P(i * 10, 100));
        comb.push(P(0, 0));
        const t0 = performance.now();
        expect(() =>
          stitchFill([comb], pullcomp().params, color, geom(), { frame: CORPUS_FRAME }),
        ).toThrow(/^fill too large: work /);
        expect(performance.now() - t0).toBeLessThan(30_000);
      },
    );
    // measured ~30 s and ~22 s locally: run with SLOW=1
    it.skipIf(!process.env.SLOW)('the heart at 200 mm', { timeout: 480_000 }, () =>
      sews(heartAt(200), 240),
    );
    it.skipIf(!process.env.SLOW)('a 200 × 200 mm rectangle', { timeout: 480_000 }, () =>
      sews(box(200, 200), 240),
    );
  });

  it('throws fill too large where the end row spacing never lets the rows reach the end (C1)', () => {
    // upstream loops forever here; the same square at y = 0 fills
    const t0 = performance.now();
    expect(() =>
      fill([rect(0, 0.1, 10, 10.1)], { endRowSpacingMM: 0.0001, fillUnderlay: false }),
    ).toThrow(/^fill too large: the grating rows never reach the end/);
    expect(performance.now() - t0).toBeLessThan(20_000);
    expect(
      fill([rect(0, 0, 10, 10)], { endRowSpacingMM: 0.0001, fillUnderlay: false }).groups,
    ).toHaveLength(1);
  });

  it('stitches two islands of one path island by island (FS:1072-1111)', () => {
    const r = fill([rect(0, 0, 10, 10), rect(20, 2, 28, 10)]);
    expect(codes(r)).toEqual(['repaired-shape']);
    expect(r.groups).toHaveLength(4);
    const [ulA, topA, ulB, topB] = r.groups as [StitchGroup, StitchGroup, StitchGroup, StitchGroup];
    expect(inside(ulA, 0, 0, 10, 10) && inside(topA, 0, 0, 10, 10)).toBe(true);
    expect(inside(ulB, 20, 2, 28, 10) && inside(topB, 20, 2, 28, 10)).toBe(true);
    // the first island ends at its nearest point to the second, on its right edge
    expect(last(topA).x).toBeCloseTo(10, 6);
    // the second starts from the first island's last stitch: its nearest point, on B's left edge
    const startB = ulB.stitches[0]!;
    expect(startB.x).toBeCloseTo(20, 6);
    // exactly B's nearest point to A's last stitch (#34: not only within 0.5 mm of its y)
    const a = last(topA);
    const nearestB = P(20, Math.min(10, Math.max(2, a.y)));
    expect(dist(startB, nearestB)).toBeLessThan(1e-6);
  });

  it('starts both polygons of an island that the expand splits from the same point (F§5.6, #34)', () => {
    // two 10 mm squares joined by a 1 mm neck: one island, which an expand of -1 mm cuts in two
    const dumbbell = [
      P(0, 0),
      P(10, 0),
      P(10, 4.5),
      P(20, 4.5),
      P(20, 0),
      P(30, 0),
      P(30, 10),
      P(20, 10),
      P(20, 5.5),
      P(10, 5.5),
      P(10, 10),
      P(0, 10),
      P(0, 0),
    ];
    const prev = P(25, -5);
    const r = fill([dumbbell], { expandMM: -1, fillUnderlay: false }, { previousStitch: prev });
    expect(r.diagnostics).toEqual([]);
    expect(r.groups).toHaveLength(2);
    const [left, right] = r.groups as [StitchGroup, StitchGroup];
    // each square shrunk by 1 mm, plus the stub where the neck met it (to 0.14 mm past the edge)
    expect(inside(left, 1, 1, 9.2, 9)).toBe(true);
    expect(inside(right, 20.8, 1, 29, 9)).toBe(true);
    // upstream quirk: the start is not advanced between the two, so each starts at its own nearest
    // point to the previous stitch: the right one at (25, 1), not at (21, 1) beside the left
    // one's last stitch (9, 1)
    expect(dist(left.stitches[0]!, P(9, 1))).toBeLessThan(1e-6);
    expect(dist(last(left), P(9, 1))).toBeLessThan(1e-6);
    expect(dist(right.stitches[0]!, P(25, 1))).toBeLessThan(1e-6);
  });

  it('orders islands by distance to the previous stitch when there is one', () => {
    const r = fill([rect(0, 0, 10, 10), rect(20, 2, 28, 10)], {}, { previousStitch: P(40, 5) });
    expect(inside(r.groups[0]!, 20, 2, 28, 10)).toBe(true);
    expect(inside(r.groups[3]!, 0, 0, 10, 10)).toBe(true);
    expect(dist(r.groups[0]!.stitches[0]!, P(28, 5))).toBeLessThan(0.5);
  });

  describe('Review Focus 2: malformed paths never throw', () => {
    const cases: [string, Pt[][]][] = [
      ['a bow-tie', [[P(0, 0), P(10, 10), P(10, 0), P(0, 10), P(0, 0)]]],
      ['a hole outside its shell', [rect(0, 0, 10, 10), rect(30, 30, 35, 35)]],
      ['duplicate rings', [rect(0, 0, 10, 10), rect(0, 0, 10, 10)]],
      ['a shell and a duplicate hole', [rect(0, 0, 10, 10), rect(2, 2, 5, 5), rect(2, 2, 5, 5)]],
      ['a 2-point subpath', [[P(0, 0), P(10, 0)]]],
      ['a 2-point subpath beside a square', [rect(0, 0, 10, 10), [P(3, 3), P(6, 6)]]],
      ['a 1-point subpath', [[P(5, 5)]]],
      ['an empty subpath', [[], rect(0, 0, 10, 10)]],
      ['no subpaths', []],
      ['a zero-area ring closing on itself', [[P(0, 0), P(10, 0), P(0, 0)]]],
      ['a collinear ring', [[P(0, 0), P(5, 0), P(10, 0), P(0, 0)]]],
      ['a repeated point', [[P(1, 1), P(1, 1), P(1, 1)]]],
    ];
    it.each(cases)('%s', (_name, rings) => {
      const r = fill(rings);
      expect(r.groups.length > 0 || codes(r).includes('not-stitchable')).toBe(true);
      for (const g of r.groups) {
        for (const s of g.stitches) expect(Number.isFinite(s.x) && Number.isFinite(s.y)).toBe(true);
      }
    });

    it('repairs a bow-tie into stitched triangles', () => {
      const r = fill(cases[0]![1]);
      expect(codes(r)).toEqual(['repaired-shape']);
      // the diagnostic points at the path's first point (#34)
      expect(r.diagnostics[0]).toEqual({ code: 'repaired-shape', point: P(0, 0) });
      expect(r.groups.length).toBeGreaterThanOrEqual(2);
    });

    it('returns not-stitchable for a shape with nothing to stitch', () => {
      for (const rings of [[[P(0, 0), P(10, 0)]], [], [[P(0, 0), P(5, 0), P(10, 0)]]]) {
        const r = fill(rings);
        expect(r.groups).toEqual([]);
        expect(codes(r)).toContain('not-stitchable');
        // at the first point of the first non-empty ring, or with no point when there is none (#34)
        const d = r.diagnostics.find((x) => x.code === 'not-stitchable');
        if (rings.length === 0) expect(d).toEqual({ code: 'not-stitchable' });
        else expect(d).toEqual({ code: 'not-stitchable', point: P(0, 0) });
      }
    });

    it('a non-array ring or a missing point is InvalidPlanError, not a TypeError (#34)', () => {
      const bad = [
        [rect(0, 0, 10, 10), 'ring' as unknown as Pt[]],
        [[P(0, 0), undefined as unknown as Pt, P(10, 10)]],
        [[P(0, 0), null as unknown as Pt, P(10, 10)]],
      ];
      for (const rings of bad) expect(() => fill(rings)).toThrow(InvalidPlanError);
    });
  });

  describe('Review Focus 3: an inset or expand that empties the shape keeps the original', () => {
    const small = [rect(0, 0, 4, 4)];

    it('an underlay inset larger than the shape', () => {
      const plain = fill(small);
      const inset = fill(small, { underlayInsetMM: 10 });
      expect(inset.groups).toHaveLength(2);
      expect(inset.groups[0]).toEqual(plain.groups[0]);
      expect(inset).toEqual(plain);
    });

    it('a negative expand that empties the shape', () => {
      const plain = fill(small);
      const shrunk = fill(small, { expandMM: -10 });
      expect(shrunk).toEqual(plain);
    });

    it('a small inset and expand do change the stitches', () => {
      const plain = fill(small);
      const r = fill(small, { underlayInsetMM: 0.5, expandMM: 0.5 });
      expect(inside(r.groups[0]!, 0.5, 0.5, 3.5, 3.5, 1e-3)).toBe(true);
      expect(inside(r.groups[1]!, 0, 0, 4, 4)).toBe(false);
      expect(r.groups[1]).not.toEqual(plain.groups[1]);
    });
  });

  describe('ending point from ctx.next (next_stitch, EL:784)', () => {
    it('a next fill: nearest_points(next.shape, self.shape)[1]', () => {
      // a triangle pointing at the square's right edge at (10, 3)
      const next = [[P(15, 3), P(25, 0), P(25, 6), P(15, 3)]];
      const r = fill(square, {}, { next: { kind: 'fill', rings: next } });
      expect(dist(last(r.groups[1]!), P(10, 3))).toBeLessThan(0.05);
    });

    it('a next point: its nearest point on the shape', () => {
      const r = fill(square, {}, { next: { kind: 'point', point: P(20, 7) } });
      expect(dist(last(r.groups[1]!), P(10, 7))).toBeLessThan(0.05);
    });

    it('only the last island ends there', () => {
      const r = fill(
        [rect(0, 0, 10, 10), rect(20, 2, 28, 10)],
        {},
        { next: { kind: 'point', point: P(24, 30) } },
      );
      expect(last(r.groups[1]!).x).toBeCloseTo(10, 6);
      expect(dist(last(r.groups[3]!), P(24, 10))).toBeLessThan(0.05);
    });

    it('a next fill with nothing to stitch gives no ending point', () => {
      const r = fill(square, {}, { next: { kind: 'fill', rings: [[P(30, 30), P(31, 30)]] } });
      expect(r).toEqual(fill(square));
    });
  });

  it('works in the frame: rings and origin shifted together shift the stitches', () => {
    const a = fill(square, {}, { frame: DEFAULT_FRAME, previousStitch: P(12, 3) });
    const b = fill(
      [rect(10, 0, 20, 10)],
      {},
      { frame: { originMM: P(10, 0), pxPerMM: DEFAULT_FRAME.pxPerMM }, previousStitch: P(22, 3) },
    );
    expect(b.groups).toHaveLength(a.groups.length);
    a.groups.forEach((ga, i) => {
      const gb = b.groups[i]!;
      expect(gb.stitches).toHaveLength(ga.stitches.length);
      ga.stitches.forEach((s, j) => {
        expect(gb.stitches[j]!.x).toBeCloseTo(s.x + 10, 9);
        expect(gb.stitches[j]!.y).toBeCloseTo(s.y, 9);
      });
    });
  });

  it('uses DEFAULT_FRAME when no frame is given, and CORPUS_FRAME differs from it', () => {
    expect(fill(square, {}, { frame: DEFAULT_FRAME })).toEqual(fill(square));
    const c = fill(square, {}, { frame: CORPUS_FRAME });
    expect(c.groups).toHaveLength(2);
    expect(inside(c.groups[1]!, 0, 0, 10, 10, 1e-5)).toBe(true);
  });

  it("buffers the underlay inset on the shape's 1e-10 grid, as shapely does (fill-underlay)", () => {
    // Regression (Task 12, fill-underlay corpus case): upstream's islands keep set_precision's
    // fixed precision model, so GEOS rounds the inset buffer's coordinates to 1e-10 px. Unrounded,
    // the first underlay pass ended an ulp off the square's diagonal, and the second pass broke
    // the tie between the two nearest edges the other way (14 stitches short in the plan).
    // Expected values: Ink/Stitch v3.3.0's FillStitch.to_stitch_groups on the same square.
    const r = fill(
      [rect(-20, -20, 20, 20)],
      {
        rowSpacingMM: 0.3,
        underlayAnglesDeg: [45, -45],
        underlayInsetMM: 0.5,
      },
      { frame: CORPUS_FRAME },
    );
    expect(r.groups.map((g) => g.stitches.length)).toEqual([686, 699, 1900]);
    const [first, second] = r.groups as [StitchGroup, StitchGroup];
    // the first pass ends on the diagonal exactly
    expect(last(first).x).toBe(last(first).y);
    // so the second starts on the top edge (y = -19.5 mm), upstream's projection
    expect(second.stitches[0]!.x).toBeCloseTo(-19.452990616558893, 9);
    expect(second.stitches[0]!.y).toBeCloseTo(-19.500000058340618, 9);
  });

  it('starts near the previous stitch', () => {
    const r = fill(square, {}, { previousStitch: P(11, 11) });
    expect(dist(r.groups[0]!.stitches[0]!, P(10, 10))).toBeLessThan(0.5);
  });
});

describe('public API', () => {
  it('exports the fill element, its defaults and frames from @em/engine', () => {
    expect(engine.stitchFill).toBe(stitchFill);
    expect(engine.fillParamsFromAttributes).toBe(fillParamsFromAttributes);
    expect(engine.DEFAULT_FILL).toBe(DEFAULT_FILL);
    expect(engine.DEFAULT_FRAME).toBe(DEFAULT_FRAME);
    expect(engine.CORPUS_FRAME).toBe(CORPUS_FRAME);
  });
});
