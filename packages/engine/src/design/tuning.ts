// Ported from legacy/Embroidery-Maker.html TUNE_LIMITS, clampP, applyTune, tuneSet (the original MVP,
// GPL-3.0-or-later). "Dial in" tuning: per-fabric changes to the presets, clamped to legacy's limits.
// A tuning set stores only values that differ from the preset, as legacy's TUNE does. The change log,
// undo, the plain-words lines and the test-sew questions belong to the Stage 8 screen; legacy tuning
// values and EMT1 codes are not imported (spec section 7: they were set against the old engine).
import { FABRICS, isFabricId, type FabricId, type FabricPreset } from './fabrics';

export type TunableKey = 'pull' | 'dens' | 'ul' | 'satUl' | 'satMax' | 'minLetter';

/** The range each tunable value is clamped to (legacy TUNE_LIMITS). */
export const TUNE_LIMITS: Readonly<Record<TunableKey, readonly [number, number]>> = {
  pull: [0, 0.8],
  dens: [0.65, 1.45],
  ul: [8, 32],
  satUl: [6, 26],
  satMax: [3, 9],
  minLetter: [3, 14],
};
const TUNABLE = Object.keys(TUNE_LIMITS) as TunableKey[];

export type FabricTuning = Partial<Pick<FabricPreset, TunableKey | 'edgeRun'>>;
export type TuningSet = Partial<Record<FabricId, FabricTuning>>;

/** Clamp to the key's limits and round to 0.01 (legacy clampP). */
export function clampTune(key: TunableKey, value: number): number {
  const [a, b] = TUNE_LIMITS[key];
  return Math.round(Math.min(b, Math.max(a, value)) * 100) / 100;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Clean a stored tuning set: known fabrics and keys only, clamped, values equal to the preset dropped. */
export function normalizeTuning(raw: unknown): TuningSet {
  const out: TuningSet = {};
  if (!isRecord(raw)) return out;
  for (const [fab, v] of Object.entries(raw)) {
    if (!isFabricId(fab) || !isRecord(v)) continue;
    const t: FabricTuning = {};
    for (const k of TUNABLE) {
      const x = v[k];
      if (typeof x !== 'number' || !Number.isFinite(x)) continue;
      const c = clampTune(k, x);
      if (c !== FABRICS[fab][k]) t[k] = c;
    }
    if ('edgeRun' in v && Boolean(v.edgeRun) !== FABRICS[fab].edgeRun)
      t.edgeRun = Boolean(v.edgeRun);
    if (Object.keys(t).length) out[fab] = t;
  }
  return out;
}

/** A fabric's preset with its tuning applied (legacy applyTune). */
export function tunedFabric(id: FabricId, tuning: TuningSet = {}): FabricPreset {
  return { ...FABRICS[id], ...(normalizeTuning({ [id]: tuning[id] })[id] ?? {}) };
}

export interface TuningChange {
  key: TunableKey | 'edgeRun';
  from: number | boolean;
  to: number | boolean;
}

/**
 * Apply changes to one fabric (legacy tuneSet without its log and undo): each value clamped, a value
 * back at the preset removed from the set. Returns the new set and what actually changed.
 */
export function applyTuningChanges(
  tuning: TuningSet,
  fabric: FabricId,
  changes: FabricTuning,
): { tuning: TuningSet; changes: TuningChange[] } {
  const cur = tunedFabric(fabric, tuning);
  const next: FabricTuning = { ...(normalizeTuning(tuning)[fabric] ?? {}) };
  const done: TuningChange[] = [];
  for (const [k, val] of Object.entries(changes) as [TunableKey | 'edgeRun', unknown][]) {
    let nv: number | boolean;
    if (k === 'edgeRun') {
      if (val === undefined) continue; // absent means unchanged, not false
      nv = Boolean(val);
    } else if (TUNABLE.includes(k) && typeof val === 'number' && Number.isFinite(val))
      nv = clampTune(k, val);
    else continue;
    if (nv === cur[k]) continue;
    done.push({ key: k, from: cur[k], to: nv });
    if (nv === FABRICS[fabric][k]) delete next[k];
    else (next as Record<string, number | boolean>)[k] = nv;
  }
  const out: TuningSet = { ...normalizeTuning(tuning) };
  if (Object.keys(next).length) out[fabric] = next;
  else delete out[fabric];
  return { tuning: out, changes: done };
}
