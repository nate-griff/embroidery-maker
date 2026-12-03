// Copies of the editor's document that share stitch data (Stage 8c fix wave, I1). Original code.
import type { DesignObject, LocalDesignDoc } from './model';

/**
 * A stitch object's `data` (often hundreds of thousands of numbers) is never edited in place:
 * every copy of the doc, every undo step and every migrated file carries the same frozen array, so
 * the board's path cache and the plan key's per-list hash keep hitting while you edit.
 */
export function freezeData<T extends readonly number[]>(data: T): T {
  return Object.isFrozen(data) ? data : (Object.freeze(data) as T);
}

/** A deep copy of the objects, except each stitch object's `data` and picture's `labels`, which are frozen and shared. */
export function cloneObjects(objects: readonly DesignObject[]): DesignObject[] {
  return objects.map((o) => {
    const shared =
      o.type === 'stitches' && Array.isArray(o.data)
        ? 'data'
        : o.type === 'bitmap' && Array.isArray(o.labels)
          ? 'labels'
          : null;
    if (shared === null) return structuredClone(o);
    // Key by key, so the copy keeps the original's key order (the plan key and the file follow it).
    const c: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o))
      c[k] = k === shared ? freezeData(v as readonly number[]) : structuredClone(v);
    return c as unknown as DesignObject;
  });
}

/** A deep copy of the doc that shares stitch data (see `cloneObjects`). */
export function cloneDoc(doc: LocalDesignDoc): LocalDesignDoc {
  return { ...doc, objects: cloneObjects(doc.objects) };
}
