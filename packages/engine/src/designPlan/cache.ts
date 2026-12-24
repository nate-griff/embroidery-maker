// A cache of planned objects across plans (issue #67). Original code (no upstream source).
//
// Planning one object runs algorithm 7 (`outlineToElements`), which stitches every piece to check
// it, and then `assembleDesign` stitches every element again with its neighbours' context. The
// live estimate replans the whole design after each edit, so an object nobody touched was planned,
// and so stitched twice, again on every replan. With a cache it is planned once and only
// assembled after that, so each of its elements is stitched once per replan.

import { FillPassMemo } from '../fill/prepMemo';
import type { PlanOptions, PlannedObject } from './types';

/** How many object plans a cache keeps; the least recently used is dropped past this. */
export const PLAN_CACHE_MAX = 128;

/**
 * Object plans by content: a key built from every field the plan reads (`planObjects` makes it),
 * so a cloned or re-sent object hits. Keep one per planner and pass it as `PlanOptions.cache`; a
 * plan with other fonts, shape outlines or fill rule than the last empties it first, since those
 * are functions the key can't hold. Values are shared between plans and never changed.
 */
export class PlanCache {
  private readonly entries = new Map<string, PlannedObject>();
  private deps: readonly unknown[] = [];
  /**
   * #112: the tatami passes of the last plans, by exact shape and arguments (start and end
   * included). `assembleDesign` stitches every element again in context, and an element whose
   * shape and neighbours did not change gets the same passes, so they are handed back, not
   * stitched again. Not emptied by `bind`: its keys are the geometry itself.
   */
  readonly fillPasses = new FillPassMemo();

  constructor(readonly max = PLAN_CACHE_MAX) {}

  /** Empties the cache when `opts`' fonts, shape outlines or fill rule differ from the last plan's. */
  bind(opts: Pick<PlanOptions, 'fonts' | 'shapeOutline' | 'shapeFillRule'>): void {
    const deps = [opts.fonts, opts.shapeOutline, opts.shapeFillRule];
    if (deps.some((d, i) => d !== this.deps[i])) {
      this.entries.clear();
      this.deps = deps;
    }
  }

  get(key: string): PlannedObject | undefined {
    const hit = this.entries.get(key);
    if (hit !== undefined) {
      this.entries.delete(key);
      this.entries.set(key, hit);
    }
    return hit;
  }

  set(key: string, value: PlannedObject): void {
    this.entries.delete(key);
    this.entries.set(key, value);
    if (this.entries.size > this.max) this.entries.delete(this.entries.keys().next().value!);
  }

  /** Entries held (for tests). */
  get size(): number {
    return this.entries.size;
  }
}
