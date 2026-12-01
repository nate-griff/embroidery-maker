import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeShapeBoxes, insidePolys, renderTable } from '../../scripts/shapeBoxes';
import { SHAPE_BOXES } from '../../src/canvas/shapeBoxes.generated';
import { BASIC_OLD, libBox, SH, SHAPE_CATS, SHAPE_KINDS } from '../../src/canvas/shapes';
import { strings } from '../../src/strings';

describe('shape library', () => {
  it('ports all 66 legacy library shapes with names and categories from strings', () => {
    expect(Object.keys(SH)).toHaveLength(66);
    const cats = SHAPE_CATS.map(([id]) => id);
    for (const [k, s] of Object.entries(SH)) {
      expect(cats).toContain(s.cat);
      expect(s.name).toBe((strings.shapes as Record<string, string>)[k]);
    }
    expect(SHAPE_CATS.map(([, label]) => label)).toEqual(Object.values(strings.shapeCats));
    expect(BASIC_OLD.map(([k]) => k)).toEqual([
      'heart',
      'star',
      'circle',
      'square',
      'rounded',
      'triangle',
      'diamond',
      'banner',
    ]);
    expect(SHAPE_KINDS).toHaveLength(74);
  });

  it('keeps legacy fill rules', () => {
    expect(SH.ghost?.rule).toBe('evenodd');
    expect(SH.ring?.rule).toBe('evenodd');
    expect(SH.pentagon?.rule).toBe('nonzero');
  });

  it('every SH kind has a box inside 0-100', () => {
    for (const k of Object.keys(SH)) {
      const b = SHAPE_BOXES[k];
      expect(b, k).toBeDefined();
      const [x0, y0, x1, y1] = libBox(k);
      expect(x0).toBeGreaterThanOrEqual(0);
      expect(y0).toBeGreaterThanOrEqual(0);
      expect(x1).toBeLessThanOrEqual(100);
      expect(y1).toBeLessThanOrEqual(100);
      expect(x1).toBeGreaterThan(x0);
      expect(y1).toBeGreaterThan(y0);
    }
  });

  it('generated table is current', () => {
    const file = readFileSync(
      resolve(import.meta.dirname, '../../src/canvas/shapeBoxes.generated.ts'),
      'utf8',
    );
    expect(renderTable(computeShapeBoxes(SH))).toBe(file);
  });

  it('box aspect follows the shape: heart frame is wider than tall, candy cane is narrow', () => {
    const w = (k: string) => libBox(k)[2] - libBox(k)[0];
    const h = (k: string) => libBox(k)[3] - libBox(k)[1];
    expect(w('heartframe')).toBeGreaterThan(h('heartframe'));
    expect(w('candycane')).toBeLessThan(h('candycane') / 1.5);
  });

  it('unknown kinds get the full box', () => {
    expect(libBox('circle')).toEqual([0, 0, 100, 100]);
  });

  it('inside test honours the fill rule', () => {
    // Two nested squares drawn the same way round: nonzero fills the hole, evenodd does not.
    const sq = (a: number, b: number) => [
      { x: a, y: a },
      { x: b, y: a },
      { x: b, y: b },
      { x: a, y: b },
    ];
    const polys = [sq(0, 100), sq(30, 70)];
    expect(insidePolys(polys, 50, 50, 'nonzero')).toBe(true);
    expect(insidePolys(polys, 50, 50, 'evenodd')).toBe(false);
    expect(insidePolys(polys, 10, 10, 'evenodd')).toBe(true);
    expect(insidePolys(polys, 120, 50, 'nonzero')).toBe(false);
  });
});
