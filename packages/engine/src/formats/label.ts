/**
 * Makes a design name safe for the fixed-width ASCII label fields of embroidery headers:
 * NFKD-normalizes (so accents fold to their base letters), drops everything outside printable
 * ASCII, trims, falls back to "Untitled" and truncates to `max` characters.
 */
export function sanitizeLabel(name: string | undefined, max: number): string {
  const clean = (name ?? '')
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .trim();
  return (clean === '' ? 'Untitled' : clean).slice(0, max);
}
