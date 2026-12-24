import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assemblePlan,
  CORPUS_FRAME,
  firstStitchApprox,
  maxZigzagAngleChange,
  stitchFill,
  stitchSatin,
  stitchStroke,
  type Pt,
  type StitchGroup,
  type StitchPlan,
} from '../../src/index';
import {
  ANGLE_TOLERANCES,
  alignToRaw,
  artifactSVG,
  compareAngles,
  comparePlans,
  compareToInkstitch,
  type ComparisonResult,
  coverage,
  elementGroups,
  harnessGeometry,
  coverageIoU,
  inkTopLayer,
  loadInkPlan,
  hausdorff,
  metrics,
  ourPlan,
  ourTopLayer,
  TOLERANCES,
  underlaysOff,
  planDensityDifference,
} from './compare';
import {
  CORPUS_DIR,
  loadFixture as loadElements,
  parseFixture,
  type FixtureElement,
  type FixtureFill,
  type FixtureSatin,
  type FixtureStroke,
} from './loadFixture';

const CASES = [
  'line',
  's-curve',
  'circle',
  'corners',
  'gap-short',
  'gap-long',
  'two-colors',
  'bean',
  'repeats',
  'stitch-length',
  'locks',
  'manual',
  'transforms',
  'commands',
];
/** Satin cases: every element through stitchSatin (or stitchStroke), chained in document order. */
const SATIN_CASES = [
  'satin-ladder',
  'satin-ring',
  'satin-s-curve',
  'satin-wide-split',
  'satin-short',
  'satin-norung',
  'satin-methods',
  'satin-glyph-medium',
  'satin-glyph-tt',
  'satin-glyph-initials',
];
/** Fill cases (Stage 4): every element through stitchFill / stitchStroke, chained in document order. */
const FILL_CASES = [
  'fill-heart',
  'fill-concave',
  'fill-holes',
  'fill-multi-island',
  'fill-underlay',
  'fill-pullcomp',
  'fill-chain',
  'fill-tiny',
  'fill-options',
  'fill-same-colour',
];
/**
 * Top-layer-only variants of the smooth-curve satins: one path, every underlay off, no locks.
 * They are the Ink/Stitch side of the angle-continuity check and run through the satin
 * comparison like any other case.
 */
const TOP_LAYER_CASES = [
  'satin-ring-top',
  'satin-s-curve-top',
  'satin-glyph-medium-top',
  'satin-glyph-tt-top',
  'satin-glyph-initials-top',
];
/** Smooth-curve satins: case, satin element index (document order) and its top-layer variant. */
const SMOOTH_CURVES: { case: string; element: number; variant: string }[] = [
  { case: 'satin-ring', element: 0, variant: 'satin-ring-top' },
  { case: 'satin-s-curve', element: 0, variant: 'satin-s-curve-top' },
  { case: 'satin-glyph-medium', element: 3, variant: 'satin-glyph-medium-top' }, // O
  { case: 'satin-glyph-tt', element: 3, variant: 'satin-glyph-tt-top' }, // S
  { case: 'satin-glyph-initials', element: 2, variant: 'satin-glyph-initials-top' }, // S
];
const STROKES: Record<string, number> = {
  line: 1,
  's-curve': 1,
  circle: 1,
  corners: 1,
  'gap-short': 1,
  'gap-long': 1,
  'two-colors': 2,
  bean: 2,
  repeats: 1,
  'stitch-length': 2,
  locks: 3,
  manual: 1,
  transforms: 1,
  commands: 4,
};

/** The Stage 2 cases hold strokes only; narrow on kind (satin cases live in satinFixtures.test.ts). */
function loadStrokes(c: string): { strokes: FixtureStroke[] } {
  const strokes = loadElements(c).elements.filter((e): e is FixtureStroke => e.kind === 'stroke');
  return { strokes };
}

const rgb = (t: { rgb: readonly number[] }): string => `rgb(${t.rgb.join(',')})`;

function at<T>(a: readonly T[], i: number): T {
  const v = a[i];
  if (v === undefined) throw new Error(`no element ${i}`);
  return v;
}

describe('corpus directory', () => {
  it('has exactly the expected cases, each with input.svg and inkstitch.json', () => {
    // text-* (the lettering cases and text-fonts) are asserted by the lettering tests.
    const dirs = readdirSync(CORPUS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('text-'))
      .map((d) => d.name)
      .sort();
    expect(dirs).toEqual([...CASES, ...SATIN_CASES, ...TOP_LAYER_CASES, ...FILL_CASES].sort());
    for (const c of [...CASES, ...SATIN_CASES, ...TOP_LAYER_CASES, ...FILL_CASES]) {
      expect(existsSync(join(CORPUS_DIR, c, 'input.svg')), `${c}/input.svg`).toBe(true);
      expect(existsSync(join(CORPUS_DIR, c, 'inkstitch.json')), `${c}/inkstitch.json`).toBe(true);
    }
  });
});

describe('loadFixture', () => {
  it.each(CASES)('%s: finite polylines and the expected stroke count', (c) => {
    const { strokes } = loadStrokes(c);
    expect(strokes).toHaveLength(STROKES[c] ?? -1);
    for (const s of strokes) {
      expect(s.polylines.length).toBeGreaterThan(0);
      for (const pl of s.polylines) {
        expect(pl.length).toBeGreaterThanOrEqual(2);
        for (const p of pl) {
          expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
          // hoop-centre coordinates of a 100 mm design
          expect(Math.abs(p.x)).toBeLessThanOrEqual(50);
          expect(Math.abs(p.y)).toBeLessThanOrEqual(50);
        }
      }
    }
  });

  it('line: translated to hoop centre, default params, stroke colour as thread', () => {
    const s = at(loadStrokes('line').strokes, 0);
    expect(s.polylines).toEqual([
      [
        { x: -40, y: 0 },
        { x: 40, y: 0 },
      ],
    ]);
    expect(s.params.method).toBe('running');
    expect(s.params.stitchLengthMM).toEqual([2.5]);
    expect(s.params.lockStart).toEqual({ type: 'half_stitch', scalePercent: 100, scaleMM: 0.7 });
    expect(s.params.lockEnd).toEqual(s.params.lockStart);
    expect(s.color.rgb).toEqual([0, 0, 0]);
  });

  it('gap cases keep both subpaths in one stroke', () => {
    expect(at(loadStrokes('gap-short').strokes, 0).polylines).toHaveLength(2);
    expect(at(loadStrokes('gap-long').strokes, 0).polylines).toHaveLength(2);
  });

  it('two-colors: red then blue', () => {
    const { strokes } = loadStrokes('two-colors');
    expect(strokes.map((s) => s.color.rgb)).toEqual([
      [255, 0, 0],
      [0, 0, 255],
    ]);
  });

  it('bean: bean repeats map to lists', () => {
    const { strokes } = loadStrokes('bean');
    expect(at(strokes, 0).params.beanRepeats).toEqual([1]);
    expect(at(strokes, 1).params.beanRepeats).toEqual([0, 1, 2]);
  });

  it('repeats', () => {
    expect(at(loadStrokes('repeats').strokes, 0).params.repeats).toBe(3);
  });

  it('stitch-length: length list and tolerance', () => {
    const { strokes } = loadStrokes('stitch-length');
    expect(at(strokes, 0).params.stitchLengthMM).toEqual([1.5]);
    expect(at(strokes, 0).params.toleranceMM).toBe(0.1);
    expect(at(strokes, 1).params.stitchLengthMM).toEqual([2, 3]);
    expect(at(strokes, 1).params.toleranceMM).toBe(0.2);
  });

  it('locks: types, scales and ties', () => {
    const { strokes } = loadStrokes('locks');
    expect(at(strokes, 0).params.lockStart).toEqual({
      type: 'arrow',
      scalePercent: 150,
      scaleMM: 0.7,
    });
    expect(at(strokes, 0).params.lockEnd).toEqual({
      type: 'zigzag',
      scalePercent: 150,
      scaleMM: 0.7,
    });
    expect(at(strokes, 1).params.lockStart).toEqual({
      type: 'back_forth',
      scalePercent: 100,
      scaleMM: 1,
    });
    expect(at(strokes, 1).params.lockEnd).toEqual({
      type: 'back_forth',
      scalePercent: 100,
      scaleMM: 1,
    });
    expect(at(strokes, 2).params.lockStart).toBeNull();
    expect(at(strokes, 2).params.lockEnd).toBeNull();
    expect(at(strokes, 2).params.forceLock).toBe(false);
  });

  it('manual: manual method, vertices kept as written', () => {
    const s = at(loadStrokes('manual').strokes, 0);
    expect(s.params.method).toBe('manual');
    expect(s.polylines).toEqual([
      [
        { x: -40, y: 0 },
        { x: -25, y: -20 },
        { x: -10, y: 20 },
        { x: 10, y: -20 },
        { x: 40, y: 0 },
      ],
    ]);
  });

  it('corners: turn angles are 30, 60, 90 and 120 degrees', () => {
    const pl = at(at(loadStrokes('corners').strokes, 0).polylines, 0);
    expect(pl).toHaveLength(6);
    const headings: number[] = [];
    for (let i = 1; i < pl.length; i++) {
      const a = at(pl, i - 1);
      const b = at(pl, i);
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeGreaterThanOrEqual(10);
      headings.push((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI);
    }
    const turns = headings.slice(1).map((h, i) => {
      const d = h - at(headings, i);
      return Math.abs(((d + 540) % 360) - 180);
    });
    [30, 60, 90, 120].forEach((want, i) => expect(Math.abs(at(turns, i) - want)).toBeLessThan(1));
  });

  it('transforms: path transform composed with the group transform, all points', () => {
    const s = at(loadStrokes('transforms').strokes, 0);
    const pl = at(s.polylines, 0);
    expect(pl).toHaveLength(3);
    const c = Math.cos(Math.PI / 6);
    const sn = Math.sin(Math.PI / 6);
    const want = [
      [20, 20],
      [60, 20],
      [60, 50],
    ].map(([x = 0, y = 0]) => {
      const px = 1.2 * x; // path transform scale(1.2)
      const py = 1.2 * y;
      // group transform: rotate(30) then translate(10,5); then to hoop centre
      return { x: 10 + px * c - py * sn - 50, y: 5 + px * sn + py * c - 50 };
    });
    want.forEach((w, i) => {
      expect(at(pl, i).x).toBeCloseTo(w.x, 9);
      expect(at(pl, i).y).toBeCloseTo(w.y, 9);
    });
  });

  it('reads fill and stroke from presentation attributes, style winning (#34)', () => {
    const svg = (attrs: string): string =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100"><path d="M 10,10 L 20,10 L 20,20 Z" ${attrs} /></svg>`;
    const kinds = (attrs: string) =>
      parseFixture(svg(attrs), 'attrs').elements.map((e) => [e.kind, e.color.name]);
    expect(kinds('fill="#f00"')).toEqual([['fill', '#ff0000']]);
    expect(kinds('fill="#f00" stroke="#00f"')).toEqual([
      ['fill', '#ff0000'],
      ['stroke', '#0000ff'],
    ]);
    expect(kinds('fill="#f00" style="fill:#0f0"')).toEqual([['fill', '#00ff00']]);
    expect(kinds('fill="#f00" style="fill:none"')).toEqual([]);
    // no fill property at all is SVG's default black fill
    expect(kinds('stroke="none"')).toEqual([['fill', '#000000']]);
  });

  it('commands: trim_after and stop_after land on every element of their path (#16)', () => {
    const flags = (c: string | FixtureElement[]) =>
      (typeof c === 'string' ? loadElements(c).elements : c).map((e) => [
        e.trimAfter ?? false,
        e.stopAfter ?? false,
      ]);
    expect(flags('commands')).toEqual([
      [true, false],
      [false, true],
      [false, false],
      [true, false],
    ]);
    // a fill and its stroke are two elements of one node; each reads the node's flags
    const xml = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkstitch="http://inkstitch.org/namespace" width="100mm" height="100mm" viewBox="0 0 100 100"><path d="M 10,10 L 20,10 L 20,20 Z" style="fill:#f00;stroke:#00f" inkstitch:trim_after="true" inkstitch:stop_after="no" /></svg>`;
    expect(flags(parseFixture(xml, 'pair').elements)).toEqual([
      [true, false],
      [true, false],
    ]);
  });

  it('a 3-digit hex colour reads as its 6-digit form (#16)', () => {
    const xml = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100"><path d="M 10,10 L 20,10" style="fill:none;stroke:#f80" /></svg>`;
    const [e] = parseFixture(xml, 'inline').elements;
    expect(e?.color).toEqual({ rgb: [255, 136, 0], name: '#ff8800' });
  });

  it('a closed manual subpath keeps its closing vertex (#16)', () => {
    const svg = (d: string): string =>
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkstitch="http://inkstitch.org/namespace" width="100mm" height="100mm" viewBox="0 0 100 100"><path d="${d}" style="fill:none;stroke:#000000" inkstitch:stroke_method="manual_stitch" /></svg>`;
    const open = parseFixture(svg('M 10,10 L 20,10 L 20,20'), 'open').elements[0] as FixtureStroke;
    expect(open.polylines[0]).toHaveLength(3);
    const closed = parseFixture(svg('M 10,10 L 20,10 L 20,20 Z'), 'closed')
      .elements[0] as FixtureStroke;
    expect(closed.polylines[0]).toEqual([
      { x: -40, y: -40 },
      { x: -30, y: -40 },
      { x: -30, y: -30 },
      { x: -40, y: -40 },
    ]);
    // already back at the start: no extra vertex
    const back = parseFixture(svg('M 10,10 L 20,10 L 10,10 Z'), 'back')
      .elements[0] as FixtureStroke;
    expect(back.polylines[0]).toHaveLength(3);
  });

  it('throws for an unknown case', () => {
    expect(() => loadStrokes('no-such-case')).toThrow();
  });
});

describe('compare harness', () => {
  const ink = loadInkPlan('line');

  it('a plan compared with itself passes with Hausdorff 0', () => {
    const r = comparePlans('self', ink, ink, 2.5);
    expect(r.failures).toEqual([]);
    expect(r.pass).toBe(true);
    expect(r.hausdorffMM).toBeLessThan(1e-9); // 0 up to float noise from sampling
  });

  it('a copy with every other stitch dropped fails the stitch-count check', () => {
    let n = 0;
    const thinned: StitchPlan = {
      ...ink,
      records: ink.records.filter((rec) => rec.cmd !== 'stitch' || n++ % 2 === 0),
    };
    const r = comparePlans('thinned', thinned, ink, 2.5);
    expect(r.pass).toBe(false);
    expect(r.failures.some((f) => f.startsWith('stitches'))).toBe(true);
  });

  it('negative control: one stitch moved 1 mm sideways fails the Hausdorff check (#16)', () => {
    const i = ink.records.findIndex((rec, k) => rec.cmd === 'stitch' && k > 10);
    const moved: StitchPlan = {
      ...ink,
      records: ink.records.map((rec, k) => (k === i ? { ...rec, y: rec.y + 10 } : rec)),
    };
    const r = comparePlans('moved', moved, ink, 2.5);
    // the spike widens the bounds by 1 mm, so re-centring moves the line 0.5 mm off Ink/Stitch's
    expect(r.hausdorffMM).toBeCloseTo(0.5, 6);
    expect(r.failures.some((f) => f.startsWith('hausdorffMM'))).toBe(true);
  });

  it('negative control: a different thread colour or a lost colour change fails colors (#16)', () => {
    const two = loadInkPlan('two-colors');
    const recoloured: StitchPlan = {
      ...two,
      threads: two.threads.map((t, k) => (k === 1 ? { ...t, rgb: [0, 255, 0] } : t)),
    };
    const r1 = comparePlans('recoloured', recoloured, two, 2.5);
    expect(r1.failures).toEqual([`color 2 rgb(0,255,0) != Ink/Stitch ${rgb(two.threads[1]!)}`]);
    const merged: StitchPlan = {
      ...two,
      records: two.records.filter((rec) => rec.cmd !== 'color'),
    };
    const r2 = comparePlans('merged', merged, two, 2.5);
    expect(r2.failures.some((f) => f.startsWith('colors 1 != Ink/Stitch 2'))).toBe(true);
  });

  it('negative control: stitch spacing on a straight run fails the stitch-point Hausdorff (#16)', () => {
    // every other stitch dropped: the polylines are the same line, the stitch points are not
    let n = 0;
    const thinned: StitchPlan = {
      ...ink,
      records: ink.records.filter((rec) => rec.cmd !== 'stitch' || n++ % 2 === 0),
    };
    const r = comparePlans('thinned', thinned, ink, 2.5);
    expect(r.hausdorffMM).toBeLessThan(TOLERANCES.hausdorffMM);
    expect(r.stitchHausdorffMM).toBeGreaterThan(TOLERANCES.stitchHausdorffMM);
    expect(r.failures.some((f) => f.startsWith('stitchHausdorffMM'))).toBe(true);
  });

  it('the grid-indexed Hausdorff equals a brute-force one', () => {
    // brute force: every 0.1 mm sample of one plan's runs against every segment of the other's
    const runsOf = (pl: StitchPlan): Pt[][] => {
      const out: Pt[][] = [[]];
      for (const r of pl.records) {
        if (r.cmd === 'stitch') out[out.length - 1]!.push({ x: r.x / 10, y: r.y / 10 });
        else if (r.cmd === 'jump' || r.cmd === 'trim') out.push([]);
      }
      return out.filter((x) => x.length > 0);
    };
    const segDist = (p: Pt, a: Pt, b: Pt): number => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l2 = dx * dx + dy * dy;
      const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
      return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
    };
    const directedBrute = (from: Pt[][], to: Pt[][]): number => {
      let worst = 0;
      for (const run of from) {
        const samples: Pt[] = [run[0]!];
        for (let i = 1; i < run.length; i++) {
          const a = run[i - 1]!;
          const b = run[i]!;
          const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.1);
          for (let k = 1; k <= n; k++) {
            samples.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
          }
        }
        for (const p of samples) {
          let best = Infinity;
          for (const t of to) {
            if (t.length === 1) best = Math.min(best, segDist(p, t[0]!, t[0]!));
            for (let i = 1; i < t.length; i++) best = Math.min(best, segDist(p, t[i - 1]!, t[i]!));
          }
          worst = Math.max(worst, best);
        }
      }
      return worst;
    };
    const a = loadInkPlan('satin-short');
    // a distorted copy: shifted and sheared, so the distance is well above zero
    const b: StitchPlan = {
      ...a,
      records: a.records.map((r) => ({ ...r, x: r.x + 3 + 0.05 * r.y, y: r.y - 2 })),
    };
    const want = Math.max(directedBrute(runsOf(a), runsOf(b)), directedBrute(runsOf(b), runsOf(a)));
    expect(want).toBeGreaterThan(0.3);
    expect(hausdorff(a, b)).toBeCloseTo(want, 12); // the brute force scales by /10, not *0.1
    const wide = loadInkPlan('satin-wide-split');
    expect(hausdorff(wide, wide)).toBeLessThan(1e-9); // 0 up to float noise from sampling
    // the nearest segment several grid cells away (#21): a short line against one 5.3 mm off it,
    // so a search that stopped at a fixed neighbourhood radius would give a wrong (smaller) answer
    const line = (y: number): StitchPlan => ({
      threads: a.threads.slice(0, 1),
      records: [
        { x: 0, y, cmd: 'stitch' },
        { x: 20, y, cmd: 'stitch' },
      ],
    });
    const far = line(0);
    const near = line(53);
    const wantFar = Math.max(
      directedBrute(runsOf(far), runsOf(near)),
      directedBrute(runsOf(near), runsOf(far)),
    );
    expect(wantFar).toBeCloseTo(5.3, 12);
    expect(hausdorff(far, near)).toBeCloseTo(wantFar, 12);
  });

  it('density (#35): 0 against itself, and a fill with every other stitch dropped fails it', () => {
    const heart = loadInkPlan('fill-heart');
    expect(planDensityDifference(heart, heart)).toBe(0);
    let n = 0;
    const thinned: StitchPlan = {
      ...heart,
      records: heart.records.filter((rec) => rec.cmd !== 'stitch' || n++ % 2 === 0),
    };
    // half the holes gone everywhere: a third of all the holes differ
    expect(planDensityDifference(thinned, heart)).toBeCloseTo(1 / 3, 2);
    // coverage can't see it (the same cells are crossed), density does; it gates fill cases
    const r = comparePlans('thinned-fill', thinned, heart, 4, TOLERANCES, true);
    expect(r.coverageIoU).toBeGreaterThan(TOLERANCES.coverageIoU);
    expect(r.failures.some((f) => f.startsWith('density difference'))).toBe(true);
    expect(comparePlans('thinned-fill', thinned, heart, 4).failures).not.toContainEqual(
      expect.stringMatching(/^density/),
    );
  });

  it('coverage: a plan against itself gives IoU 1, against an empty plan 0', () => {
    const heart = loadInkPlan('fill-heart');
    const empty: StitchPlan = { records: [], threads: heart.threads };
    expect(coverage(heart).size).toBeGreaterThan(100);
    expect(coverageIoU(heart, heart)).toBe(1);
    expect(coverageIoU(heart, empty)).toBe(0);
    expect(coverageIoU(empty, heart)).toBe(0);
  });

  it('coverage: cells crossed by stitch segments, not by jumps', () => {
    const plan: StitchPlan = {
      threads: [{ rgb: [0, 0, 0], name: 'a' }],
      records: [
        // 0.1 mm units: a stitch from (0.5, 0.5) mm to (2.5, 0.5) mm crosses cells x 0..2, y 0
        { x: 5, y: 5, cmd: 'stitch' },
        { x: 25, y: 5, cmd: 'stitch' },
        // a jump far away: its cells are not covered, the stitches after it are
        { x: 105, y: 105, cmd: 'jump' },
        { x: 105, y: 105, cmd: 'stitch' },
        // a diagonal from (10.5, 10.5) to (11.5, 12.5) mm
        { x: 115, y: 125, cmd: 'stitch' },
      ],
    };
    expect([...coverage(plan)].sort()).toEqual(
      ['0,0', '1,0', '2,0', '10,10', '10,11', '11,11', '11,12'].sort(),
    );
    // a coarser grid
    expect([...coverage(plan, 5)].sort()).toEqual(['0,0', '2,2'].sort());
  });

  it('elementGroups chains fills with satins, fills and strokes as upstream next_stitch does', async () => {
    const geom = await harnessGeometry();
    const sq = (x: number, color: string): string =>
      `<path d="M ${x},10 L ${x + 10},10 L ${x + 10},20 L ${x},20 Z" style="fill:${color};stroke:none" />`;
    const satin =
      '<path d="M 10,40 L 50,40 M 10,44 L 50,44 M 20,40 L 20,44" style="fill:none;stroke:#ff0000" inkstitch:satin_column="true" />';
    const stroke = '<path d="M 70,70 L 90,70" style="fill:none;stroke:#000000" />';
    const xml = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkstitch="http://inkstitch.org/namespace" width="100mm" height="100mm" viewBox="0 0 100 100">${sq(10, '#00ff00')}${satin}${sq(60, '#0000ff')}${sq(30, '#00ffff')}${stroke}</svg>`;
    const els: FixtureElement[] = parseFixture(xml, 'inline').elements;
    expect(els.map((e) => e.kind)).toEqual(['fill', 'satin', 'fill', 'fill', 'stroke']);
    const [f0, sat, f2, f3, st] = els as [
      FixtureFill,
      FixtureSatin,
      FixtureFill,
      FixtureFill,
      FixtureStroke,
    ];
    const got = elementGroups(els, geom);
    const tail = (gs: StitchGroup[]): Pt => {
      const q = gs.at(-1)!.stitches.at(-1)!;
      return { x: q.x, y: q.y };
    };
    // fill then satin: the satin's firstStitchApprox as the point (deviation row on it)
    const want0 = stitchFill(f0.rings, f0.params, f0.color, geom, {
      frame: CORPUS_FRAME,
      next: { kind: 'point', point: firstStitchApprox(sat.subpaths, sat.params)! },
    }).groups;
    expect(got[0]).toEqual(want0);
    // satin then fill: the fill's first ring's first point as nextStitchApprox (F§6)
    const want1 = stitchSatin(sat.subpaths, sat.params, sat.color, {
      previousStitch: tail(want0),
      nextStitchApprox: f2.rings[0]![0]!,
    }).groups;
    expect(got[1]).toEqual(want1);
    // fill then fill: the next fill's rings (next_stitch on its shape, EL:784)
    const want2 = stitchFill(f2.rings, f2.params, f2.color, geom, {
      frame: CORPUS_FRAME,
      previousStitch: tail(want1),
      next: { kind: 'fill', rings: f3.rings },
    }).groups;
    expect(got[2]).toEqual(want2);
    // fill then stroke: the stroke's first stitch
    const strokeGroups = stitchStroke(st.polylines, st.params, st.color);
    const want3 = stitchFill(f3.rings, f3.params, f3.color, geom, {
      frame: CORPUS_FRAME,
      previousStitch: tail(want2),
      next: { kind: 'point', point: strokeGroups[0]!.stitches[0]! },
    }).groups;
    expect(got[3]).toEqual(want3);
    expect(got[4]).toEqual(strokeGroups);
    // the contexts matter: without them the fills come out differently
    expect(
      stitchFill(f3.rings, f3.params, f3.color, geom, { frame: CORPUS_FRAME }).groups,
    ).not.toEqual(want3);
  });

  it('metrics: breaks count same-colour gaps, not the leading jump; max stitch skips jumps', () => {
    const plan: StitchPlan = {
      threads: [
        { rgb: [0, 0, 0], name: 'a' },
        { rgb: [255, 0, 0], name: 'b' },
      ],
      records: [
        { x: 0, y: 0, cmd: 'jump' },
        { x: 0, y: 0, cmd: 'stitch' },
        { x: 20, y: 0, cmd: 'stitch' },
        { x: 20, y: 0, cmd: 'trim' },
        { x: 500, y: 0, cmd: 'jump' },
        { x: 500, y: 0, cmd: 'stitch' },
        { x: 500, y: 10, cmd: 'stitch' },
        { x: 500, y: 10, cmd: 'color' },
        { x: 600, y: 10, cmd: 'jump' },
        { x: 600, y: 10, cmd: 'stitch' },
        { x: 600, y: 40, cmd: 'stitch' },
      ],
    };
    const m = metrics(plan);
    expect(m.stitches).toBe(6);
    expect(m.breaks).toBe(1);
    expect(m.colors).toBe(2);
    expect(m.maxStitchMM).toBeCloseTo(3, 9);
    expect(m.boundsMM).toEqual([-30, -2, 30, 2]);
  });
});

// Per-case expectations for documented deliberate deviations (AGENTS.md) go here, keyed by case,
// each with a comment naming the deviation. None are needed today.
describe('Ink/Stitch running-stitch corpus', () => {
  const artifacts = join(CORPUS_DIR, '..', '..', 'test-artifacts');
  mkdirSync(artifacts, { recursive: true });

  it.each(CASES)('%s matches Ink/Stitch within tolerance', async (c) => {
    const { result, plan } = await compareToInkstitch(c);
    writeFileSync(join(artifacts, `${c}.svg`), artifactSVG(result, plan, loadInkPlan(c)));
    expect(result.failures, JSON.stringify({ ours: result.ours, ink: result.ink })).toEqual([]);
    expect(result.pass).toBe(true);
    // the gate is one-sided (breaks <= Ink/Stitch, spec 8.2); every case today is equal (#16)
    expect(result.ours.breaks).toBe(result.ink.breaks);
  });

  it('commands: trim_after and stop_after give the trims, stop and colour change Ink/Stitch writes, in order (#16)', async () => {
    const { plan } = await ourPlan('commands');
    // `end` is the file's, which the encoder adds
    const cmds = (p: StitchPlan): string[] =>
      p.records.map((r) => r.cmd).filter((c) => c !== 'stitch' && c !== 'end');
    const want = ['jump', 'trim', 'jump', 'stop', 'jump', 'color', 'jump', 'trim'];
    expect(cmds(loadInkPlan('commands'))).toEqual(want);
    expect(cmds(plan)).toEqual(want);
  });
});

// Per-case expectations for documented deliberate deviations (AGENTS.md "Deliberate deviations")
// go here, keyed by case, each with a comment naming the deviation row.
const SATIN_EXPECTED_FAILURES: Record<string, string[]> = {
  // Deviation row on `firstStitchApprox`: the nearest-point travel between the two letters runs
  // along a slightly different line inside the column (hausdorffMM 0.14 mm), and the stitch
  // points on it land up to 2.05 mm from Ink/Stitch's (#16's stitch-point Hausdorff).
  'satin-glyph-tt': ['stitchHausdorffMM 2.05 > 1.4'],
};

describe('Ink/Stitch satin corpus', () => {
  const artifacts = join(CORPUS_DIR, '..', '..', 'test-artifacts');
  mkdirSync(artifacts, { recursive: true });

  it.each([...SATIN_CASES, ...TOP_LAYER_CASES])(
    '%s matches Ink/Stitch within tolerance',
    async (c) => {
      const { result, plan } = await compareToInkstitch(c);
      writeFileSync(join(artifacts, `${c}.svg`), artifactSVG(result, plan, loadInkPlan(c)));
      expect(result.failures, JSON.stringify({ ours: result.ours, ink: result.ink })).toEqual(
        SATIN_EXPECTED_FAILURES[c] ?? [],
      );
      // one-sided gate, but every satin case is equal today (#16)
      expect(result.ours.breaks).toBe(result.ink.breaks);
    },
    30_000,
  );
});

// Per-case expectations for documented deliberate deviations (AGENTS.md "Deliberate deviations")
// go here, keyed by case, each with a comment naming the deviation row.
const FILL_EXPECTED_FAILURES: Record<string, string[]> = {};

/** Fill elements per fill case (the roadmap bound: breaks <= Ink/Stitch + 1 per fill object). */
const FILL_OBJECTS: Record<string, number> = {
  'fill-heart': 1,
  'fill-concave': 1,
  'fill-holes': 1,
  'fill-multi-island': 1,
  'fill-underlay': 1,
  'fill-pullcomp': 1,
  'fill-chain': 2,
  'fill-tiny': 2,
  'fill-options': 3,
  'fill-same-colour': 2,
};

// GEOS and a few thousand stitches per case: generous timeouts, CI runners are ~3x slower.
describe('Ink/Stitch fill corpus', { timeout: 120_000 }, () => {
  const artifacts = join(CORPUS_DIR, '..', '..', 'test-artifacts');
  mkdirSync(artifacts, { recursive: true });
  // each case is stitched once, whichever test asks first
  const memo = new Map<string, Promise<{ result: ComparisonResult; plan: StitchPlan }>>();
  const run = (c: string): Promise<{ result: ComparisonResult; plan: StitchPlan }> => {
    let r = memo.get(c);
    if (!r) {
      r = compareToInkstitch(c);
      memo.set(c, r);
    }
    return r;
  };

  it.each(FILL_CASES)('%s matches Ink/Stitch within tolerance, coverage included', async (c) => {
    const { result, plan } = await run(c);
    writeFileSync(join(artifacts, `${c}.svg`), artifactSVG(result, plan, loadInkPlan(c)));
    const detail = JSON.stringify({
      ours: result.ours,
      ink: result.ink,
      hausdorffMM: result.hausdorffMM,
      coverageIoU: result.coverageIoU,
      densityDifference: result.densityDifference,
    });
    expect(result.failures, detail).toEqual(FILL_EXPECTED_FAILURES[c] ?? []);
    expect(result.coverageIoU, detail).toBeGreaterThanOrEqual(TOLERANCES.coverageIoU);
  });

  it.each(FILL_CASES)('%s: breaks <= Ink/Stitch + 1 per fill object', async (c) => {
    const { result } = await run(c);
    const fills = loadElements(c).elements.filter((e) => e.kind === 'fill').length;
    expect(fills).toBe(FILL_OBJECTS[c]);
    expect(result.ours.breaks).toBeLessThanOrEqual(result.ink.breaks + fills);
    // tighter than the roadmap bound: every fill case is equal today (#16)
    expect(result.ours.breaks).toBe(result.ink.breaks);
  });

  it("fill-same-colour: the break between two same-colour fills is Ink/Stitch's, plus our trim (#34)", async () => {
    // spec 6.2.6: upstream ties off and jumps between the two red fills; we trim before that jump
    // too (the deviation row on assemblePlan's trims). Without that trim the commands are upstream's.
    const cmds = (p: StitchPlan): string[] =>
      p.records.map((r) => r.cmd).filter((c) => c !== 'stitch' && c !== 'end');
    expect(cmds(loadInkPlan('fill-same-colour'))).toEqual(['jump', 'jump', 'color', 'jump']);
    expect(cmds((await run('fill-same-colour')).plan)).toEqual([
      'jump',
      'trim',
      'jump',
      'color',
      'jump',
    ]);
    const geom = await harnessGeometry();
    const groups = elementGroups(loadElements('fill-same-colour').elements, geom).flat();
    expect(cmds(assemblePlan(groups, { trimLongJumps: false }))).toEqual(
      cmds(loadInkPlan('fill-same-colour')),
    );
  });

  it.each(['fill-heart', 'fill-pullcomp'])('%s sews with 0 breaks', async (c) => {
    const { result } = await run(c);
    expect(result.ours.breaks).toBe(0);
  });
});

function satinAt(c: string, i: number): FixtureSatin {
  const e = loadElements(c).elements[i];
  if (e?.kind !== 'satin') throw new Error(`${c}: element ${i} is not a satin`);
  return e;
}

describe('satin angle continuity', () => {
  it.each(SMOOTH_CURVES)(
    '$variant is $case element $element with every underlay off',
    ({ case: c, element, variant }) => {
      const orig = satinAt(c, element);
      const top = satinAt(variant, 0);
      expect(loadElements(variant).elements).toHaveLength(1);
      expect(top.subpaths).toEqual(orig.subpaths);
      // the variant drops lock stitches (ties="3"); locks are not part of stitchSatin's stitches
      const strip = (p: FixtureSatin['params']) => ({
        ...p,
        lockStart: null,
        lockEnd: null,
        forceLock: false,
      });
      expect(strip(top.params)).toEqual(strip(underlaysOff(orig.params)));
    },
  );

  it.each(SMOOTH_CURVES)(
    '$case: top-layer max zigzag angle change within Ink/Stitch + 3 deg and <= 15 deg',
    ({ case: c, element, variant }) => {
      const ours = ourTopLayer(c, element);
      const r = compareAngles(ours, inkTopLayer(variant, ours));
      expect(r.failures, JSON.stringify(r)).toEqual([]);
    },
  );

  it('alignToRaw puts back the duplicates a plan drops, so rungs stay on even indices', () => {
    const A = { x: 0, y: 0 };
    const B = { x: 1, y: 0 };
    const C = { x: 1, y: 2 };
    const D = { x: 2, y: 2 };
    // a zero-length first and last rung (rails meeting at both ends), as stitchSatin returns it
    const raw = [A, { x: 0.01, y: 0 }, B, C, D, { x: 2, y: 2.05 }];
    // the plan's copy: same stitches, duplicates removed, slightly different coordinates
    const plan = [
      { x: 0.001, y: 0 },
      { x: 1.001, y: 0 },
      { x: 1.001, y: 2 },
      { x: 2.001, y: 2 },
    ];
    expect(alignToRaw(plan, raw)).toEqual([plan[0], plan[0], plan[1], plan[2], plan[3], plan[3]]);
    expect(() => alignToRaw(plan.slice(1), raw)).toThrow(/cannot align/);
    expect(() => alignToRaw([...plan, D], raw)).toThrow(/cannot align/);
    // the right count in the wrong places fails the position check (#21)
    expect(alignToRaw(plan, raw, 0.05)).toEqual(alignToRaw(plan, raw));
    const swapped = [plan[0]!, plan[2]!, plan[1]!, plan[3]!];
    expect(() => alignToRaw(swapped, raw)).not.toThrow();
    expect(() => alignToRaw(swapped, raw, 0.5)).toThrow(/stitch 2 is/);
  });

  it('a legacy-style 45-degree-quantized column fails the 15 degree gate', () => {
    // A ring column (rails r 18 and 22 mm) whose rung directions snap to multiples of 45 degrees,
    // as the legacy app's quantized satin did: 0.4 mm spacing along the outer rail.
    const stitches: Pt[] = [];
    const n = Math.round((2 * Math.PI * 22) / 0.4);
    for (let i = 0; i < n; i++) {
      const q = (Math.round((2 * Math.PI * i) / n / (Math.PI / 4)) * Math.PI) / 4;
      stitches.push({ x: 18 * Math.cos(q), y: 18 * Math.sin(q) });
      stitches.push({ x: 22 * Math.cos(q), y: 22 * Math.sin(q) });
    }
    expect(maxZigzagAngleChange(stitches)).toBeCloseTo(45, 6);
    const r = compareAngles(stitches, stitches);
    expect(r.failures).toEqual([
      `max zigzag angle change ${r.oursDeg.toFixed(2)} deg > ${ANGLE_TOLERANCES.maxDeg} deg`,
    ]);
  });
});
