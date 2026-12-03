// The originals of the pictures made in the wizard, kept so "Change colors & shapes" can reopen
// one (R7). Legacy kept this on the object as `_src`, a `_` key that was never saved. Here it is a
// module-level Map so undo copies of the document don't duplicate megabytes, and it lasts for the
// session only.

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
  /** Colour numbers the person removed in step 3. */
  removed: number[];
}

const sources = new Map<number, PictureSource>();

export function getSource(id: number): PictureSource | undefined {
  return sources.get(id);
}

export function setSource(id: number, src: PictureSource): void {
  sources.set(id, src);
}

/** Does the picture `id` still have its original to edit? */
export function hasSource(id: number): boolean {
  return sources.has(id);
}

/** Forget every original (tests, and a new design). */
export function clearSources(): void {
  sources.clear();
}
