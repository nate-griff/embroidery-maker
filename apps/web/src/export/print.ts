// Ported from legacy/Embroidery-Maker.html printWindow (L4680-4686) (the original MVP, GPL-3.0-or-later)
// Printing: a pop-up window holding the page's HTML that prints itself on load.
import { useEditor } from '../state/store';
import { strings } from '../strings';

/** Escape text for HTML (legacy esc). */
export const esc = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** Escape, then turn `**x**` into bold (the strings' own bold runs). */
export const richHtml = (s: string): string => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');

/**
 * Open a page in a new window that prints itself on load (E2E builds leave the print out so a
 * test can read the page). False, with a toast, when the browser blocked the pop-up.
 */
export function printWindow(title: string, bodyHtml: string): boolean {
  const w = window.open('', '_blank');
  if (!w) {
    useEditor.getState().showToast(strings.print.popupBlocked);
    return false;
  }
  const auto = __E2E__ ? '' : '<script>onload=()=>{print()}</script>';
  w.document.write(
    `<!DOCTYPE html><title>${esc(title)}</title><body style="font:18px sans-serif;margin:24px">${bodyHtml}${auto}</body>`,
  );
  w.document.close();
  return true;
}
