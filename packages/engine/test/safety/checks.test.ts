import { describe, expect, it } from 'vitest';
import { FABRICS, LETTER_HEIGHT_RATIO } from '../../src/design/fabrics';
import { InvalidPlanError } from '../../src/errors';
import { hoopById } from '../../src/design/hoops';
import { importLegacyV1 } from '../../src/design/legacy';
import type { Command, StitchPlan, StitchRecord } from '../../src/plan/types';
import { assemblePlan, assemblePlanDetailed } from '../../src/stitchPlan/assemble';
import { LOCK_TYPES, type StitchGroup } from '../../src/stitchPlan/types';
import {
  TIE_GUARD,
  checkPlanSafety,
  cleanTinyStitches,
  findDenseSpots,
  findOutsideHoop,
  findSmallText,
  findThinText,
} from '../../src/safety/checks';
import { legacyMinSizeMM } from '../../src/legacyfonts/minSize';
import { legacyDesign } from '../design/legacyFixture';
import { buildFixture } from '../formats/fixtures';

const r = (cmd: Command, x: number, y: number): StitchRecord => ({ x, y, cmd });
const plan = (records: StitchRecord[], blocks = 1): StitchPlan => ({
  records,
  threads: Array.from({ length: blocks }, () => ({
    rgb: [0, 0, 0] as [number, number, number],
    name: 'black',
  })),
});
/** A straight run of n stitches every `step` units along x, from x0. */
const run = (n: number, step: number, x0 = 0): StitchRecord[] =>
  Array.from({ length: n }, (_, i) => r('stitch', x0 + i * step, 0));

describe('tiny stitch cleanup', () => {
  it('removes a stitch under 0.3 mm from the last needle position, away from the ties', () => {
    const body = run(30, 20);
    body.splice(15, 0, r('stitch', body[14]!.x + 2, 0)); // 0.2 mm after stitch 14
    const p = plan([...body, r('end', body.at(-1)!.x, 0)]);
    const out = cleanTinyStitches(p);
    expect(out.removed).toBe(1);
    expect(out.plan.records).toHaveLength(p.records.length - 1);
    expect(out.plan.records).toEqual(p.records.filter((_, i) => i !== 15));
  });

  it('keeps tie-in and tie-off stitches at each end of a run', () => {
    // Tiny moves inside the first and last TIE_GUARD stitches, as a lock stitch makes.
    const tieIn = run(TIE_GUARD, 1);
    const body = run(20, 25, TIE_GUARD + 30);
    const last = body.at(-1)!.x;
    const tieOff = run(TIE_GUARD, 1, last + 1);
    const p = plan([
      r('jump', 0, 0),
      ...tieIn,
      ...body,
      ...tieOff,
      r('trim', last, 0),
      r('end', last, 0),
    ]);
    expect(cleanTinyStitches(p).removed).toBe(0);
  });

  it('cleans short runs: a run longer than two tie guards loses its tiny stitches', () => {
    const tiny = run(2 * TIE_GUARD + 7, 2);
    const out = cleanTinyStitches(plan([r('jump', 0, 0), ...tiny, r('end', 0, 0)]));
    // Kept: TIE_GUARD at each end, and one stitch in the middle every 0.3 mm or more.
    expect(out.removed).toBeGreaterThan(0);
    expect(TIE_GUARD).toBeLessThanOrEqual(6);
  });

  it('never removes a lock stitch made by assemblePlan, for every lock type', () => {
    const thread = { rgb: [0, 0, 0] as [number, number, number], name: 'black' };
    for (const type of LOCK_TYPES) {
      const lock = { type, scalePercent: 100, scaleMM: 0.7 };
      const g = (x0: number): StitchGroup => ({
        color: thread,
        stitches: Array.from({ length: 12 }, (_, i) => ({ x: x0 + i * 2.5, y: 0 })),
        lockStart: lock,
        lockEnd: lock,
      });
      const p = assemblePlan([g(0), g(60), { ...g(120), color: { ...thread, rgb: [9, 9, 9] } }]);
      // Lock stitches are the run ends that are not on the 2.5 mm grid of the real stitches.
      const out = cleanTinyStitches(p);
      const onGrid = (x: StitchRecord) => Math.abs(x.y) < 1e-9 && Math.abs((x.x / 25) % 1) < 1e-9;
      const offGrid = (q: StitchPlan) => q.records.filter((x) => x.cmd === 'stitch' && !onGrid(x));
      expect(offGrid(out.plan), type).toEqual(offGrid(p));
    }
  });

  it('measures from a jump, like legacy, and counts runs between jumps, trims and colours', () => {
    const a = run(25, 20);
    const b = run(25, 20, 1000);
    b.splice(12, 0, r('stitch', b[11]!.x, 1)); // 0.1 mm
    const p = plan(
      [...a, r('trim', 480, 0), r('color', 480, 0), r('jump', 1000, 0), ...b, r('end', 0, 0)],
      2,
    );
    expect(cleanTinyStitches(p).removed).toBe(1);
  });

  it('leaves the threads and every other command alone', () => {
    const p = buildFixture('legacy-sample');
    const out = cleanTinyStitches(p);
    expect(out.plan.threads).toBe(p.threads);
    const cmds = (q: StitchPlan) => q.records.filter((x) => x.cmd !== 'stitch');
    expect(cmds(out.plan)).toEqual(cmds(p));
    expect(out.removed).toBe(p.records.length - out.plan.records.length);
  });
});

describe('tiny stitch cleanup by lock mask (#43)', () => {
  it('cleans a whole 4-stitch run of 0.1 mm stitches and keeps the lock records', () => {
    const g: StitchGroup = {
      color: { rgb: [0, 0, 0], name: 'black' },
      stitches: Array.from({ length: 4 }, (_, i) => ({ x: i * 0.09, y: 0 })),
      lockStart: { type: 'half_stitch', scalePercent: 100, scaleMM: 0.7 },
      lockEnd: { type: 'half_stitch', scalePercent: 100, scaleMM: 0.7 },
    };
    const { plan: p, ties } = assemblePlanDetailed([g], { minStitchLenMM: 0 });
    expect(ties.some(Boolean)).toBe(true);
    const withoutMask = cleanTinyStitches(p);
    expect(withoutMask.removed).toBe(0); // the guard protects a short run completely
    const out = cleanTinyStitches(p, ties);
    const bodyIdx = ties
      .map((t, i) => (!t && p.records[i]!.cmd === 'stitch' ? i : -1))
      .filter((i) => i >= 0);
    expect(bodyIdx.length).toBeGreaterThan(0);
    expect(out.removed).toBe(bodyIdx.length);
    const outTies = out.kept.map((i) => ties[i]!);
    expect(outTies).toHaveLength(out.plan.records.length);
    expect(out.plan.records.filter((_, i) => outTies[i])).toHaveLength(ties.filter(Boolean).length);
  });

  it('protects only masked records and keeps the mask aligned', () => {
    const recs = [r('jump', 0, 0), ...run(10, 1)];
    const ties = recs.map((_, i) => i === 3 || i === 4);
    const out = cleanTinyStitches(plan(recs), ties);
    expect(out.plan.records.map((x) => x.x)).toEqual([0, 2, 3, 6, 9]);
    expect(out.kept.map((i) => ties[i])).toEqual([false, true, true, false, false]);
    expect(out.kept).toEqual([0, 3, 4, 7, 10]);
  });

  it('gives the index of each kept record, with or without a mask', () => {
    const recs = [r('jump', 0, 0), ...run(10, 1), r('trim', 9, 0)];
    const out = cleanTinyStitches(
      plan(recs),
      recs.map(() => false),
    );
    expect(out.kept).toEqual([0, 4, 7, 10, 11]);
    expect(out.kept.map((i) => recs[i])).toEqual(out.plan.records);
    const none = cleanTinyStitches(plan(recs));
    expect(none.kept).toEqual(recs.map((_, i) => i));
    expect(checkPlanSafety(plan(recs), { ties: recs.map(() => false) }).kept).toEqual(out.kept);
  });

  it('checkPlanSafety passes the mask through', () => {
    const recs = [r('jump', 0, 0), ...run(10, 1)];
    const ties = recs.map(() => false);
    expect(checkPlanSafety(plan(recs), { ties }).summary.removed).toBeGreaterThan(0);
    expect(checkPlanSafety(plan(recs)).summary.removed).toBe(0);
    // a mixed mask (#64): the flagged records survive the safety check as they do the cleanup
    const mixed = recs.map((_, i) => i === 3 || i === 4);
    const s = checkPlanSafety(plan(recs), { ties: mixed });
    expect(s.kept).toEqual(cleanTinyStitches(plan(recs), mixed).kept);
    expect(s.kept).toContain(3);
    expect(s.kept).toContain(4);
    expect(s.summary.removed).toBe(recs.length - s.kept.length);
  });

  it('a mask that does not match the records is InvalidPlanError (#64)', () => {
    const recs = [r('jump', 0, 0), ...run(10, 1)];
    expect(() => cleanTinyStitches(plan(recs), [true])).toThrow(InvalidPlanError);
    expect(() => checkPlanSafety(plan(recs), { ties: [...recs.map(() => false), true] })).toThrow(
      InvalidPlanError,
    );
  });

  it('without a mask the TIE_GUARD heuristic is unchanged: index 5 kept, index 6 removed', () => {
    const at = (k: number) => {
      const body = run(20, 20);
      body.splice(k, 0, r('stitch', body[k - 1]!.x + 2, 0));
      return cleanTinyStitches(plan(body)).removed;
    };
    expect(at(5)).toBe(0);
    expect(at(6)).toBe(1);
  });
});

describe('dense spots', () => {
  it('flags a 1 mm cell with more than 45 needle holes', () => {
    const pile = Array.from({ length: 46 }, (_, i) => r('stitch', 1 + (i % 5), 1 + (i % 7)));
    const res = findDenseSpots(plan([...pile, ...run(10, 30, 100), r('end', 0, 0)]));
    expect(res.hot).toBe(1);
    expect(res.worst).toBe(46);
    expect(res.spots).toEqual([{ x: 0.5, y: 0.5, count: 46 }]);
    const neg = Array.from({ length: 46 }, () => r('stitch', -5, -5));
    expect(findDenseSpots(plan(neg)).spots).toEqual([{ x: -0.5, y: -0.5, count: 46 }]);
    expect(findDenseSpots(plan(pile.slice(0, 45))).hot).toBe(0);
  });

  it('ignores jumps and other commands', () => {
    const jumps = Array.from({ length: 60 }, () => r('jump', 0, 0));
    expect(findDenseSpots(plan(jumps)).hot).toBe(0);
  });
});

describe('outside the hoop', () => {
  const hoop = hoopById('small'); // 50 x 72 mm

  it('finds stitches and jumps past the hoop edge plus 0.5 mm', () => {
    expect(findOutsideHoop(plan([r('stitch', 255, 0), r('stitch', 0, -365)]), hoop).count).toBe(0);
    const res = findOutsideHoop(
      plan([r('stitch', 256, 0), r('jump', 0, -366), r('trim', 999, 0)]),
      hoop,
    );
    expect(res.count).toBe(2);
    expect(res.outside).toBe(true);
    expect(res.boundsMM).toEqual([0, -36.6, 25.6, 0]);
  });
});

describe('small letters', () => {
  it('warns when letter height (0.7 × size) is under the fabric minimum', () => {
    const { doc } = importLegacyV1({
      app: 'embroidery-maker',
      fabric: 'towel',
      objects: [
        { type: 'text', id: 1, x: 0, y: 0, size: 11, text: 'Hi' },
        { type: 'text', id: 2, x: 0, y: 0, size: 12, text: 'Hi' },
        { type: 'text', id: 3, x: 0, y: 0, size: 5, text: '   ' },
        { type: 'text', id: 4, x: 0, y: 0, size: 5, text: 'x', hidden: true },
      ],
    });
    expect(findSmallText(doc, FABRICS.towel)).toEqual([
      { code: 'small-letters', objectId: 1, letterMM: 7.7, minLetterMM: 8 },
    ]);
  });
});

describe('small letters boundary (#43)', () => {
  // a real document, so no casts (#64)
  const doc = (size: number) =>
    importLegacyV1({
      app: 'embroidery-maker',
      fabric: 'woven',
      objects: [{ type: 'text', id: 1, x: 0, y: 0, size, text: 'Hi' }],
    }).doc;

  it('a letter exactly at minLetter is not a warning; just under is', () => {
    const fabric = { minLetter: 7 };
    // 10 * 0.7 rounds to exactly 7 (comparison is strict `<`).
    expect(findSmallText(doc(10), fabric)).toEqual([]);
    expect(findSmallText(doc(9.99), fabric)).toHaveLength(1);
  });

  it('the size the warning suggests (minLetter / 0.7) never warns, on any fabric (#43)', () => {
    // why the letter height is rounded to 1e-6 before comparing, where legacy compares directly:
    // 6 / 0.7 * 0.7 is 5.999999999999999, so legacy would still warn at its own suggested size
    expect((6 / LETTER_HEIGHT_RATIO) * LETTER_HEIGHT_RATIO).toBeLessThan(6);
    for (const f of Object.values(FABRICS)) {
      expect(findSmallText(doc(f.minLetter / LETTER_HEIGHT_RATIO), f)).toEqual([]);
    }
  });
});

describe('thin strokes (K§4.3)', () => {
  const textDoc = (objects: Record<string, unknown>[], fabric = 'woven') =>
    importLegacyV1({ app: 'embroidery-maker', fabric, objects }).doc;
  const emptyPlan = plan([r('end', 0, 0)]);
  const sizeWarnings = (warnings: { code: string }[]) =>
    warnings.filter((w) => w.code === 'small-letters' || w.code === 'thin-strokes');

  it('warns for legacy text smaller than its thin strokes allow, with the catalog minimum', () => {
    const doc = textDoc([
      { type: 'text', id: 7, x: 0, y: 0, size: 20, text: 'Hello', font: 'playfair-display' },
    ]);
    expect(doc.objects[0]).toMatchObject({ font: 'playfair-display', size: 20 });
    const minSizeMM = legacyMinSizeMM('playfair-display', FABRICS.woven)!;
    expect(minSizeMM).toBeGreaterThan(20);
    const want = {
      code: 'thin-strokes',
      objectId: 7,
      sizeMM: 20,
      minSizeMM,
      fontId: 'playfair-display',
    };
    expect(findThinText(doc, FABRICS.woven)).toEqual([want]);
    const res = checkPlanSafety(emptyPlan, { fabric: FABRICS.woven, doc });
    expect(res.warnings).toEqual([want]);
  });

  it('gives no warning at or above the minimum size', () => {
    const minSizeMM = legacyMinSizeMM('playfair-display', FABRICS.woven)!;
    const doc = textDoc([
      { type: 'text', id: 1, x: 0, y: 0, size: minSizeMM, text: 'Hi', font: 'playfair-display' },
      { type: 'text', id: 2, x: 0, y: 0, size: 300, text: 'Hi', font: 'playfair-display' },
    ]);
    expect(findThinText(doc, FABRICS.woven)).toEqual([]);
  });

  it('keeps only the warning with the larger minimum when both fire (fredoka at size 5)', () => {
    const doc = textDoc([
      { type: 'text', id: 3, x: 0, y: 0, size: 5, text: 'Hi', font: 'fredoka' },
    ]);
    const res = checkPlanSafety(emptyPlan, { fabric: FABRICS.woven, doc });
    const got = sizeWarnings(res.warnings);
    expect(got).toHaveLength(1);
    // Ruling C: the letter rule's minimum in size units is minLetter / 0.7; fredoka's thin strokes
    // need no more than that on woven, so the warning kept is small-letters.
    expect(legacyMinSizeMM('fredoka', FABRICS.woven)).toBe(5 / 0.7);
    expect(got[0]).toEqual({ code: 'small-letters', objectId: 3, letterMM: 3.5, minLetterMM: 5 });
  });

  it('keeps thin-strokes over small-letters when its minimum is larger', () => {
    const doc = textDoc([
      { type: 'text', id: 4, x: 0, y: 0, size: 6, text: 'Hi', font: 'playfair-display' },
    ]);
    expect(findSmallText(doc, FABRICS.woven)).toHaveLength(1);
    const res = checkPlanSafety(emptyPlan, { fabric: FABRICS.woven, doc });
    expect(sizeWarnings(res.warnings)).toEqual([
      {
        code: 'thin-strokes',
        objectId: 4,
        sizeMM: 6,
        minSizeMM: legacyMinSizeMM('playfair-display', FABRICS.woven)!,
        fontId: 'playfair-display',
      },
    ]);
  });

  it('lists the size warnings in document order, whichever kind each object keeps', () => {
    const doc = textDoc([
      { type: 'text', id: 1, x: 0, y: 0, size: 20, text: 'Hi', font: 'playfair-display' },
      { type: 'text', id: 2, x: 0, y: 0, size: 5, text: 'Hi', font: 'fredoka' },
      { type: 'text', id: 3, x: 0, y: 0, size: 6, text: 'Hi', font: 'playfair-display' },
    ]);
    const res = checkPlanSafety(emptyPlan, { fabric: FABRICS.woven, doc });
    const order = res.warnings.flatMap((w) =>
      w.code === 'small-letters' || w.code === 'thin-strokes' ? [[w.code, w.objectId]] : [],
    );
    expect(order).toEqual([
      ['thin-strokes', 1],
      ['small-letters', 2],
      ['thin-strokes', 3],
    ]);
  });

  it('ignores hidden objects, blank text and fonts that are not legacy fonts', () => {
    const doc = textDoc([
      {
        type: 'text',
        id: 1,
        x: 0,
        y: 0,
        size: 10,
        text: 'x',
        font: 'playfair-display',
        hidden: true,
      },
      { type: 'text', id: 2, x: 0, y: 0, size: 10, text: '  ', font: 'playfair-display' },
      { type: 'text', id: 3, x: 0, y: 0, size: 10, text: '', font: 'playfair-display' },
      { type: 'text', id: 4, x: 0, y: 0, size: 10, text: 'x', font: 'caffeine_KOR' },
    ]);
    expect(findThinText(doc, FABRICS.woven)).toEqual([]);
    expect(checkPlanSafety(emptyPlan, { fabric: FABRICS.woven, doc }).warnings).toEqual([]);
  });

  it('uses the fabric: a size safe on woven can be too small on towel', () => {
    const towelMin = legacyMinSizeMM('lobster', FABRICS.towel)!;
    const wovenMin = legacyMinSizeMM('lobster', FABRICS.woven)!;
    expect(towelMin).toBeGreaterThan(wovenMin);
    const size = (towelMin + wovenMin) / 2;
    const doc = textDoc([{ type: 'text', id: 5, x: 0, y: 0, size, text: 'Hi', font: 'lobster' }]);
    expect(findThinText(doc, FABRICS.woven)).toEqual([]);
    expect(findThinText(doc, FABRICS.towel)).toEqual([
      { code: 'thin-strokes', objectId: 5, sizeMM: size, minSizeMM: towelMin, fontId: 'lobster' },
    ]);
  });
});

describe('the whole check', () => {
  it('runs every check on the legacy sample design and plan', () => {
    const { doc } = importLegacyV1(legacyDesign());
    const p = buildFixture('legacy-sample');
    const res = checkPlanSafety(p, { hoop: hoopById(doc.hoop), fabric: FABRICS[doc.fabric], doc });
    expect(res.plan.records.length).toBe(p.records.length - res.summary.removed);
    expect(res.summary).toMatchObject({ outside: false });
    expect(res.summary.hot).toBe(findDenseSpots(res.plan).hot);
    // The legacy plan already went through legacy's own cleanup.
    expect(res.summary.removed).toBe(0);
    for (const w of res.warnings)
      expect(['dense-spots', 'small-letters', 'thin-strokes']).toContain(w.code);
  });

  it('reports each problem once, as a warning with numbers', () => {
    const pile = Array.from({ length: 50 }, () => r('stitch', 5, 5));
    const res = checkPlanSafety(
      plan([...run(12, 20), ...pile, ...run(12, 20, 2000), r('end', 0, 0)]),
      {
        hoop: hoopById('small'),
      },
    );
    expect(res.warnings).toEqual([
      { code: 'tiny-stitches-removed', count: res.summary.removed },
      { code: 'outside-hoop', count: expect.any(Number), boundsMM: [200, 0, 222, 0] },
    ]);
  });
});
