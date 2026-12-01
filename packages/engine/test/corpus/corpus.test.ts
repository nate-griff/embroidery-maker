import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { StitchPlan } from '../../src/index';
import {
  artifactSVG,
  comparePlans,
  compareToInkstitch,
  loadInkPlan,
  metrics,
  ourPlan,
} from './compare';
import { CORPUS_DIR, loadFixture as loadElements, type FixtureStroke } from './loadFixture';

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
];
/**
 * Satin cases (satin-*) ship an inkstitch.json too, but their comparison with our output is added
 * in Task 12; the Stage 2 comparison below covers CASES only.
 */
const SATIN_DIRS = [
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
};

/** The Stage 2 cases hold strokes only; narrow on kind (satin cases live in satinFixtures.test.ts). */
function loadFixture(c: string): { strokes: FixtureStroke[] } {
  const strokes = loadElements(c).elements.filter((e): e is FixtureStroke => e.kind === 'stroke');
  return { strokes };
}

function at<T>(a: readonly T[], i: number): T {
  const v = a[i];
  if (v === undefined) throw new Error(`no element ${i}`);
  return v;
}

describe('corpus directory', () => {
  it('has exactly the expected cases, each with input.svg and inkstitch.json', () => {
    const dirs = readdirSync(CORPUS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    expect(dirs).toEqual([...CASES, ...SATIN_DIRS].sort());
    for (const c of [...CASES, ...SATIN_DIRS]) {
      expect(existsSync(join(CORPUS_DIR, c, 'input.svg')), `${c}/input.svg`).toBe(true);
      expect(existsSync(join(CORPUS_DIR, c, 'inkstitch.json')), `${c}/inkstitch.json`).toBe(true);
    }
  });
});

describe('loadFixture', () => {
  it.each(CASES)('%s: finite polylines and the expected stroke count', (c) => {
    const { strokes } = loadFixture(c);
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
    const s = at(loadFixture('line').strokes, 0);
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
    expect(at(loadFixture('gap-short').strokes, 0).polylines).toHaveLength(2);
    expect(at(loadFixture('gap-long').strokes, 0).polylines).toHaveLength(2);
  });

  it('two-colors: red then blue', () => {
    const { strokes } = loadFixture('two-colors');
    expect(strokes.map((s) => s.color.rgb)).toEqual([
      [255, 0, 0],
      [0, 0, 255],
    ]);
  });

  it('bean: bean repeats map to lists', () => {
    const { strokes } = loadFixture('bean');
    expect(at(strokes, 0).params.beanRepeats).toEqual([1]);
    expect(at(strokes, 1).params.beanRepeats).toEqual([0, 1, 2]);
  });

  it('repeats', () => {
    expect(at(loadFixture('repeats').strokes, 0).params.repeats).toBe(3);
  });

  it('stitch-length: length list and tolerance', () => {
    const { strokes } = loadFixture('stitch-length');
    expect(at(strokes, 0).params.stitchLengthMM).toEqual([1.5]);
    expect(at(strokes, 0).params.toleranceMM).toBe(0.1);
    expect(at(strokes, 1).params.stitchLengthMM).toEqual([2, 3]);
    expect(at(strokes, 1).params.toleranceMM).toBe(0.2);
  });

  it('locks: types, scales and ties', () => {
    const { strokes } = loadFixture('locks');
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
    const s = at(loadFixture('manual').strokes, 0);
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
    const pl = at(at(loadFixture('corners').strokes, 0).polylines, 0);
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
    const s = at(loadFixture('transforms').strokes, 0);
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

  it('throws for an unknown case', () => {
    expect(() => loadFixture('no-such-case')).toThrow();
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

  it.each(CASES)('%s matches Ink/Stitch within tolerance', (c) => {
    const result = compareToInkstitch(c);
    writeFileSync(
      join(artifacts, `${c}.svg`),
      artifactSVG(result, ourPlan(c).plan, loadInkPlan(c)),
    );
    expect(result.failures, JSON.stringify({ ours: result.ours, ink: result.ink })).toEqual([]);
    expect(result.pass).toBe(true);
  });
});
