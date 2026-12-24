// outlineToElements (algorithm 7, part 3: K§3.4 steps 9-12, K§3.8): pieces become engine
// elements, ordered, checked for coverage, and each part falls back safely to fill or a run.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fillParamsFor, satinParamsFor } from '../../src/design/fabric-map';
import { FABRICS } from '../../src/design/fabrics';
import { stitchElements, type EngineElement } from '../../src/elements/sequence';
import { InvalidPlanError } from '../../src/errors';
import { DEFAULT_FRAME } from '../../src/fill/types';
import { nonzeroUnion } from '../../src/geometry/nonzero';
import type { Pt } from '../../src/geometry/point';
import type { Thread } from '../../src/plan/types';
import { assemblePlan } from '../../src/stitchPlan/assemble';
import type { Geom } from '../../src/geometry/geos';
import {
  analyseOutline,
  loadOutlineLibs,
  OUTLINE_DEFAULTS,
  outlineToElements,
  planPieces,
  type OutlineResult,
  type OutlineToStitchOptions,
  type Piece,
} from '../../src/outline';
import {
  COVERAGE_BUFFER_MM,
  coverageBandMM,
  coverageIou,
  measureCoverage,
  strayCapMM2,
} from '../../src/outline/coverage';
import { fillBands, setOutlineEmitHooks, PLANNER_SATIN_SHORT_INSET } from '../../src/outline/emit';
import { useCountingGeom } from '../helpers/countingGeom';
import * as S from './shapes';

const ctx = useCountingGeom();
beforeAll(async () => {
  await loadOutlineLibs();
});
afterEach(() => setOutlineEmitHooks(undefined));

const WOVEN = FABRICS.woven;
const RED: Thread = { rgb: [200, 0, 0], name: 'red' };
const OPTS: OutlineToStitchOptions = { fabric: WOVEN, color: RED };

type Satin = Extract<EngineElement, { kind: 'satin' }>;

const run = (rings: Pt[][], opts: Partial<OutlineToStitchOptions> = {}): OutlineResult =>
  outlineToElements(rings, { ...OPTS, ...opts }, ctx.geom());

const SHAPES: [string, Pt[][]][] = [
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
  ['circle r5', S.CIRCLE_R5],
];

/** Coverage of the shape by the elements stitched in sequence (K§3.8 step 3's measure). */
function coverageOf(rings: Pt[][], elements: EngineElement[]): number {
  const g = ctx.geom();
  const groups = stitchElements(elements, g, DEFAULT_FRAME).flat();
  const lines = groups.map((q) => q.stitches.map((s) => ({ x: s.x, y: s.y })));
  return coverageIou(lines, nonzeroUnion(rings, g), coverageBandMM(WOVEN), g);
}

describe('outlineToElements on the synthetic shapes', () => {
  for (const [name, rings] of SHAPES) {
    it(`${name}: stitches and assembles, finite, coverage ≥ 0.90`, () => {
      const g = ctx.geom();
      const res = run(rings);
      expect(res.elements.length).toBeGreaterThan(0);
      const groups = stitchElements(res.elements, g, DEFAULT_FRAME).flat();
      const plan = assemblePlan(groups);
      for (const r of plan.records) {
        expect(Number.isFinite(r.x) && Number.isFinite(r.y)).toBe(true);
      }
      expect(plan.records.some((r) => r.cmd === 'stitch')).toBe(true);
      expect(coverageOf(rings, res.elements)).toBeGreaterThanOrEqual(0.9);
      expect(res.diagnostics).toEqual([]); // no fallback: coverage and the stray cap both pass
      expect(res.stats.parts).toBe(1);
      expect(res.stats.satin + res.stats.fill + res.stats.run).toBe(res.elements.length);
    });
  }
});

describe('the coverage check: band and stray cap (fix round 1)', () => {
  /** A run piece along y from x 2 to 18, added to the bar's pieces. */
  const withLineAt = (y: number): void =>
    setOutlineEmitHooks({
      pieces: (pieces) => [
        ...pieces,
        {
          kind: 'run',
          polyline: [
            { x: 2, y },
            { x: 18, y },
          ],
          part: 0,
        },
      ],
    });

  it('the band is pull + 0.05 + 0.2 + 0.1 mm (0.6 on woven)', () => {
    expect(coverageBandMM(WOVEN)).toBe(WOVEN.pull + 0.05 + 0.2 + 0.1);
    expect(coverageBandMM(WOVEN)).toBeCloseTo(0.6, 12);
    expect(coverageBandMM(FABRICS.towel)).toBeCloseTo(0.8, 12);
  });

  it('the stray cap is max(1 mm², 2% of the part)', () => {
    expect(strayCapMM2(OUTLINE_DEFAULTS, 40)).toBe(1);
    expect(strayCapMM2(OUTLINE_DEFAULTS, 84)).toBeCloseTo(1.68, 12);
  });

  it('a line stitched just beyond the band falls back, though its IoU passes', () => {
    // The bar's top edge is y = 2; the line's 0.2 mm cover starts 0.05 mm past the 0.6 mm band:
    // about 0.25 × 16 = 4 mm² of stray coverage, over the 1 mm² cap, at IoU ≈ 40 / 44 > 0.9.
    withLineAt(2 + coverageBandMM(WOVEN) + 0.05);
    const res = run(S.BAR);
    expect(res.elements.map((e) => e.kind)).toEqual(['fill']);
    expect(res.diagnostics).toMatchObject([
      { code: 'outline-fallback', part: 0, reason: 'low-coverage' },
    ]);
    expect((res.diagnostics[0] as { iou: number }).iou).toBeGreaterThanOrEqual(0.9);
  });

  it('a line stitched just inside the band does not', () => {
    withLineAt(2 + coverageBandMM(WOVEN) - COVERAGE_BUFFER_MM - 0.05);
    const res = run(S.BAR);
    expect(res.elements.map((e) => e.kind)).toEqual(['satin', 'stroke']);
    expect(res.diagnostics).toEqual([]);
  });

  it('a fill across the hole of the square with a hole falls back to the part fill', () => {
    // As the review's scratch test: the planned pieces replaced by one fill of the whole square.
    setOutlineEmitHooks({
      pieces: () => [{ kind: 'fill', rings: [S.rect(0, 0, 10, 10)], angleDeg: 0, part: 0 }],
    });
    const res = run(S.SQUARE_WITH_HOLE);
    expect(res.diagnostics).toMatchObject([
      { code: 'outline-fallback', part: 0, reason: 'low-coverage' },
    ]);
    // The IoU alone (0.91) would have let it through; the stray cap (7.8 mm² > 1.68) does not.
    expect((res.diagnostics[0] as { iou: number }).iou).toBeGreaterThan(0.9);
    expect(res.elements).toHaveLength(1);
    const el = res.elements[0]!;
    if (el.kind !== 'fill') throw new Error('not a fill');
    expect(el.rings).toHaveLength(2); // the part's own fill keeps the hole
  });

  it('measureCoverage reports the stray area beyond the band, holes included', () => {
    const g = ctx.geom();
    const polys = nonzeroUnion(S.SQUARE_WITH_HOLE, g);
    // a line through the middle of the hole: 2.8 mm of it lies beyond the 0.6 mm band
    const c = measureCoverage(
      [
        [
          { x: 3, y: 5 },
          { x: 7, y: 5 },
        ],
      ],
      polys,
      0.6,
      g,
    );
    expect(c.areaMM2).toBeCloseTo(84, 9);
    expect(c.strayMM2).toBeCloseTo(2.8 * 0.4, 3);
  });

  it("measureCoverage's coverage is the buffer of the lines' MultiLineString (#161)", () => {
    const g = ctx.geom();
    // zigzag rows 0.25 mm apart (their 0.2 mm buffers overlap), a second line across them and a
    // third apart, all well inside a big square, so iou × |P| is the coverage's area
    const rows: Pt[] = [];
    for (let k = 0; k < 40; k++) rows.push({ x: k % 2 ? 9 : 1, y: 1 + 0.25 * k });
    const lines: Pt[][] = [
      rows,
      [
        { x: 5, y: 0.5 },
        { x: 5.3, y: 11 },
      ],
      [
        { x: 12, y: 3 },
        { x: 14, y: 4 },
      ],
    ];
    const polys = nonzeroUnion([S.rect(-20, -20, 60, 60)], g);
    const c = measureCoverage(lines, polys, 0.6, g);
    const mls = g.multiLineString(lines);
    const want = g.buffer(mls, COVERAGE_BUFFER_MM, 4);
    try {
      expect(c.strayMM2).toBe(0);
      expect(c.iou * c.areaMM2).toBeCloseTo(g.area(want), 9);
    } finally {
      g.dispose(mls, want);
    }
  });

  it('no correct shape falls back on any fabric', () => {
    for (const fabric of [FABRICS.knit, FABRICS.fleece, FABRICS.towel]) {
      for (const [name, rings] of SHAPES) {
        const res = run(rings, { fabric });
        expect(res.diagnostics, name).toEqual([]);
      }
    }
  }, 60_000);
});

describe('elements', () => {
  it('bar: one satin with satinParamsFor(woven, normal, 2) and width 2', () => {
    const res = run(S.BAR);
    const satins = res.elements.filter((e): e is Satin => e.kind === 'satin');
    expect(satins).toHaveLength(1);
    expect(res.elements).toHaveLength(1);
    const el = satins[0]!;
    // #111: with the planner's sawtooth short-stitch inset
    const want = {
      ...satinParamsFor(WOVEN, 'normal', 2),
      shortStitchInset: PLANNER_SATIN_SHORT_INSET,
    };
    for (const key of Object.keys(want) as (keyof typeof want)[]) {
      expect(el.params[key], key).toEqual(want[key]);
    }
    expect(el.params).toEqual(want);
    expect(el.color).toEqual(RED);
    // rails then rungs, every subpath an open polyline of line segments
    expect(el.subpaths.length).toBeGreaterThanOrEqual(5);
    for (const sp of el.subpaths) {
      expect(sp.closed).toBe(false);
      expect(sp.segments.every((s) => s.kind === 'line')).toBe(true);
    }
    // width at the middle of the bar: the rails' y spread at x = 10
    const ys = el.subpaths.slice(0, 2).map((sp) => {
      const pts = [sp.start, ...sp.segments.map((s) => s.to)];
      return pts.reduce((a, b) => (Math.abs(b.x - 10) < Math.abs(a.x - 10) ? b : a)).y;
    });
    const d = 0.25;
    expect(Math.abs(Math.abs(ys[0]! - ys[1]!) - 2)).toBeLessThanOrEqual(d);
    // nearest ends: start and end command points sit at the two ends of the bar
    expect(el.startCommandPoint).toBeDefined();
    expect(el.endCommandPoint).toBeDefined();
    const xs = [el.startCommandPoint!.x, el.endCommandPoint!.x].sort((a, b) => a - b);
    expect(xs[0]!).toBeLessThan(1);
    expect(xs[1]!).toBeGreaterThan(19);
    expect(res.diagnostics).toEqual([]);
    expect(res.stats).toMatchObject({ parts: 1, satin: 1, fill: 0, run: 0, fallbacks: 0 });
    expect(res.stats.runLengthShare).toBe(0);
    expect(Math.abs(res.stats.thinMM - 2)).toBeLessThanOrEqual(d);
  });

  it('a run element has running params at 1.5 mm', () => {
    const res = run(S.SLIVER);
    const runs = res.elements.filter((e) => e.kind === 'stroke');
    expect(runs.length).toBeGreaterThan(0);
    for (const r of runs) {
      if (r.kind !== 'stroke') continue;
      expect(r.params.stitchLengthMM).toEqual([1.5]);
      expect(r.params.method).toBe('running');
      expect(r.polylines).toHaveLength(1);
    }
    expect(res.stats.runLengthShare).toBeGreaterThan(0);
  });

  it('a fill element takes fillParamsFor with the piece angle', () => {
    const res = run(S.SQUARE);
    expect(res.elements.map((e) => e.kind)).toEqual(['fill']);
    const el = res.elements[0]!;
    if (el.kind !== 'fill') throw new Error('not a fill');
    expect(el.params.rowSpacingMM).toBeCloseTo(0.25, 9);
    expect(el.params.fillUnderlay).toBe(true);
    expect(el.color).toEqual(RED);
  });

  it('a small part has no fill underlay, and a tiny fill lighter rows (#50)', () => {
    // [side mm, underlay, row spacing]: 36 mm² as the fabric says; 9 mm² (a part under legacy's
    // 20 mm²) no underlay; 2.25 mm² (a fill under 4 mm²) no underlay and rows 1.1 × 0.25 mm apart.
    const cases: [number, boolean, number][] = [
      [6, true, 0.25],
      [3, false, 0.25],
      [1.5, false, 0.275],
    ];
    for (const [side, underlay, rows] of cases) {
      const res = run([S.rect(0, 0, side, side)], { mode: 'fill' });
      const fills = res.elements.filter((e) => e.kind === 'fill');
      expect(fills).toHaveLength(1);
      const el = fills[0]!;
      expect(el.params.fillUnderlay, `${side} mm`).toBe(underlay);
      expect(el.params.rowSpacingMM, `${side} mm`).toBeCloseTo(rows, 9);
    }
  });
});

describe('failing safe', () => {
  it('coverageIouMin 1.01: every part becomes one fill (low-coverage)', () => {
    for (const rings of [S.BAR, S.T_SHAPE, S.Y_SHAPE, S.RING, S.S_CURVE]) {
      const res = run(rings, { params: { coverageIouMin: 1.01 } });
      expect(res.elements.map((e) => e.kind)).toEqual(['fill']);
      const fb = res.diagnostics.filter((x) => x.code === 'outline-fallback');
      expect(fb).toHaveLength(1);
      expect(fb[0]).toMatchObject({ code: 'outline-fallback', part: 0, reason: 'low-coverage' });
      const iou = (fb[0] as { iou?: number }).iou;
      expect(iou).toBeGreaterThan(0.9);
      expect(iou).toBeLessThanOrEqual(1);
      expect(res.stats.fallbacks).toBe(1);
    }
  });

  it('a satin stage that throws: that part alone becomes fill (threw)', () => {
    // bar and square as two parts; the stub throws for the bar's part only
    const rings = [...S.BAR, S.rect(0, 10, 10, 10)];
    setOutlineEmitHooks({
      pieces: (pieces) => {
        if (pieces.some((q) => q.kind === 'satin')) throw new Error('stubbed satin stage');
        return pieces;
      },
    });
    const res = run(rings);
    expect(res.stats.parts).toBe(2);
    expect(res.elements.map((e) => e.kind)).toEqual(['fill', 'fill']);
    expect(res.diagnostics).toEqual([{ code: 'outline-fallback', part: 0, reason: 'threw' }]);
    expect(coverageOf(rings, res.elements)).toBeGreaterThanOrEqual(0.9);
  });

  it('a coverage check that throws: that part alone becomes fill (threw, #58)', () => {
    const rings = [...S.BAR, S.rect(0, 10, 10, 10)];
    setOutlineEmitHooks({
      coverage: (part) => {
        if (part === 0) throw new Error('stubbed coverage');
      },
    });
    const res = run(rings);
    expect(res.stats.parts).toBe(2);
    expect(res.elements.map((e) => e.kind)).toEqual(['fill', 'fill']);
    expect(res.diagnostics).toEqual([{ code: 'outline-fallback', part: 0, reason: 'threw' }]);
  });

  it('a whole-part fill that throws too: that part is a run round its outline (#58)', () => {
    const rings = [...S.BAR, S.rect(0, 10, 10, 10)];
    setOutlineEmitHooks({
      pieces: (pieces, part) => {
        if (part === 0) throw new Error('stubbed satin stage');
        return pieces;
      },
      partFill: () => {
        throw new Error('stubbed fill');
      },
    });
    const res = run(rings);
    expect(res.elements.map((e) => e.kind).sort()).toEqual(['fill', 'stroke']);
    expect(res.diagnostics).toEqual([{ code: 'outline-fallback', part: 0, reason: 'threw' }]);
  });

  it('the budget still escapes a coverage check and a whole-part fill (#58)', () => {
    setOutlineEmitHooks({
      coverage: () => {
        throw new InvalidPlanError('fill too large: stubbed');
      },
    });
    expect(() => run(S.BAR)).toThrow(/^fill too large: stubbed/);
  });

  it('the work budget is not swallowed by the per-part fallback', () => {
    setOutlineEmitHooks({
      pieces: () => {
        throw new InvalidPlanError('outline too complex: stubbed');
      },
    });
    expect(() => run(S.BAR)).toThrow(/^outline too complex: stubbed/);
  });

  it('a stretch whose fill vanished is caught by the coverage check', () => {
    // A satin that fell back to an empty fill (Task 5 review Minor 5): the stretch is gone.
    let dropped = 0;
    setOutlineEmitHooks({
      pieces: (pieces) =>
        pieces.filter((q, i) => {
          const gone = q.kind === 'satin' && i === 0;
          if (gone) dropped++;
          return !gone;
        }),
    });
    const res = run(S.T_SHAPE);
    expect(dropped).toBe(1);
    expect(res.elements.map((e) => e.kind)).toEqual(['fill']);
    expect(res.diagnostics).toMatchObject([
      { code: 'outline-fallback', part: 0, reason: 'low-coverage' },
    ]);
    expect(coverageOf(S.T_SHAPE, res.elements)).toBeGreaterThanOrEqual(0.9);
  });

  it('a fill that stitches to nothing becomes a run round its outline', () => {
    // The satin replaced by a fill too small to hold a row (0.1 mm², under stitchFill's smallest
    // island): stitchFill returns nothing for it.
    const sliver: Piece = {
      kind: 'fill',
      rings: [
        [
          { x: 0, y: 1 },
          { x: 5, y: 1 },
          { x: 5, y: 1.02 },
          { x: 0, y: 1.02 },
          { x: 0, y: 1 },
        ],
      ],
      angleDeg: 0,
      part: 0,
    };
    setOutlineEmitHooks({
      pieces: (pieces) => pieces.map((q) => (q.kind === 'satin' ? sliver : q)),
    });
    const res = run(S.BAR, { params: { coverageIouMin: 0 } });
    expect(res.elements.map((e) => e.kind)).toEqual(['stroke']);
    expect(res.diagnostics).toEqual([
      { code: 'outline-fallback', part: 0, reason: 'too-small-to-fill' },
    ]);
    const el = res.elements[0]!;
    if (el.kind !== 'stroke') throw new Error('not a run');
    const pl = el.polylines[0]!;
    expect(pl[0]).toEqual(pl[pl.length - 1]); // round the outline
    expect(Math.max(...pl.map((q) => q.x))).toBeCloseTo(5, 6);
  });

  it('a fill that stitches to nothing, with coverage on, still covers the part or runs', () => {
    const empty: Piece = {
      kind: 'fill',
      rings: [
        [
          { x: 0, y: 1 },
          { x: 5, y: 1 },
          { x: 5, y: 1.02 },
          { x: 0, y: 1.02 },
          { x: 0, y: 1 },
        ],
      ],
      angleDeg: 0,
      part: 0,
    };
    setOutlineEmitHooks({
      pieces: (pieces) => pieces.map((q) => (q.kind === 'satin' ? empty : q)),
    });
    const res = run(S.BAR);
    const kinds = res.elements.map((e) => e.kind);
    // #58: the part fill covers the part (the old `stroke ||` half could never apply here)
    expect(kinds).toEqual(['fill']);
    expect(coverageOf(S.BAR, res.elements)).toBeGreaterThanOrEqual(0.9);
    // K§3.8 order: the coverage check (step 3) sees the stretch missing first.
    expect(res.diagnostics).toMatchObject([
      { code: 'outline-fallback', part: 0, reason: 'low-coverage' },
    ]);
    expect(coverageOf(S.BAR, res.elements)).toBeGreaterThanOrEqual(0.9);
  });

  it('a satin that stitchSatin rejects becomes a fill or a run', () => {
    // A satin whose rungs miss the rails (dangling): re-emitted as fill (2 mm > 2 × 0.25 mm rows).
    setOutlineEmitHooks({
      pieces: (pieces) =>
        pieces.map((q) =>
          q.kind === 'satin'
            ? {
                ...q,
                rungs: [
                  [
                    { x: 5, y: 5 },
                    { x: 5, y: 6 },
                  ],
                  [
                    { x: 10, y: 5 },
                    { x: 10, y: 6 },
                  ],
                  [
                    { x: 15, y: 5 },
                    { x: 15, y: 6 },
                  ],
                ],
              }
            : q,
        ),
    });
    const res = run(S.BAR);
    expect(res.elements.map((e) => e.kind)).toEqual(['fill']);
    expect(res.diagnostics).toEqual([
      { code: 'outline-fallback', part: 0, reason: 'satin-rejected' },
    ]);
    expect(coverageOf(S.BAR, res.elements)).toBeGreaterThanOrEqual(0.9);
  });

  it('Auto: a satin whose stitches run past satMax + 2 × pull becomes fill (R11, Task 9 I1)', () => {
    // Slanted rungs on the 2 mm bar: the stitches run about 9.6 mm, past 6.5 + 2 × 0.3 + 0.1.
    // What emit measures is what the satin stitcher makes, so the check holds for any cause (a
    // flared end, rails out of step round a bowl).
    const slanted = (x: number): [Pt, Pt] => [
      { x, y: -0.3 },
      { x: x + 12, y: 2.3 },
    ];
    const hook = (pieces: Piece[]): Piece[] =>
      pieces.map((q) =>
        q.kind === 'satin'
          ? {
              ...q,
              rails: [
                [
                  { x: 0, y: 0 },
                  { x: 20, y: 0 },
                ],
                [
                  { x: 0, y: 2 },
                  { x: 20, y: 2 },
                ],
              ],
              rungs: [slanted(0.5), slanted(3.5), slanted(6.5)],
            }
          : q,
      );
    setOutlineEmitHooks({ pieces: hook });
    const auto = run(S.BAR);
    expect(auto.elements.map((e) => e.kind)).toEqual(['fill']);
    expect(auto.diagnostics).toEqual([]);
    expect(coverageOf(S.BAR, auto.elements)).toBeGreaterThanOrEqual(0.9);
    // mode satin asks for satin whatever its width, so it stays, split at satMax (split satin)
    setOutlineEmitHooks({ pieces: hook });
    const satin = run(S.BAR, { mode: 'satin' });
    expect(satin.elements.map((e) => e.kind)).toEqual(['satin']);
    const el = satin.elements[0] as Satin;
    expect(el.params.maxStitchLengthMM).toBe(WOVEN.satMax);
    expect(el.params.zigzagUnderlayMaxStitchLengthMM).toBe(WOVEN.satMax);
    // #63: its short stitches alternate 15% and 30% insets, so a fanned inner corner spreads out
    expect(el.params.shortStitchInset).toEqual(PLANNER_SATIN_SHORT_INSET);
    const [p0, p1] = satinParamsFor(WOVEN).pullCompMM;
    let longest = 0;
    for (const g of stitchElements(satin.elements, ctx.geom(), DEFAULT_FRAME).flat())
      for (let i = 1; i < g.stitches.length; i++) {
        const [a, b] = [g.stitches[i - 1]!, g.stitches[i]!];
        longest = Math.max(longest, Math.hypot(b.x - a.x, b.y - a.y));
      }
    expect(longest).toBeGreaterThan(1);
    expect(longest).toBeLessThanOrEqual(WOVEN.satMax + p0 + p1 + 0.1);
  });

  it('Satin: a satin no longer than satMax + 2 × pull is not split', () => {
    const satin = run(S.BAR, { mode: 'satin' });
    expect(satin.elements.map((e) => e.kind)).toEqual(['satin']);
    expect((satin.elements[0] as Satin).params.maxStitchLengthMM).toBeNull();
    // #111: an unsplit planner satin has the sawtooth inset too
    expect((satin.elements[0] as Satin).params.shortStitchInset).toEqual(PLANNER_SATIN_SHORT_INSET);
  });

  it('a rejected wide satin whose area clips to nothing becomes a run along its centre line (#58)', () => {
    // Rails 2 mm apart (wider than two fill rows) but wholly outside the bar, so clipping their
    // area to the part leaves nothing to fill: emit's own fallback is the centre-line run.
    const line2 = (y: number): Pt[] => [
      { x: 0, y },
      { x: 20, y },
    ];
    const rung = (x: number): [Pt, Pt] => [
      { x, y: 30 },
      { x, y: 31 },
    ];
    setOutlineEmitHooks({
      pieces: () => [
        {
          kind: 'satin',
          rails: [line2(10), line2(12)],
          rungs: [rung(5), rung(10), rung(15)],
          widthMM: 2,
          through: false,
          part: 0,
        },
      ],
    });
    const res = run(S.BAR, { params: { coverageIouMin: 0, coverageStrayMaxMM2: 1e6 } });
    expect(res.elements.map((e) => e.kind)).toEqual(['stroke']);
    expect(res.diagnostics).toEqual([
      { code: 'outline-fallback', part: 0, reason: 'satin-rejected' },
    ]);
    const el = res.elements[0]!;
    if (el.kind !== 'stroke') throw new Error('not a run');
    for (const q of el.polylines[0]!) expect(q.y).toBeCloseTo(11, 6);
  });

  it('a rejected satin no wider than two fill rows becomes a run', () => {
    const rings = [S.rect(0, 0, 20, 0.45)];
    setOutlineEmitHooks({
      pieces: () => [
        {
          kind: 'satin',
          rails: [
            [
              { x: 0, y: 0 },
              { x: 20, y: 0 },
            ],
            [
              { x: 0, y: 0.45 },
              { x: 20, y: 0.45 },
            ],
          ],
          rungs: [
            [
              { x: 5, y: 3 },
              { x: 5, y: 4 },
            ],
            [
              { x: 10, y: 3 },
              { x: 10, y: 4 },
            ],
            [
              { x: 15, y: 3 },
              { x: 15, y: 4 },
            ],
          ],
          widthMM: 0.45,
          through: false,
          part: 0,
        },
      ],
    });
    const res = run(rings, { params: { coverageIouMin: 0 } });
    expect(res.elements.map((e) => e.kind)).toEqual(['stroke']);
    expect(res.diagnostics).toEqual([
      { code: 'outline-fallback', part: 0, reason: 'satin-rejected' },
    ]);
    const el = res.elements[0]!;
    if (el.kind !== 'stroke') throw new Error('not a run');
    for (const q of el.polylines[0]!) expect(q.y).toBeCloseTo(0.225, 6);
  });

  it('a dot below minPartAreaMM2 is dropped with a diagnostic and no element', () => {
    const res = run(S.DOT);
    expect(res.elements).toEqual([]);
    expect(res.diagnostics).toHaveLength(1);
    expect(res.diagnostics[0]).toMatchObject({ code: 'outline-dropped', reason: 'tiny-part' });
    const area = (res.diagnostics[0] as { areaMM2: number }).areaMM2;
    expect(area).toBeLessThan(OUTLINE_DEFAULTS.minPartAreaMM2);
    expect(res.stats.parts).toBe(0);
  });

  it('a hole below minPartAreaMM2 is dropped with a diagnostic', () => {
    const res = run([S.rect(0, 0, 10, 10), S.rect(4, 4, 0.2, 0.2).reverse()]);
    expect(res.diagnostics).toMatchObject([{ code: 'outline-dropped', reason: 'hole-too-small' }]);
    expect(res.elements.map((e) => e.kind)).toEqual(['fill']);
  });
});

describe('order, determinism, budget, modes', () => {
  it('Y: the fill element comes before every satin', () => {
    const res = run(S.Y_SHAPE);
    const kinds = res.elements.map((e) => e.kind);
    expect(kinds).toContain('fill');
    expect(kinds).toContain('satin');
    const firstSatin = kinds.indexOf('satin');
    const lastFill = kinds.lastIndexOf('fill');
    expect(lastFill).toBeLessThan(firstSatin);
  });

  it('T: the unpaired stem comes before the through crossbar', () => {
    const res = run(S.T_SHAPE);
    const satins = res.elements.filter((e): e is Satin => e.kind === 'satin');
    expect(satins).toHaveLength(2);
    // the stem runs along y (rails ~2 mm apart in x), the crossbar along x
    const spanX = (e: Satin): number => {
      const xs = e.subpaths[0]!.segments.map((s) => s.to.x);
      return Math.max(...xs) - Math.min(...xs);
    };
    expect(spanX(satins[0]!)).toBeLessThan(spanX(satins[1]!));
  });

  it('greedy nearest-start: a satin keeps its direction, command points at its own ends (I5)', () => {
    // Emit stitches each satin with these command points for its checks; stitchElements passes
    // the same ones and they override where the previous element ended, so the stitches the checks
    // saw are the ones that ship. Turning a satin round in the ordering would break that.
    const rings = [S.rect(0, 0, 20, 2), S.rect(0, 10, 20, 2)];
    const res = run(rings);
    const satins = res.elements.filter((e): e is Satin => e.kind === 'satin');
    expect(satins).toHaveLength(2);
    for (const e of satins) {
      const [r0, r1] = e.subpaths;
      const end = (sp: typeof r0): Pt => sp!.segments[sp!.segments.length - 1]!.to;
      expect(e.startCommandPoint).toEqual({
        x: (r0!.start.x + r1!.start.x) / 2,
        y: (r0!.start.y + r1!.start.y) / 2,
      });
      expect(e.endCommandPoint).toEqual({
        x: (end(r0).x + end(r1).x) / 2,
        y: (end(r0).y + end(r1).y) / 2,
      });
    }
    // and what ships does not depend on what came before
    const alone = stitchElements([satins[1]!], ctx.geom(), DEFAULT_FRAME)[0]!;
    const after = stitchElements(res.elements, ctx.geom(), DEFAULT_FRAME)[
      res.elements.indexOf(satins[1]!)
    ]!;
    expect(after).toEqual(alone);
  });

  it('two runs give byte-identical output', () => {
    for (const rings of [S.Y_SHAPE, S.X_SHAPE, S.RING, S.TAPER]) {
      expect(JSON.stringify(run(rings))).toBe(JSON.stringify(run(rings)));
    }
  });

  it('throws "outline too complex:" for the 60,000-vertex polygon', () => {
    expect(() => run(S.manyVertices(60_000))).toThrow(InvalidPlanError);
    expect(() => run(S.manyVertices(60_000))).toThrow(/^outline too complex:/);
  });

  it('throws for non-finite input rather than falling back', () => {
    expect(() =>
      run([
        [
          { x: 0, y: 0 },
          { x: NaN, y: 0 },
          { x: 1, y: 1 },
        ],
      ]),
    ).toThrow(InvalidPlanError);
  });

  it('mode fill: only fill elements, the 0.2 mm sliver included (its rows stitch; #58)', () => {
    for (const [, rings] of SHAPES) {
      const res = run(rings, { mode: 'fill' });
      expect(res.elements.length).toBeGreaterThan(0);
      expect(res.elements.every((e) => e.kind === 'fill')).toBe(true);
      expect(res.diagnostics.filter((x) => x.code === 'outline-fallback')).toEqual([]);
    }
  });

  it('density changes the params', () => {
    const res = run(S.BAR, { density: 'dense' });
    const el = res.elements[0] as Satin;
    expect(el.params).toEqual({
      ...satinParamsFor(WOVEN, 'dense', 2),
      shortStitchInset: PLANNER_SATIN_SHORT_INSET,
    });
  });
});

describe('a fill span whose area comes back empty (#55)', () => {
  /** The counting Geom with every intersection answered empty (an area fill that vanishes). */
  function emptyClips(): Geom {
    const g = ctx.geom();
    return new Proxy(g, {
      get(target, prop, receiver) {
        if (prop === 'intersection') return () => target.emptyCollection();
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
  }

  it('planPieces makes it a run along the stretch, marked emptyFill', () => {
    // The taper (3 mm to 0.3 mm over 20 mm) in Auto with satMax 1.5 mm: its wide end is a
    // planned fill span (fillOf), its narrow end satin.
    const g = emptyClips();
    const sk = analyseOutline(S.TAPER, g);
    const pieces = planPieces(sk, { satMaxMM: 1.5, mode: 'auto' }, g);
    expect(pieces.filter((q) => q.kind === 'fill')).toEqual([]);
    const runs = pieces.filter((q) => q.kind === 'run' && q.emptyFill === true);
    expect(runs.length).toBeGreaterThan(0);
    // along the wide stretch, not a dot
    const len = (pl: Pt[]): number =>
      pl.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - pl[i]!.x, p.y - pl[i]!.y), 0);
    const total = runs.reduce((s, q) => s + (q.kind === 'run' ? len(q.polyline) : 0), 0);
    expect(total).toBeGreaterThan(5);
  });

  it('emit keeps the run and reports an empty-fill fallback', () => {
    setOutlineEmitHooks({
      pieces: (pieces) =>
        pieces.map((q): Piece =>
          q.kind === 'satin'
            ? {
                kind: 'run',
                polyline: [
                  { x: 1, y: 1 },
                  { x: 19, y: 1 },
                ],
                part: q.part,
                emptyFill: true,
              }
            : q,
        ),
    });
    const res = run(S.BAR, { params: { coverageIouMin: 0 } });
    expect(res.elements.map((e) => e.kind)).toEqual(['stroke']);
    expect(res.diagnostics).toContainEqual({
      code: 'outline-fallback',
      part: 0,
      reason: 'empty-fill',
    });
    expect(res.stats.fallbacks).toBeGreaterThanOrEqual(1);
  });
});

describe('a fill over the fill budget is cut into bands along its rows (#54)', () => {
  /** Stitches of the fill's top layer (no underlay) on its row lines, by row index. */
  function rowStitches(el: Extract<EngineElement, { kind: 'fill' }>): Map<number, Pt[]> {
    const g = ctx.geom();
    const top = { ...el, params: { ...el.params, fillUnderlay: false } };
    const groups = stitchElements([top], g, DEFAULT_FRAME).flat();
    const a = (el.params.angleDeg * Math.PI) / 180;
    const o = el.gridOriginMM ?? { x: 0, y: 0 };
    const s = el.params.rowSpacingMM;
    const out = new Map<number, Pt[]>();
    for (const grp of groups) {
      for (const q of grp.stitches) {
        const t = (Math.sin(a) * (q.x - o.x) + Math.cos(a) * (q.y - o.y)) / s;
        const k = Math.round(t);
        if (Math.abs(t - k) > 1e-6) continue;
        const row = out.get(k) ?? [];
        row.push({ x: q.x, y: q.y });
        out.set(k, row);
      }
    }
    return out;
  }

  it.each([0, 37, 90, 151])('bands at %f° keep every row of the single fill', (deg) => {
    const g = ctx.geom();
    const ring = S.CIRCLE_R5[0]!.map((q) => ({ x: q.x * 4 + 3, y: q.y * 4 - 2 }));
    const el: Extract<EngineElement, { kind: 'fill' }> = {
      kind: 'fill',
      rings: [ring],
      params: fillParamsFor(WOVEN, 'normal', { angleDeg: deg }),
      color: RED,
      gridOriginMM: { x: 0.37, y: -1.2 },
    };
    const bands = fillBands(el, g);
    expect(bands.length).toBe(2);
    const whole = rowStitches(el);
    const banded = new Map<number, Pt[]>();
    for (const rings of bands) {
      for (const [k, pts] of rowStitches({ ...el, rings })) {
        // no row is stitched by both bands
        expect(banded.has(k), `row ${k} in both bands`).toBe(false);
        banded.set(k, pts);
      }
    }
    // the same rows, and on each the same needle holes (the stagger is on the shared grid); only
    // a row's end stitches move, by under 0.15 mm on the rows near the cut, as pull compensation
    // smooths each band's own outline round its corners there
    expect(whole.size).toBeGreaterThan(80);
    expect([...banded.keys()].sort((x, y) => x - y)).toEqual(
      [...whole.keys()].sort((x, y) => x - y),
    );
    let n = 0;
    let same = 0;
    for (const [k, pts] of banded) {
      const ref = whole.get(k)!;
      for (const q of pts) {
        const d = Math.min(...ref.map((r) => Math.hypot(r.x - q.x, r.y - q.y)));
        expect(d, `row ${k}`).toBeLessThan(0.15);
        if (d < 1e-6) same++;
        n++;
      }
    }
    expect(n).toBeGreaterThan(500);
    // (on this 40 mm disc a row is some 15 stitches, its two ends doubled, so ends are ~a quarter)
    expect(same / n).toBeGreaterThan(0.6);
  });
});
