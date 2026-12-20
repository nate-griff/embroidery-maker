// Ported from legacy/Embroidery-Maker.html the window drop and paste handlers (the original MVP, GPL-3.0-or-later)
// A picture dropped or pasted on the editor opens the wizard with it, as legacy did. Kept out of
// the lazy wizard chunk so it works before the wizard has loaded.
import { useEffect } from 'react';
import { useEditor } from '../state/store';
import { addStitchFile, isStitchFileName } from '../doc/stitchFile';
import { closeWizard, openWizard, useWizard } from '../state/wizard';

/** Hand an image to the wizard: open it if closed; step 1 takes the file. Open uses it too. */
export function offerPicture(file: File | null | undefined): void {
  if (!file || !file.type.startsWith('image/')) return;
  const modal = useEditor.getState().modal;
  if (modal === null) openWizard('add');
  else if (modal !== 'picture' || useWizard.getState().step !== 1) return;
  useWizard.setState({ pending: file });
}

export function usePictureDrop(): void {
  useEffect(() => {
    const over = (e: Event) => e.preventDefault();
    const drop = (e: DragEvent) => {
      e.preventDefault();
      const f = e.dataTransfer?.files[0];
      if (f && isStitchFileName(f.name)) {
        if (useEditor.getState().modal === 'picture') closeWizard();
        void addStitchFile(f);
        return;
      }
      offerPicture(f);
    };
    const paste = (e: ClipboardEvent) => {
      const it = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));
      if (it) offerPicture(it.getAsFile());
    };
    window.addEventListener('dragenter', over);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('dragenter', over);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
      window.removeEventListener('paste', paste);
    };
  }, []);
}
