import { InvalidPlanError } from '../errors';
import type { Command, RGB, StitchPlan, Thread } from './types';
import { roundHalfEven } from '../formats/util';

const COMMANDS: ReadonlySet<Command> = new Set(['stitch', 'jump', 'trim', 'color', 'stop', 'end']);

/**
 * Checks a plan before it is encoded and returns its threads with normalized colors. Every record
 * needs a known command and finite x and y (a NaN or Infinity would corrupt a file or make a
 * writer loop forever). Every thread color component must be a finite number; it is then rounded
 * half to even and clamped to 0..255, so a stray -5, 300 or 127.6 is written as the nearest valid
 * component instead of wrapping around a byte. A record that is not an object (a `null` from an
 * untyped worker message) is refused too. Throws InvalidPlanError.
 */
export function validatePlan(plan: StitchPlan): Thread[] {
  if (!Array.isArray(plan.records)) throw new InvalidPlanError('plan.records must be an array');
  plan.records.forEach((r: unknown, i) => {
    // Plans can arrive untyped (a worker message), so check the shape before reading fields.
    if (r === null || typeof r !== 'object') {
      throw new InvalidPlanError(`record ${i} is not a record (${JSON.stringify(r) ?? String(r)})`);
    }
  });
  plan.records.forEach((r, i) => {
    if (!COMMANDS.has(r.cmd)) {
      throw new InvalidPlanError(`record ${i} has an unknown command ${JSON.stringify(r.cmd)}`);
    }
    if (!Number.isFinite(r.x) || !Number.isFinite(r.y)) {
      throw new InvalidPlanError(
        `record ${i} (${r.cmd}) has a non-finite position (${r.x}, ${r.y})`,
      );
    }
  });
  const threads = plan.threads ?? [];
  if (!Array.isArray(threads)) throw new InvalidPlanError('plan.threads must be an array');
  return threads.map((t, i) => {
    const rgb = t?.rgb;
    if (!Array.isArray(rgb) || rgb.length !== 3 || !rgb.every((v) => Number.isFinite(v))) {
      throw new InvalidPlanError(`thread ${i} needs three finite color components`);
    }
    const clean = rgb.map((v) => Math.min(255, Math.max(0, roundHalfEven(v)))) as RGB;
    return clean.every((v, k) => v === rgb[k]) ? t : { ...t, rgb: clean };
  });
}
