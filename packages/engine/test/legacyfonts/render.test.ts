// renderLegacyText (Task 7): a string in one of legacy fonts, placed with the shared canvas placement
// (placeText) and stitched through algorithm 7 (outlineToElements), with real fonts and GEOS.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FABRICS } from '../../src/design/fabrics';
import { stitchElements, type EngineElement } from '../../src/elements/sequence';
import { InvalidPlanError } from '../../src/errors';
import { DEFAULT_FRAME } from '../../src/fill/types';
import type { Pt } from '../../src/geometry/point';
import { loadLegacyFont, type LegacyFont } from '../../src/legacyfonts/glyphSource';
import {
  clearLegacyTextCache,
  renderLegacyText,
  renderLegacyTextDetailed,
  setLegacyTextHooks,
  type LegacyRenderOptions,
} from '../../src/legacyfonts/render';
import { similarity, transformElement } from '../../src/legacyfonts/similarity';
import { legacyMinSizeMM } from '../../src/legacyfonts/minSize';
import { loadOutlineLibs, OUTLINE_DEFAULTS, outlineToElements } from '../../src/outline';
import { coverageBandMM, measureCoverage } from '../../src/outline/coverage';
import { setOutlineEmitHooks } from '../../src/outline/emit';
import { prepareOutline } from '../../src/outline/skeleton';
import type { Thread } from '../../src/plan/types';
import { assemblePlan } from '../../src/stitchPlan/assemble';
import { useCountingGeom } from '../helpers/countingGeom';

const PUBLIC = fileURLToPath(new URL('../../../../apps/web/public/', import.meta.url));
const fonts = new Map<string, LegacyFont>();
async function font(id: string): Promise<LegacyFont> {
  let f = fonts.get(id);
  if (f === undefined) {
    f = await loadLegacyFont(id, new Uint8Array(readFileSync(`${PUBLIC}fonts/legacy/${id}.woff2`)));
    fonts.set(id, f);
  }
  return f;
}

const ctx = useCountingGeom();
let fredoka: LegacyFont;
let greatVibes: LegacyFont;
beforeAll(async () => {
  await loadOutlineLibs();
  fredoka = await font('fredoka');
  greatVibes = await font('great-vibes');
});
afterEach(() => setLegacyTextHooks(undefined));

type Satin = Extract<EngineElement, { kind: 'satin' }>;

const RED: Thread = { rgb: [200, 0, 0], name: 'red' };
const OPTS: LegacyRenderOptions = { sizeMM: 30, fabric: FABRICS.woven, color: RED };
const render = (f: LegacyFont, text: string, over: Partial<LegacyRenderOptions> = {}) =>
  renderLegacyText(f, text, { ...OPTS, ...over }, ctx.geom());

/** Every geometry vertex of an element (fill rings, satin subpaths, stroke polylines). */
function pointsOf(e: EngineElement): Pt[] {
  if (e.kind === 'fill') return e.rings.flat();
  if (e.kind === 'stroke') return e.polylines.flat();
  return e.subpaths.flatMap((sp) => [sp.start, ...sp.segments.map((s) => s.to)]);
}

const xs = (els: EngineElement[]): number[] => els.flatMap(pointsOf).map((p) => p.x);

describe('renderLegacyText', () => {
  it('renders Hen in fredoka to elements that plan without NaN', () => {
    const r = render(fredoka, 'Hen');
    expect(r.elements.length).toBeGreaterThan(0);
    const groups = stitchElements(r.elements, ctx.geom(), DEFAULT_FRAME).flat();
    const plan = assemblePlan(groups);
    expect(plan.records.length).toBeGreaterThan(0);
    for (const rec of plan.records) {
      expect(Number.isFinite(rec.x) && Number.isFinite(rec.y)).toBe(true);
    }
    expect(r.warnings.filter((w) => w.code === 'missing-glyphs')).toEqual([]);
  }, 60_000);

  it('gives bounds about as wide as the advance of the text', () => {
    const r = render(fredoka, 'Hen');
    expect(r.boundsMM).not.toBeNull();
    const [x0, , x1] = r.boundsMM!;
    const want = fredoka.advanceEm('Hen') * 30;
    expect(Math.abs(x1 - x0 - want) / want).toBeLessThan(0.02);
  });

  it('centres the ink of a straight line on originMM, as the canvas centres its ink box', () => {
    const r = render(fredoka, 'Hen', { originMM: { x: 5, y: -3 } });
    const pts = r.elements.flatMap(pointsOf);
    const [x0, x1] = [Math.min(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.x))];
    const [y0, y1] = [Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.y))];
    // element geometry is the outline, give or take satin rungs reaching rungExtendMM past it
    expect(Math.abs((x0 + x1) / 2 - 5)).toBeLessThan(0.15);
    expect(Math.abs((y0 + y1) / 2 + 3)).toBeLessThan(0.15);
    // and its width is the ink width: the advance less fredoka's side bearings (~4 %)
    const ink = (x1 - x0) / (fredoka.advanceEm('Hen') * 30);
    expect(ink).toBeGreaterThan(0.94);
    expect(ink).toBeLessThan(0.98);
  });

  it('turns a fill with its glyph: a moved fill equals the fill of the moved outline', () => {
    const g = ctx.geom();
    const bar = [
      { x: 0, y: 0 },
      { x: 12, y: 0 },
      { x: 12, y: 9 },
      { x: 0, y: 9 },
    ];
    const opts = { fabric: FABRICS.woven, color: RED, mode: 'fill' as const };
    const m = similarity(1, 0.5, { x: 3, y: -2 });
    const moved = bar.map((p) => ({
      x: Math.cos(0.5) * p.x - Math.sin(0.5) * p.y + 3,
      y: Math.sin(0.5) * p.x + Math.cos(0.5) * p.y - 2,
    }));
    const a = outlineToElements([bar], opts, g).elements;
    const b = outlineToElements([moved], opts, g).elements;
    expect(a.length).toBe(1);
    expect(b.length).toBe(1);
    const t = transformElement(a[0]!, m, RED);
    if (t.kind !== 'fill' || b[0]!.kind !== 'fill') throw new Error('expected fills');
    // The skeleton (and so the fill's axis) of the moved bar comes from its own triangulation,
    // so the two agree to a fraction of a degree; the wrong sign would be 57° out.
    const diff = Math.abs(t.params.angleDeg - b[0]!.params.angleDeg) % 180;
    expect(Math.min(diff, 180 - diff)).toBeLessThan(0.5);
  });

  it("stitches a glyph's fills the same wherever the glyph sits (Task 9 I5)", () => {
    // Fill rows sit on a grid; anchored to the frame they fall differently on a moved glyph, so
    // the coverage emit checked at the cached pose was not what shipped. Each legacy-font fill carries its
    // own grid origin, moved with it.
    const at = (originMM: Pt) => {
      const r = render(fredoka, 'Hen', { sizeMM: 25, originMM });
      const fills = r.elements.filter((e) => e.kind === 'fill');
      expect(fills.length).toBeGreaterThan(0);
      return stitchElements(fills, ctx.geom(), DEFAULT_FRAME).map((gs) =>
        gs.flatMap((g) => g.stitches.map((q) => ({ x: q.x - originMM.x, y: q.y - originMM.y }))),
      );
    };
    const a = at({ x: 0, y: 0 });
    const b = at({ x: 5.37, y: -2.11 });
    expect(b.length).toBe(a.length);
    b.forEach((stitches, i) => {
      expect(stitches.length).toBe(a[i]!.length);
      stitches.forEach((q, k) => {
        expect(q.x).toBeCloseTo(a[i]![k]!.x, 4);
        expect(q.y).toBeCloseTo(a[i]![k]!.y, 4);
      });
    });
  });

  it('plans each glyph at the exact size, so what ships is what emit checked (Task 9 I5)', async () => {
    // ultra W on knit at 2 × min, 15.163 mm: planned at the rounded 15.2 mm, its last satin
    // stitch fell short of the satin's 6.35 mm end and passed emit's check (6.61 mm); scaled to
    // 15.163 mm it landed on the end (7.242 > 6 + 2 × 0.45 + 0.1).
    const r = renderLegacyText(
      await font('ultra'),
      'W',
      { sizeMM: 15.163002274450342, fabric: FABRICS.knit, color: RED },
      ctx.geom(),
    );
    const groups = stitchElements(r.elements, ctx.geom(), DEFAULT_FRAME);
    r.elements.forEach((e, i) => {
      if (e.kind !== 'satin') return;
      const max = FABRICS.knit.satMax + e.params.pullCompMM[0] + e.params.pullCompMM[1] + 0.1;
      for (const g of groups[i]!) {
        for (let k = 1; k < g.stitches.length; k++) {
          const a = g.stitches[k - 1]!;
          const b = g.stitches[k]!;
          expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThanOrEqual(max);
        }
      }
    });
  });

  it('moves each unit by whole steps of the outline grid, so it ships in the outline it was planned in (Task 9 I5)', () => {
    // The prepared outline is snapped to OUTLINE_PRECISION_MM at the origin. A unit moved off that
    // grid snaps to a different outline: yellowtail's word at woven-min had an end rung whose
    // midpoint was inside the outline it was planned in and 1 µm outside the one it shipped in.
    const outline = (originMM: Pt): Pt[][] => {
      const r = renderLegacyTextDetailed(fredoka, 'K', { ...OPTS, originMM }, ctx.geom(), true);
      return prepareOutline(r.units[0]!.rings, ctx.geom()).flatMap((q) => [q.shell, ...q.holes]);
    };
    const a = outline({ x: 0, y: 0 });
    const b = outline({ x: 3.14159265, y: -2.71828183 });
    expect(b.map((r) => r.length)).toEqual(a.map((r) => r.length));
    // One translation for every vertex: the same outline, moved. Off the grid each vertex snaps its
    // own way (by up to 0.5 µm); on it only a vertex at an exact half step can round the other way,
    // by one whole step.
    const d = { x: b[0]![0]!.x - a[0]![0]!.x, y: b[0]![0]!.y - a[0]![0]!.y };
    const wholeSteps = (v: number): boolean =>
      Math.abs(v) <= 1e-3 + 1e-9 && Math.abs(v * 1e3 - Math.round(v * 1e3)) < 1e-6;
    let moved = 0;
    b.forEach((ring, i) =>
      ring.forEach((q, k) => {
        const dev = { x: q.x - a[i]![k]!.x - d.x, y: q.y - a[i]![k]!.y - d.y };
        expect(wholeSteps(dev.x) && wholeSteps(dev.y)).toBe(true);
        if (Math.hypot(dev.x, dev.y) > 1e-9) moved++;
      }),
    );
    expect(moved).toBeLessThan(b.flat().length / 10);
  });

  it('lists one glyph per character with contiguous element ranges covering every element', () => {
    const r = render(fredoka, 'Hen');
    expect(r.glyphs.map((g) => g.ch)).toEqual(['H', 'e', 'n']);
    let next = 0;
    for (const g of r.glyphs) {
      expect(g.firstElement).toBe(next);
      expect(g.endElement).toBeGreaterThan(g.firstElement);
      next = g.endElement;
    }
    expect(next).toBe(r.elements.length);
  });

  it('gives nothing, and no throw, for empty or blank text', () => {
    for (const t of ['', '   ']) {
      const r = render(fredoka, t);
      expect(r.elements).toEqual([]);
      expect(r.boundsMM).toBeNull();
      expect(r.warnings).toEqual([]);
    }
  });

  it('leaves an advance-only gap and one missing-glyphs warning for a character the font lacks', () => {
    for (const arch of [0, 30]) {
      const r = render(fredoka, 'a☃b☃', { arch });
      expect(r.warnings.filter((w) => w.code === 'missing-glyphs')).toEqual([
        { code: 'missing-glyphs', chars: ['☃'] },
      ]);
      if (arch !== 0) continue;
      const a = r.glyphs.find((g) => g.ch === 'a')!;
      const b = r.glyphs.find((g) => g.ch === 'b')!;
      const aMax = Math.max(...xs(r.elements.slice(a.firstElement, a.endElement)));
      const bMin = Math.min(...xs(r.elements.slice(b.firstElement, b.endElement)));
      expect(bMin).toBeGreaterThan(aMax + 0.5 * fredoka.advanceEm(' ') * 30);
    }
  });

  it('unions a script word, so touching letters stitch as fewer parts than letters', () => {
    const r = render(greatVibes, 'minimum');
    expect(r.stats.parts).toBeLessThan('minimum'.length);
    expect(r.elements.length).toBeGreaterThan(0);
  }, 60_000);

  it('is deterministic, and a repeated call does no GEOS work', () => {
    clearLegacyTextCache();
    const first = JSON.stringify(render(fredoka, 'Kiwi', { arch: 40 }));
    const before = ctx.calls();
    const second = JSON.stringify(render(fredoka, 'Kiwi', { arch: 40 }));
    expect(ctx.calls()).toBe(before);
    expect(second).toBe(first);
  }, 60_000);

  it('keeps a script word cached when text before or after it moves it (fix round 1)', () => {
    clearLegacyTextCache();
    render(greatVibes, 'minimum');
    render(greatVibes, 'x');
    for (const text of ['minimum x', 'x minimum', 'x x minimum']) {
      const before = ctx.calls();
      const warm = JSON.stringify(render(greatVibes, text));
      expect(ctx.calls(), text).toBe(before);
      // and the hit is exactly what a cold render computes
      clearLegacyTextCache();
      expect(JSON.stringify(render(greatVibes, text)), text).toBe(warm);
      render(greatVibes, 'minimum');
      render(greatVibes, 'x');
    }
    // a new origin moves every word too
    const before = ctx.calls();
    render(greatVibes, 'minimum', { originMM: { x: 12.345, y: -6.789 } });
    expect(ctx.calls()).toBe(before);
  }, 120_000);

  it('gives the same result with a cold cache as with a warm one', () => {
    const warm = JSON.stringify(render(fredoka, 'Kiwi', { arch: 40, sizeMM: 30.04 }));
    clearLegacyTextCache();
    const cold = JSON.stringify(render(fredoka, 'Kiwi', { arch: 40, sizeMM: 30.04 }));
    expect(cold).toBe(warm);
  }, 60_000);

  it('puts arched glyphs on a circle', () => {
    const text = 'oooooooo';
    const r = render(fredoka, text, { arch: 60, sizeMM: 20 });
    expect(r.glyphs.length).toBe(text.length);
    const cs = r.glyphs.map((g) => {
      const pts = r.elements.slice(g.firstElement, g.endElement).flatMap(pointsOf);
      return {
        x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
        y: pts.reduce((s, p) => s + p.y, 0) / pts.length,
      };
    });
    // Kåsa fit: x² + y² + D x + E y + F = 0 by least squares (normal equations).
    const rows = cs.map((p) => [p.x, p.y, 1, -(p.x * p.x + p.y * p.y)]);
    const A = [0, 1, 2].map((i) =>
      [0, 1, 2].map((j) => rows.reduce((s, r) => s + r[i]! * r[j]!, 0)),
    );
    const b = [0, 1, 2].map((i) => rows.reduce((s, r) => s + r[i]! * r[3]!, 0));
    const [D, E, F] = solve3(A, b);
    const cx = -D / 2;
    const cy = -E / 2;
    const R = Math.sqrt(cx * cx + cy * cy - F);
    const residual = Math.max(...cs.map((p) => Math.abs(Math.hypot(p.x - cx, p.y - cy) - R)));
    expect(residual).toBeLessThan(0.1);
    // the letters really are spread round an arc, not on a line
    expect(R).toBeLessThan(1000);
  }, 60_000);

  it('arched glyphs cover their outline as placed as well as upright (#59)', async () => {
    // Coverage and too-small-to-fill are checked with the glyph upright; on an arch it is moved
    // rigidly, so its stitches cover the placed outline as they cover the upright one. The full
    // corpus string at woven min, arch 150, on 74 fonts (Dec 23): no unit under the gate, the
    // lowest IoU 0.900 both ways. Here two fonts, one script.
    const fab = FABRICS.woven;
    for (const id of ['fredoka', 'courgette']) {
      const f = await font(id);
      const sizeMM = legacyMinSizeMM(id, fab)!;
      const lowest = (arch: number): number => {
        clearLegacyTextCache();
        const { result: r, units } = renderLegacyTextDetailed(
          f,
          'AaGgKkMmQqRrSsWw&@',
          { sizeMM, fabric: fab, color: RED, arch },
          ctx.geom(),
          true,
        );
        const groups = stitchElements(r.elements, ctx.geom(), DEFAULT_FRAME);
        let min = 1;
        for (const u of units) {
          const first = r.glyphs[u.first]!.firstElement;
          const end = r.glyphs[u.end - 1]!.endElement;
          if (end === first) continue;
          const lines = groups
            .slice(first, end)
            .flat()
            .map((g) => g.stitches.map((q) => ({ x: q.x, y: q.y })));
          const parts = prepareOutline(u.rings, ctx.geom());
          min = Math.min(min, measureCoverage(lines, parts, coverageBandMM(fab), ctx.geom()).iou);
        }
        return min;
      };
      const upright = lowest(0);
      const arched = lowest(150);
      expect(arched, id).toBeGreaterThanOrEqual(OUTLINE_DEFAULTS.coverageIouMin);
      expect(Math.abs(arched - upright), id).toBeLessThan(0.05);
    }
  }, 120_000);

  it('arched glyphs keep their satins: each is the upright satin turned, and stitches as one (#59)', () => {
    const text = 'oooooooo';
    const flat = render(fredoka, text, { sizeMM: 20 });
    const arched = render(fredoka, text, { arch: 60, sizeMM: 20 });
    const satinsOf = (r: ReturnType<typeof render>, i: number): Satin[] =>
      r.elements
        .slice(r.glyphs[i]!.firstElement, r.glyphs[i]!.endElement)
        .filter((e): e is Satin => e.kind === 'satin');
    const upright = satinsOf(flat, 0);
    expect(upright.length).toBeGreaterThan(0);
    const [p0, p1] = upright[0]!.params.pullCompMM;
    const longest = (groups: { stitches: Pt[] }[]): number => {
      let best = 0;
      for (const g of groups)
        for (let k = 1; k < g.stitches.length; k++)
          best = Math.max(
            best,
            Math.hypot(
              g.stitches[k]!.x - g.stitches[k - 1]!.x,
              g.stitches[k]!.y - g.stitches[k - 1]!.y,
            ),
          );
      return best;
    };
    const stitchCount = (els: EngineElement[]): number =>
      stitchElements(els, ctx.geom(), DEFAULT_FRAME)
        .flat()
        .reduce((n, g) => n + g.stitches.length, 0);
    const want = stitchCount(upright);
    const angles: number[] = [];
    for (let i = 0; i < text.length; i++) {
      const turned = satinsOf(arched, i);
      expect(turned.length).toBe(upright.length);
      turned.forEach((sat, k) => {
        // the same satin moved rigidly: every point keeps its distance from the satin's first point
        const a = pointsOf(upright[k]!);
        const b = pointsOf(sat);
        expect(b.length).toBe(a.length);
        for (let j = 1; j < a.length; j++) {
          const da = Math.hypot(a[j]!.x - a[0]!.x, a[j]!.y - a[0]!.y);
          const db = Math.hypot(b[j]!.x - b[0]!.x, b[j]!.y - b[0]!.y);
          expect(Math.abs(da - db)).toBeLessThan(2e-6);
        }
        expect(sat.params).toEqual(upright[k]!.params);
      });
      const first = (sp: Satin): number => {
        const [r0] = sp.subpaths;
        const end = r0!.segments[r0!.segments.length - 1]!.to;
        return Math.atan2(end.y - r0!.start.y, end.x - r0!.start.x);
      };
      angles.push(first(turned[0]!) - first(upright[0]!));
      // turned, they stitch as the upright satins do, and no stitch runs past satMax + both pulls
      const groups = stitchElements(turned, ctx.geom(), DEFAULT_FRAME).flat();
      expect(
        Math.abs(groups.reduce((n, g) => n + g.stitches.length, 0) - want),
      ).toBeLessThanOrEqual(Math.ceil(0.01 * want));
      expect(longest(groups)).toBeLessThanOrEqual(FABRICS.woven.satMax + p0 + p1 + 0.1);
    }
    // each letter is turned to its place on the arc, a little more than the one before
    const turns = angles.map((a) => Math.atan2(Math.sin(a), Math.cos(a)));
    for (let i = 1; i < turns.length; i++) expect(turns[i]!).toBeGreaterThan(turns[i - 1]!);
    expect(turns[turns.length - 1]! - turns[0]!).toBeGreaterThan(0.1);
  }, 60_000);

  it('counts cached glyphs against the per-design triangle budget', () => {
    const one = renderLegacyTextDetailed(fredoka, 'K', OPTS, ctx.geom()).triangles;
    expect(one).toBeGreaterThan(0);
    const two = renderLegacyTextDetailed(fredoka, 'KK', OPTS, ctx.geom()).triangles;
    expect(two).toBe(2 * one);
    setLegacyTextHooks({ maxTrianglesPerDesign: Math.floor(2.5 * one) });
    expect(() => render(fredoka, 'KK')).not.toThrow();
    expect(() => render(fredoka, 'KKK')).toThrow(/^outline too complex:/);
    expect(() => render(fredoka, 'KKK')).toThrow(InvalidPlanError);
  }, 60_000);

  it('throws the budget error for a glyph over the design budget before it is cached', () => {
    clearLegacyTextCache();
    setLegacyTextHooks({ maxTrianglesPerDesign: 10 });
    expect(() => render(fredoka, 'W')).toThrow(/^outline too complex:/);
    // #59: and nothing was cached: the next render stitches 'W' (a hit would time it as 0 ms)
    setLegacyTextHooks(undefined);
    let t = 0;
    const clock = () => ++t;
    const { units } = renderLegacyTextDetailed(fredoka, 'W', OPTS, ctx.geom(), true, clock);
    expect(units.map((u) => u.ms > 0)).toEqual([true]);
  }, 60_000);

  it.each(['fill too large: stub', 'satin: too much work: stub'])(
    "a stitcher's own budget (%s) reaches the caller as the outline budget (#58, #59)",
    (message) => {
      clearLegacyTextCache();
      setOutlineEmitHooks({
        pieces: () => {
          throw new InvalidPlanError(message);
        },
      });
      try {
        expect(() => render(fredoka, 'l')).toThrow(`outline too complex: ${message}`);
      } finally {
        setOutlineEmitHooks(undefined);
      }
    },
  );

  it('checks the design budget the same way cold and warm (#59)', () => {
    // A glyph so small that every part is dropped needs no triangles, so a budget of 0 fits it,
    // whether the glyph is stitched (cold) or read from the cache (warm).
    const tiny = { ...OPTS, sizeMM: 0.05 };
    clearLegacyTextCache();
    setLegacyTextHooks({ maxTrianglesPerDesign: 0 });
    const cold = renderLegacyTextDetailed(fredoka, 'i', tiny, ctx.geom());
    expect(cold.triangles).toBe(0);
    const warm = renderLegacyTextDetailed(fredoka, 'i', tiny, ctx.geom());
    expect(warm.result).toEqual(cold.result);
    // One triangle over the budget throws both ways too.
    clearLegacyTextCache();
    setLegacyTextHooks(undefined);
    const need = renderLegacyTextDetailed(fredoka, 'l', OPTS, ctx.geom()).triangles;
    setLegacyTextHooks({ maxTrianglesPerDesign: need - 1 });
    expect(() => render(fredoka, 'l')).toThrow(/^outline too complex:/); // warm
    clearLegacyTextCache();
    expect(() => render(fredoka, 'l')).toThrow(/^outline too complex:/); // cold
    setLegacyTextHooks({ maxTrianglesPerDesign: need });
    expect(render(fredoka, 'l').elements.length).toBeGreaterThan(0); // cold, exactly enough
    expect(render(fredoka, 'l').elements.length).toBeGreaterThan(0); // warm
  }, 60_000);

  it('takes outline params: a satin floor above every limb leaves no satin, and a bad one throws', () => {
    const base = render(fredoka, 'K', { sizeMM: 12 });
    const tuned = render(fredoka, 'K', { sizeMM: 12, params: { satinFloorMM: 50 } });
    expect(base.stats.satin).toBeGreaterThan(0);
    expect(tuned.stats.satin).toBe(0); // every limb is under the floor, so none is satin
    expect(render(fredoka, 'K', { sizeMM: 12 })).toEqual(base); // not leaked through the cache
    expect(() => render(fredoka, 'K', { params: { satinFloorMM: -1 } })).toThrow(InvalidPlanError);
  }, 60_000);

  it('rejects bad options', () => {
    expect(() => render(fredoka, 'a', { sizeMM: 0 })).toThrow(InvalidPlanError);
    expect(() => render(fredoka, 'a', { sizeMM: Number.NaN })).toThrow(InvalidPlanError);
    expect(() => render(fredoka, 'a', { arch: Number.POSITIVE_INFINITY })).toThrow(
      InvalidPlanError,
    );
    expect(() => render(fredoka, 'a', { originMM: { x: Number.NaN, y: 0 } })).toThrow(
      InvalidPlanError,
    );
  });

  it('finishes 2,000 characters or throws only the outline budget error', () => {
    const line = 'The quick brown fox jumps over the lazy dog. ';
    const text = line.repeat(Math.ceil(2000 / line.length)).slice(0, 2000);
    expect([...text].length).toBe(2000);
    for (const over of [{ sizeMM: 10 }, { sizeMM: 10, arch: 120 }]) {
      try {
        const r = render(fredoka, text, over);
        expect(r.glyphs.length).toBe(2000);
      } catch (e) {
        expect(e).toBeInstanceOf(InvalidPlanError);
        expect((e as Error).message).toMatch(/^outline too complex:/);
      }
    }
  }, 300_000);
});

describe('whitespace control characters (final review M1)', () => {
  it('does not report a tab, newline or carriage return as a missing glyph', () => {
    for (const ws of ['\t', '\n', '\r']) {
      const r = render(fredoka, `K${ws}n`);
      expect(r.warnings.filter((w) => w.code === 'missing-glyphs')).toEqual([]);
      expect(r.elements.length).toBeGreaterThan(0);
    }
  }, 60_000);

  it('still reports a real missing character beside a tab', () => {
    const r = render(fredoka, 'K\t☃');
    expect(r.warnings.filter((w) => w.code === 'missing-glyphs')).toEqual([
      { code: 'missing-glyphs', chars: ['☃'] },
    ]);
  });
});

describe('color validation (final review M2)', () => {
  it('throws InvalidPlanError up front for a malformed thread colour', () => {
    const bad: unknown[] = [
      undefined,
      null,
      {},
      { rgb: [1, 2] },
      { rgb: [1, 2, Number.NaN] },
      { rgb: [1, 2, Infinity] },
      { rgb: ['1', 2, 3] },
      { rgb: 'red' },
    ];
    for (const color of bad) {
      let err: unknown;
      try {
        render(fredoka, 'K', { color: color as Thread });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(InvalidPlanError);
      expect((err as Error).message).toMatch(/^legacy text: color/);
    }
  });

  it('still accepts out-of-range finite components, as validatePlan clamps them', () => {
    expect(() =>
      render(fredoka, 'K', { color: { rgb: [-5, 300, 127.6], name: 'odd' } }),
    ).not.toThrow();
  });
});

describe('hairlines warning (K§4.3 backstop, final review I1)', () => {
  const TEXT = 'ABEGKMRSWabegkmrsw';
  const hairlines = (r: ReturnType<typeof render>) =>
    r.warnings.filter((w) => w.code === 'hairlines');

  it('fires for new-rocker at its woven minimum size, naming the glyphs and the share', async () => {
    const nr = await font('new-rocker');
    const min = legacyMinSizeMM('new-rocker', FABRICS.woven)!;
    const r = render(nr, TEXT, { sizeMM: min });
    const w = hairlines(r);
    expect(w.length).toBe(1);
    const got = w[0]!;
    if (got.code !== 'hairlines') throw new Error('unreachable');
    expect(got.chars.length).toBeGreaterThan(0);
    for (const c of got.chars) expect(TEXT).toContain(c);
    expect(got.maxShare).toBeGreaterThan(0.25);
    expect(Number.isFinite(got.maxShare)).toBe(true);
  }, 120_000);

  it('does not fire for fredoka at twice its woven minimum size', () => {
    const min = legacyMinSizeMM('fredoka', FABRICS.woven)!;
    expect(hairlines(render(fredoka, TEXT, { sizeMM: 2 * min }))).toEqual([]);
  }, 120_000);
});

describe('huge glyphs (final review I3, #54)', () => {
  it('fredoka K at 300 mm plans: its fill, over the fill budget whole, is cut into bands', () => {
    // Before #54 the whole letter was one fill over stage 4's per-element budget and the call
    // threw `outline too complex: fill too large`, a dead end on the big hoops.
    const r = render(fredoka, 'K', { sizeMM: 300 });
    const fills = r.elements.filter((e) => e.kind === 'fill');
    expect(fills.length).toBeGreaterThan(1);
    const groups = stitchElements(r.elements, ctx.geom(), DEFAULT_FRAME).flat();
    const plan = assemblePlan(groups);
    expect(plan.records.length).toBeGreaterThan(1000);
    for (const rec of plan.records) {
      expect(Number.isFinite(rec.x) && Number.isFinite(rec.y)).toBe(true);
    }
  }, 300_000);
});

function solve3(A: number[][], b: number[]): [number, number, number] {
  const m = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[p]![c]!)) p = r;
    [m[c], m[p]] = [m[p]!, m[c]!];
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const f = m[r]![c]! / m[c]![c]!;
      for (let k = c; k < 4; k++) m[r]![k]! -= f * m[c]![k]!;
    }
  }
  return [m[0]![3]! / m[0]![0]!, m[1]![3]! / m[1]![1]!, m[2]![3]! / m[2]![2]!];
}
