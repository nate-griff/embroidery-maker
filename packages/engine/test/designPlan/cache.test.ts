// PlanCache (#67): object plans kept between planDesign calls give the same plan, byte for byte,
// as planning without one, and objects that did not change are not planned again.
import { beforeAll, describe, expect, it } from 'vitest';
import {
  DESIGN_APP,
  DESIGN_VERSION,
  type DesignDoc,
  type DesignObject,
  type ShapeObject,
  type TextObject,
} from '../../src/design/types';
import type { FabricId } from '../../src/design/fabrics';
import { PlanCache } from '../../src/designPlan/cache';
import { planDesign } from '../../src/designPlan/plan';
import type { FontProvider, PlanOptions, PlanResult } from '../../src/designPlan/types';
import { loadGeometry } from '../../src/geometry/geos';
import { loadOutlineLibs } from '../../src/outline';
import { diskFonts } from './fonts';

beforeAll(async () => {
  await loadGeometry();
  await loadOutlineLibs();
}, 60_000);

const doc = (objects: DesignObject[], fabric: FabricId = 'woven'): DesignDoc => ({
  app: DESIGN_APP,
  v: DESIGN_VERSION,
  name: 'cache',
  hoop: 'medium',
  fabric,
  objects,
});
const heart = (over: Partial<ShapeObject> = {}): ShapeObject => ({
  id: 1,
  type: 'shape',
  kind: 'circle',
  x: -20,
  y: 10,
  rot: 0,
  w: 30,
  h: 24,
  color: [200, 0, 0],
  filled: true,
  outline: true,
  outlineColor: [0, 0, 200],
  outlineW: 2,
  ...over,
});
const words = (over: Partial<TextObject> = {}): TextObject => ({
  id: 2,
  type: 'text',
  text: 'Ann',
  font: 'fredoka',
  size: 18,
  color: [0, 120, 0],
  arch: 0,
  filled: true,
  outline: true,
  outlineColor: [0, 0, 0],
  outlineW: 1.2,
  shadow: false,
  shadowColor: [0, 0, 0],
  x: 15,
  y: -15,
  rot: 10,
  ...over,
});

/** diskFonts that count each font fetch (a text planned again fetches its font again). */
function counting(): { fonts: FontProvider; calls: () => number } {
  let n = 0;
  return {
    fonts: {
      inkstitch: (id) => (n++, diskFonts.inkstitch(id)),
      legacy: (id) => (n++, diskFonts.legacy(id)),
    },
    calls: () => n,
  };
}

const bytes = (r: PlanResult) =>
  JSON.stringify([r.plan, r.ties, r.asIs, r.warnings, r.stops, r.stats]);

describe('PlanCache', () => {
  it('keeps the newest entries up to its size', () => {
    const c = new PlanCache(2);
    const p = (id: number) => ({ objectId: id, elements: [], stops: [], warnings: [] });
    c.set('a', p(1));
    c.set('b', p(2));
    expect(c.get('a')?.objectId).toBe(1); // a is newest now
    c.set('c', p(3));
    expect(c.get('b')).toBeUndefined();
    expect(c.size).toBe(2);
  });

  it('empties itself when the fonts or shape outlines change', () => {
    const c = new PlanCache();
    const opts: Pick<PlanOptions, 'fonts'> = { fonts: diskFonts };
    c.bind(opts);
    c.set('a', { objectId: 1, elements: [], stops: [], warnings: [] });
    c.bind(opts);
    expect(c.size).toBe(1);
    c.bind({ fonts: { ...diskFonts } });
    expect(c.size).toBe(0);
  });

  it('plans byte for byte as without a cache, and replans nothing unchanged', async () => {
    const { fonts, calls } = counting();
    const cache = new PlanCache();
    const d = doc([heart(), words()]);
    const plain = await planDesign(d, { fonts: diskFonts });
    const first = await planDesign(d, { fonts, cache });
    expect(bytes(first)).toBe(bytes(plain));
    const n = calls();
    expect(n).toBeGreaterThan(0);
    const passesAfterFirst = cache.fillPasses.stats();

    // the same design again, as a clone (the worker gets a copy every time)
    const again = await planDesign(structuredClone(d), { fonts, cache });
    expect(bytes(again)).toBe(bytes(plain));
    expect(calls()).toBe(n);
    // #112: and no fill pass is stitched again; each comes back from the cache's kept passes
    const passes = cache.fillPasses.stats();
    expect(passes.misses).toBe(passesAfterFirst.misses);
    expect(passes.hits).toBeGreaterThan(passesAfterFirst.hits);

    // the words moved and turned: their own-frame plan is reused, placed anew
    const moved = doc([heart(), words({ x: -5, y: 30, rot: -25, flip: true })]);
    const m = await planDesign(moved, { fonts, cache });
    expect(bytes(m)).toBe(bytes(await planDesign(moved, { fonts: diskFonts })));
    expect(calls()).toBe(n);

    // the shape moved: planned again (its fill rows sit on the hoop's grid), and still the same
    const shifted = doc([heart({ x: -18 }), words()]);
    expect(bytes(await planDesign(shifted, { fonts, cache }))).toBe(
      bytes(await planDesign(shifted, { fonts: diskFonts })),
    );

    // another fabric (or its tuning) is another plan
    const knit = doc([heart(), words()], 'knit');
    expect(bytes(await planDesign(knit, { fonts, cache }))).toBe(
      bytes(await planDesign(knit, { fonts: diskFonts })),
    );
    expect(calls()).toBeGreaterThan(n);
    const tuning = { woven: { edgeRun: true } };
    expect(bytes(await planDesign(d, { fonts, cache, tuning }))).toBe(
      bytes(await planDesign(d, { fonts: diskFonts, tuning })),
    );
  }, 120_000);

  it('plans a text again once its font loads', async () => {
    let offline = true;
    const fonts: FontProvider = {
      inkstitch: (id) => (offline ? Promise.reject(new Error('offline')) : diskFonts.inkstitch(id)),
      legacy: (id) => (offline ? Promise.reject(new Error('offline')) : diskFonts.legacy(id)),
    };
    const cache = new PlanCache();
    const d = doc([words({ outline: false })]);
    const a = await planDesign(d, { fonts, cache });
    expect(a.warnings.map((w) => w.code)).toContain('font-unavailable');
    offline = false;
    const b = await planDesign(d, { fonts, cache });
    expect(b.warnings.map((w) => w.code)).not.toContain('font-unavailable');
    expect(b.stats.stitches).toBeGreaterThan(0);
  });
});
