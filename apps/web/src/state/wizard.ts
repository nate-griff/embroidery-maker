// Ported from legacy/Embroidery-Maker.html openWizard, wShow (the original MVP, GPL-3.0-or-later)
// The picture wizard: its state (`wizardState.ts`) shown as the editor's 'picture' modal.
import { useEditor } from './store';
import type { PictureSource } from './pictureSources';
import { endWizard, startWizard, type WizardMode } from './wizardState';

export {
  setStep,
  setWizardSource,
  useWizard,
  wizardSession,
  type WizardMode,
  type WizardState,
  type WizardStep,
} from './wizardState';

/** Open the wizard. Editing a picture starts on step 3 (legacy openWizard). */
export function openWizard(mode: WizardMode, editId?: number, src?: PictureSource): void {
  startWizard(mode, editId, src);
  useEditor.getState().openModal('picture');
}

export function closeWizard(): void {
  endWizard();
  if (useEditor.getState().modal === 'picture') useEditor.getState().closeModal();
}
