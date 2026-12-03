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

/** The parts of a source that name the backdrop and its handling. */
export interface BgInput extends MaskInput {
  mask: Uint8Array;
  bg: [number, number, number] | null;
  bgMode: 'off' | 'outside' | 'everywhere';
}

/**
 * The cut alone, 1 = kept: a loop's inside (trimmed when `tighten`), or everything for the whole
 * picture. Nothing chosen yet keeps nothing. The backdrop is separate (`effectiveMask`).
 */
export function computeMask(src: MaskInput): Uint8Array {
  const { rgb, w, h } = src;
  if (!src.whole && src.loop) {
    const m = polygonMask(src.loop, w, h);
    return src.tighten ? tightenMask(blurredOf(rgb, w, h), m, src.loop, w, h) : m;
  }
  return new Uint8Array(w * h).fill(src.whole ? 1 : 0);
}

/**
 * A plain backdrop for the whole picture: dark ones are left out everywhere (so inside letters
 * too), light ones only around the outside so white details stay. A loop has none.
 */
export function cutBackground(src: MaskInput): Pick<BgInput, 'bg' | 'bgMode'> {
  if (!src.whole) return { bg: null, bgMode: 'off' };
  const bg = detectBackground(blurredOf(src.rgb, src.w, src.h), src.w, src.h);
  if (!bg) return { bg: null, bgMode: 'off' };
  return { bg, bgMode: rgbToLab(bg[0], bg[1], bg[2])[0] < 30 ? 'everywhere' : 'outside' };
}

const bgMasks = new WeakMap<Uint8ClampedArray, Map<string, Uint8Array>>();

/** The cut with the backdrop zeroed when `bgMode` is not 'off' (legacy bgMasks, cached per mode). */
export function effectiveMask(src: BgInput): Uint8Array {
  if (src.bgMode === 'off' || !src.bg) return src.mask;
  let per = bgMasks.get(src.rgb);
  if (!per) bgMasks.set(src.rgb, (per = new Map()));
  const key = `${src.bgMode}:${src.bg.join(',')}`;
  let gone = per.get(key);
  if (!gone) {
    gone = backgroundMask(blurredOf(src.rgb, src.w, src.h), src.w, src.h, src.bg, src.bgMode);
    per.set(key, gone);
  }
  const out = new Uint8Array(src.mask);
  for (let i = 0; i < out.length; i++) if (gone[i]) out[i] = 0;
  return out;
}
