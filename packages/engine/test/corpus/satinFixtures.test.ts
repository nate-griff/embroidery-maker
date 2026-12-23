// Loader tests for the Ink/Stitch satin reference corpus (satin-* cases) and the stroke/satin
// routing rule. The satin comparison against inkstitch.json lives in corpus.test.ts; this file only
// checks that each fixture loads, routes and carries the attributes it was written with.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { satinParamsFromAttributes } from '../../src/index';
import { CORPUS_DIR, loadFixture, parseFixture, type FixtureSatin } from './loadFixture';

const STAGE2_STROKES: Record<string, number> = {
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

/** case -> satin elements (in document order) -> subpath count */
const SATIN_CASES: Record<string, number[]> = {
  'satin-ladder': [5],
  'satin-ring': [6],
  'satin-s-curve': [7],
  'satin-wide-split': [4, 4, 4],
  'satin-short': [7],
  'satin-norung': [2],
  'satin-methods': [4, 4, 4],
};

const ALL_SATIN = [
  ...Object.keys(SATIN_CASES),
  'satin-glyph-medium',
  'satin-glyph-tt',
  'satin-glyph-initials',
];

const GLYPH_CASES: Record<string, number> = {
  'satin-glyph-medium': 4,
  'satin-glyph-tt': 4,
  'satin-glyph-initials': 3,
};

function satins(c: string): FixtureSatin[] {
  return loadFixture(c).elements.map((e) => {
    if (e.kind !== 'satin') throw new Error(`${c}: expected only satin elements`);
    return e;
  });
}

function at<T>(a: readonly T[], i: number): T {
  const v = a[i];
  if (v === undefined) throw new Error(`no element ${i}`);
  return v;
}

describe('routing', () => {
  it.each(Object.keys(STAGE2_STROKES))('%s (Stage 2) routes as stroke only', (c) => {
    const { elements } = loadFixture(c);
    expect(elements).toHaveLength(STAGE2_STROKES[c] ?? -1);
    expect(elements.every((e) => e.kind === 'stroke')).toBe(true);
  });

  it.each(ALL_SATIN)('%s has input.svg, inkstitch.json and routes as satin', (c) => {
    expect(existsSync(join(CORPUS_DIR, c, 'input.svg'))).toBe(true);
    expect(existsSync(join(CORPUS_DIR, c, 'inkstitch.json'))).toBe(true);
    const { elements } = loadFixture(c);
    expect(elements.length).toBeGreaterThan(0);
    expect(elements.every((e) => e.kind === 'satin')).toBe(true);
  });
});

describe('routing: what is not a satin (#21)', () => {
  const svg = (d: string, satin: string | null): string =>
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkstitch="http://inkstitch.org/namespace" width="100mm" height="100mm" viewBox="0 0 100 100"><path d="${d}" style="fill:none;stroke:#000000"${satin === null ? '' : ` inkstitch:satin_column="${satin}"`} /></svg>`;
  const rails = 'M 10,10 L 10,50 M 14,10 L 14,50';

  it('satin_column true on a path with one subpath is a stroke (no rails)', () => {
    const { elements } = parseFixture(svg('M 10,10 L 10,50', 'true'), 'one-subpath');
    expect(elements.map((e) => e.kind)).toEqual(['stroke']);
  });

  it.each([null, 'false', '0', '', 'no'])('satin_column %j on two rails is a stroke', (v) => {
    const { elements } = parseFixture(svg(rails, v), 'falsy');
    expect(elements.map((e) => e.kind)).toEqual(['stroke']);
  });

  it.each(['true', '1', 'yes', 'True'])('satin_column %j on two rails is a satin', (v) => {
    const { elements } = parseFixture(svg(rails, v), 'truthy');
    expect(elements.map((e) => e.kind)).toEqual(['satin']);
  });
});

describe('satin fixtures', () => {
  it.each(Object.keys(SATIN_CASES))('%s: subpath counts, finite hoop-centred points', (c) => {
    const els = satins(c);
    expect(els.map((e) => e.subpaths.length)).toEqual(SATIN_CASES[c]);
    for (const e of els) {
      for (const sp of e.subpaths) {
        for (const p of [sp.start, ...sp.segments.map((s) => s.to)]) {
          expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
          expect(Math.abs(p.x)).toBeLessThanOrEqual(50);
          expect(Math.abs(p.y)).toBeLessThanOrEqual(50);
        }
      }
    }
  });

  it('ladder: straight 60 mm column, 4 mm wide, 3 rungs, default params', () => {
    const e = at(satins('satin-ladder'), 0);
    const [r1, r2] = e.subpaths;
    expect(r1?.start).toEqual({ x: -30, y: -2 });
    expect(r2?.start).toEqual({ x: -30, y: 2 });
    expect(e.params).toEqual(satinParamsFromAttributes({ 'inkstitch:satin_column': 'true' }));
  });

  it('ring: two closed rails (r 18 and 22) and 4 rungs, contour underlay', () => {
    const e = at(satins('satin-ring'), 0);
    expect(e.subpaths.map((s) => s.closed)).toEqual([true, true, false, false, false, false]);
    expect(e.params.contourUnderlay).toBe(true);
    for (const [i, r] of [
      [0, 18],
      [1, 22],
    ] as const) {
      const sp = at(e.subpaths, i);
      for (const p of [sp.start, ...sp.segments.map((s) => s.to)]) {
        expect(Math.hypot(p.x, p.y)).toBeCloseTo(r, 6);
      }
    }
  });

  it('s-curve: centre walk + zigzag underlay, pull compensation 0.2 mm', () => {
    const e = at(satins('satin-s-curve'), 0);
    expect(e.params.centerWalk).toBe(true);
    expect(e.params.zigzagUnderlay).toBe(true);
    expect(e.params.pullCompMM).toEqual([0.2, 0.2]);
  });

  it('wide-split: 12 mm columns, max stitch 4 mm, three split methods', () => {
    const els = satins('satin-wide-split');
    expect(els.map((e) => e.params.splitMethod)).toEqual(['default', 'simple', 'staggered']);
    for (const e of els) {
      expect(e.params.maxStitchLengthMM).toBe(4);
      const [r1, r2] = e.subpaths;
      expect(Math.abs((r2?.start.y ?? 0) - (r1?.start.y ?? 0))).toBe(12);
    }
  });

  it('short: short-stitch attributes are set explicitly', () => {
    const e = at(satins('satin-short'), 0);
    expect(e.attrs['inkstitch:short_stitch_distance_mm']).toBe('0.25');
    expect(e.attrs['inkstitch:short_stitch_inset']).toBe('15');
    expect(e.params.shortStitchDistanceMM).toBe(0.25);
    expect(e.params.shortStitchInset).toEqual([15]);
  });

  it('norung: two subpaths with matching node counts', () => {
    const [a, b] = at(satins('satin-norung'), 0).subpaths;
    expect(a?.segments.length).toBeGreaterThan(0);
    expect(a?.segments.length).toBe(b?.segments.length);
  });

  it('methods: zigzag, e_stitch, s_stitch', () => {
    expect(satins('satin-methods').map((e) => e.params.satinMethod)).toEqual([
      'zigzag',
      'e_stitch',
      's_stitch',
    ]);
  });
});

describe('glyph fixtures', () => {
  it.each(Object.keys(GLYPH_CASES))('%s: element count, all inside the frame', (c) => {
    const els = satins(c);
    expect(els).toHaveLength(GLYPH_CASES[c] ?? -1);
    for (const e of els) {
      expect(e.subpaths.length).toBeGreaterThan(1);
      for (const sp of e.subpaths) {
        for (const p of [sp.start, ...sp.segments.map((s) => s.to)]) {
          expect(Math.abs(p.x)).toBeLessThanOrEqual(48);
          expect(Math.abs(p.y)).toBeLessThanOrEqual(48);
        }
      }
    }
  });

  it.each(Object.keys(GLYPH_CASES))(
    '%s: params are satinParamsFromAttributes of the verbatim attributes',
    (c) => {
      for (const e of satins(c)) {
        expect(e.attrs['inkstitch:satin_column']).toBeDefined();
        expect(e.params).toEqual(satinParamsFromAttributes(e.attrs));
      }
    },
  );

  it('glyph attribute values survive loading unchanged', () => {
    const o = at(satins('satin-glyph-medium'), 3);
    expect(o.attrs['inkstitch:pull_compensation_mm']).toBe('0.2');
    expect(o.attrs['inkstitch:zigzag_spacing_mm']).toBe('0.4');
    expect(o.attrs['inkstitch:reverse_rails']).toBe('none');
    expect(o.params.contourUnderlay).toBe(true);
    expect(o.params.startAtNearestPoint).toBe(false);
    expect(o.params.endAtNearestPoint).toBe(false);
    const ini = at(satins('satin-glyph-initials'), 0);
    expect(ini.attrs['inkstitch:ties']).toBe('3');
    expect(ini.params.zigzagUnderlay).toBe(true);
    expect(ini.params.lockStart).toBeNull();
  });

  it('tt: nearest-point start and end are left at the default (true)', () => {
    for (const e of satins('satin-glyph-tt')) {
      expect(e.params.startAtNearestPoint).toBe(true);
      expect(e.params.endAtNearestPoint).toBe(true);
    }
  });

  it('glyph cases credit the font and ship its LICENSE', () => {
    for (const c of Object.keys(GLYPH_CASES)) {
      const svg = readFileSync(join(CORPUS_DIR, c, 'input.svg'), 'utf8');
      expect(svg).toMatch(/OFL/);
      expect(existsSync(join(CORPUS_DIR, c, 'LICENSE'))).toBe(true);
    }
  });
});
