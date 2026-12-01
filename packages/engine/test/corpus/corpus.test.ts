import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CORPUS_DIR, loadFixture } from './loadFixture';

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
    expect(dirs).toEqual([...CASES].sort());
    for (const c of CASES) {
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

  it('transforms: group transform is composed into the points', () => {
    const s = at(loadFixture('transforms').strokes, 0);
    const c = Math.cos(Math.PI / 6);
    const sn = Math.sin(Math.PI / 6);
    const a = at(at(s.polylines, 0), 0);
    // (20,20) -> rotate(30) -> translate(10,5), then to hoop centre
    expect(a.x).toBeCloseTo(10 + 20 * c - 20 * sn - 50, 9);
    expect(a.y).toBeCloseTo(5 + 20 * sn + 20 * c - 50, 9);
  });

  it('throws for an unknown case', () => {
    expect(() => loadFixture('no-such-case')).toThrow();
  });
});
