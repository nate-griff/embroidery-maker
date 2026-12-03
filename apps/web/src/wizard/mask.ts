// Ported from legacy/Embroidery-Maker.html wComputeMask (the original MVP, GPL-3.0-or-later)
// The cut-out mask. Pure (no DOM, no canvas): Task 13's review script runs it in Node.
import {
  backgroundMask,
  blur3,
  detectBackground,
  polygonMask,
  rgbToLab,
  tightenMask,
} from '@em/engine';

/** The parts of a picture's source the mask depends on. */
export interface MaskInput {
  rgb: Uint8ClampedArray;
  w: number;
  h: number;
  loop: [number, number][] | null;
  whole: boolean;
  tighten: boolean;
}

const blurred = new WeakMap<Uint8ClampedArray, Uint8ClampedArray>();
/** The photo blurred by 2, which both background detection and trimming look at (legacy `blurred`). */
function blurredOf(rgb: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  let b = blurred.get(rgb);
  if (!b) {
    b = blur3(rgb, w, h, 2);
    blurred.set(rgb, b);
  }
  return b;
}

/**
 * 1 = kept, 0 = left out. A loop keeps what is inside it (trimmed when `tighten`). The whole
 * picture leaves out a plain backdrop: dark ones everywhere (so inside letters too), light ones
 * only around the outside so white details stay. Nothing chosen yet keeps nothing.
 */
export function computeMask(src: MaskInput): Uint8Array {
  const { rgb, w, h } = src;
  if (!src.whole && src.loop) {
    const m = polygonMask(src.loop, w, h);
    return src.tighten ? tightenMask(blurredOf(rgb, w, h), m, src.loop, w, h) : m;
  }
  if (!src.whole) return new Uint8Array(w * h);
  const keep = new Uint8Array(w * h).fill(1);
  const bg = detectBackground(blurredOf(rgb, w, h), w, h);
  if (!bg) return keep;
  const mode = rgbToLab(bg[0], bg[1], bg[2])[0] < 30 ? 'everywhere' : 'outside';
  const gone = backgroundMask(blurredOf(rgb, w, h), w, h, bg, mode);
  for (let i = 0; i < keep.length; i++) if (gone[i]) keep[i] = 0;
  return keep;
}
