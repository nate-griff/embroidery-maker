// Ported from legacy/Embroidery-Maker.html rle, unrle (the original MVP, GPL-3.0-or-later).
// Bitmap labels are stored as runs: [value, count, value, count, ...].

/** Run-length encode labels (legacy `rle`). An empty input gives an empty list. */
export function encodeLabels(labels: ArrayLike<number>): number[] {
  const out: number[] = [];
  for (let i = 0; i < labels.length;) {
    let j = i;
    while (j < labels.length && labels[j] === labels[i]) j++;
    out.push(labels[i]!, j - i);
    i = j;
  }
  return out;
}

/**
 * Decode runs into `n` labels (legacy `unrle`). Unlike legacy, a list that comes up short leaves
 * the rest empty (-1, not label 0), and runs past `n` are cut off; `rleLength` tells whether the
 * list was exact.
 */
export function decodeLabels(runs: readonly number[], n: number): Int16Array {
  const a = new Int16Array(n).fill(-1);
  let p = 0;
  for (let i = 0; i + 1 < runs.length && p < n; i += 2) {
    const count = Math.min(runs[i + 1]!, n - p);
    a.fill(runs[i]!, p, p + count);
    p += count;
  }
  return a;
}

/** The number of labels the runs describe, or -1 if they are malformed (odd length, bad numbers). */
export function rleLength(runs: unknown): number {
  if (!Array.isArray(runs) || runs.length % 2) return -1;
  let n = 0;
  for (let i = 0; i < runs.length; i += 2) {
    const v: unknown = runs[i];
    const c: unknown = runs[i + 1];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < -1 || v > 32767) return -1;
    if (typeof c !== 'number' || !Number.isInteger(c) || c < 1) return -1;
    n += c;
  }
  return n;
}
