// The font epoch on its own, so fonts.ts (which bumps it) and textLayout.ts (which reads it) do not
// import each other (#26).
let epoch = 0;

/** Call when a font finishes loading: layouts measured before it are measured again. */
export function bumpFontEpoch(): void {
  epoch++;
}

/** How many fonts have finished loading: a cache keyed on layout adds it to its key. */
export function fontEpoch(): number {
  return epoch;
}
