// Test-only lettering harness (Stage 5a exit gate): renders a text corpus case
// (test/corpus/text-<case>/case.json) with renderText, stitches it with stitchElements and
// assemblePlan, and compares the plan with Ink/Stitch v3.3.0's reference (inkstitch.json, from
// tools/inkstitch/lettering/render.py then run.sh) with the corpus metrics and tolerances
// (compare.ts, AGENTS.md "Ink/Stitch comparison tolerances").
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  assemblePlan,
  stitchElements,
  stitchSatin,
  type AssembleOptions,
  type StitchPlan,
} from '../../src/index';
import type { EngineElement } from '../../src/elements/sequence';
import { renderText, type RenderedText, type RenderOptions } from '../../src/lettering/render';
import { bundledFont } from '../lettering/helpers';
import {
  artifactSVG,
  compareAngles,
  comparePlans,
  harnessGeometry,
  inkTopLayer,
  loadInkPlan,
  maxStitchParamMM,
  TOLERANCES,
  underlaysOff,
  type AngleResult,
  type ComparisonResult,
} from './compare';
import { CORPUS_DIR } from './loadFixture';

/** A text case: `case.json` in `test/corpus/<name>/`. */
export interface TextCase {
  /** A bundled font id, or a test-only font in `text-fonts/`. */
  font: string;
  text: string;
  /** Every case sets `backAndForth`; `originMM` is always (0, 0) (fillFrame = upstream's px). */
  options?: RenderOptions;
  /** Keep only the first satin, every underlay off and no lock stitches (the angle check). */
  topLayerOnly?: true;
}

/** Every text case, by directory name. */
export const TEXT_CASES = [
  'text-caffeine-hello',
  'text-tt-as',
  'text-tt-word',
  'text-barstitch-quilt',
  'text-magnolia-word',
  'text-initials-nk',
  'text-glacial-abc',
  'text-invercelia-ac',
  'text-align-center',
  'text-letter-spacing',
  'text-line-height',
  'text-trim-words',
  'text-back-forth',
  'text-scale',
  'text-monogram',
  'text-apesplit',
  'text-chicken-scratch',
  'text-arc',
  'text-stretch',
  'text-angle-o',
];

const ARTIFACTS = join(CORPUS_DIR, '..', '..', 'test-artifacts');

export function loadTextCase(name: string): TextCase {
  return JSON.parse(readFileSync(join(CORPUS_DIR, name, 'case.json'), 'utf8')) as TextCase;
}

const renderMemo = new Map<string, Promise<RenderedText>>();

/** The case rendered at origin (0, 0), so its fill frame is upstream's document px. */
export function renderTextCase(name: string): Promise<RenderedText> {
  // Memoised by case name, so compareTextAngle reuses the render compareTextCase made (#46).
  let r = renderMemo.get(name);
  if (r === undefined) {
    r = (async () => {
      const c = loadTextCase(name);
      const geom = await harnessGeometry();
      const opts = { ...c.options, originMM: { x: 0, y: 0 } };
      return renderText(bundledFont(c.font), c.text, opts, geom);
    })();
    renderMemo.set(name, r);
  }
  return r;
}

/** The first satin with every underlay off and no lock stitches (render.py's topLayerOnly). */
function topLayerOnly(elements: readonly EngineElement[]): EngineElement[] {
  const satin = elements.find((e) => e.kind === 'satin');
  if (satin?.kind !== 'satin') throw new Error('topLayerOnly: the text has no satin');
  const params = {
    ...underlaysOff(satin.params),
    lockStart: null,
    lockEnd: null,
    forceLock: false,
  };
  return [{ ...satin, params }];
}

/**
 * Our plan for a text case: renderText at origin (0, 0), stitchElements in its fill frame, then
 * assemblePlan (defaults unless `assemble` says otherwise). `maxStitchParamMM` and `hasFill` as
 * ourPlan computes them.
 */
export async function ourTextPlan(
  name: string,
  assemble: AssembleOptions = {},
): Promise<{
  plan: StitchPlan;
  maxStitchParamMM: number;
  hasFill: boolean;
  rendered: RenderedText;
}> {
  const rendered = await renderTextCase(name);
  const elements = loadTextCase(name).topLayerOnly
    ? topLayerOnly(rendered.elements)
    : rendered.elements;
  const geom = await harnessGeometry();
  const groups = stitchElements(elements, geom, rendered.fillFrame).flat();
  return {
    plan: assemblePlan(groups, assemble),
    maxStitchParamMM: maxStitchParamMM(elements),
    hasFill: elements.some((e) => e.kind === 'fill'),
    rendered,
  };
}

/**
 * ourTextPlan against inkstitch.json with TOLERANCES, coverage gated when the text has a fill.
 * Writes `test-artifacts/<name>.svg`.
 */
export async function compareTextCase(
  name: string,
): Promise<{ result: ComparisonResult; plan: StitchPlan; ink: StitchPlan }> {
  const { plan, maxStitchParamMM: maxParam, hasFill } = await ourTextPlan(name);
  const ink = loadInkPlan(name);
  const result = comparePlans(name, plan, ink, maxParam, TOLERANCES, hasFill);
  mkdirSync(ARTIFACTS, { recursive: true });
  writeFileSync(join(ARTIFACTS, `${name}.svg`), artifactSVG(result, plan, ink));
  return { result, plan, ink };
}

/**
 * The angle-continuity gate on a topLayerOnly case: our first satin through stitchSatin with
 * every underlay off (no context) against the case's Ink/Stitch stitches laid out on ours.
 */
export async function compareTextAngle(name: string): Promise<AngleResult> {
  const satin = (await renderTextCase(name)).elements.find((e) => e.kind === 'satin');
  if (satin?.kind !== 'satin') throw new Error(`${name}: the text has no satin`);
  const { groups } = stitchSatin(satin.subpaths, underlaysOff(satin.params), satin.color);
  const ours = groups.flatMap((g) => g.stitches.map((q) => ({ x: q.x, y: q.y })));
  return compareAngles(ours, inkTopLayer(name, ours));
}
