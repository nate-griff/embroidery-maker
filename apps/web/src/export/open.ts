// Ported from legacy/Embroidery-Maker.html $('exportBtn').onclick (L4537-4541) (the original MVP, GPL-3.0-or-later)
import { ensurePlan } from '../plan/store';
import { useEditor } from '../state/store';
import { strings } from '../strings';

/**
 * "Make embroidery file" and the estimate bar: with nothing visible, a toast and no screen;
 * otherwise the export screen opens and the design is planned now. The screen reads the result
 * from the plan store (key-checked), so the promise's value is not used here; a failure shows
 * there as the store's `error`.
 */
export function openExport(): void {
  const s = useEditor.getState();
  if (!s.doc.objects.some((o) => !(o as { hidden?: unknown }).hidden)) {
    s.showToast(strings.exp.nothing);
    return;
  }
  s.openModal('export');
  ensurePlan().catch(() => {});
}
