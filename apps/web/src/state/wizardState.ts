// Ported from legacy/Embroidery-Maker.html openWizard, wShow (the original MVP, GPL-3.0-or-later)
// The picture wizard's small store (R7): which way it was opened, which picture it edits, which
// step it is on, and the photo being cut out. It doesn't import the editor's store, which opens
// the wizard from setTool (#118: the two imported each other); `wizard.ts` adds the modal.
import { create } from 'zustand';
import type { PictureSource } from './pictureSources';

export type WizardMode = 'add' | 'trace' | 'edit';
export type WizardStep = 1 | 2 | 3 | 4;

export interface WizardState {
  mode: WizardMode;
  editId: number | null;
  step: WizardStep;
  /** The photo and cut-out being worked on (steps 2 and on); null until a photo is chosen. */
  src: PictureSource | null;
  /** A photo dropped or pasted while the wizard was closed; step 1 takes it when it opens. */
  pending: File | null;
}

const fresh = (): WizardState => ({
  mode: 'add',
  editId: null,
  step: 1,
  src: null,
  pending: null,
});

export const useWizard = create<WizardState>(fresh);

// Bumped each time the wizard opens or closes, so work that finishes later (a photo still
// decoding) can tell its wizard has gone and leave the next one alone (#85).
let session = 0;

/** Which opening of the wizard this is; compare before acting on a late result. */
export function wizardSession(): number {
  return session;
}

/** A fresh wizard in `mode` (editing a picture starts on step 3, legacy openWizard), not yet shown. */
export function startWizard(mode: WizardMode, editId?: number, src?: PictureSource): void {
  session++;
  useWizard.setState({
    ...fresh(),
    mode,
    editId: mode === 'edit' && editId !== undefined ? editId : null,
    step: mode === 'edit' ? 3 : 1,
    src: mode === 'edit' && src ? src : null,
  });
}

/** Ends this opening of the wizard and clears it. */
export function endWizard(): void {
  session++;
  useWizard.setState(fresh());
}

export function setStep(step: WizardStep): void {
  useWizard.setState({ step });
}

export function setWizardSource(src: PictureSource | null): void {
  useWizard.setState({ src });
}
