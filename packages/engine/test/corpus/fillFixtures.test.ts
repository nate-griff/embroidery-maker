// Loader tests for the Ink/Stitch fill reference corpus (fill-* cases) and the fill routing rule
// (node_to_elements, lib/elements/utils/nodes.py). The comparison with inkstitch.json is a later
// task; this file only checks that each fixture loads, routes and carries the attributes it was
// written with.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { intersectRegionWithGrating } from '../../src/fill/grating';
import { CORPUS_FRAME, PIXELS_PER_MM } from '../../src/fill/types';
import type { Pt } from '../../src/geometry/point';
import { fillParamsFromAttributes } from '../../src/index';
import { useCountingGeom } from '../helpers/countingGeom';
import {
  CORPUS_DIR,
  loadFixture,
  parseFixture,
  type FixtureElement,
  type FixtureFill,
} from './loadFixture';

/** case -> element kinds in document order */
const FILL_CASES: Record<string, string[]> = {
  'fill-heart': ['fill'],
  'fill-concave': ['fill'],
  'fill-holes': ['fill'],
  'fill-multi-island': ['fill'],
  'fill-underlay': ['fill'],
  'fill-pullcomp': ['fill'],
  'fill-chain': ['fill', 'fill', 'stroke'],
  'fill-tiny': ['fill', 'fill'],
  'fill-options': ['fill', 'fill', 'fill'],
  'fill-same-colour': ['fill', 'fill', 'stroke'],
};

const counter = useCountingGeom();

function fills(c: string): FixtureFill[] {
  return loadFixture(c).elements.filter((e): e is FixtureFill => e.kind === 'fill');
}

function at<T>(a: readonly T[], i: number): T {
  const v = a[i];
  if (v === undefined) throw new Error(`no element ${i}`);
  return v;
}

function bbox(ring: { x: number; y: number }[]): [number, number, number, number] {
  const xs = ring.map((p) => p.x);
  const ys = ring.map((p) => p.y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function svg(body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkstitch="http://inkstitch.org/namespace" width="100mm" height="100mm" viewBox="0 0 100 100">${body}</svg>`;
}

const kinds = (els: FixtureElement[]): string[] => els.map((e) => e.kind);

describe('fill corpus', () => {
  it.each(Object.keys(FILL_CASES))('%s: files exist and elements route in document order', (c) => {
    expect(existsSync(join(CORPUS_DIR, c, 'input.svg'))).toBe(true);
    expect(existsSync(join(CORPUS_DIR, c, 'inkstitch.json'))).toBe(true);
    expect(kinds(loadFixture(c).elements)).toEqual(FILL_CASES[c]);
  });

  it('every fill fixture is covered here', () => {
    const dirs = readdirSync(CORPUS_DIR).filter((d) => d.startsWith('fill-'));
    expect(dirs.sort()).toEqual(Object.keys(FILL_CASES).sort());
  });

  it.each(Object.keys(FILL_CASES))('%s: finite hoop-centred rings of at least 3 points', (c) => {
    for (const f of fills(c)) {
      expect(f.rings.length).toBeGreaterThan(0);
      for (const ring of f.rings) {
        expect(ring.length).toBeGreaterThanOrEqual(3);
        for (const p of ring) {
          expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
          expect(Math.abs(p.x)).toBeLessThanOrEqual(50);
          expect(Math.abs(p.y)).toBeLessThanOrEqual(50);
        }
      }
    }
  });

  it('heart: one ring, 60 mm across, defaults', () => {
    const f = at(fills('fill-heart'), 0);
    expect(f.rings).toHaveLength(1);
    const [x0, , x1] = bbox(at(f.rings, 0));
    expect(x1 - x0).toBeCloseTo(60, 1);
    expect(f.params).toEqual(fillParamsFromAttributes({}));
    expect(f.color.rgb).toEqual([204, 0, 0]);
  });

  it('concave: angle 30', () => {
    expect(at(fills('fill-concave'), 0).params.angleDeg).toBe(30);
  });

  it('holes: three subpaths in one fill', () => {
    const f = at(fills('fill-holes'), 0);
    expect(f.rings).toHaveLength(3);
  });

  it('multi-island: three disjoint blobs of different size', () => {
    const f = at(fills('fill-multi-island'), 0);
    expect(f.rings).toHaveLength(3);
    const boxes = f.rings.map(bbox);
    const areas = boxes.map(([a, b, c, d]) => (c - a) * (d - b));
    expect(new Set(areas.map((a) => Math.round(a))).size).toBe(3);
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const [a0, b0, a1, b1] = at(boxes, i);
        const [c0, d0, c1, d1] = at(boxes, j);
        expect(a1 < c0 || c1 < a0 || b1 < d0 || d1 < b0).toBe(true);
      }
    }
  });

  it('underlay: crossed angles, inset and tight spacing', () => {
    const p = at(fills('fill-underlay'), 0).params;
    expect(p.underlayAnglesDeg).toEqual([45, -45]);
    expect(p.underlayInsetMM).toBe(0.5);
    expect(p.rowSpacingMM).toBe(0.3);
  });

  it('pullcomp: the heart geometry with pull compensation', () => {
    const heart = at(fills('fill-heart'), 0);
    const f = at(fills('fill-pullcomp'), 0);
    expect(f.rings).toEqual(heart.rings);
    expect(f.params.pullCompMM).toEqual([0.3, 0.3]);
    expect(f.params.pullCompPercent).toEqual([10, 10]);
  });

  it('chain: two fills then a running stroke, in colour order red, blue, black', () => {
    const { elements } = loadFixture('fill-chain');
    expect(elements.map((e) => e.color.rgb)).toEqual([
      [204, 0, 0],
      [0, 0, 204],
      [0, 0, 0],
    ]);
  });

  it('tiny: a 1.5 mm blob and a sliver thinner than the row spacing', () => {
    const [blob, sliver] = fills('fill-tiny');
    const [a, b, c, d] = bbox(at(blob?.rings ?? [], 0));
    expect(c - a).toBeCloseTo(1.5, 1);
    expect(d - b).toBeCloseTo(1.5, 1);
    const [e, g, h, i] = bbox(at(sliver?.rings ?? [], 0));
    expect(h - e).toBeCloseTo(20, 6);
    expect(i - g).toBeCloseTo(0.15, 6);
    expect(i - g).toBeLessThan(fillParamsFromAttributes({}).rowSpacingMM);
  });

  it('tiny: the sliver sits between two row lines, so the grating misses it (#34)', () => {
    // that is the point of the case: Ink/Stitch falls back to the outline for it
    const [, sliver] = fills('fill-tiny');
    const { params, rings } = sliver!;
    const g = counter.geom();
    const toPx = (q: Pt): Pt => ({
      x: (q.x - CORPUS_FRAME.originMM.x) * CORPUS_FRAME.pxPerMM,
      y: (q.y - CORPUS_FRAME.originMM.y) * CORPUS_FRAME.pxPerMM,
    });
    const rows = (ring: Pt[]): number => {
      const shape = g.polygon(ring.map(toPx));
      try {
        const angle = (params.angleDeg * Math.PI) / 180;
        return intersectRegionWithGrating(g, shape, angle, params.rowSpacingMM * PIXELS_PER_MM)
          .length;
      } finally {
        g.dispose(shape);
      }
    };
    const ring = at(rings, 0);
    expect(rows(ring)).toBe(0);
    // control: the same sliver made as tall as the row spacing must meet a row line
    const [, y0, , y1] = bbox(ring);
    const tall = ring.map((q) => (q.y === y1 ? { x: q.x, y: y0 + params.rowSpacingMM } : q));
    expect(bbox(tall)[3] - bbox(tall)[1]).toBeCloseTo(params.rowSpacingMM, 9);
    expect(rows(tall)).toBeGreaterThan(0);
  });

  it('options: three squares with their own attributes', () => {
    const [a, b, c] = fills('fill-options');
    expect(a?.params.skipLast).toBe(true);
    expect(b?.params.underpath).toBe(false);
    expect(c?.params).toMatchObject({
      gapFillRows: 2,
      staggers: 3,
      maxStitchLengthMM: 2.5,
      endRowSpacingMM: 0.5,
    });
    expect(a?.params.underpath).toBe(true);
    expect(c?.params.skipLast).toBe(false);
  });
});

describe('fill routing (node_to_elements)', () => {
  const sq = 'd="M 10,10 L 20,10 L 20,20 L 10,20 Z"';

  it('a path without any fill style is a black fill', () => {
    const { elements } = parseFixture(svg(`<path ${sq} />`), 'inline');
    expect(kinds(elements)).toEqual(['fill']);
    expect(at(elements, 0).color.rgb).toEqual([0, 0, 0]);
  });

  it('a stroke-only path (fill:none) is not a fill', () => {
    const { elements } = parseFixture(
      svg(`<path ${sq} style="fill:none;stroke:#ff0000" />`),
      'inline',
    );
    expect(kinds(elements)).toEqual(['stroke']);
  });

  it('fill-opacity 0 is not a fill', () => {
    const { elements } = parseFixture(
      svg(`<path ${sq} style="fill:#00ff00;fill-opacity:0;stroke:#ff0000" />`),
      'inline',
    );
    expect(kinds(elements)).toEqual(['stroke']);
  });

  it('fill plus stroke gives the fill first, then the stroke', () => {
    const { elements } = parseFixture(
      svg(`<path ${sq} style="fill:#00ff00;stroke:#ff0000" />`),
      'inline',
    );
    expect(kinds(elements)).toEqual(['fill', 'stroke']);
    expect(elements.map((e) => e.color.rgb)).toEqual([
      [0, 255, 0],
      [255, 0, 0],
    ]);
  });

  it('inkstitch:stroke_first reverses the pair', () => {
    for (const v of ['true', '1', 'yes']) {
      const { elements } = parseFixture(
        svg(`<path ${sq} style="fill:#00ff00;stroke:#ff0000" inkstitch:stroke_first="${v}" />`),
        'inline',
      );
      expect(kinds(elements)).toEqual(['stroke', 'fill']);
    }
    const off = parseFixture(
      svg(`<path ${sq} style="fill:#00ff00;stroke:#ff0000" inkstitch:stroke_first="false" />`),
      'inline',
    );
    expect(kinds(off.elements)).toEqual(['fill', 'stroke']);
  });

  it('fill plus satin column gives the fill, then the satin', () => {
    const { elements } = parseFixture(
      svg(
        `<path d="M 10,10 L 50,10 M 10,14 L 50,14 M 20,10 L 20,14" style="fill:#00ff00;stroke:#ff0000" inkstitch:satin_column="true" />`,
      ),
      'inline',
    );
    expect(kinds(elements)).toEqual(['fill', 'satin']);
  });
});
