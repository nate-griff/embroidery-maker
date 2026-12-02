// The full-design quality corpus (spec 8.3, the Stage 6b exit gate): eight designs planned with
// planDesign, every cleaned plan checked for stitch lengths, density, the hoop and lock stitches,
// and the whole corpus timed. The designs are JSON design files in `fixtures/`, plus the legacy
// sample (docs/review/2026-11-30/app_plan.json in the legacy v1 file, through the legacy import).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { satinParamsFor } from '../../src/design/fabric-map';
import { readDesignFile } from '../../src/design/file';
import { hoopById } from '../../src/design/hoops';
import { importLegacyV1 } from '../../src/design/legacy';
import { tunedFabric } from '../../src/design/tuning';
import type { DesignDoc } from '../../src/design/types';
import { planDesign } from '../../src/designPlan/plan';
import type { PlanResult } from '../../src/designPlan/types';
import { loadGeometry } from '../../src/geometry/geos';
import { loadOutlineLibs } from '../../src/outline';
import { SATIN_STITCH_SLACK_MM } from '../../src/outline/emit';
import { findDenseSpots, findOutsideHoop } from '../../src/safety/checks';
import { legacyDesign } from '../design/legacyFixture';
import { diskFonts } from './fonts';

const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));
const fromFile = (name: string) => (): DesignDoc =>
  readDesignFile(readFileSync(`${FIXTURES}${name}.json`, 'utf8')).doc;

interface Case {
  name: string;
  load: () => DesignDoc;
  /** The design reaches past the hoop on purpose: it must warn `outside-hoop` instead. */
  outsideHoop?: boolean;
}

const CASES: Case[] = [
  { name: 'legacy-sample', load: () => importLegacyV1(legacyDesign()).doc },
  { name: 'emma-script', load: fromFile('emma-script') },
  { name: 'monogram', load: fromFile('monogram') },
  { name: 'heart-border', load: fromFile('heart-border') },
  { name: 'applique-circle', load: fromFile('applique-circle') },
  { name: 'bold-outline-shadow', load: fromFile('bold-outline-shadow') },
  { name: 'arched-text', load: fromFile('arched-text') },
  { name: 'mixed-outside-hoop', load: fromFile('mixed-outside-hoop'), outsideHoop: true },
];

type Check = 'stitch-length' | 'density' | 'hoop' | 'ties';
const CHECKS: Check[] = ['stitch-length', 'density', 'hoop', 'ties'];

/**
 * Known failures, `case/check` → GitHub issue (the MVP rule: a fix over about half a day is parked
 * here with its issue). The test runs as `it.fails`, so a fix shows up as a failure to remove.
 */
const EXPECTED_FAILURES: Partial<Record<`${string}/${Check}`, number>> = {
  // 51 holes in a 1 mm cell (limit 45): "Ava" in forced Satin, dense, at a letter's inner crotch
  'legacy-sample/density': 63,
};

/** The whole corpus plans in this time on CI (spec 8.3). */
const CORPUS_BUDGET_MS = 60_000;
/** A stitch shorter than this, mm, is a tiny stitch (the cleanup's 0.3 mm). */
const MIN_STITCH_MM = 0.3;

interface Planned {
  doc: DesignDoc;
  result: PlanResult;
  ms: number;
}
const planned = new Map<string, Planned>();
let totalMs = 0;

beforeAll(async () => {
  await loadGeometry();
  await loadOutlineLibs();
  for (const c of CASES) {
    const doc = c.load();
    const t0 = performance.now();
    const result = await planDesign(doc, { fonts: diskFonts });
    const ms = performance.now() - t0;
    totalMs += ms;
    planned.set(c.name, { doc, result, ms });
  }
}, 240_000);

/** Problems found by one check, as short readable lines (empty when it passes). */
function problems(check: Check, c: Case, { doc, result }: Planned): string[] {
  const { plan, ties, asIs } = result;
  const recs = plan.records;
  const out: string[] = [];
  if (check === 'stitch-length') {
    // a satin may be satMax wide plus the pull compensation the satin planner adds to each rail
    // (satinParamsFor: the fabric's pull + 0.05 mm, at most), the limit outline/emit.ts keeps
    const f = tunedFabric(doc.fabric);
    const [p0, p1] = satinParamsFor(f).pullCompMM;
    const maxMM = f.satMax + p0 + p1 + SATIN_STITCH_SLACK_MM;
    let last: { x: number; y: number } | null = null;
    recs.forEach((r, i) => {
      if (r.cmd === 'stitch' && last && !asIs[i]) {
        const mm = Math.hypot(r.x - last.x, r.y - last.y) / 10;
        if (mm > maxMM) out.push(`record ${i}: ${mm.toFixed(2)} mm > ${maxMM.toFixed(2)} mm`);
        if (mm < MIN_STITCH_MM && !ties[i])
          out.push(`record ${i}: ${mm.toFixed(3)} mm < ${MIN_STITCH_MM} mm, not a lock stitch`);
      }
      if (r.cmd === 'stitch' || r.cmd === 'jump') last = r;
    });
  } else if (check === 'density') {
    const d = findDenseSpots(plan);
    for (const s of d.spots) out.push(`${s.count} holes in the 1 mm cell at (${s.x}, ${s.y}) mm`);
  } else if (check === 'hoop') {
    const outside = findOutsideHoop(plan, hoopById(doc.hoop));
    const warned = result.warnings.some((w) => w.code === 'outside-hoop');
    if (c.outsideHoop) {
      if (!outside.outside) out.push('nothing outside the hoop');
      if (!warned) out.push('no outside-hoop warning');
    } else if (outside.outside)
      out.push(`${outside.count} needle positions outside, within ${outside.boundsMM.join(', ')}`);
  } else {
    // each colour block: its first and last stitch are lock stitches, except where a stitch file
    // (R9: no lock stitches added) starts or ends it
    let first = -1;
    let lastStitch = -1;
    let block = 0;
    const close = () => {
      if (first < 0) return;
      if (!ties[first] && !asIs[first]) out.push(`block ${block}: no tie-in at record ${first}`);
      if (!ties[lastStitch] && !asIs[lastStitch])
        out.push(`block ${block}: no tie-off at record ${lastStitch}`);
    };
    recs.forEach((r, i) => {
      if (r.cmd === 'stitch') {
        if (first < 0) first = i;
        lastStitch = i;
      } else if (r.cmd === 'color') {
        close();
        first = -1;
        block++;
      }
    });
    close();
  }
  return out;
}

describe('full-design quality corpus (spec 8.3)', () => {
  it('plans every design whole, with masks aligned to the cleaned plan', () => {
    for (const c of CASES) {
      const { result } = planned.get(c.name)!;
      expect(result.stats.stitches, c.name).toBeGreaterThan(1000);
      expect(result.ties, c.name).toHaveLength(result.plan.records.length);
      expect(result.asIs, c.name).toHaveLength(result.plan.records.length);
      // every font loads (the legacy sample's heart is library art the engine can't draw alone)
      const codes = result.warnings.map((w) => w.code);
      expect(codes, c.name).not.toContain('font-unavailable');
      if (c.name !== 'legacy-sample') expect(codes, c.name).not.toContain('shape-outline-unknown');
    }
    const stops = planned.get('applique-circle')!.result.stops.map((s) => s.kind);
    expect(stops).toEqual(['applique-placement', 'applique-tackdown']);
    expect(planned.get('mixed-outside-hoop')!.result.asIs.some(Boolean)).toBe(true);
  });

  for (const c of CASES)
    describe(c.name, () => {
      for (const check of CHECKS) {
        const issue = EXPECTED_FAILURES[`${c.name}/${check}`];
        const run = issue === undefined ? it : it.fails;
        run(issue === undefined ? check : `${check} (expected failure, issue #${issue})`, () => {
          expect(problems(check, c, planned.get(c.name)!).slice(0, 10)).toEqual([]);
        });
      }
    });

  it(`plans the whole corpus in under ${CORPUS_BUDGET_MS / 1000} s`, () => {
    const times = CASES.map((c) => `${c.name} ${Math.round(planned.get(c.name)!.ms)} ms`);
    console.log(`[quality] ${Math.round(totalMs)} ms: ${times.join(', ')}`);
    expect(totalMs).toBeLessThan(CORPUS_BUDGET_MS);
  });
});
