// Param validation shared by the satin and fill elements (not ported: upstream validates nothing,
// see the deviations table). Each element gets the helpers with its own message prefix.

import { InvalidPlanError } from '../errors';
import { LOCK_TYPES, type LockSpec } from '../stitchPlan/types';

export interface ParamValidators {
  /** Throws `InvalidPlanError('<prefix>: <msg>')`. */
  fail(msg: string): never;
  /** `v`, or a throw when it is not a finite number. */
  finiteNum(v: number, name: string): number;
  /** A copy of a pair of finite numbers. */
  pair(v: readonly [number, number], name: string): [number, number];
  /** A validated copy of a lock spec (a known type and finite scales), or null. */
  lock(spec: LockSpec | null, name: string): LockSpec | null;
}

/** The validators for an element whose errors start `<prefix>: `. */
export function paramValidators(prefix: string): ParamValidators {
  function fail(msg: string): never {
    throw new InvalidPlanError(`${prefix}: ${msg}`);
  }
  function finiteNum(v: number, name: string): number {
    if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${name} must be finite, got ${v}`);
    return v;
  }
  return {
    fail,
    finiteNum,
    pair(v, name) {
      if (!Array.isArray(v) || v.length !== 2) fail(`${name} must be a pair of numbers`);
      return [finiteNum(v[0], name), finiteNum(v[1], name)];
    },
    lock(spec, name) {
      if (spec === null) return null;
      // untyped callers (a worker message, plain JS) can pass undefined or a non-object
      if (typeof spec !== 'object') fail(`${name} must be a lock or null, got ${String(spec)}`);
      if (!LOCK_TYPES.includes(spec.type)) fail(`unknown ${name} type "${String(spec.type)}"`);
      return {
        type: spec.type,
        scalePercent: finiteNum(spec.scalePercent, `${name} scalePercent`),
        scaleMM: finiteNum(spec.scaleMM, `${name} scaleMM`),
      };
    },
  };
}
