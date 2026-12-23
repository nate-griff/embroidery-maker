import {
  countCommands,
  loadGeometry,
  loadOutlineLibs,
  planDesign,
  planStats,
  readEmbroidery,
  type PlanResult,
  type PlanStats,
  type PlanWarning,
  type StitchPlan,
} from '@em/engine';
import { beforeAll, describe, expect, it } from 'vitest';
import { colorName } from '../../src/components/colorName';
import { safeName } from '../../src/doc/download';
import { toDesignDoc } from '../../src/doc/file';
import type { LocalDesignDoc } from '../../src/doc/model';
import {
  ExportError,
  FORMAT_ORDER,
  exportNotes,
  statsRows,
  threadRows,
} from '../../src/export/model';
import { exportFile } from '../../src/export/writer';
import { webFonts } from '../../src/fonts/load';
import { appliqueStep, trimsNote, warningText, wordingContext } from '../../src/plan/wording';
import { yards } from '../../src/plan/summary';
import { strings } from '../../src/strings';
import { diskFetch } from '../plan/diskFetch';
import { docOf, square } from '../plan/fixtures';

const plan = (doc: LocalDesignDoc) => planDesign(toDesignDoc(doc), { fonts: webFonts(diskFetch) });

const RED: [number, number, number] = [200, 30, 40];
const BLUE: [number, number, number] = [50, 100, 200];
const circle = square({ id: 3, kind: 'circle', w: 30, h: 30, color: RED, stitch: 'applique' });

let squarePlan: PlanResult;
let appliquePlan: PlanResult;
let twoPlan: PlanResult;

beforeAll(async () => {
  await loadGeometry();
  await loadOutlineLibs();
  squarePlan = await plan(docOf([square(), square({ id: 4, x: 25, color: BLUE })]));
  appliquePlan = await plan(docOf([circle]));
  twoPlan = await plan(docOf([square({ color: BLUE, x: -30 }), { ...circle, x: 20 }]));
}, 120_000);

/** A result with only the stats and warnings the stats and notes read. */
function fakeResult(stats: Partial<PlanStats>, warnings: PlanWarning[] = []): PlanResult {
  return {
    plan: { records: [], threads: [] },
    ties: [],
    asIs: [],
    stats: {
      stitches: 0,
      trims: 0,
      jumps: 0,
      colors: 1,
      stops: 0,
      threads: [{ rgb: RED, stitches: 0, lengthMM: 1000 }],
      boundsMM: [-25.4, -25.4, 25.4, 25.4],
      minutes: 3,
      safety: { removed: 0, hot: 0, worst: 0, outside: false },
      ...stats,
    },
    warnings,
    stops: [],
  };
}

describe('FORMAT_ORDER', () => {
  it('lists the six formats, EXP first and DST last', () => {
    expect(FORMAT_ORDER).toEqual(['exp', 'pes', 'jef', 'vp3', 'xxx', 'dst']);
  });
});

describe('exportFile', () => {
  it('names the file from the design name and writes bytes that read back', () => {
    const name = "José's towel 💖";
    const { bytes, fileName } = exportFile('pes', squarePlan, name);
    expect(fileName).toBe(`${safeName(name)}.pes`);
    const back = readEmbroidery(fileName, bytes);
    expect(countCommands(back).stitch).toBe(squarePlan.stats.stitches);
  });

  it('writes every format in a way readEmbroidery reads', () => {
    for (const fmt of FORMAT_ORDER) {
      const { bytes, fileName } = exportFile(fmt, squarePlan, 'Towel');
      expect(fileName).toBe(`Towel.${fmt}`);
      expect(bytes.length).toBeGreaterThan(0);
      expect(countCommands(readEmbroidery(fileName, bytes)).stitch).toBeGreaterThan(0);
    }
  });

  it('writes a design with appliqué stops in a way every format reads back', () => {
    expect(appliquePlan.stats.stops).toBe(2);
    for (const fmt of FORMAT_ORDER) {
      const { bytes, fileName } = exportFile(fmt, appliquePlan, 'Patch');
      const back = countCommands(readEmbroidery(fileName, bytes));
      expect(back.stitch, fmt).toBe(appliquePlan.stats.stitches);
      // Each stop still pauses the machine, as a stop or a colour change. VP3 has no stop or
      // colour code inside one thread's block, so its writer drops them, as pyembroidery's does.
      if (fmt !== 'vp3') expect(back.stop + back.color, fmt).toBe(appliquePlan.stats.stops);
    }
  });

  it('does not change the plan it was given', () => {
    exportFile('exp', squarePlan, 'Other name');
    expect(squarePlan.plan.name).not.toBe('Other name');
  });

  it('turns too many colours for PES into an ExportError', () => {
    const records: StitchPlan['records'] = [];
    const threads: StitchPlan['threads'] = [];
    for (let i = 0; i < 300; i++) {
      if (i) records.push({ cmd: 'color', x: 0, y: 0 });
      records.push({ cmd: 'stitch', x: i, y: 0 }, { cmd: 'stitch', x: i, y: 10 });
      threads.push({ rgb: [i % 256, 0, 0], name: `t${i}` });
    }
    const p: StitchPlan = { records, threads };
    const r: PlanResult = {
      ...fakeResult({}),
      plan: p,
      stats: planStats(p, { removed: 0, hot: 0, worst: 0, outside: false }),
    };
    let err: unknown;
    try {
      exportFile('pes', r, 'x');
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ExportError);
    expect((err as ExportError).code).toBe('too-many-colors');
  });
});

describe('threadRows', () => {
  it('has one row per block with its colour, yards and stitches', () => {
    const rows = threadRows(squarePlan);
    expect(rows).toHaveLength(squarePlan.plan.threads.length);
    rows.forEach((row, i) => {
      const t = squarePlan.stats.threads[i]!;
      expect(row).toEqual({
        n: i + 1,
        rgb: t.rgb,
        name: colorName(t.rgb),
        yards: yards(t.lengthMM),
        stitches: t.stitches,
        steps: [],
      });
    });
  });

  it('puts the placement and tack-down steps on an appliqué circle’s first block', () => {
    const rows = threadRows(appliquePlan);
    const nm = colorName(RED);
    expect(rows[0]!.steps).toEqual([
      appliqueStep('applique-placement', nm),
      appliqueStep('applique-tackdown', nm),
    ]);
    for (const row of rows.slice(1)) expect(row.steps).toEqual([]);
  });

  it('puts the steps on the block the appliqué stitches in', () => {
    const rows = threadRows(twoPlan);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows[0]!.steps).toEqual([]);
    const i = rows.findIndex((r) => r.steps.length);
    expect(rows[i]!.rgb).toEqual(RED);
    expect(rows[i]!.steps).toHaveLength(2);
  });
});

describe('statsRows', () => {
  const doc = docOf([square()], { fabric: 'knit', hoop: 'medium' });
  const r = fakeResult({ stitches: 1234, minutes: 4 });

  it('names a custom hoop "Your hoop"', () => {
    const rows = statsRows(r, docOf([square()], { hoop: '140x203' }));
    expect(rows[2]!.value).toBe(strings.exp.stats.hoopValue(strings.hoopCustom.name, '5.5', '8.0'));
  });

  it('reads like legacy: time, size, hoop, stitches, thread, stabilizer, safety', () => {
    const rows = statsRows(r, doc);
    const t = strings.exp.stats;
    expect(rows.map((x) => x.label)).toEqual([
      t.time,
      t.size,
      t.hoop,
      t.stitches,
      t.thread,
      t.stabilizer,
      t.safety,
    ]);
    expect(rows[0]!.value).toBe(t.minutes(4));
    expect(rows[1]!.value).toBe(t.inches('2.0', '2.0'));
    expect(rows[2]!.value).toBe(t.hoopValue(strings.hoops.medium, '3.9', '5.1'));
    expect(rows[3]!.value).toBe('1,234');
    // 1000 mm: yards(1000) = 2 on top, 1 of bobbin
    expect(rows[4]!.value).toBe(t.threadValue(2, 1));
    expect(rows[6]!.value).toBe(t.noProblems);
    expect(rows[6]!.bad).toBeFalsy();
  });

  it('gives the knit stabilizer advice', () => {
    expect(statsRows(r, doc)[5]!.value).toBe(strings.stabilizer.knit);
  });

  it('adds the heavier-stabilizer sentence to a dense design', () => {
    // 1 × 1 in, 1300 stitches: 1300 per square inch
    const dense = fakeResult({ stitches: 1300, boundsMM: [0, 0, 25.4, 25.4] });
    expect(statsRows(dense, doc)[5]!.value).toBe(strings.stabilizer.knit + strings.exp.heavier);
    const light = fakeResult({ stitches: 1299, boundsMM: [0, 0, 25.4, 25.4] });
    expect(statsRows(light, doc)[5]!.value).toBe(strings.stabilizer.knit);
  });

  it('bobbin is a third of the top thread, at least 1 yard', () => {
    const many = fakeResult({
      threads: [
        { rgb: RED, stitches: 0, lengthMM: 914.4 * 8 },
        { rgb: BLUE, stitches: 0, lengthMM: 914.4 * 8 },
      ],
    });
    // 10 + 10 on top
    expect(statsRows(many, doc)[4]!.value).toBe(strings.exp.stats.threadValue(20, 7));
  });

  it('flags dense spots and counts the cleaned-up tiny stitches', () => {
    const t = strings.exp.stats;
    const hot = fakeResult({ safety: { removed: 5, hot: 2, worst: 9, outside: false } });
    const row = statsRows(hot, doc)[6]!;
    expect(row.value).toBe(t.denseSpots(2) + t.cleaned(5));
    expect(row.bad).toBe(true);
    const clean = fakeResult({ safety: { removed: 3, hot: 0, worst: 0, outside: false } });
    expect(statsRows(clean, doc)[6]!.value).toBe(t.noProblems + t.cleaned(3));
  });
});

describe('exportNotes', () => {
  const doc = docOf([square()]);
  const ctx = wordingContext(doc);

  it('drops tiny-stitches-removed and adds the trims note over 150 trims', () => {
    const outside: PlanWarning = { code: 'outside-hoop', count: 3, boundsMM: [0, 0, 1, 1] };
    const r = fakeResult({ trims: 151 }, [{ code: 'tiny-stitches-removed', count: 4 }, outside]);
    expect(exportNotes(r, doc)).toEqual([warningText(outside, ctx), trimsNote(151)]);
    expect(exportNotes(fakeResult({ trims: 150 }, [outside]), doc)).toEqual([
      warningText(outside, ctx),
    ]);
  });

  it('says each sentence once (a warning repeats per letter part)', () => {
    const part = (n: number, objectId = 1): PlanWarning => ({
      code: 'outline-fallback',
      objectId,
      part: n,
      reason: 'threw',
    });
    const r = fakeResult({}, [part(0), part(1), part(0, 9)]);
    expect(exportNotes(r, doc)).toEqual([warningText(part(0), ctx), warningText(part(0, 9), ctx)]);
  });
});
