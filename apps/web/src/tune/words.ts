// Ported from legacy/Embroidery-Maker.html TUNE_WORDS and the fabric label helpers (the original MVP, GPL-3.0-or-later)
import type { FabricId, TuningChange, TuningSet } from '@em/engine';
import { strings } from '../strings';

/** One change as a sentence, e.g. "Edge overlap: 0.25 mm → 0.35 mm". */
export function tuneLine(c: TuningChange): string {
  return `${strings.tune.words[c.key]}: ${strings.tune.value[c.key](c.from)} → ${strings.tune.value[c.key](c.to)}`;
}

/** The short fabric name: the label up to its colon. */
export function fabricWord(id: FabricId): string {
  return strings.fabrics[id].split(':')[0]!;
}

/** The fabric's label, marked when it has tuned values. */
export function fabricLabel(id: FabricId, tuning: TuningSet): string {
  const t = tuning[id];
  return strings.fabrics[id] + (t && Object.keys(t).length ? strings.tune.tunedMark : '');
}
