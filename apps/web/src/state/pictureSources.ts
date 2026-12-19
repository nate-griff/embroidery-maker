// The originals of the pictures made in the wizard, kept so "Change colors & shapes" can reopen
// one (R7). Legacy kept this on the object as `_src`, a `_` key that was never saved. Here it is a
// module-level Map so undo copies of the document don't duplicate megabytes, and it lasts for the
// session only.

/** One removal in step 3 (legacy `wz.ops`): a tapped point in photo pixels, or a colour's RGB. */
export type PictureOp = { pt: [number, number] } | { rgb: [number, number, number] };

/** What the wizard needs to reopen a picture: its photo, its cut-out and its step 3 choices. */
export interface PictureSource {
  /** The working photo, 3 bytes per pixel (RGB), row-major `w * h`. */
  rgb: Uint8ClampedArray;
  w: number;
  h: number;
  /** 1 = kept by the cut-out, 0 = left out. */
  mask: Uint8Array;
  /** The loop drawn round the part wanted, in photo pixels; null when the whole picture is kept. */
  loop: [number, number][] | null;
  whole: boolean;
  /** A plain backdrop found for the whole picture (RGB), or null. */
  bg: [number, number, number] | null;
  /** How step 3 leaves the backdrop out: not at all, around the outside, or everywhere. */
  bgMode: 'off' | 'outside' | 'everywhere';
  /** "Also trim off background inside my loop". */
  tighten: boolean;
  nColors: number;
  simp: number;
  /** What the person removed in step 3, in order: a shape tapped on the picture, or a colour's ✕. */
  ops: PictureOp[];
}

// The newest original per picture, and the original each version of a picture's labels was made
// from. A picture's `labels` array is never edited in place and undo copies share it (doc/clone),
// so after undoing "Update picture" the older labels still find the older original (#86).
const sources = new Map<number, PictureSource>();
const byLabels = new WeakMap<readonly number[], PictureSource>();

/**
 * The original of picture `id`. Pass the picture's current `labels` to get the original those
 * labels were made from (an undo may have brought back an older version); without them, or when
 * they were never seen, the newest one.
 */
export function getSource(id: number, labels?: readonly number[]): PictureSource | undefined {
  if (!sources.has(id)) return undefined;
  return (labels && byLabels.get(labels)) || sources.get(id);
}

/** Keep the original of picture `id`, and, with `labels`, that those labels were made from it. */
export function setSource(id: number, src: PictureSource, labels?: readonly number[]): void {
  sources.set(id, src);
  if (labels) byLabels.set(labels, src);
}

/** New labels made by painting over `from` keep the original `from` was made from. */
export function carrySource(from: readonly number[], to: readonly number[]): void {
  const src = byLabels.get(from);
  if (src) byLabels.set(to, src);
}

/** Does the picture `id` still have its original to edit? */
export function hasSource(id: number): boolean {
  return sources.has(id);
}

/** Forget every original (tests, and a new design). */
export function clearSources(): void {
  sources.clear();
}
