import { beforeAll, describe, expect, it } from 'vitest';
import { FABRICS } from '../../src/design/fabrics';
import { tunedFabric } from '../../src/design/tuning';
import {
  DESIGN_APP,
  DESIGN_VERSION,
  type DesignDoc,
  type TextObject,
} from '../../src/design/types';
import { planDesign, planObjects } from '../../src/designPlan/plan';
import { PLANNER_SATIN_SHORT_INSET } from '../../src/outline/emit';
import { DENSE_LIMIT, findDenseSpots } from '../../src/safety/checks';
import { borderRegion, inkRegion } from '../../src/designPlan/geometry';
import { planText } from '../../src/designPlan/text';
import type { FontProvider, TextContext } from '../../src/designPlan/types';
import { stitchElements, type EngineElement } from '../../src/elements/sequence';
import { defaultShapeOutline } from '../../src/export/shapeOutline';
import { DEFAULT_FRAME } from '../../src/fill/types';
import { loadGeometry, type Geom } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import { loadOutlineLibs } from '../../src/outline';
import type { RGB } from '../../src/plan/types';
import { diskFonts } from './fonts';

/** Fonts read from disk, as the app's provider fetches them. */
const fonts: FontProvider = diskFonts;

let g: Geom;
let ctx: TextContext;
beforeAll(async () => {
  g = await loadGeometry();
  await loadOutlineLibs();
  ctx = { fabric: FABRICS.woven, geom: g, shapeOutline: defaultShapeOutline, fonts };
}, 60_000);

const TIMEOUT = 60_000;
const COLOR: RGB = [10, 20, 30];
const OUTLINE: RGB = [200, 0, 0];
const SHADOW: RGB = [0, 150, 0];

const text = (over: Partial<TextObject>): TextObject => ({
  id: 3,
  type: 'text',
  text: 'Ann',
  font: 'fredoka',
  size: 20,
  color: COLOR,
  arch: 0,
  filled: true,
  outline: false,
  outlineColor: OUTLINE,
  outlineW: 1.5,
  shadow: false,
  shadowColor: SHADOW,
  x: 0,
  y: 0,
  rot: 0,
  ...over,
});

/** Every geometry vertex of an element (fill rings, satin subpaths, stroke polylines). */
function pointsOf(e: EngineElement): Pt[] {
  if (e.kind === 'fill') return e.rings.flat();
  if (e.kind === 'stroke') return e.polylines.flat();
  return e.subpaths.flatMap((sp) => [sp.start, ...sp.segments.map((s) => s.to)]);
}

function boundsOf(es: EngineElement[]): { x0: number; y0: number; x1: number; y1: number } {
  const ps = es.flatMap(pointsOf);
  const xs = ps.map((p) => p.x);
  const ys = ps.map((p) => p.y);
  return {
    x0: Math.min(...xs),
    y0: Math.min(...ys),
    x1: Math.max(...xs),
    y1: Math.max(...ys),
  };
}

const key = (c: RGB) => c.join(',');
const colors = (es: EngineElement[]) => es.map((e) => key(e.color.rgb));

describe('planText holding line (fabric edgeRun, legacy planEmbroidery)', () => {
  const knit = (): TextContext => ({ ...ctx, fabric: FABRICS.knit });
  const knitOff = (): TextContext => ({
    ...ctx,
    fabric: tunedFabric('knit', { knit: { edgeRun: false } }),
  });
  /** Single 2.5 mm runs (not the bean outline) of each colour, in order. */
  const holding = (es: EngineElement[]) =>
    es.flatMap((e) =>
      e.kind === 'stroke' && e.params.beanRepeats[0] === 0 && e.params.stitchLengthMM[0] === 2.5
        ? [key(e.color.rgb)]
        : [],
    );

  const isHolding = (e: EngineElement) => holding([e]).length === 1;

  it(
    'knit runs round each legacy letter just before it, then sews them as before (#67)',
    async () => {
      const on = await planText(text({}), knit());
      const off = await planText(text({}), knitOff());
      const lines = on.elements.filter(isHolding);
      // A's outer ring and its hole, and each n
      expect(lines.length).toBeGreaterThanOrEqual(4);
      expect(colors(lines)).toEqual(Array(lines.length).fill(key(COLOR)));
      expect(isHolding(on.elements[0]!)).toBe(true);
      // legacy goes round a letter, sews it, then the next: not every line first
      const lastLine = on.elements.reduce((at, e, i) => (isHolding(e) ? i : at), -1);
      expect(lastLine).toBeGreaterThan(lines.length - 1);
      expect(on.elements.filter((e) => !isHolding(e))).toEqual(off.elements);
      expect(holding(off.elements)).toEqual([]);
      expect(holding((await planText(text({}), ctx)).elements)).toEqual([]);
    },
    TIMEOUT,
  );

  it(
    'runs round the shadow and the outline too, each in its colour before it',
    async () => {
      const o = text({ size: 30, outline: true, shadow: true });
      const on = await planText(o, knit());
      const off = await planText(o, knitOff());
      const order: string[] = [];
      for (const c of holding(on.elements)) if (order[order.length - 1] !== c) order.push(c);
      expect(order).toEqual([key(SHADOW), key(OUTLINE), key(COLOR)]);
      // each colour starts with its holding line, and the rest is as with the line off
      for (const c of [SHADOW, OUTLINE, COLOR]) {
        const first = on.elements.find((e) => key(e.color.rgb) === key(c))!;
        expect(isHolding(first), key(c)).toBe(true);
      }
      expect(holding(off.elements)).toEqual([]);
      expect(on.elements.filter((e) => !isHolding(e))).toEqual(off.elements);
    },
    TIMEOUT,
  );

  it(
    'leaves Ink/Stitch letters as digitized (R3) and the outline stitch choice alone',
    async () => {
      for (const o of [text({ font: 'geneva_rounded' }), text({ stitch: 'outline' })])
        expect((await planText(o, knit())).elements).toEqual(
          (await planText(o, knitOff())).elements,
        );
      // an Ink/Stitch text's outline is our band: it gets the holding line
      const bordered = await planText(text({ font: 'geneva_rounded', outline: true }), knit());
      expect(holding(bordered.elements)[0]).toBe(key(OUTLINE));
    },
    TIMEOUT,
  );
});

describe('planText', () => {
  it(
    'legacy text is centred on (x, y) when straight',
    async () => {
      const p = await planText(text({ x: 12, y: -7 }), ctx);
      expect(p.objectId).toBe(3);
      expect(p.elements.length).toBeGreaterThan(0);
      expect(p.warnings).toEqual([]);
      const b = boundsOf(p.elements);
      expect(Math.abs((b.x0 + b.x1) / 2 - 12)).toBeLessThan(0.5);
      expect(Math.abs((b.y0 + b.y1) / 2 + 7)).toBeLessThan(0.5);
      expect(new Set(colors(p.elements))).toEqual(new Set([key(COLOR)]));
    },
    TIMEOUT,
  );

  it('Ink/Stitch text at size 20 has letters about 14 mm tall (R2), centred on (x, y)', async () => {
    const p = await planText(text({ font: 'geneva_rounded', x: -5, y: 9 }), ctx);
    expect(p.elements.length).toBeGreaterThan(0);
    expect(p.warnings).toEqual([]);
    const b = boundsOf(p.elements);
    expect(b.y1 - b.y0).toBeGreaterThan(14 * 0.9);
    expect(b.y1 - b.y0).toBeLessThan(14 * 1.1);
    expect(Math.abs((b.x0 + b.x1) / 2 + 5)).toBeLessThan(0.5);
    expect(Math.abs((b.y0 + b.y1) / 2 - 9)).toBeLessThan(0.5);
    // R3: digitized as the font has it, recoloured to the object's colour
    expect(new Set(colors(p.elements))).toEqual(new Set([key(COLOR)]));
  });

  it('rot 90 swaps the width and height', async () => {
    const a = boundsOf(
      (await planText(text({ font: 'geneva_rounded', x: 4, y: 4 }), ctx)).elements,
    );
    const r = await planText(text({ font: 'geneva_rounded', x: 4, y: 4, rot: 90 }), ctx);
    const b = boundsOf(r.elements);
    expect(b.x1 - b.x0).toBeCloseTo(a.y1 - a.y0, 1);
    expect(b.y1 - b.y0).toBeCloseTo(a.x1 - a.x0, 1);
    // still about (x, y)
    expect(Math.abs((b.x0 + b.x1) / 2 - 4)).toBeLessThan(0.5);
    expect(Math.abs((b.y0 + b.y1) / 2 - 4)).toBeLessThan(0.5);
  });

  it(
    'rot 90 on legacy text swaps the width and height too',
    async () => {
      const a = boundsOf((await planText(text({}), ctx)).elements);
      const b = boundsOf((await planText(text({ rot: 90 }), ctx)).elements);
      expect(b.x1 - b.x0).toBeCloseTo(a.y1 - a.y0, 1);
      expect(b.y1 - b.y0).toBeCloseTo(a.x1 - a.x0, 1);
    },
    TIMEOUT,
  );

  it('flip mirrors the text left to right about x', async () => {
    const a = await planText(text({ font: 'geneva_rounded', x: 3 }), ctx);
    const f = await planText(text({ font: 'geneva_rounded', x: 3, flip: true }), ctx);
    const pa = a.elements.flatMap(pointsOf);
    const pf = f.elements.flatMap(pointsOf);
    expect(pf.length).toBe(pa.length);
    pa.forEach((p, i) => {
      expect(pf[i]!.x).toBeCloseTo(6 - p.x, 6);
      expect(pf[i]!.y).toBeCloseTo(p.y, 6);
    });
  });

  for (const font of ['fredoka', 'geneva_rounded']) {
    it(
      `outline (${font}): the outline elements come first, then the letters`,
      async () => {
        const p = await planText(text({ font, outline: true, outlineW: 1.5 }), ctx);
        const cs = colors(p.elements);
        const firstLetter = cs.indexOf(key(COLOR));
        expect(firstLetter).toBeGreaterThan(0);
        expect(cs.slice(0, firstLetter).every((c) => c === key(OUTLINE))).toBe(true);
        expect(cs.slice(firstLetter).every((c) => c === key(COLOR))).toBe(true);
        // the band is wider than the letters by about the outline width
        const band = boundsOf(p.elements.slice(0, firstLetter));
        const letters = boundsOf(p.elements.slice(firstLetter));
        expect(band.x1 - band.x0).toBeGreaterThan(letters.x1 - letters.x0);
      },
      TIMEOUT,
    );
  }

  it(
    'shadow comes first, and none of its stitches lie inside the letters by more than 0.35 mm',
    async () => {
      const o = text({ size: 30, shadow: true });
      const p = await planText(o, ctx);
      const cs = colors(p.elements);
      const firstLetter = cs.indexOf(key(COLOR));
      expect(firstLetter).toBeGreaterThan(0);
      expect(cs.slice(0, firstLetter).every((c) => c === key(SHADOW))).toBe(true);
      expect(cs.slice(firstLetter).every((c) => c === key(COLOR))).toBe(true);

      const letters = p.elements.slice(firstLetter);
      const shadow = p.elements.slice(0, firstLetter);
      // the shadow lies down and to the right of the letters (legacy offset 5.6 %, 8 % of size)
      const lb = boundsOf(letters);
      const sb = boundsOf(shadow);
      expect(sb.x1).toBeGreaterThan(lb.x1);
      expect(sb.y1).toBeGreaterThan(lb.y1);

      const ink = inkRegion(letters, g);
      const polys = ink.map((r) => g.polygon(r));
      let region = g.emptyCollection();
      for (const h of polys) {
        const next = g.symDifference(region, h);
        g.dispose(region, h);
        region = next;
      }
      // 0.35 mm (controller ruling): satin pull 0.25 + 0.05 lands on 0.3 plus float noise, and a
      // fill row reaches 0.318 at a sharp corner (algorithm 7 grows fills by the pull, mitre joins)
      const deep = g.buffer(region, -0.35);
      const prepared = g.prepare(deep);
      try {
        const stitches = stitchElements(shadow, g, DEFAULT_FRAME)
          .flat()
          .flatMap((sg) => sg.stitches);
        expect(stitches.length).toBeGreaterThan(0);
        for (const s of stitches) {
          const pt = g.point(s);
          const inside = g.preparedContains(prepared, pt);
          g.dispose(pt);
          expect(inside).toBe(false);
        }
      } finally {
        g.disposePrepared(prepared);
        g.dispose(region, deep);
      }
    },
    TIMEOUT,
  );

  it(
    'an Ink/Stitch font takes the shadow too: first, in its colour, down and to the right',
    async () => {
      const p = await planText(text({ font: 'geneva_rounded', size: 30, shadow: true }), ctx);
      const cs = colors(p.elements);
      const firstLetter = cs.indexOf(key(COLOR));
      expect(firstLetter).toBeGreaterThan(0);
      expect(cs.slice(0, firstLetter).every((c) => c === key(SHADOW))).toBe(true);
      expect(cs.slice(firstLetter).every((c) => c === key(COLOR))).toBe(true);
      const lb = boundsOf(p.elements.slice(firstLetter));
      const sb = boundsOf(p.elements.slice(0, firstLetter));
      expect(sb.x1).toBeGreaterThan(lb.x1);
      expect(sb.y1).toBeGreaterThan(lb.y1);
      // the letters themselves are the ones planned without a shadow
      const plain = await planText(text({ font: 'geneva_rounded', size: 30 }), ctx);
      expect(p.elements.slice(firstLetter)).toEqual(plain.elements);
    },
    TIMEOUT,
  );

  it(
    'filled false: the shadow is cast by the outline alone, and with no outline there is nothing',
    async () => {
      for (const font of ['fredoka', 'geneva_rounded']) {
        const o = text({ font, size: 30, filled: false, outline: true, shadow: true });
        const p = await planText(o, ctx);
        const cs = colors(p.elements);
        const firstOutline = cs.indexOf(key(OUTLINE));
        expect(firstOutline, font).toBeGreaterThan(0);
        expect(
          cs.slice(0, firstOutline).every((c) => c === key(SHADOW)),
          font,
        ).toBe(true);
        expect(
          cs.slice(firstOutline).every((c) => c === key(OUTLINE)),
          font,
        ).toBe(true);
        // down and to the right of the outline it is cast by
        const band = boundsOf(p.elements.slice(firstOutline));
        const sb = boundsOf(p.elements.slice(0, firstOutline));
        expect(sb.x1, font).toBeGreaterThan(band.x1);
        expect(sb.y1, font).toBeGreaterThan(band.y1);
        // not the filled text's shadow: the letters cast none, so it shows inside them too
        const filled = await planText({ ...o, filled: true }, ctx);
        expect(p.elements.slice(0, firstOutline), font).not.toEqual(
          filled.elements.filter((e) => key(e.color.rgb) === key(SHADOW)),
        );
        const bare = await planText(text({ font, filled: false, shadow: true }), ctx);
        expect(bare.elements, font).toEqual([]);
      }
    },
    TIMEOUT,
  );

  it(
    'filled false with an outline gives the outline colour only',
    async () => {
      for (const font of ['fredoka', 'geneva_rounded']) {
        const p = await planText(text({ font, filled: false, outline: true }), ctx);
        expect(p.elements.length).toBeGreaterThan(0);
        expect(new Set(colors(p.elements))).toEqual(new Set([key(OUTLINE)]));
      }
    },
    TIMEOUT,
  );

  it(
    'the outline stitch choice runs around the letters in both families (R3)',
    async () => {
      for (const font of ['fredoka', 'geneva_rounded']) {
        const p = await planText(text({ font, stitch: 'outline' }), ctx);
        expect(p.elements.length).toBeGreaterThan(0);
        for (const e of p.elements) {
          expect(e.kind).toBe('stroke');
          if (e.kind !== 'stroke') continue;
          expect(e.params.beanRepeats).toEqual([1]);
          expect(e.params.stitchLengthMM).toEqual([2.5]);
          expect(e.color.rgb).toEqual(COLOR);
        }
      }
    },
    TIMEOUT,
  );

  it(
    "the legacy app's fill stitch choice gives fill elements",
    async () => {
      const p = await planText(text({ size: 40, stitch: 'fill' }), ctx);
      expect(p.elements.some((e) => e.kind === 'fill')).toBe(true);
      expect(p.elements.some((e) => e.kind === 'satin')).toBe(false);
    },
    TIMEOUT,
  );

  it('a provider that rejects gives font-unavailable, no elements and no throw', async () => {
    const failing: FontProvider = {
      inkstitch: () => Promise.reject(new Error('404')),
      legacy: () => Promise.reject(new Error('404')),
    };
    for (const font of ['fredoka', 'geneva_rounded']) {
      const p = await planText(text({ font }), { ...ctx, fonts: failing });
      expect(p.elements).toEqual([]);
      expect(p.warnings).toEqual([{ code: 'font-unavailable', objectId: 3, font }]);
    }
  });

  it('an id with no family gives font-unavailable', async () => {
    const p = await planText(text({ font: 'no-such-font' }), ctx);
    expect(p.elements).toEqual([]);
    expect(p.warnings).toEqual([{ code: 'font-unavailable', objectId: 3, font: 'no-such-font' }]);
  });

  it('empty and whitespace-only text give no elements and no warnings', async () => {
    for (const t of ['', '   ', '\n\t ']) {
      for (const font of ['fredoka', 'geneva_rounded', 'no-such-font']) {
        const p = await planText(text({ text: t, font }), ctx);
        expect(p).toEqual({ objectId: 3, elements: [], stops: [], warnings: [] });
      }
    }
  });

  it('carries renderer warnings with the object id', async () => {
    const p = await planText(text({ font: 'geneva_rounded', text: 'A☃n', size: 200 }), ctx);
    expect(p.warnings).toContainEqual({ code: 'missing-glyphs', chars: ['☃'], objectId: 3 });
    expect(p.warnings).toContainEqual(
      expect.objectContaining({ code: 'scale-above-max', objectId: 3 }),
    );
  });

  it('Ink/Stitch fills keep their row phase wherever the text moves (Ruling E)', async () => {
    const o = text({ font: 'decadent_flowers_monogram', text: 'A', size: 150 });
    const a = await planText(o, ctx);
    const b = await planText({ ...o, x: 13.25, y: -6.5 }, ctx);
    const fa = a.elements.filter((e) => e.kind === 'fill');
    const fb = b.elements.filter((e) => e.kind === 'fill');
    expect(fa.length).toBeGreaterThan(0);
    for (const e of [...fa, ...fb]) expect(e.gridOriginMM).toBeDefined();
    const sa = stitchElements(fa, g, DEFAULT_FRAME)
      .flat()
      .flatMap((sg) => sg.stitches);
    const sb = stitchElements(fb, g, DEFAULT_FRAME)
      .flat()
      .flatMap((sg) => sg.stitches);
    expect(sb.length).toBe(sa.length);
    sa.forEach((s, i) => {
      expect(sb[i]!.x).toBeCloseTo(s.x + 13.25, 4);
      expect(sb[i]!.y).toBeCloseTo(s.y - 6.5, 4);
    });
  });

  it('arched Ink/Stitch text bends along a circle and stays centred', async () => {
    const straight = boundsOf(
      (await planText(text({ font: 'geneva_rounded', text: 'Annabelle' }), ctx)).elements,
    );
    for (const arch of [60, -60]) {
      const p = await planText(
        text({ font: 'geneva_rounded', text: 'Annabelle', arch, x: 2, y: 3 }),
        ctx,
      );
      expect(p.warnings).toEqual([]);
      const b = boundsOf(p.elements);
      expect(b.y1 - b.y0).toBeGreaterThan(straight.y1 - straight.y0 + 3);
      expect(b.x1 - b.x0).toBeLessThan(straight.x1 - straight.x0);
      expect(Math.abs((b.x0 + b.x1) / 2 - 2)).toBeLessThan(0.5);
      expect(Math.abs((b.y0 + b.y1) / 2 - 3)).toBeLessThan(0.5);
      // arch up: the first and last letters drop below the middle one; arch down: they rise
      const midY = (es: EngineElement[]) => {
        const e = boundsOf(es);
        return (e.y0 + e.y1) / 2;
      };
      const first = midY(p.elements.slice(0, 1));
      const n = Math.floor(p.elements.length / 2);
      const middle = midY(p.elements.slice(n, n + 1));
      if (arch > 0) expect(first).toBeGreaterThan(middle + 1);
      else expect(first).toBeLessThan(middle - 1);
    }
  });

  it('arched Ink/Stitch text turns and flips like straight text', async () => {
    const base = text({ font: 'geneva_rounded', text: 'Annabelle', arch: 60, x: 4, y: 4 });
    const a = await planText(base, ctx);
    const ab = boundsOf(a.elements);
    const r = boundsOf((await planText({ ...base, rot: 90 }, ctx)).elements);
    expect(r.x1 - r.x0).toBeCloseTo(ab.y1 - ab.y0, 1);
    expect(r.y1 - r.y0).toBeCloseTo(ab.x1 - ab.x0, 1);
    expect(Math.abs((r.x0 + r.x1) / 2 - 4)).toBeLessThan(0.5);
    expect(Math.abs((r.y0 + r.y1) / 2 - 4)).toBeLessThan(0.5);
    const f = await planText({ ...base, flip: true }, ctx);
    const pa = a.elements.flatMap(pointsOf);
    const pf = f.elements.flatMap(pointsOf);
    expect(pf.length).toBe(pa.length);
    pa.forEach((p, i) => {
      expect(pf[i]!.x).toBeCloseTo(8 - p.x, 6);
      expect(pf[i]!.y).toBeCloseTo(p.y, 6);
    });
  });

  it(
    'arched legacy text bends along a circle, stays centred, and turns with the text',
    async () => {
      const straight = boundsOf((await planText(text({ text: 'Annabelle' }), ctx)).elements);
      for (const arch of [60, -60]) {
        const o = text({ text: 'Annabelle', arch, x: 2, y: 3 });
        const p = await planText(o, ctx);
        expect(p.warnings).toEqual([]);
        expect(p.elements.length).toBeGreaterThan(0);
        const b = boundsOf(p.elements);
        expect(b.y1 - b.y0, `arch ${arch}`).toBeGreaterThan(straight.y1 - straight.y0 + 3);
        expect(b.x1 - b.x0, `arch ${arch}`).toBeLessThan(straight.x1 - straight.x0);
        // centred by legacy's layout box (placeText), as the board draws it, which sits up to
        // about 2 mm off the stitches' own box on an arch
        expect(Math.abs((b.x0 + b.x1) / 2 - 2), `arch ${arch}`).toBeLessThan(1);
        expect(Math.abs((b.y0 + b.y1) / 2 - 3), `arch ${arch}`).toBeLessThan(3);
        const r = boundsOf((await planText({ ...o, rot: 90 }, ctx)).elements);
        expect(r.x1 - r.x0).toBeCloseTo(b.y1 - b.y0, 1);
        expect(r.y1 - r.y0).toBeCloseTo(b.x1 - b.x0, 1);
      }
    },
    TIMEOUT,
  );

  it('two-line arched Ink/Stitch text arches as its lines joined by a space', async () => {
    const two = await planText(
      text({ font: 'geneva_rounded', text: 'Hello\nWorld', arch: 60, x: 2, y: 3 }),
      ctx,
    );
    const one = await planText(
      text({ font: 'geneva_rounded', text: 'Hello World', arch: 60, x: 2, y: 3 }),
      ctx,
    );
    expect(two.warnings).toEqual([]);
    const a = boundsOf(two.elements);
    const b = boundsOf(one.elements);
    expect(a.x1 - a.x0).toBeCloseTo(b.x1 - b.x0, 1);
    expect(a.y1 - a.y0).toBeCloseTo(b.y1 - b.y0, 1);
    expect(Math.abs(a.x0 - b.x0)).toBeLessThan(0.05);
    expect(Math.abs(a.y0 - b.y0)).toBeLessThan(0.05);
  });

  it('Ink/Stitch text with a radius sits on a circle centred on (x, y)', async () => {
    const p = await planText(
      text({ font: 'geneva_rounded', text: 'Annabelle', arch: 60, radius: 40, x: 5, y: 5 }),
      ctx,
    );
    expect(p.elements.length).toBeGreaterThan(0);
    for (const q of p.elements.flatMap(pointsOf)) {
      const r = Math.hypot(q.x - 5, q.y - 5);
      expect(r).toBeGreaterThan(40 - 12);
      expect(r).toBeLessThan(40 + 12);
    }
    // arch up: the letters are on the top of the circle
    expect(boundsOf(p.elements).y1).toBeLessThan(5);
  });

  it(
    'forced Satin at dense density keeps a junction between satins under the density limit (#111)',
    async () => {
      // knewave's "um" at 24 mm: the u's last stroke and the m meet, and both satins (neither split,
      // both narrower than satMax) end there; with a 15% inset alone their short stitches put 48
      // needle holes in one 1 mm cell, with the sawtooth 15% then 30% they spread out
      const doc: DesignDoc = {
        app: DESIGN_APP,
        v: DESIGN_VERSION,
        name: 'junction',
        hoop: 'medium',
        fabric: 'woven',
        objects: [
          text({
            font: 'knewave',
            text: 'um',
            size: 24,
            x: 0.25,
            y: 0.5,
            stitch: 'satin',
            density: 'dense',
          }),
        ],
      };
      const planned = await planObjects(doc, { fonts });
      const satins = planned[0]!.elements.filter((e) => e.kind === 'satin');
      expect(satins.length).toBeGreaterThan(1);
      for (const e of satins) expect(e.params.shortStitchInset).toEqual(PLANNER_SATIN_SHORT_INSET);
      const r = await planDesign(doc, { fonts });
      expect(findDenseSpots(r.plan).worst).toBeLessThanOrEqual(DENSE_LIMIT);
    },
    TIMEOUT,
  );
});

describe('outline round running-stitch parts (#66)', () => {
  /** Shoelace area of rings, holes negative by their winding (polygonRings orients them). */
  const area = (rings: Pt[][]): number =>
    Math.abs(
      rings.reduce((sum, r) => {
        let a = 0;
        r.forEach((p, i) => {
          const q = r[(i + 1) % r.length]!;
          a += p.x * q.y - q.x * p.y;
        });
        return sum + a / 2;
      }, 0),
    );

  it(
    'a font drawn only in running stitch (sacramarif) still gets an outline from its 0.2 mm buffer',
    async () => {
      const letters = await planText(text({ font: 'sacramarif', text: 'Hello' }), ctx);
      expect(letters.elements.every((e) => e.kind === 'stroke')).toBe(true);
      expect(borderRegion(inkRegion(letters.elements, g), 1.5, g).length).toBeGreaterThan(0);
    },
    TIMEOUT,
  );

  // Measured across the curated fonts ("Hello", 20 mm, 1.5 mm outline): buffering the running
  // stitch parts adds 0-4% to a band that the satins and fills alone would give (mam_script
  // 320.7 against 316.0 mm²), and no sliver loops.
  for (const font of ['magnolia_KOR', 'mam_script', 'chopin']) {
    it(
      `${font}: the connectors' buffer adds under 5% to the outline band`,
      async () => {
        const letters = await planText(text({ font, text: 'Hello' }), ctx);
        expect(letters.elements.some((e) => e.kind === 'stroke')).toBe(true);
        const all = borderRegion(inkRegion(letters.elements, g), 1.5, g);
        const bare = letters.elements.filter((e) => e.kind !== 'stroke');
        const without = borderRegion(inkRegion(bare, g), 1.5, g);
        expect(area(all)).toBeLessThan(area(without) * 1.05);
        expect(area(all)).toBeGreaterThan(area(without) * 0.95);
      },
      TIMEOUT,
    );
  }
});
