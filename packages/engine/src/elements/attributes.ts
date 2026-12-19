// Ported from Ink/Stitch v3.3.0 lib/elements/element.py (GPL-3): the param getters (get_param,
// get_boolean_param, get_float_param, get_int_param, get_split_float_param,
// get_multiple_float_param, EL:97-190), the lock params (lock_start, lock_end and their scales,
// EL:331-456), lock_stitches (EL:612-630) and min_jump_stitch_length (EL:326).
//
// Shared by every element that reads `inkstitch:*` attributes from a plain record (no DOM), so
// Stage 6's SVG import can reuse them. Lengths stay in mm, as the `*_mm` attributes are.
//
// Deviation: a number that parses as nan or inf counts as invalid and gives the default
// (upstream would carry it); custom lock paths are not ported (a custom lock reads as the default).

import { DEFAULT_LOCK, LOCK_TYPES, type LockSpec } from '../stitchPlan/types';

/** Python float() literal syntax (digit-group underscores aside); nan and inf are rejected. */
const FLOAT_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
/** Python int() literal syntax (digit-group underscores aside). */
const INT_RE = /^[+-]?\d+$/;

/** The values get_boolean_param (EL:102) reads as true, compared lower-case. */
const TRUTHY = ['yes', 'y', 'true', 't', '1'];

/** Python float() of `s`, or null when it is not a finite float literal. */
export function pyFloat(s: string): number | null {
  const t = s.trim();
  if (!FLOAT_RE.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

/** get_boolean_param's truth test (EL:102): yes, y, true, t or 1, any case, spaces ignored. */
export function isTruthyParam(value: string): boolean {
  return TRUTHY.includes(value.trim().toLowerCase());
}

/** Reads `inkstitch:*` attributes the way element.py's getters do (lengths stay in mm). */
export class AttributeReader {
  constructor(private readonly attrs: Record<string, string>) {}

  /** get_param (EL:97): the stripped value, or undefined when missing or blank. */
  raw(name: string): string | undefined {
    const v = this.attrs[`inkstitch:${name}`];
    if (v === undefined) return undefined;
    const t = String(v).trim();
    return t === '' ? undefined : t;
  }

  /** get_boolean_param (EL:102). */
  bool(name: string, dflt: boolean): boolean {
    const v = this.raw(name);
    if (v === undefined) return dflt;
    return isTruthyParam(v);
  }

  /** get_float_param (EL:111): an invalid value is the default. */
  float(name: string, dflt: number): number;
  float(name: string, dflt: null): number | null;
  float(name: string, dflt: number | null): number | null {
    const v = this.raw(name);
    if (v === undefined) return dflt;
    return pyFloat(v) ?? dflt;
  }

  /** get_int_param (EL:126): int() of the string, so "2.5" is invalid and gives the default. */
  int(name: string, dflt: number): number {
    const v = this.raw(name);
    if (v === undefined || !INT_RE.test(v)) return dflt;
    return Number(v);
  }

  /** get_split_float_param (EL:141): one number applies to both sides, else the first two. */
  split(name: string, dflt: readonly [number, number]): [number, number];
  split(name: string, dflt: null): [number, number] | null;
  split(name: string, dflt: readonly [number, number] | null): [number, number] | null {
    const fallback = (): [number, number] | null => (dflt ? [dflt[0], dflt[1]] : null);
    const v = this.raw(name);
    if (v === undefined) return fallback();
    const parts = v.split(/\s+/);
    const a = pyFloat(parts[0]!);
    if (a === null) return fallback();
    if (parts.length === 1) return [a, a];
    const b = pyFloat(parts[1]!);
    return b === null ? fallback() : [a, b];
  }

  /** get_multiple_float_param (EL:179): space-separated; any invalid entry gives [default]. */
  floats(name: string, dflt: number): number[] {
    const v = this.raw(name);
    if (v === undefined) return [dflt];
    const out: number[] = [];
    for (const part of v.split(' ')) {
      if (part === '') continue;
      const f = pyFloat(part);
      if (f === null) return [dflt];
      out.push(f);
    }
    return out;
  }

  /** A combo param: an unknown value gives `dflt`. */
  choice<T extends string>(name: string, options: readonly T[], dflt: T): T {
    const v = this.raw(name);
    return v !== undefined && (options as readonly string[]).includes(v) ? (v as T) : dflt;
  }

  /**
   * `max_stitch_length_mm`-style: `get_float_param(...) or None`; a value below `min` (the
   * element's smallest accepted length) is also None.
   */
  maxLength(name: string, min: number): number | null {
    const v = this.float(name, null);
    return v !== null && v >= min ? v : null;
  }

  /** lock_start/lock_end with their scales (EL:357-456); LockStitch falls back to half_stitch. */
  lock(pos: 'start' | 'end'): LockSpec {
    return {
      // custom lock paths are not ported: a custom lock reads as the default
      type: this.choice(`lock_${pos}`, LOCK_TYPES, DEFAULT_LOCK.type),
      scalePercent: this.float(`lock_${pos}_scale_percent`, DEFAULT_LOCK.scalePercent),
      scaleMM: this.float(`lock_${pos}_scale_mm`, DEFAULT_LOCK.scaleMM),
    };
  }

  /**
   * lock_stitches (EL:612-630) with force_lock_stitches: ties 0 both, 1 before, 2 after,
   * 3 neither; force_lock_stitches adds the end lock whatever the ties.
   */
  locks(): { lockStart: LockSpec | null; lockEnd: LockSpec | null; forceLock: boolean } {
    const ties = this.int('ties', 0);
    const forceLock = this.bool('force_lock_stitches', false);
    return {
      lockStart: ties === 0 || ties === 1 ? this.lock('start') : null,
      lockEnd: ties === 0 || ties === 2 || forceLock ? this.lock('end') : null,
      forceLock,
    };
  }

  /** min_jump_stitch_length_mm (EL:326) in mm, or undefined when unset or invalid. */
  minJumpLengthMM(): number | undefined {
    return this.float('min_jump_stitch_length_mm', null) ?? undefined;
  }

  /** min_stitch_length_mm (EL:306) in mm, or undefined when unset or invalid. */
  minStitchLengthMM(): number | undefined {
    return this.float('min_stitch_length_mm', null) ?? undefined;
  }
}
