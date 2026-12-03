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
