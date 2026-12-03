// Messages between the page and the planner worker (Stage 8a). Plain data only: they cross the
// worker boundary by structured clone (R7). Original code.
import type { DesignDoc, InkstitchExport, PlanResult, TuningSet } from '@em/engine';

/**
 * `plan` and `svg` carry the design and its `planKey`; the worker plans a key's objects once and
 * reuses them (R3). `cancel` stops a queued or running request by id.
 */
export type PlanRequest =
  | { type: 'plan' | 'svg'; id: number; key: string; doc: DesignDoc; tuning?: TuningSet }
  | { type: 'cancel'; id: number };

/**
 * One reply per `plan` or `svg` request: its result, `aborted` after a cancel, or `error`. `alive`
 * carries no request: the worker sends it at each yield while it works, so the page can tell a long
 * plan from a hung one (#69).
 */
export type PlanReply =
  | { type: 'alive' }
  | { type: 'plan'; id: number; result: PlanResult }
  | { type: 'svg'; id: number; svg: InkstitchExport }
  | { type: 'aborted'; id: number }
  | { type: 'error'; id: number; message: string };
