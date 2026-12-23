// Ported from legacy/Embroidery-Maker.html TIP, testQuestions, applyTestAnswers and PROBLEMS (the original MVP, GPL-3.0-or-later)
// The dial-in advice: what to ask after a test sew-out, what each answer changes, and the
// "what went wrong" fixes. Nothing here applies a change; the tune window hands the results
// to the store, which clamps and rounds them.
import type { FabricId, FabricPreset, FabricTuning } from '@em/engine';
import { strings } from '../strings';
import { INCH, TESTERS, type TesterSpec } from '../templates/testers';

/** A machine-side or hooping tip: one of the `strings.tune.tips` keys. */
export type TipId = keyof typeof strings.tune.tips;

export interface TuneQuestion {
  k: string;
  q: string;
  opts?: readonly (readonly [string, string])[];
  nums?: readonly (readonly [string, string])[];
}

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** The questions to ask after sewing this fabric's test, built from the test's own sizes. */
export function testQuestions(fab: FabricId): { spec: TesterSpec; qs: TuneQuestion[] } {
  const spec = TESTERS.find((t) => t.fabric === fab) ?? TESTERS[0]!;
  const Q = strings.tune.questions;
  const qs: TuneQuestion[] = [];
  qs.push({
    k: 'bars',
    q: Q.bars.q,
    opts: [...spec.bars.map((w) => [String(w), Q.bars.size(w)] as const), ['all', Q.bars.all]],
  });
  qs.push({
    k: 'gap',
    q: Q.gap.q,
    opts: [
      ['gap', Q.gap.gap],
      ['ok', Q.gap.ok],
      ['ridge', Q.gap.ridge],
    ],
  });
  qs.push({
    k: 'pucker',
    q: Q.pucker.q,
    opts: [
      ['none', Q.pucker.none],
      ['some', Q.pucker.some],
      ['lots', Q.pucker.lots],
    ],
  });
  if (spec.circle)
    qs.push({
      k: 'circle',
      q: Q.circle.q(spec.circle),
      nums: [
        ['cw', Q.circle.cw],
        ['ch', Q.circle.ch],
      ],
    });
  if (spec.rings)
    qs.push({
      k: 'rings',
      q: Q.rings.q,
      opts: [
        ['both', Q.rings.both],
        ['purple', Q.rings.purple],
        ['black', Q.rings.black],
        ['neither', Q.rings.neither],
      ],
    });
  qs.push({
    k: 'dens',
    q: Q.dens.q(spec.circle ? Q.dens.purple : Q.dens.gold, spec.dens.join(', ')),
    opts: spec.dens.map((d) => [d, cap(d)] as const),
  });
  qs.push({
    k: 'letters',
    q: Q.letters.q,
    opts: [...spec.letters.map((l) => [l, Q.letters.size(l)] as const), ['none', Q.letters.none]],
  });
  qs.push({
    k: 'back',
    q: Q.back.q,
    opts: [
      ['ok', Q.back.ok],
      ['none', Q.back.none],
      ['front', Q.back.front],
    ],
  });
  qs.push({
    k: 'nest',
    q: Q.nest.q,
    opts: [
      ['no', Q.nest.no],
      ['yes', Q.nest.yes],
    ],
  });
  return { spec, qs };
}

/**
 * What the answers change, and which tips to show. `f` is the fabric's current (tuned)
 * preset. Values are raw sums; the store clamps and rounds them.
 */
export function testChanges(
  fab: FabricId,
  f: FabricPreset,
  a: Record<string, string | undefined>,
): { changes: FabricTuning; tips: TipId[] } {
  const { spec } = testQuestions(fab);
  const ch: FabricTuning = {};
  const tips: TipId[] = [];
  if (a.bars) ch.satMax = a.bars === 'all' ? Math.max(...spec.bars) + 1 : +a.bars + 0.5;
  if (a.gap === 'gap') ch.pull = f.pull + 0.1;
  else if (a.gap === 'ridge') ch.pull = f.pull - 0.1;
  if (a.pucker === 'some') {
    ch.ul = f.ul - 2;
    if (!a.dens) ch.dens = f.dens + 0.03;
    tips.push('pucker');
  }
  if (a.pucker === 'lots') {
    ch.ul = f.ul - 4;
    if (!a.dens) ch.dens = f.dens + 0.07;
    tips.push('pucker');
  }
  if (spec.circle && a.cw && a.ch) {
    const lo = Math.min(+a.cw, +a.ch);
    const hi = Math.max(+a.cw, +a.ch);
    const short = spec.circle - lo;
    if (short > 0.7) ch.pull = (ch.pull ?? f.pull) + Math.min(0.3, short * 0.05);
    if (hi - lo > 1.5) tips.push('stretch');
  }
  if (a.rings === 'black' || a.rings === 'neither') {
    ch.edgeRun = true;
    ch.satUl = f.satUl - 2;
  }
  if (a.rings === 'purple' || a.rings === 'neither') tips.push('thinLine');
  if (a.dens && a.dens !== 'normal') {
    const k = a.dens === 'light' ? 1.3 : a.dens === 'dense' ? 0.8 : 1;
    ch.dens = (ch.dens ?? f.dens) * k;
  }
  if (a.letters) {
    ch.minLetter =
      a.letters === 'none' ? INCH[spec.letters[0]!] * 1.15 : INCH[a.letters as keyof typeof INCH];
  }
  if (a.back === 'none') tips.push('topLoose');
  else if (a.back === 'front') tips.push('topTight');
  if (a.nest === 'yes') tips.push('nest');
  return { changes: ch, tips };
}

export interface Problem {
  k: string;
  label: string;
  fix: ((f: FabricPreset) => FabricTuning) | null;
  tip?: TipId;
}

const P = strings.tune.problems;

/** "Fix a problem": one tap nudges one step (legacy PROBLEMS). */
export const PROBLEMS: readonly Problem[] = [
  { k: 'gap', label: P.gap, fix: (f) => ({ pull: f.pull + 0.1 }) },
  { k: 'fat', label: P.fat, fix: (f) => ({ pull: f.pull - 0.1 }) },
  { k: 'thin', label: P.thin, fix: (f) => ({ dens: f.dens - 0.06 }) },
  { k: 'stiff', label: P.stiff, fix: (f) => ({ dens: f.dens + 0.06, ul: f.ul + 2 }) },
  {
    k: 'pucker',
    label: P.pucker,
    fix: (f) => ({ ul: f.ul - 2, dens: f.dens + 0.03 }),
    tip: 'pucker',
  },
  { k: 'loopy', label: P.loopy, fix: (f) => ({ satMax: f.satMax - 1 }) },
  { k: 'blocky', label: P.blocky, fix: (f) => ({ satMax: f.satMax + 1 }) },
  {
    k: 'sink',
    label: P.sink,
    fix: (f) => ({ edgeRun: true, satUl: f.satUl - 2 }),
    tip: 'thinLine',
  },
  { k: 'letters', label: P.letters, fix: (f) => ({ minLetter: f.minLetter + 1.5 }) },
  { k: 'nest', label: P.nest, fix: null, tip: 'nest' },
  { k: 'front', label: P.front, fix: null, tip: 'topTight' },
  { k: 'back', label: P.back, fix: null, tip: 'topLoose' },
];
