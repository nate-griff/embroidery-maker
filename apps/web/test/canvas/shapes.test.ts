import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeShapeBoxes, insidePolys, renderTable } from '../../scripts/shapeBoxes';
import { SHAPE_BOXES } from '../../src/canvas/shapeBoxes.generated';
import {
  BASIC_OLD,
  codeFillRule,
  libBox,
  SH,
  SHAPE_CATS,
  SHAPE_KINDS,
  shapePath,
  type PathSink,
} from '../../src/canvas/shapes';
import type { ShapeObject } from '../../src/doc/model';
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

describe('shapePath', () => {
  const rec = () => {
    const log: [string, ...number[]][] = [];
    const sink = new Proxy(
      {},
      {
        get:
          (_t, op: string) =>
          (...a: number[]) =>
            log.push([op, ...a]),
      },
    ) as PathSink;
    return { log, sink };
  };
  const o = (over: Partial<ShapeObject>): ShapeObject => ({
    id: 1,
    type: 'shape',
    x: 0,
    y: 0,
    rot: 0,
    kind: 'heart',
    w: 10,
    h: 20,
    color: [0, 0, 0],
    filled: true,
    outline: false,
    outlineColor: [0, 0, 0],
    outlineW: 1,
    ...over,
  });

  it('draws the heart from its legacy curves, scaled to w by h', () => {
    const { log, sink } = rec();
    shapePath(o({}), sink);
    expect(log[0]).toEqual(['moveTo', 0, 10]);
    expect(log.filter((l) => l[0] === 'bezierCurveTo')).toHaveLength(4);
    expect(log.at(-1)).toEqual(['closePath']);
  });

  it('draws a circle as one ellipse and a square as one rect', () => {
    const c = rec();
    shapePath(o({ kind: 'circle' }), c.sink);
    expect(c.log[0]).toEqual(['ellipse', 0, 0, 5, 10, 0, 0, Math.PI * 2]);
    const s = rec();
    shapePath(o({ kind: 'square' }), s.sink);
    expect(s.log[0]).toEqual(['rect', -5, -10, 10, 20]);
  });

  it('draws the star with ten points and the rounded square with four arcs', () => {
    const st = rec();
    shapePath(o({ kind: 'star' }), st.sink);
    expect(st.log.filter((l) => l[0] === 'lineTo' || l[0] === 'moveTo')).toHaveLength(10);
    const r = rec();
    shapePath(o({ kind: 'rounded' }), r.sink);
    expect(r.log.filter((l) => l[0] === 'arcTo')).toHaveLength(4);
  });

  it('draws pen points straight or smoothed', () => {
    const pts: [number, number][] = [
      [-0.5, -0.5],
      [0.5, -0.5],
      [0, 0.5],
    ];
    const a = rec();
    shapePath(o({ kind: 'custom', pts }), a.sink);
    expect(a.log.map((l) => l[0])).toEqual(['moveTo', 'lineTo', 'lineTo', 'closePath']);
    expect(a.log[1]).toEqual(['lineTo', 5, -10]);
    const b = rec();
    shapePath(o({ kind: 'custom', pts, smooth: true }), b.sink);
    expect(b.log.filter((l) => l[0] === 'bezierCurveTo')).toHaveLength(3);
  });

  it('draws each ring of a pen shape with holes as its own closed subpath (#28)', () => {
    const outer: [number, number][] = [
      [-0.5, -0.5],
      [0.5, -0.5],
      [0.5, 0.5],
      [-0.5, 0.5],
    ];
    const hole: [number, number][] = [
      [-0.2, -0.2],
      [0.2, -0.2],
      [0, 0.2],
    ];
    const { log, sink } = rec();
    // rings win over pts, which a ringed shape may still carry
    shapePath(o({ kind: 'custom', rings: [outer, hole], pts: [[0, 0]] }), sink);
    expect(log.map((l) => l[0])).toEqual([
      ...['moveTo', 'lineTo', 'lineTo', 'lineTo', 'closePath'],
      ...['moveTo', 'lineTo', 'lineTo', 'closePath'],
    ]);
    expect(log[0]).toEqual(['moveTo', -5, -10]);
    expect(log[5]).toEqual(['moveTo', -2, -4]);
    expect(codeFillRule(o({ kind: 'custom', rings: [outer, hole] }))).toBe('evenodd');
    expect(codeFillRule(o({ kind: 'custom', pts: outer }))).toBe('nonzero');
  });

  it('draws a band as two ellipses, the inner one `inner` of the outer (0.75 by default) (#28)', () => {
    const a = rec();
    shapePath(o({ kind: 'band', w: 40, h: 20 }), a.sink);
    expect(a.log).toEqual([
      ['moveTo', 20, 0],
      ['ellipse', 0, 0, 20, 10, 0, 0, Math.PI * 2],
      ['moveTo', 15, 0],
      ['ellipse', 0, 0, 15, 7.5, 0, 0, Math.PI * 2],
    ]);
    const b = rec();
    shapePath(o({ kind: 'band', w: 40, h: 20, inner: 0.5 }), b.sink);
    expect(b.log[3]).toEqual(['ellipse', 0, 0, 10, 5, 0, 0, Math.PI * 2]);
    expect(codeFillRule(o({ kind: 'band' }))).toBe('evenodd');
  });
});
