// Python-compatible text helpers for lettering (str.splitlines, str.strip, unicodedata.category).
// Indexing is by code point, as Python's is: callers split text with Array.from.

// str.splitlines boundaries: \n \r \r\n \v \f \x1c \x1d \x1e \x85 \u2028 \u2029.
// eslint-disable-next-line no-control-regex -- the boundaries are control characters
const LINE_BREAK = /\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/;

// str.isspace characters (Unicode White_Space plus \x1c-\x1f). Not \ufeff or \u200b, which JS's
// trim() treats differently (\ufeff) or both ignore.
const PY_SPACE = new Set<string>([
  '\t',
  '\n',
  '\v',
  '\f',
  '\r',
  '\x1c',
  '\x1d',
  '\x1e',
  '\x1f',
  ' ',
  '\x85',
  '\xa0',
  '\u1680',
  '\u2000',
  '\u2001',
  '\u2002',
  '\u2003',
  '\u2004',
  '\u2005',
  '\u2006',
  '\u2007',
  '\u2008',
  '\u2009',
  '\u200a',
  '\u2028',
  '\u2029',
  '\u202f',
  '\u205f',
  '\u3000',
]);

/** Python `str.splitlines()`: no trailing empty line, `\r\n` is one break. */
export function splitLinesPy(text: string): string[] {
  if (text === '') return [];
  const parts = text.split(LINE_BREAK);
  // A trailing break ends the last line; it does not start another.
  if (parts[parts.length - 1] === '') parts.pop();
  return parts;
}

/** Python `str.strip()` with no argument. */
export function stripPy(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && PY_SPACE.has(text[start]!)) start++;
  while (end > start && PY_SPACE.has(text[end - 1]!)) end--;
  return text.slice(start, end);
}

/** `unicodedata.category(ch)[0] == 'L'`. */
export const isLetter = (ch: string): boolean => /^\p{L}/u.test(ch);

/** `unicodedata.category(ch)[0] == 'M'`: combining marks. */
export const isMark = (ch: string): boolean => /^\p{M}/u.test(ch);
