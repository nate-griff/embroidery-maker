import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { InvalidPlanError } from '../../src/errors';
import { LEGACY_FONTS } from '../../src/legacyfonts/catalog';
import { loadLegacyFont, type LegacyFont } from '../../src/legacyfonts/glyphSource';
import { flattenSubpath } from '../../src/geometry/flatten';
import type { Pt } from '../../src/geometry/point';
import { useCountingGeom } from '../helpers/countingGeom';

const PUBLIC = fileURLToPath(new URL('../../../../apps/web/public/', import.meta.url));
const bytesOf = (id: string): Uint8Array =>
  new Uint8Array(readFileSync(`${PUBLIC}fonts/legacy/${id}.woff2`));
const fonts = new Map<string, LegacyFont>();
async function font(id: string): Promise<LegacyFont> {
  let f = fonts.get(id);
  if (f === undefined) {
    f = await loadLegacyFont(id, bytesOf(id));
    fonts.set(id, f);
  }
  return f;
}

const area = (r: Pt[]): number => {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!;
    const b = r[(i + 1) % r.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
};

describe('loadLegacyFont', () => {
  const geomHelper = useCountingGeom();

  it('loads all 76 fonts and maps the corpus characters to real glyphs', async () => {
    expect(LEGACY_FONTS.length).toBe(76);
    const corpus = 'AaBbGgKkMmOoQqRrSsWwXxYy&@%0123456789éñ';
    for (const e of LEGACY_FONTS) {
      const f = await font(e.id);
      expect(f.unitsPerEm).toBeGreaterThan(0);
      expect(f.ascentEm).toBeGreaterThan(0);
      expect(f.descentEm).toBeLessThanOrEqual(0);
      for (const ch of corpus) {
        const run = f.layoutRun(ch, { liga: false });
        expect(run, `${e.id} ${ch}`).toHaveLength(1);
        expect(run[0]!.glyphId, `${e.id} ${ch}`).toBeGreaterThan(0);
      }
    }
  }, 60_000);

  // K§2.3 fontTools values, font units
  const KERN: Record<string, number> = {
    fredoka: -150,
    lora: -78,
    'baloo-2': -39,
    merriweather: -168,
    'black-ops-one': -132,
    'dm-serif-display': -113,
    'playfair-display': -74,
  };
  for (const [id, units] of Object.entries(KERN)) {
    it(`kerns AV in ${id}`, async () => {
      const f = await font(id);
      const run = f.layoutRun('AV');
      const solo = f.layoutRun('A')[0]!.xAdvanceEm;
      const pair = run[0]!.xAdvanceEm - solo;
      expect(pair).toBeLessThan(0);
      expect(pair).toBeCloseTo(units / f.unitsPerEm, 9);
      expect(f.advanceEm('AV')).toBeCloseTo(f.advanceEm('A') + f.advanceEm('V') + pair, 9);
    });
  }

  it('unions the overlapping contours of quicksand A into one polygon without a hole at the overlap', async () => {
    const f = await font('quicksand');
    const gid = f.layoutRun('A')[0]!.glyphId;
    const g = geomHelper.geom();
    const polys = f.glyphPolygons(gid, g);
    const contours = f.glyphSubpaths(gid).map((sp) => area(flattenSubpath(sp, 5e-4)));
    const total = polys.reduce(
      (s, p) => s + area(p.shell) - p.holes.reduce((h, r) => h + area(r), 0),
      0,
    );
    expect(polys.length).toBeGreaterThanOrEqual(1);
    expect(total).toBeGreaterThan(Math.max(...contours));
    // the union is at most the sum of the contour areas, at least the largest
    expect(total).toBeLessThanOrEqual(contours.reduce((a, b) => a + b, 0) * 1.001);
  });

  it('raises quadratics to cubics within 0.01 mm at 50 mm', async () => {
    const f = await font('quicksand');
    const gid = f.layoutRun('o')[0]!.glyphId;
    const core = await import('fontkit/core');
    const raw = core.create(bytesOf('quicksand'));
    const cmds = raw.getGlyph(gid).path.commands;
    const upm = raw.unitsPerEm;
    const sps = f.glyphSubpaths(gid);
    // walk the fontkit commands; compare each quadratic with its cubic counterpart
    let cubicIdx = 0;
    let spIdx = -1;
    let pen: Pt = { x: 0, y: 0 };
    let worst = 0;
    let checked = 0;
    for (const { command, args } of cmds) {
      if (command === 'moveTo') {
        spIdx++;
        cubicIdx = 0;
        pen = { x: args[0]! / upm, y: -args[1]! / upm };
      } else if (command === 'lineTo') {
        cubicIdx++;
        pen = { x: args[0]! / upm, y: -args[1]! / upm };
      } else if (command === 'quadraticCurveTo') {
        const q = { x: args[0]! / upm, y: -args[1]! / upm };
        const to = { x: args[2]! / upm, y: -args[3]! / upm };
        const seg = sps[spIdx]!.segments[cubicIdx]!;
        if (seg.kind !== 'cubic') throw new Error('expected cubic');
        for (let i = 0; i <= 50; i++) {
          const t = i / 50;
          const u = 1 - t;
          const qx = u * u * pen.x + 2 * u * t * q.x + t * t * to.x;
          const qy = u * u * pen.y + 2 * u * t * q.y + t * t * to.y;
          const cx =
            u ** 3 * pen.x +
            3 * u * u * t * seg.c1.x +
            3 * u * t * t * seg.c2.x +
            t ** 3 * seg.to.x;
          const cy =
            u ** 3 * pen.y +
            3 * u * u * t * seg.c1.y +
            3 * u * t * t * seg.c2.y +
            t ** 3 * seg.to.y;
          worst = Math.max(worst, Math.hypot(qx - cx, qy - cy) * 50);
        }
        checked++;
        cubicIdx++;
        pen = to;
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect(worst).toBeLessThanOrEqual(0.01);
  });

  it('returns glyphId -1 with the space advance for a missing character', async () => {
    const f = await font('quicksand');
    const run = f.layoutRun('a☃b');
    expect(run).toHaveLength(3);
    expect(run[1]!.glyphId).toBe(-1);
    expect(run[1]!.xAdvanceEm).toBeCloseTo(f.layoutRun(' ')[0]!.xAdvanceEm, 12);
    expect(f.glyphSubpaths(-1)).toEqual([]);
    expect(f.glyphPolygons(-1, geomHelper.geom())).toEqual([]);
  });

  it('throws InvalidPlanError with prefix font: on bad bytes', async () => {
    await expect(loadLegacyFont('x', new Uint8Array([1, 2, 3, 4]))).rejects.toThrow(
      InvalidPlanError,
    );
    await expect(loadLegacyFont('x', new Uint8Array([1, 2, 3, 4]))).rejects.toThrow(/^font:/);
  });

  it('caches glyphPolygons per glyph without re-running GEOS', async () => {
    const f = await loadLegacyFont('quicksand', bytesOf('quicksand'));
    const gid = f.layoutRun('B')[0]!.glyphId;
    const g = geomHelper.geom();
    const first = f.glyphPolygons(gid, g);
    let calls = 0;
    const spy = new Proxy(g, {
      get(t, p, r) {
        const v = Reflect.get(t, p, r) as unknown;
        if (typeof v !== 'function') return v;
        return (...a: unknown[]) => {
          calls++;
          return (v as (...x: unknown[]) => unknown).apply(t, a);
        };
      },
    });
    expect(f.glyphPolygons(gid, spy)).toBe(first);
    expect(calls).toBe(0);
  });
});
