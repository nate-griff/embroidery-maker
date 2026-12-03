// The design key the planner caches by (Stage 8a, R3): two docs with one key plan the same
// stitches. Original code.
import { normalizeTuning, type PlanWarning, type TuningSet } from '@em/engine';
import type { LocalDesignDoc } from '../doc/model';

/** 32-bit FNV-1a over the string's UTF-16 code units, as 8 hex digits. */
function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

// Each stitch list's contribution to the key, by list: a list is never edited in place and every
// copy of the doc shares it (doc/clone), so an edit hashes only what changed, not 100,000 stitches.
const dataKeys = new WeakMap<readonly number[], string>();

function dataKey(data: readonly number[]): string {
  let k = dataKeys.get(data);
  if (k === undefined) {
    const s = JSON.stringify(data);
    dataKeys.set(data, (k = `${fnv1a(s)}-${s.length}`));
  }
  return k;
}

/**
 * FNV-1a of `[objects without their _ keys, hoop, fabric, the fabric's tuning]`, then the string's length (a cheap
 * guard against a 32-bit collision). The name is left out: it doesn't change the stitches. A stitch
 * object's `data` goes in as its own hash and length (`dataKey`).
 */
export function planKey(doc: LocalDesignDoc, tuning: TuningSet = {}): string {
  const objects = doc.objects.map((o) => {
    const c: Record<string, unknown> = {};
    for (const k of Object.keys(o))
      if (k[0] !== '_') c[k] = (o as unknown as Record<string, unknown>)[k];
    if (o.type === 'stitches' && Array.isArray(c.data)) c.data = dataKey(c.data as number[]);
    // a picture's run-length labels are shared by every copy of the doc, like stitch data
    if (o.type === 'bitmap' && Array.isArray(c.labels)) c.labels = dataKey(c.labels as number[]);
    return c;
  });
  const s = JSON.stringify([
    objects,
    doc.hoop,
    doc.fabric,
    // normalizeTuning drops values equal to the preset, so an untuned fabric hashes null
    normalizeTuning(tuning)[doc.fabric] ?? null,
  ]);
  return `${fnv1a(s)}-${s.length}`;
}

/**
 * A plan with a letter style that couldn't load (offline, a 404) isn't kept for its key: the next
 * plan of the same design tries the font again (fonts/load drops a failed load from its memo).
 */
export const fontMissing = (warnings: readonly PlanWarning[]): boolean =>
  warnings.some((w) => w.code === 'font-unavailable');
