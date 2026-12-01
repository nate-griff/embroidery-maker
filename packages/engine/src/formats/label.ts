/**
 * Letters and punctuation that NFKD does not decompose to ASCII, with their usual ASCII spelling
 * (so "Søren" becomes "Soren", not "Sren").
 */
const TRANSLITERATE: Readonly<Record<string, string>> = {
  ø: 'o',
  Ø: 'O',
  ß: 'ss',
  ẞ: 'SS',
  æ: 'ae',
  Æ: 'AE',
  œ: 'oe',
  Œ: 'OE',
  ł: 'l',
  Ł: 'L',
  đ: 'd',
  Đ: 'D',
  ð: 'd',
  Ð: 'D',
  þ: 'th',
  Þ: 'Th',
  ı: 'i',
  ħ: 'h',
  Ħ: 'H',
  ŧ: 't',
  Ŧ: 'T',
  ĸ: 'k',
  '‘': "'", // ‘
  '’': "'", // ’
  '‚': "'", // ‚
  '′': "'", // ′
  '“': '"', // “
  '”': '"', // ”
  '„': '"', // „
  '″': '"', // ″
  '–': '-', // –
  '—': '-', // —
  '−': '-', // −
  ' ': ' ', // no-break space
};
const TRANSLITERATE_RE = new RegExp(`[${Object.keys(TRANSLITERATE).join('')}]`, 'g');

/**
 * Makes a design name safe for the fixed-width ASCII label fields of embroidery headers:
 * transliterates letters NFKD can't fold (ø, ß, æ, ł, đ, curly quotes...), NFKD-normalizes (so
 * accents fold to their base letters), drops everything outside printable ASCII, trims, falls back
 * to "Untitled" and truncates to `max` characters.
 */
export function sanitizeLabel(name: string | undefined, max: number): string {
  const clean = sanitizeAscii(name, max);
  return clean === '' ? 'Untitled' : clean;
}

/** Like `sanitizeLabel`, but an empty result stays empty (for optional text fields). */
export function sanitizeAscii(text: string | undefined, max: number): string {
  return (text ?? '')
    .replace(TRANSLITERATE_RE, (c) => TRANSLITERATE[c] ?? '')
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .trim()
    .slice(0, max);
}
