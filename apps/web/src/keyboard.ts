// Ported from legacy/Embroidery-Maker.html keyboard handler (the original MVP, GPL-3.0-or-later)
import { useEditor } from './state/store';

const NON_TEXT_INPUTS = ['range', 'checkbox', 'radio', 'color'];

function isTyping(a: Element | null): boolean {
  if (!a) return false;
  if (a.tagName === 'TEXTAREA' || a.tagName === 'SELECT') return true;
  return a.tagName === 'INPUT' && !NON_TEXT_INPUTS.includes((a as HTMLInputElement).type);
}

/**
 * Listen for the editor's shortcuts on `target`. `isBusy` says a drag is in progress (the Editor's
 * `busy`): undo, redo, delete and nudges stand down until the pointer is released. Returns the remover.
 */
export function installKeyboard(target: Window, isBusy: () => boolean = () => false): () => void {
  const onKey = (e: KeyboardEvent) => {
    const doc = target.document;
    const typing = isTyping(doc.activeElement);
    const modalOpen = !!doc.querySelector('.modal:not([hidden])');
    if (typing || modalOpen) return;
    const k = e.key.toLowerCase();
    const st = useEditor.getState();
    if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'y')) {
      e.preventDefault();
      if (isBusy()) return;
      if (k === 'y' || e.shiftKey) st.redo();
      else st.undo();
      return;
    }
    if (e.key === 'Escape') {
      st.clearSel();
      st.clearPen();
      return;
    }
    if (isBusy()) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && st.selList().length) {
      e.preventDefault();
      st.deleteSelected();
    } else if (e.key.startsWith('Arrow') && st.sel !== null) {
      const id = st.sel;
      // a selection whose object is gone (#28) nudges nothing, and so leaves no empty undo step
      if (!st.doc.objects.some((q) => q.id === id)) return;
      e.preventDefault();
      const d = e.shiftKey ? 5 : 1;
      st.change('nudge' + id, (doc2) => {
        const o = doc2.objects.find((q) => q.id === id);
        if (!o) return;
        if (e.key === 'ArrowLeft') o.x -= d;
        if (e.key === 'ArrowRight') o.x += d;
        if (e.key === 'ArrowUp') o.y -= d;
        if (e.key === 'ArrowDown') o.y += d;
      });
    }
  };
  target.addEventListener('keydown', onKey);
  return () => target.removeEventListener('keydown', onKey);
}
