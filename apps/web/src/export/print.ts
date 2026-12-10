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
 * Open the print window now, while the tap still counts as a user gesture. Safari (iPhone above
 * all) blocks a pop-up opened after an await or a long stretch of work, so a page that needs
 * slow work first opens its window with this, does the work, then fills it with
 * {@link writePrintPage}. Null, with a toast, when the browser blocked the pop-up.
 */
export function openPrintWindow(): Window | null {
  const w = window.open('', '_blank');
  if (!w) {
    useEditor.getState().showToast(strings.print.popupBlocked);
    return null;
  }
  // A word while the page is made; the real page replaces it. Plain DOM, not document.write, so
  // the one write below stays the page's first and its print-on-load script runs as before.
  const body = w.document.body as HTMLElement | null | undefined;
  if (body) {
    body.style.font = '18px sans-serif';
    body.style.margin = '24px';
    body.textContent = strings.print.preparing;
  }
  return w;
}

/** Fill a window from {@link openPrintWindow} with the page, which prints itself on load (E2E builds leave the print out so a test can read the page). */
export function writePrintPage(w: Window, title: string, bodyHtml: string): void {
  const auto = __E2E__ ? '' : '<script>onload=()=>{print()}</script>';
  w.document.write(
    `<!DOCTYPE html><title>${esc(title)}</title><body style="font:18px sans-serif;margin:24px">${bodyHtml}${auto}</body>`,
  );
  w.document.close();
}

/** Close a window from {@link openPrintWindow} when its page could not be made, and say so. */
export function abandonPrintWindow(w: Window): void {
  try {
    w.close();
  } catch {
    // already gone
  }
  useEditor.getState().showToast(strings.print.failed);
}

/**
 * Open a page in a new window that prints itself on load, for pages that are ready at once. False,
 * with a toast, when the browser blocked the pop-up.
 */
export function printWindow(title: string, bodyHtml: string): boolean {
  const w = openPrintWindow();
  if (!w) return false;
  writePrintPage(w, title, bodyHtml);
  return true;
}
