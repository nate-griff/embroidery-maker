// Region-by-region screenshot comparison for the phone visual diff (used by visual.spec.ts and
// unit-tested in test/e2e/regionMismatch.test.ts, which is why it lives apart from the spec).
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const pct = (n: number) => (n * 100).toFixed(1) + '%';

/** A box in whole pixels, or null when it is absent or has no area. */
function nominal(b: Box | null | undefined): Box | null {
  if (!b) return null;
  const w = Math.round(b.w);
  const h = Math.round(b.h);
  return w >= 1 && h >= 1 ? { x: Math.round(b.x), y: Math.round(b.y), w, h } : null;
}

/** The part of a box that lies inside the image (width or height may be 0). */
function clamp(b: Box, img: PNG): Box {
  const x0 = Math.min(img.width, Math.max(0, b.x));
  const y0 = Math.min(img.height, Math.max(0, b.y));
  const x1 = Math.min(img.width, Math.max(0, b.x + b.w));
  const y1 = Math.min(img.height, Math.max(0, b.y + b.h));
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

function cut(src: PNG, b: Box, w: number, h: number): PNG {
  const out = new PNG({ width: w, height: h });
  PNG.bitblt(src, out, b.x, b.y, w, h, 0, 0);
  return out;
}

/**
 * Mismatch region by region. Each region is cut from each screenshot at that app's own box and
 * compared where the two clipped boxes overlap in box coordinates (so a box clipped at the top or
 * left edge, with a negative x or y, still compares the same part of the region in both apps: #29). The result is the area-weighted mean over
 * all regions, and nothing is forgiven:
 * - a region missing (or zero-area) in one app counts, over the other app's box, as fully
 *   mismatched; missing in both throws, because a required layout region is absent;
 * - each box is first clipped to its own screenshot, because a box taller than the screen (a
 *   scrolling card) has no pixels past the edge to compare and must not score them; a region wholly
 *   off both screenshots weighs nothing;
 * - the area where the two clipped boxes don't overlap (a size difference) counts as mismatched, so
 *   each region is weighed over the larger clipped box.
 */
export function regionMismatch(
  a: PNG,
  b: PNG,
  boxesA: Record<string, Box | null | undefined>,
  boxesB: Record<string, Box | null | undefined>,
  names: readonly string[],
): { mismatch: number; parts: string } {
  let bad = 0;
  let area = 0;
  const parts: string[] = [];
  for (const name of names) {
    const na = nominal(boxesA[name]);
    const nb = nominal(boxesB[name]);
    if (!na && !nb) throw new Error(`required layout region "${name}" is missing in both apps`);
    if (!na || !nb) {
      const lone = (na ?? nb)!;
      bad += lone.w * lone.h;
      area += lone.w * lone.h;
      parts.push(`${name}=missing-in-${na ? 'new' : 'legacy'}(100%)`);
      continue;
    }
    const ca = clamp(na, a);
    const cb = clamp(nb, b);
    const denom = Math.max(ca.w * ca.h, cb.w * cb.h);
    if (denom === 0) {
      parts.push(`${name}=off-screen`);
      continue;
    }
    // The clipped boxes in box coordinates (0 at each box's own top-left), and their overlap.
    const x0 = Math.max(ca.x - na.x, cb.x - nb.x);
    const y0 = Math.max(ca.y - na.y, cb.y - nb.y);
    const w = Math.max(0, Math.min(ca.x - na.x + ca.w, cb.x - nb.x + cb.w) - x0);
    const h = Math.max(0, Math.min(ca.y - na.y + ca.h, cb.y - nb.y + cb.h) - y0);
    let n = 0;
    if (w > 0 && h > 0) {
      const at = (box: Box): Box => ({ x: box.x + x0, y: box.y + y0, w, h });
      n = pixelmatch(cut(a, at(na), w, h).data, cut(b, at(nb), w, h).data, undefined, w, h, {
        threshold: 0.1,
      });
    }
    const regionBad = n + (denom - w * h);
    bad += regionBad;
    area += denom;
    parts.push(`${name}=${pct(regionBad / denom)}(${denom}px)`);
  }
  return { mismatch: area ? bad / area : 1, parts: parts.join(' ') };
}
