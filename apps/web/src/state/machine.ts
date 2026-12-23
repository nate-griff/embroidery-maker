// The chosen machine and the file type to save (Stage 8b). Both live in localStorage; every access
// is guarded because private mode can refuse it.
import type { FormatId } from '@em/engine';
import { create } from 'zustand';
import { MACHINE_IDS, MACHINES, type MachineId } from '../data/machines';
import { isFormatId } from '../export/model';
import { useEditor } from './store';

export const MACHINE_KEY = 'embroideryMaker.machine';
export const FMT_KEY = 'embroideryMaker.fmt';

const isMachineId = (v: unknown): v is MachineId => MACHINE_IDS.some((m) => m === v);

function readMachine(): MachineId | null {
  try {
    const v = localStorage.getItem(MACHINE_KEY);
    return isMachineId(v) ? v : null;
  } catch {
    return null;
  }
}

export const useMachine = create<{ machine: MachineId | null }>(() => ({
  machine: readMachine(),
}));

/** The chosen machine, Bernina until one is chosen. */
export function machineOrDefault(): MachineId {
  return useMachine.getState().machine ?? 'bernina';
}

export function readFormat(): FormatId {
  try {
    const f = localStorage.getItem(FMT_KEY);
    if (isFormatId(f)) return f;
  } catch {
    /* storage unavailable: the machine's format */
  }
  return MACHINES[machineOrDefault()].format;
}

export function writeFormat(f: FormatId): void {
  try {
    localStorage.setItem(FMT_KEY, f);
  } catch {
    /* storage unavailable: the choice just won't be remembered */
  }
}

/** Remember the machine and its file type; on an empty design, move to its hoop if the current one isn't its own (R4). */
export function chooseMachine(id: MachineId): void {
  const profile = MACHINES[id];
  useMachine.setState({ machine: id });
  try {
    localStorage.setItem(MACHINE_KEY, id);
  } catch {
    /* storage unavailable: the choice lasts until the page closes */
  }
  writeFormat(profile.format);
  const { doc, setHoop } = useEditor.getState();
  if (doc.objects.length === 0 && !profile.hoops.includes(doc.hoop)) setHoop(profile.defaultHoop);
}

export const LIMITS_KEY = 'embroideryMaker.machineLimits';

/** The machine's own limits, typed in by the user (R13b); a missing value means no limit. */
export interface MachineLimits {
  maxStitches?: number;
  maxColors?: number;
}

const whole = (v: unknown, lo: number, hi: number): number | undefined =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : undefined;

/** Keep only whole numbers in range (stitches 1000 to 1,000,000, colours 1 to 99); anything else is no limit. */
export function normalizeLimits(v: unknown): MachineLimits {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return {};
  const o = v as Record<string, unknown>;
  const out: MachineLimits = {};
  const st = whole(o.maxStitches, 1000, 1_000_000);
  const co = whole(o.maxColors, 1, 99);
  if (st !== undefined) out.maxStitches = st;
  if (co !== undefined) out.maxColors = co;
  return out;
}

function readLimits(): MachineLimits {
  try {
    const raw = localStorage.getItem(LIMITS_KEY);
    return raw === null ? {} : normalizeLimits(JSON.parse(raw));
  } catch {
    return {};
  }
}

export const useLimits = create<{ limits: MachineLimits }>(() => ({ limits: readLimits() }));

/** A limit as typed in its box: plain digits only (#81: Number() would also take "1e3", "0x10" or
 * "1.5e3"), NaN for anything else, so normalizeLimits drops it; an empty box is no limit. */
export function typedLimit(v: string): number | undefined {
  const t = v.trim();
  if (t === '') return undefined;
  return /^\d+$/.test(t) ? Number(t) : NaN;
}

/** Remember the limits that are valid and drop the rest. */
export function setLimits(next: MachineLimits): void {
  const limits = normalizeLimits(next);
  useLimits.setState({ limits });
  try {
    localStorage.setItem(LIMITS_KEY, JSON.stringify(limits));
  } catch {
    /* storage unavailable: the limits last until the page closes */
  }
}

/** Which limits a design is over, as [count, limit] pairs; equal to the limit is fine. */
export function overLimits(
  stitches: number,
  colors: number,
  l: MachineLimits,
): { stitches?: [number, number]; colors?: [number, number] } {
  const out: { stitches?: [number, number]; colors?: [number, number] } = {};
  if (l.maxStitches !== undefined && stitches > l.maxStitches)
    out.stitches = [stitches, l.maxStitches];
  if (l.maxColors !== undefined && colors > l.maxColors) out.colors = [colors, l.maxColors];
  return out;
}
