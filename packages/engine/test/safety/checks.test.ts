import { describe, expect, it } from 'vitest';
import { FABRICS } from '../../src/design/fabrics';
import { hoopById } from '../../src/design/hoops';
import { importLegacyV1 } from '../../src/design/legacy';
import type { Command, StitchPlan, StitchRecord } from '../../src/plan/types';
import { assemblePlan } from '../../src/stitchPlan/assemble';
import { LOCK_TYPES, type StitchGroup } from '../../src/stitchPlan/types';
import {
  TIE_GUARD,
  checkPlanSafety,
  cleanTinyStitches,
  findDenseSpots,
  findOutsideHoop,
  findSmallText,
} from '../../src/safety/checks';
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
    for (const w of res.warnings) expect(['dense-spots', 'small-letters']).toContain(w.code);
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
