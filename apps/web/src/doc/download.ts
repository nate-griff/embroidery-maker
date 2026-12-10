// Ported from legacy/Embroidery-Maker.html safeName, download (the original MVP, GPL-3.0-or-later)
import { strings } from '../strings';

/** A file-name-safe version of the design name (legacy safeName). */
export const safeName = (name: string): string =>
  name
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24) || strings.fileNameFallback;

/** Hand `blob` to the browser as a download called `name`. */
export function download(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
