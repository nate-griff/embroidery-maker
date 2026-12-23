import { beforeAll, describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import { stitchElements, type EngineElement } from '../../src/elements/sequence';
import { fillParamsFromAttributes } from '../../src/elements/fill';
import { satinParamsFromAttributes } from '../../src/elements/satin';
import { strokeParamsFromAttributes } from '../../src/elements/stroke';
import type { Geom } from '../../src/geometry/geos';
import { flattenSubpaths } from '../../src/geometry/flatten';
import type { Pt } from '../../src/geometry/point';
import { transformSubpaths } from '../../src/geometry/svgPath';
import type { Matrix } from '../../src/geometry/transform';
import { PX } from '../../src/geometry/units';
import { loadFont } from '../../src/lettering/font';
import { layoutText } from '../../src/lettering/layout';
import { renderText, type RenderedText, type RenderOptions } from '../../src/lettering/render';
import { validatePlan } from '../../src/plan/validate';
import { assemblePlan } from '../../src/stitchPlan/assemble';
import { harnessGeometry } from '../corpus/compare';
import { bundledFiles, bundledFont, syntheticFiles, syntheticFont } from './helpers';

const caffeine = bundledFont('caffeine_KOR');
const monogram = bundledFont('circular_3letters_monogram');

let geom: Geom;
beforeAll(async () => {
  geom = await harnessGeometry();
});

/** Every coordinate an element carries: polyline, ring and subpath points (cubic controls too). */
function points(e: EngineElement): Pt[] {
  if (e.kind === 'stroke') return e.polylines.flat();
  if (e.kind === 'fill') return e.rings.flat();
  const out: Pt[] = [];
  for (const s of e.subpaths) {
    out.push(s.start);
    for (const g of s.segments) out.push(...(g.kind === 'line' ? [g.to] : [g.c1, g.c2, g.to]));
  }
  if (e.startCommandPoint) out.push(e.startCommandPoint);
  if (e.endCommandPoint) out.push(e.endCommandPoint);
  return out;
}

/** The names of the glyphs whose last element has trimAfter, in stitch order. */
const trimmedGlyphs = (r: RenderedText): string[] =>
  r.glyphs.filter((g) => r.elements[g.endElement - 1]?.trimAfter).map((g) => g.name);
const trimCount = (r: RenderedText): number => r.elements.filter((e) => e.trimAfter).length;

const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1e-9);

describe('renderText geometry (L§2.6)', () => {
  it("caffeine_KOR 'H': bounds are the glyph bbox in mm at scale 1, origin (0, 0)", () => {
    const H = caffeine.ltr.glyphs.get('H')!;
    const r = renderText(caffeine, 'H');
    expect(r.boundsMM).not.toBeNull();
    const [x0, y0, x1, y1] = r.boundsMM!;
    close(x1 - x0, H.width * PX);
    close(x0, H.bbox[0] * PX);
    close(y0, H.bbox[1] * PX);
    close(y1, H.bbox[3] * PX);
    expect(r.elements.map((e) => e.kind)).toEqual(H.elements.map((e) => e.kind));
    expect(r.glyphs).toEqual([
      { name: 'H', line: 0, word: 0, firstElement: 0, endElement: H.elements.length },
    ]);
    expect(r.fillFrame).toEqual({ originMM: { x: 0, y: 0 }, pxPerMM: 96 / 25.4 });
    expect(r.warnings).toEqual([]);
  });

  it("caffeine_KOR 'H' at scale 2, origin (10, 5): every point is (10 + 2x1, 5 + 2y1); params are identical", () => {
    const H = caffeine.ltr.glyphs.get('H')!;
    const r1 = renderText(caffeine, 'H');
    const r2 = renderText(caffeine, 'H', { scale: 2, originMM: { x: 10, y: 5 } });
    expect(r2.elements).toHaveLength(r1.elements.length);
    const m2: Matrix = [2 * PX, 0, 0, 2 * PX, 10, 5];
    r1.elements.forEach((e1, i) => {
      const e2 = r2.elements[i]!;
      expect(e2.kind).toBe(e1.kind);
      expect(e2.params).toEqual(e1.params);
      expect(e2.color).toEqual(e1.color);
      if (e1.kind === 'satin') {
        const p1 = points(e1);
        const p2 = points(e2);
        expect(p2).toHaveLength(p1.length);
        p1.forEach((p, k) => {
          close(p2[k]!.x, 10 + 2 * p.x);
          close(p2[k]!.y, 5 + 2 * p.y);
        });
        return;
      }
      // Strokes flatten after the matrix at a fixed 0.1 px in mm (upstream flattens in document
      // px), so a curve gains vertices at scale 2. Their ends still map as above, and every vertex
      // is the flattening of the glyph path under the independently built matrix.
      if (e1.kind !== 'stroke' || e2.kind !== 'stroke') throw new Error('caffeine H: no fills');
      e1.polylines.forEach((l1, j) => {
        const l2 = e2.polylines[j]!;
        const ends: [Pt, Pt][] = [
          [l1[0]!, l2[0]!],
          [l1[l1.length - 1]!, l2[l2.length - 1]!],
        ];
        for (const [a, b] of ends) {
          close(b.x, 10 + 2 * a.x);
          close(b.y, 5 + 2 * a.y);
        }
      });
      const expected = flattenSubpaths(transformSubpaths(H.subpaths[i]!, m2), 0.1 * PX);
      expect(e2.polylines).toHaveLength(expected.length);
      e2.polylines.forEach((l, j) => {
        expect(l).toHaveLength(expected[j]!.length);
        l.forEach((p, k) => {
          close(p.x, expected[j]![k]!.x);
          close(p.y, expected[j]![k]!.y);
        });
      });
    });
    const [a0, b0, a1, b1] = r1.boundsMM!;
    const [c0, d0, c1, d1] = r2.boundsMM!;
    close(c0, 10 + 2 * a0);
    close(d0, 5 + 2 * b0);
    close(c1, 10 + 2 * a1);
    close(d1, 5 + 2 * b1);
    expect(r2.fillFrame).toEqual({ originMM: { x: 10, y: 5 }, pxPerMM: 96 / 25.4 });
  });

  it('*_mm params are never scaled: they are the attribute readers’ values at any scale', () => {
    const H = caffeine.ltr.glyphs.get('H')!;
    const r = renderText(caffeine, 'H', { scale: 1.7 });
    r.elements.forEach((e, i) => {
      const attrs = H.elements[i]!.attrs;
      if (e.kind === 'satin') expect(e.params).toEqual(satinParamsFromAttributes(attrs));
      if (e.kind === 'stroke') expect(e.params).toEqual(strokeParamsFromAttributes(attrs));
    });
  });

  it('fill params are never scaled either (#46)', () => {
    const glyph = monogram.ltr.glyphs.get('}')!;
    const r = renderText(monogram, '}', { scale: 1.7 });
    const fills = r.elements.filter((e) => e.kind === 'fill');
    expect(fills.length).toBeGreaterThan(0);
    r.elements.forEach((e, i) => {
      if (e.kind === 'fill') {
        expect(e.params).toEqual(fillParamsFromAttributes(glyph.elements[i]!.attrs));
      }
    });
  });

  it('the glyph offset is scaled with the glyph: mm = origin + scale × PX × (p + (x, y))', () => {
    const opts: RenderOptions = { scale: 1.5, originMM: { x: -7, y: 3 } };
    const r = renderText(caffeine, 'Hi', opts);
    const layout = layoutText(caffeine, 'Hi', opts);
    const s = 1.5 * PX;
    layout.glyphs.forEach((pg, n) => {
      expect(pg.x !== 0 || n === 0).toBe(true);
      const g = r.glyphs[n]!;
      expect(g.name).toBe(pg.glyph.name);
      pg.glyph.elements.forEach((el, k) => {
        const e = r.elements[g.firstElement + k]!;
        if (e.kind !== 'satin' || el.kind !== 'satin') return;
        const src = pg.glyph.subpaths[k]![0]!.start;
        close(e.subpaths[0]!.start.x, -7 + s * (src.x + pg.x));
        close(e.subpaths[0]!.start.y, 3 + s * (src.y + pg.y));
      });
    });
    expect(r.glyphs[1]!.firstElement).toBe(r.glyphs[0]!.endElement);
    expect(r.glyphs[1]!.endElement).toBe(r.elements.length);
  });

  it('strokes and fills flatten at 0.1 px in mm; a manual stroke keeps its vertices', () => {
    const files = syntheticFiles({ glyphs: ['a', 'b'] });
    const g = files.glyphs as { variants: { ltr: { elements: unknown[] }[] } };
    const curve = 'M 0 0 C 0 100 100 100 100 0';
    g.variants.ltr[0]!.elements = [
      { kind: 'stroke', d: curve, color: '#ff0000', attrs: {} },
      { kind: 'fill', d: `${curve} Z`, color: '#00ff00', attrs: {} },
    ];
    g.variants.ltr[1]!.elements = [
      {
        kind: 'stroke',
        d: curve,
        color: '#0000ff',
        attrs: { 'inkstitch:stroke_method': 'manual_stitch' },
      },
    ];
    const font = loadFont(files.meta, files.glyphs);
    const [run, fill, manual] = renderText(font, 'ab').elements;
    if (run?.kind !== 'stroke' || fill?.kind !== 'fill' || manual?.kind !== 'stroke') {
      throw new Error('unexpected kinds');
    }
    expect(run.color).toEqual({ rgb: [255, 0, 0], name: '#ff0000' });
    expect(fill.color).toEqual({ rgb: [0, 255, 0], name: '#00ff00' });
    expect(run.polylines).toHaveLength(1);
    expect(run.polylines[0]!.length).toBeGreaterThan(20);
    // the flattened curve is within 0.1 px of the true midpoint (50, 75) px
    const mid = run.polylines[0]!.reduce((a, p) => (p.y > a.y ? p : a));
    expect(Math.abs(mid.y - 75 * PX)).toBeLessThan(0.1 * PX);
    expect(fill.rings).toHaveLength(1);
    expect(fill.rings[0]!.length).toBeGreaterThan(20);
    // b sits at x = 10 px (a's advance); manual stitch takes the subpath's vertices only
    expect(manual.params.method).toBe('manual');
    expect(manual.polylines).toHaveLength(1);
    expect(manual.polylines[0]).toHaveLength(2);
    close(manual.polylines[0]![0]!.x, 10 * PX);
    close(manual.polylines[0]![1]!.x, 110 * PX);
  });
});

describe('renderText command points (F16)', () => {
  it("circular_3letters_monogram '[AB': the [ satin's endCommandPoint is transformed like its geometry", () => {
    const opts: RenderOptions = { scale: 1.2, originMM: { x: 3, y: -4 } };
    const r = renderText(monogram, '[AB', opts);
    const pg = layoutText(monogram, '[AB', opts).glyphs.find((g) => g.glyph.name === '[')!;
    const g = r.glyphs.find((x) => x.name === '[')!;
    const k = pg.glyph.elements.findIndex((e) => e.kind === 'satin' && e.endingPoint);
    expect(k).toBeGreaterThanOrEqual(0);
    const el = pg.glyph.elements[k]!;
    if (el.kind !== 'satin') throw new Error('not a satin');
    const e = r.elements[g.firstElement + k]!;
    if (e.kind !== 'satin') throw new Error('not a satin');
    const s = 1.2 * PX;
    const at = ([x, y]: [number, number]) => ({
      x: 3 + s * (x + pg.x),
      y: -4 + s * (y + pg.y),
    });
    const end = e.endCommandPoint!;
    close(end.x, at(el.endingPoint!).x);
    close(end.y, at(el.endingPoint!).y);
    expect(e.startCommandPoint).toBeUndefined();
    const src = pg.glyph.subpaths[k]![0]!.start;
    close(e.subpaths[0]!.start.x, at([src.x, src.y]).x);
    close(e.subpaths[0]!.start.y, at([src.x, src.y]).y);
  });
});

describe('renderText starting points (#46)', () => {
  // No bundled font has a starting_point command, so '[' gets one in place of its ending point.
  const files = structuredClone(bundledFiles('circular_3letters_monogram')) as {
    meta: unknown;
    glyphs: { variants: { ltr: { name: string; elements: Record<string, unknown>[] }[] } };
  };
  const bracket = files.glyphs.variants.ltr.find((g) => g.name === '[')!;
  const k = bracket.elements.findIndex((e) => e.kind === 'satin' && e.endingPoint);
  bracket.elements[k]!.startingPoint = bracket.elements[k]!.endingPoint;
  delete bracket.elements[k]!.endingPoint;
  const font = loadFont(files.meta, files.glyphs);

  it("transforms a satin's startCommandPoint like its geometry, and leaves the end unset", () => {
    const opts: RenderOptions = { scale: 0.8, originMM: { x: -2, y: 6 } };
    const r = renderText(font, '[A', opts);
    const pg = layoutText(font, '[A', opts).glyphs.find((g) => g.glyph.name === '[')!;
    const el = pg.glyph.elements[k]!;
    if (el.kind !== 'satin') throw new Error('not a satin');
    const e = r.elements[r.glyphs.find((x) => x.name === '[')!.firstElement + k]!;
    if (e.kind !== 'satin') throw new Error('not a satin');
    const [x, y] = el.startingPoint!;
    close(e.startCommandPoint!.x, -2 + 0.8 * PX * (x + pg.x));
    close(e.startCommandPoint!.y, 6 + 0.8 * PX * (y + pg.y));
    expect(e.endCommandPoint).toBeUndefined();
  });
});

describe('renderText trims (L§2.5, indexed by our glyph list)', () => {
  it("'Hi Hen\\nAB': trim 3, 2, 1 and 0", () => {
    const at = (trimOption: 0 | 1 | 2 | 3) => renderText(caffeine, 'Hi Hen\nAB', { trimOption });
    const r3 = at(3);
    expect(trimCount(r3)).toBe(7);
    expect(trimmedGlyphs(r3)).toEqual(['H', 'i', 'H', 'e', 'n', 'A', 'B']);
    expect(trimmedGlyphs(at(2))).toEqual(['i', 'n']);
    expect(trimCount(at(2))).toBe(2);
    expect(trimmedGlyphs(at(1))).toEqual(['n']);
    expect(trimCount(at(1))).toBe(1);
    expect(trimCount(at(0))).toBe(0);
    expect(trimCount(renderText(caffeine, 'Hi Hen\nAB'))).toBe(0);
  });

  it('the trim goes on the glyph’s last element only', () => {
    const r = renderText(caffeine, 'Hi', { trimOption: 3 });
    const flags = r.elements.map((e) => e.trimAfter === true);
    const lasts = r.glyphs.map((g) => g.endElement - 1);
    flags.forEach((f, i) => expect(f).toBe(lasts.includes(i)));
  });

  it('back-and-forth: per-word and per-line trims follow stitch order, not reading order', () => {
    const words = renderText(caffeine, 'AB CD\nEF GH', { trimOption: 2, backAndForth: true });
    expect(words.glyphs.map((g) => g.name)).toEqual(['A', 'B', 'C', 'D', 'H', 'G', 'F', 'E']);
    expect(trimmedGlyphs(words)).toEqual(['B', 'D', 'G']);
    const lines = renderText(caffeine, 'AB\nCD\nEF', { trimOption: 1, backAndForth: true });
    expect(lines.glyphs.map((g) => g.name)).toEqual(['A', 'B', 'D', 'C', 'E', 'F']);
    expect(trimmedGlyphs(lines)).toEqual(['B', 'C']);
  });

  it("a synthetic ligature Th in 'The cat', trim 2: one trim, on e", () => {
    const font = syntheticFont({ glyphs: ['Th', 'T', 'h', 'e', 'c', 'a', 't'] });
    const r = renderText(font, 'The cat', { trimOption: 2 });
    expect(r.glyphs.map((g) => g.name)).toEqual(['Th', 'e', 'c', 'a', 't']);
    expect(trimCount(r)).toBe(1);
    expect(trimmedGlyphs(r)).toEqual(['e']);
  });

  it("keeps a bundle element's own trimAfter and stopAfter", () => {
    const files = syntheticFiles({ glyphs: ['a', 'b'] });
    const g = files.glyphs as { variants: { ltr: { elements: Record<string, unknown>[] }[] } };
    g.variants.ltr[0]!.elements[0]!['trimAfter'] = true;
    g.variants.ltr[1]!.elements[0]!['stopAfter'] = true;
    const r = renderText(loadFont(files.meta, files.glyphs), 'ab');
    expect(r.elements.map((e) => [e.trimAfter, e.stopAfter])).toEqual([
      [true, undefined],
      [undefined, true],
    ]);
  });

  it('rejects an unknown trim option', () => {
    expect(() => renderText(caffeine, 'H', { trimOption: 4 as 3 })).toThrow(InvalidPlanError);
  });
});

describe('renderText plans', () => {
  const plan = (r: RenderedText) =>
    assemblePlan(stitchElements(r.elements, geom, r.fillFrame).flat());

  it("caffeine_KOR 'Hen' stitches to a valid plan", () => {
    const p = plan(renderText(caffeine, 'Hen'));
    expect(validatePlan(p)).toHaveLength(1);
    expect(p.records.filter((x) => x.cmd === 'stitch').length).toBeGreaterThan(100);
  });

  it("circular_3letters_monogram '(ABC' stitches to a valid plan with 4 colour blocks (L§6.2)", () => {
    const p = plan(renderText(monogram, '(ABC'));
    expect(validatePlan(p)).toHaveLength(4);
    expect(p.threads.map((t) => t.name)).toEqual(['#0a55a3', '#4e2990', '#2584bb', '#4e2990']);
  });

  it("circular_3letters_monogram '}AB' stitches its tatami frame in the text's fill frame", () => {
    const r = renderText(monogram, '}AB', { scale: 0.8, originMM: { x: -40, y: 20 } });
    expect(r.elements.some((e) => e.kind === 'fill')).toBe(true);
    const p = plan(r);
    expect(validatePlan(p).length).toBeGreaterThan(0);
    // every stitch lies inside the rendered bounds (0.1 mm records, 1 mm of slack for compensation)
    const [x0, y0, x1, y1] = r.boundsMM!;
    for (const rec of p.records.filter((x) => x.cmd === 'stitch')) {
      expect(rec.x / 10).toBeGreaterThan(x0 - 1);
      expect(rec.x / 10).toBeLessThan(x1 + 1);
      expect(rec.y / 10).toBeGreaterThan(y0 - 1);
      expect(rec.y / 10).toBeLessThan(y1 + 1);
    }
  });

  // F13 pinned outcome: scale 100 (50 × caffeine_KOR's max; 'H' is about 1.7 m tall) only warns.
  // The satin and fill work budgets are not reached: the plan is valid, about 945 000 records.
  // The satin budget first refuses this glyph somewhere between scale 100 and 1000.
  it("caffeine_KOR 'H' at scale 100 warns scale-above-max and still stitches a valid plan", () => {
    const r = renderText(caffeine, 'H', { scale: 100 });
    expect(r.warnings).toEqual([{ code: 'scale-above-max', scale: 100, maxScale: 2 }]);
    const p = plan(r);
    expect(validatePlan(p)).toHaveLength(1);
    expect(p.records.length).toBeGreaterThan(500_000);
  });

  // #48: sacramarif 'l' is running stitch; at scale 1e5 it was about 2.5 million stitches.
  it("sacramarif 'l' at scale 1e5 hits the running stitch work budget", () => {
    const r = renderText(bundledFont('sacramarif'), 'l', { scale: 1e5 });
    expect(() => plan(r)).toThrow(/^running stitch: too much work/);
  });

  it("caffeine_KOR 'H' at scale 1000 hits the satin work budget", () => {
    const r = renderText(caffeine, 'H', { scale: 1000 });
    // One plan, both checks (#46: it used to plan twice).
    let error: unknown;
    try {
      plan(r);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(InvalidPlanError);
    expect((error as Error).message).toMatch(/^satin: too much work/);
  });
});

describe('renderText validation and warnings (Review Focus 3)', () => {
  it('throws InvalidPlanError for a zero, negative or non-finite scale', () => {
    for (const scale of [0, -1, NaN, Infinity]) {
      expect(() => renderText(caffeine, 'H', { scale })).toThrow(InvalidPlanError);
    }
  });

  it('throws InvalidPlanError for a non-finite origin', () => {
    expect(() => renderText(caffeine, 'H', { originMM: { x: NaN, y: 0 } })).toThrow(
      InvalidPlanError,
    );
    expect(() => renderText(caffeine, 'H', { originMM: { x: 0, y: Infinity } })).toThrow(
      InvalidPlanError,
    );
  });

  it('warns below the min scale and still renders', () => {
    const r = renderText(caffeine, 'H', { scale: 0.5 });
    expect(r.warnings).toEqual([{ code: 'scale-below-min', scale: 0.5, minScale: 0.8 }]);
    expect(r.elements.length).toBeGreaterThan(0);
  });

  it('warns above the max scale and still renders', () => {
    const r = renderText(caffeine, 'H', { scale: 2.5 });
    expect(r.warnings).toEqual([{ code: 'scale-above-max', scale: 2.5, maxScale: 2 }]);
    expect(r.elements.length).toBeGreaterThan(0);
  });

  it('allows 1e-9 of slack outside the scale range, and no more', () => {
    const codes = (scale: number) =>
      renderText(caffeine, 'H', { scale }).warnings.map((w) => w.code);
    expect(codes(0.8)).toEqual([]);
    expect(codes(2)).toEqual([]);
    expect(codes(0.8 - 5e-10)).toEqual([]);
    expect(codes(2 + 5e-10)).toEqual([]);
    expect(codes(0.8 - 2e-9)).toEqual(['scale-below-min']);
    expect(codes(2 + 2e-9)).toEqual(['scale-above-max']);
  });

  it('throws for a NaN letter spacing and renders a negative one', () => {
    expect(() => renderText(caffeine, 'Hi', { letterSpacingMM: NaN })).toThrow(InvalidPlanError);
    const r = renderText(caffeine, 'Hi', { letterSpacingMM: -5 });
    expect(r.glyphs.map((g) => g.name)).toEqual(['H', 'i']);
    expect(r.warnings).toEqual([]);
  });

  it("'H€' warns once about the missing €", () => {
    const r = renderText(caffeine, 'H€');
    expect(r.warnings).toEqual([{ code: 'missing-glyphs', chars: ['€'] }]);
    expect(r.glyphs.map((g) => g.name)).toEqual(['H']);
  });

  it('lists each missing character once, in first-seen order, in one warning', () => {
    const r = renderText(caffeine, '€H¤ €¤€');
    expect(r.warnings).toEqual([{ code: 'missing-glyphs', chars: ['€', '¤'] }]);
    // layoutText keeps every occurrence, in text order
    expect(layoutText(caffeine, '€H¤ €¤€').missing).toEqual(['€', '¤', '€', '¤', '€']);
  });

  it('throws InvalidPlanError when finite but huge inputs give non-finite bounds', () => {
    expect(() => renderText(caffeine, 'H', { scale: 1e308 })).toThrow(InvalidPlanError);
    expect(() => renderText(caffeine, 'Hi', { letterSpacingMM: 1e308 })).toThrow(InvalidPlanError);
    expect(() =>
      renderText(caffeine, 'Hi', {
        path: {
          points: [
            { x: 0, y: 0 },
            { x: 1e308, y: 0 },
          ],
        },
      }),
    ).toThrow(InvalidPlanError);
  });

  it("'' renders nothing: no elements, null bounds, no warnings", () => {
    const r = renderText(caffeine, '');
    expect(r.elements).toEqual([]);
    expect(r.glyphs).toEqual([]);
    expect(r.boundsMM).toBeNull();
    expect(r.warnings).toEqual([]);
  });
});

describe('renderText along a path (L§2.8, Task 11)', () => {
  const line = (x0: number, y0: number, x1: number, y1: number): Pt[] => [
    { x: x0, y: y0 },
    { x: x1, y: y1 },
  ];
  /** Every point of glyph `n`'s elements in `a` equals the same point in `b` plus (dx, dy). */
  function shifted(a: RenderedText, b: RenderedText, n: number, dx: number, dy: number): void {
    const ga = a.glyphs[n]!;
    const gb = b.glyphs[n]!;
    expect(ga.name).toBe(gb.name);
    for (let k = ga.firstElement; k < ga.endElement; k++) {
      const pa = points(a.elements[k]!);
      const pb = points(b.elements[k - ga.firstElement + gb.firstElement]!);
      expect(pa).toHaveLength(pb.length);
      pa.forEach((q, i) => {
        close(q.x, pb[i]!.x + dx);
        close(q.y, pb[i]!.y + dy);
      });
    }
  }
  const synth = syntheticFont({ glyphs: ['A'] });

  it("defaults to 'left' and 'above': a straight path moves the line's bottom-left to its start", () => {
    const plain = renderText(caffeine, 'AB');
    const r = renderText(caffeine, 'AB', { path: { points: line(0, 0, 200, 0) } });
    const [left, , , bottom] = layoutText(caffeine, 'AB').lines[0]!.bbox;
    expect(r.glyphs.map((g) => g.name)).toEqual(['A', 'B']);
    for (const n of [0, 1]) shifted(r, plain, n, -left * PX, -bottom * PX);
    expect(r.warnings).toEqual([]);
  });

  it('walks a back-and-forth line in reading order and maps matrices back by glyph identity', () => {
    // Line 0 is empty, so 'AB' is the odd line: reversed variant, stitched B then A.
    const opts: RenderOptions = { backAndForth: true };
    const plain = renderText(caffeine, '\nAB', opts);
    const r = renderText(caffeine, '\nAB', {
      ...opts,
      path: { points: line(0, 0, 100, 0), position: 'stretch' },
    });
    expect(r.glyphs.map((g) => g.name)).toEqual(['B', 'A']);
    const [left, , right, bottom] = layoutText(caffeine, '\nAB', opts).lines[0]!.bbox;
    // One word of two glyphs: all the slack goes into the one gap, after A.
    const slack = 100 - (right - left) * PX;
    shifted(r, plain, 1, -left * PX, -bottom * PX); // A
    shifted(r, plain, 0, -left * PX + slack, -bottom * PX); // B
  });

  it("counts a trailing word with no glyph as a 'stretch' gap, as upstream's empty word group", () => {
    // '¤' has no glyph and the font no default glyph, so word 2 is empty. A sits at 0 and 30 px.
    const text = 'A A ¤';
    const plain = renderText(synth, text);
    const r = renderText(synth, text, {
      path: { points: line(0, 0, 100, 0), position: 'stretch' },
    });
    // 1 glyph gap + 2 word gaps; the second A gets its glyph gap and word 0's gap.
    const s = (100 - 40 * PX) / 3;
    shifted(r, plain, 0, 0, -10 * PX);
    shifted(r, plain, 1, 2 * s, -10 * PX);
  });

  it('rotates glyphs and keeps boundsMM on the rotated bboxes', () => {
    // A vertical path turns the glyph 90°: its bottom-left (0, 10 px) goes to (0, 0).
    const r = renderText(synth, 'A', { path: { points: line(0, 0, 0, 100) } });
    const e = r.elements[0]!;
    if (e.kind !== 'stroke') throw new Error('synthetic glyphs are strokes');
    const s = 10 * PX;
    expect(e.polylines).toHaveLength(1);
    const [a, b] = e.polylines[0]!;
    close(a!.x, s);
    close(a!.y, 0);
    close(b!.x, s);
    close(b!.y, s);
    const [x0, y0, x1, y1] = r.boundsMM!;
    close(x0, 0);
    close(y0, 0);
    close(x1, s);
    close(y1, s);
  });

  it('puts line 1 on the path offset by (leadingPx + lineHeightMM) × scale × PX (upstream quirk)', () => {
    const r = renderText(
      synth,
      'A\nA',
      { lineHeightMM: 2, scale: 1.5, path: { points: line(0, 0, 100, 0) } },
      geom,
    );
    const k = 1.5 * PX;
    // The glyph's stroke is its bbox top, 10 px above the bottom that sits on the path.
    const ys = r.elements.map((e) => (e.kind === 'stroke' ? e.polylines[0]![0]!.y : NaN));
    close(ys[0]!, -10 * k);
    close(ys[1]!, (100 + 2) * k - 10 * k);
  });

  it('throws InvalidPlanError for two lines of path text without geom', () => {
    expect(() => renderText(synth, 'A\nA', { path: { points: line(0, 0, 100, 0) } })).toThrow(
      InvalidPlanError,
    );
  });

  it("ignores originMM: the path places the text, even with 'baseline'", () => {
    const path = { points: line(3, 4, 100, 4), vertical: 'baseline' as const };
    const a = renderText(caffeine, 'AB', { path });
    const b = renderText(caffeine, 'AB', { path, originMM: { x: 10, y: 5 } });
    expect(b.elements).toEqual(a.elements);
    expect(b.boundsMM).toEqual(a.boundsMM);
    // the fill frame does not move with originMM either: fills phase as at the origin
    expect(a.fillFrame).toEqual({ originMM: { x: 0, y: 0 }, pxPerMM: 96 / 25.4 });
    expect(b.fillFrame).toEqual(a.fillFrame);
    // 'baseline' puts the glyph origin row (y 0) on the path
    const plain = renderText(caffeine, 'AB');
    const [left] = layoutText(caffeine, 'AB').lines[0]!.bbox;
    shifted(a, plain, 0, 3 - left * PX, 4);
  });

  it("warns 'path-too-short' with the text and path lengths when the text overflows", () => {
    const r = renderText(synth, 'A', { path: { points: line(0, 0, 1, 0) } });
    expect(r.warnings).toEqual([
      { code: 'path-too-short', textMM: expect.closeTo(10 * PX, 12), pathMM: 1 },
    ]);
    expect(renderText(synth, 'A', { path: { points: line(0, 0, 3, 0) } }).warnings).toEqual([]);
  });

  it('throws InvalidPlanError for a path of one point or a non-finite point', () => {
    expect(() => renderText(synth, 'A', { path: { points: [{ x: 0, y: 0 }] } })).toThrow(
      InvalidPlanError,
    );
    expect(() => renderText(synth, 'A', { path: { points: line(0, 0, NaN, 0) } })).toThrow(
      InvalidPlanError,
    );
  });
});
