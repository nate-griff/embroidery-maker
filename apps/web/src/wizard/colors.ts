// Ported from legacy/Embroidery-Maker.html wRunSimplify, applyAndDraw (the label maths) and wDone (the crop and size) (the original MVP, GPL-3.0-or-later)
// Step 3's maths, pure (no DOM): simplify the photo, apply the removals, crop, and size the picture.
import {
  applyRemovals,
  cropLabels,
  encodeLabels,
  finalizePalette,
  labDist,
  labelBounds,
  rgbToLab,
  simplifyColors,
  simplifyColorsSteps,
  type Hoop,
  type PictureBox,
  type RGB,
} from '@em/engine';
import type { BitmapObject } from '../doc/model';
import type { PictureSource } from '../state/pictureSources';
import { strings } from '../strings';
import { effectiveMask } from './mask';

/** What `simplifyColors` gives: the colour regions, the smoothed photo and the region count. */
export interface Base {
  labels: Int32Array;
  sm: Uint8ClampedArray;
  k: number;
}

/** The view of the photo step 3 draws: a window round the kept part. */
export interface View {
  x: number;
  y: number;
  x2: number;
  y2: number;
}

export interface Colored {
  /** Full photo size, -1 = not stitched. */
  labels: Int32Array;
  palette: RGB[];
  bounds: PictureBox | null;
  view: View;
}

/** Simplify the photo's kept part into `nColors` regions (legacy wRunSimplify's work). */
export function computeBase(src: PictureSource): Base {
  return simplifyColors(src.rgb, effectiveMask(src), src.w, src.h, src.nColors, src.simp);
}

/** `computeBase` in steps, for `runSliced` (#126): the same result, with pauses between passes. */
export function computeBaseSteps(src: PictureSource): Generator<void, Base, void> {
  return simplifyColorsSteps(src.rgb, effectiveMask(src), src.w, src.h, src.nColors, src.simp);
}

/** Apply the removals and find the crop and view (legacy applyAndDraw, before it draws). */
export function applyOps(base: Base, src: PictureSource): Colored {
  const { w, h } = src;
  let labels = applyRemovals(
    base.labels,
    w,
    h,
    src.ops.flatMap((o) => ('pt' in o ? [o.pt] : [])),
  );
  let f = finalizePalette(labels, base.sm, base.k);
  // Remove whole colors: the background's edge fringe (when removing it everywhere) and any color she removed.
  const gone = src.ops.flatMap((o) => ('rgb' in o ? [rgbToLab(...o.rgb)] : []));
  const bgLab = src.bg && src.bgMode === 'everywhere' ? rgbToLab(...src.bg) : null;
  const drop = f.palette.map((c) => {
    const L = rgbToLab(...c);
    return (bgLab && labDist(L, bgLab) < 22) || gone.some((g) => labDist(L, g) < 14);
  });
  if (drop.some(Boolean)) {
    labels = Int32Array.from(f.labels);
    for (let i = 0; i < labels.length; i++) {
      const l = labels[i] as number;
      if (l >= 0 && drop[l]) labels[i] = -1;
    }
    f = finalizePalette(labels, base.sm, f.palette.length);
  }
  const bounds = labelBounds(f.labels, w, h);
  const c = bounds
    ? { x: bounds.x, y: bounds.y, x2: bounds.x + bounds.w - 1, y2: bounds.y + bounds.h - 1 }
    : { x: 0, y: 0, x2: w - 1, y2: h - 1 };
  const m = Math.round(Math.max(c.x2 - c.x, c.y2 - c.y) * 0.03) + 2;
  const view = {
    x: Math.max(0, c.x - m),
    y: Math.max(0, c.y - m),
    x2: Math.min(w - 1, c.x2 + m),
    y2: Math.min(h - 1, c.y2 + m),
  };
  return { labels: f.labels, palette: f.palette, bounds, view };
}

/**
 * The picture step 3 makes (legacy wDone): cropped to the kept part, three quarters of the hoop's
 * short side wide but no taller than 80% of the hoop, centred. Null when nothing is kept.
 * `base` saves simplifying again when the caller already has it.
 */
export function pictureFromWizard(
  src: PictureSource,
  hoop: Pick<Hoop, 'w' | 'h'>,
  base: Base = computeBase(src),
): Omit<BitmapObject, 'id'> | null {
  const { labels, palette, bounds } = applyOps(base, src);
  if (!bounds) return null;
  const cw = bounds.w;
  const ch = bounds.h;
  let mmW = Math.min(hoop.w, hoop.h) * 0.75;
  if ((mmW * ch) / cw > hoop.h * 0.8) mmW = (hoop.h * 0.8 * cw) / ch;
  return {
    type: 'bitmap',
    name: strings.picture.name,
    x: 0,
    y: 0,
    rot: 0,
    w: cw,
    h: ch,
    labels: encodeLabels(cropLabels(labels, src.w, src.h, bounds)),
    palette,
    mmW,
  };
}
