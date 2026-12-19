// Ported from Ink/Stitch v3.3.0 lib/elements/stroke.py (GPL-3)
//
// Stroke element: turns already-flattened polylines (mm) into stitch groups, one group per
// polyline, as upstream's `for path in self.paths`. Supports the running and manual stitch
// methods; ripple and zigzag strokes are not ported. Locks are applied later, at plan assembly.
//
// Deviation: a polyline with fewer than 2 distinct points yields no group (upstream invents a
// 1-px line). Non-finite coordinates throw InvalidPlanError.

import { InvalidPlanError } from '../errors';
import type { Pt } from '../geometry/point';
import type { Thread } from '../plan/types';
import { DEFAULT_LOCK, type LockSpec, type StitchGroup } from '../stitchPlan/types';
import { AttributeReader } from './attributes';
import { beanStitch, evenRunningStitch, repeatPasses } from '../stitches/runningStitch';

export interface StrokeParams {
  method: 'running' | 'manual';
  stitchLengthMM: number[];
  toleranceMM: number;
  repeats: number;
  beanRepeats: number[];
  lockStart: LockSpec | null;
  lockEnd: LockSpec | null;
  forceLock: boolean;
  minJumpLengthMM?: number;
  /** Per-element minimum stitch length (upstream `min_stitch_length_mm`); undefined: plan default. */
  minStitchLengthMM?: number;
}

export const DEFAULT_STROKE: StrokeParams = {
  method: 'running',
  stitchLengthMM: [2.5],
  toleranceMM: 0.2,
  repeats: 1,
  beanRepeats: [0],
  lockStart: DEFAULT_LOCK,
  lockEnd: DEFAULT_LOCK,
  forceLock: false,
};

/**
 * StrokeParams from `inkstitch:*` attributes (keys `inkstitch:<name>`), on AttributeReader: an
 * invalid number is the default. Only the running and manual methods are ported; any other
 * stroke_method throws InvalidPlanError.
 */
export function strokeParamsFromAttributes(attrs: Record<string, string>): StrokeParams {
  const r = new AttributeReader(attrs);
  const method = r.raw('stroke_method') ?? 'running_stitch';
  if (method !== 'running_stitch' && method !== 'manual_stitch') {
    throw new InvalidPlanError(`unsupported stroke_method "${method}"`);
  }
  const p: StrokeParams = {
    ...DEFAULT_STROKE,
    method: method === 'manual_stitch' ? 'manual' : 'running',
    ...r.locks(),
    stitchLengthMM: r.floats('running_stitch_length_mm', DEFAULT_STROKE.stitchLengthMM[0]!),
    toleranceMM: r.float('running_stitch_tolerance_mm', DEFAULT_STROKE.toleranceMM),
    repeats: Math.max(1, Math.trunc(r.float('repeats', 1))),
    beanRepeats: r.floats('bean_stitch_repeats', 0),
  };
  const mj = r.minJumpLengthMM();
  if (mj !== undefined) p.minJumpLengthMM = mj;
  const ms = r.minStitchLengthMM();
  if (ms !== undefined) p.minStitchLengthMM = ms;
  return p;
}

/** Points closer than this (mm) count as the same point. */
const DISTINCT_EPS_MM = 1e-9;

/** Drop consecutive duplicates (exact or closer than 1e-9 mm). */
function dedupe(points: readonly Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && (p === last || Math.hypot(p.x - last.x, p.y - last.y) < DISTINCT_EPS_MM)) continue;
    out.push(p);
  }
  return out;
}

export function stitchStroke(
  polylines: Pt[][],
  params: StrokeParams,
  color: Thread,
): StitchGroup[] {
  // Validate up front so bad params throw even when there is nothing to stitch.
  if (
    params.stitchLengthMM.length === 0 ||
    params.stitchLengthMM.some((l) => !Number.isFinite(l))
  ) {
    throw new InvalidPlanError('stroke stitch length must be a non-empty list of finite numbers');
  }
  if (!Number.isFinite(params.toleranceMM)) {
    throw new InvalidPlanError(`invalid stroke tolerance ${params.toleranceMM}`);
  }
  if (!Number.isFinite(params.repeats)) {
    throw new InvalidPlanError(`invalid stroke repeats ${params.repeats}`);
  }
  const repeats = Math.max(1, Math.floor(params.repeats));
  const manual = params.method === 'manual';
  const lockStart = manual && !params.forceLock ? null : params.lockStart;
  const lockEnd = manual && !params.forceLock ? null : params.lockEnd;
  const bean = params.beanRepeats.some((r) => r > 0);
  if (!bean) beanStitch([], params.beanRepeats); // validates entries

  const groups: StitchGroup[] = [];
  for (const poly of polylines) {
    for (const p of poly) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
        throw new InvalidPlanError('non-finite coordinate in stroke polyline');
      }
    }
    const distinct = dedupe(poly);
    if (distinct.length < 2) continue;

    let stitches: Pt[];
    if (manual) {
      stitches = poly.map((p) => ({ x: p.x, y: p.y }));
    } else {
      stitches = evenRunningStitch(distinct, params.stitchLengthMM, params.toleranceMM);
      stitches = repeatPasses(stitches, repeats);
    }
    if (bean) stitches = beanStitch(stitches, params.beanRepeats);

    const group: StitchGroup = {
      color,
      stitches: stitches.map((p) => ({ x: p.x, y: p.y })),
      lockStart,
      lockEnd,
      forceLock: params.forceLock,
    };
    if (params.minJumpLengthMM !== undefined) group.minJumpLengthMM = params.minJumpLengthMM;
    if (params.minStitchLengthMM !== undefined) group.minStitchLengthMM = params.minStitchLengthMM;
    groups.push(group);
  }
  return groups;
}
