// The lettering corpus (Stage 5a exit gate): every text case against Ink/Stitch v3.3.0's own
// render (tools/inkstitch/lettering/render.py, then run.sh). See AGENTS.md "The oracle contract".
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { StitchPlan } from '../../src/index';
import { ANGLE_TOLERANCES, loadInkPlan, type ComparisonResult } from './compare';
import { CORPUS_DIR } from './loadFixture';
import { bundledFont } from '../lettering/helpers';
import {
  compareTextAngle,
  compareTextCase,
  loadTextCase,
  ourTextPlan,
  TEXT_CASES,
} from './textCase';

/**
 * Per-case expectations for documented deliberate deviations (AGENTS.md "Deliberate deviations"),
 * keyed by case, each with a comment naming its deviation row. One case carries a pinned failure;
 * every other case passes.
 */
const TEXT_EXPECTED_FAILURES: Record<string, string[]> = {
  // text-magnolia-word needs no entry since #47 applied each element's `min_stitch_length_mm`
  // (magnolia's satins set 0.5 mm) and #111 inkex's is_line rule (`inkexLines`): 1054 = 1054
  // stitches, Hausdorff under 0.001 mm.
  // Deviation row on `firstStitchApprox`: apesplit's satins keep start/end at the nearest point
  // (its SVGs are new enough to skip the migration that turns it off), so each satin ends nearest
  // the next satin's first rail start instead of its whole shape, and four same-colour gaps grow
  // past the 3 mm collapse length. Upstream with that approximation patched in also gives 15.
  // The same travel lands its stitch points up to 1.76 mm from Ink/Stitch's (stitch-point
  // Hausdorff, #16).
  'text-apesplit': ['breaks 15 > Ink/Stitch 11', 'stitchHausdorffMM 1.76 > 1.4'],
};

const count = (plan: StitchPlan, cmd: string): number =>
  plan.records.filter((r) => r.cmd === cmd).length;

// each case is rendered and stitched once, whichever test asks first
const memo = new Map<string, ReturnType<typeof compareTextCase>>();
function run(c: string): ReturnType<typeof compareTextCase> {
  let r = memo.get(c);
  if (!r) {
    r = compareTextCase(c);
    memo.set(c, r);
  }
  return r;
}

const detail = (r: ComparisonResult): string =>
  JSON.stringify({
    ours: r.ours,
    ink: r.ink,
    hausdorffMM: r.hausdorffMM,
    coverageIoU: r.coverageIoU,
    densityDifference: r.densityDifference,
  });

describe('text corpus directory', () => {
  it('has exactly the text cases plus text-fonts, each with case.json and inkstitch.json', () => {
    const dirs = readdirSync(CORPUS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.startsWith('text-'))
      .map((d) => d.name)
      .sort();
    expect(dirs).toEqual([...TEXT_CASES, 'text-fonts'].sort());
    for (const c of TEXT_CASES) {
      expect(existsSync(join(CORPUS_DIR, c, 'case.json')), c).toBe(true);
      expect(existsSync(join(CORPUS_DIR, c, 'inkstitch.json')), c).toBe(true);
      expect(existsSync(join(CORPUS_DIR, c, 'input.svg')), c).toBe(false);
    }
  });
});

describe('text cases', () => {
  it.each(TEXT_CASES)('%s: case.json sets backAndForth and its font loads', (c) => {
    const tc = loadTextCase(c);
    expect(typeof tc.options?.backAndForth, c).toBe('boolean');
    expect(tc.options?.originMM).toBeUndefined();
    expect(tc.text.length).toBeGreaterThan(0);
    expect(bundledFont(tc.font).meta.id).toBe(tc.font);
  });

  it.each(TEXT_CASES)(
    '%s: our plan has stitches; inkstitch.json has records and threads',
    async (c) => {
      const { plan, rendered } = await ourTextPlan(c);
      expect(count(plan, 'stitch')).toBeGreaterThan(0);
      expect(rendered.warnings).toEqual([]);
      const ink = loadInkPlan(c);
      expect(count(ink, 'stitch')).toBeGreaterThan(0);
      expect(ink.threads.length).toBeGreaterThan(0);
    },
  );
});

// GEOS for the fills and a few thousand stitches per case: CI runners are ~3x slower.
describe('Ink/Stitch lettering corpus', { timeout: 120_000 }, () => {
  it.each(TEXT_CASES)('%s matches Ink/Stitch within tolerance', async (c) => {
    const { result } = await run(c);
    expect(result.failures, detail(result)).toEqual(TEXT_EXPECTED_FAILURES[c] ?? []);
    expect(result.pass, detail(result)).toBe((TEXT_EXPECTED_FAILURES[c] ?? []).length === 0);
  });

  // Our plan also trims before every tied-off same-colour jump (AGENTS.md deviation row on
  // assemblePlan's trims), so the text's own trims are compared with trimLongJumps off.
  it.each(['text-trim-words', 'text-chicken-scratch'])('%s: trims equal Ink/Stitch', async (c) => {
    const { ink } = await run(c);
    const { plan } = await ourTextPlan(c, { trimLongJumps: false });
    expect(count(plan, 'trim')).toBe(count(ink, 'trim'));
  });

  it('text-monogram: four colours, as Ink/Stitch', async () => {
    const { result, plan, ink } = await run('text-monogram');
    expect(result.ours.colors).toBe(4);
    expect(result.ink.colors).toBe(4);
    expect(plan.threads).toEqual(ink.threads);
  });

  it(`text-angle-o: top-layer max zigzag angle change within Ink/Stitch + ${ANGLE_TOLERANCES.slackDeg} deg and <= ${ANGLE_TOLERANCES.maxDeg} deg`, async () => {
    const r = await compareTextAngle('text-angle-o');
    expect(r.failures, JSON.stringify(r)).toEqual([]);
  });
});
