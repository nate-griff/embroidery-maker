// Ported from legacy/Embroidery-Maker.html wComputeMask (the original MVP, GPL-3.0-or-later)
// The cut-out mask. Pure (no DOM, no canvas): Task 13's review script runs it in Node.
import {
  backgroundMask,
  blur3,
  detectBackdrop,
  polygonMask,
  rgbToLab,
  tightenMask,
  type Backdrop,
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

const backdrops = new WeakMap<Uint8ClampedArray, Backdrop | null>();

/** The photo's backdrop, found once per photo, not on every choice (#85, #110). */
function backdropOf(src: Pick<MaskInput, 'rgb' | 'w' | 'h'>): Backdrop | null {
  let bg = backdrops.get(src.rgb);
  if (bg === undefined) {
    bg = detectBackdrop(blurredOf(src.rgb, src.w, src.h), src.w, src.h);
    backdrops.set(src.rgb, bg);
  }
  return bg;
}

/**
 * The Lab colour `src.bg` is measured from: the backdrop's mean Lab when `bg` is the photo's own
 * detected backdrop, as legacy measures it (#91), else the Lab of `bg`.
 */
export function backdropLab(
  src: Pick<BgInput, 'rgb' | 'w' | 'h' | 'bg'>,
): [number, number, number] | null {
  if (!src.bg) return null;
  const found = backdropOf(src);
  if (found && found.rgb.every((v, i) => v === src.bg![i])) return found.lab;
  return rgbToLab(src.bg[0], src.bg[1], src.bg[2]) as [number, number, number];
}

/** Whether a backdrop is dark (left out everywhere): mean Lab lightness under 30, as legacy. */
export const darkBackdrop = (lab: readonly number[]): boolean => (lab[0] as number) < 30;

/**
 * A plain backdrop for the whole picture: dark ones are left out everywhere (so inside letters
 * too), light ones only around the outside so white details stay. A loop has none.
 */
export function cutBackground(src: MaskInput): Pick<BgInput, 'bg' | 'bgMode'> {
  if (!src.whole) return { bg: null, bgMode: 'off' };
  const bg = backdropOf(src);
  if (!bg) return { bg: null, bgMode: 'off' };
  return { bg: bg.rgb, bgMode: darkBackdrop(bg.lab) ? 'everywhere' : 'outside' };
}

const bgMasks = new WeakMap<Uint8ClampedArray, Map<string, Uint8Array>>();
/** The cut with each backdrop taken out, per cut (callers never change what they are given). */
const cutMasks = new WeakMap<Uint8Array, Map<string, Uint8Array>>();

/** The cut with the backdrop zeroed when `bgMode` is not 'off' (legacy bgMasks, cached per mode). */
export function effectiveMask(src: BgInput): Uint8Array {
  if (src.bgMode === 'off' || !src.bg) return src.mask;
  let per = bgMasks.get(src.rgb);
  if (!per) bgMasks.set(src.rgb, (per = new Map()));
  const key = `${src.bgMode}:${src.bg.join(',')}`;
  let gone = per.get(key);
  if (!gone) {
    const blurred = blurredOf(src.rgb, src.w, src.h);
    gone = backgroundMask(blurred, src.w, src.h, src.bg, src.bgMode, backdropLab(src)!);
    per.set(key, gone);
  }
  // the same cut and backdrop give the same mask: made once, not copied on every call (#85, #110)
  let byKey = cutMasks.get(src.mask);
  if (!byKey) cutMasks.set(src.mask, (byKey = new Map()));
  let out = byKey.get(key);
  if (!out) {
    out = new Uint8Array(src.mask);
    for (let i = 0; i < out.length; i++) if (gone[i]) out[i] = 0;
    byKey.set(key, out);
  }
  return out;
}
