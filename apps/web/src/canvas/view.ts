// Ported from legacy/Embroidery-Maker.html layoutView, zoomAt, zoomFit, toScreen, toMM (the original MVP, GPL-3.0-or-later)
import type { Hoop } from '../doc/model';

/**
 * The board's screen frame. `w` and `h` are CSS px; `s` is px per mm; `(ox, oy)` is where the hoop
 * centre (the mm origin) sits on screen. `zoom` and `panX/panY` are what the user changed; the rest
 * follows from them in `layoutView`. Everything here is a plain value: functions return a new View.
 */
export interface View {
  w: number;
  h: number;
  s: number;
  ox: number;
  oy: number;
  zoom: number;
  panX: number;
  panY: number;
  coarse: boolean;
}

export const ZOOM_STEP = 1.35;
export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 12;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Fit scale and vertical centre of the hoop area: room above for the estimate bar, below for the label. */
function frame(v: View, hoop: Hoop): { base: number; cy0: number } {
  const pad = v.coarse ? 30 : 40;
  const topR = 40;
  const botR = v.w < 680 ? 62 : 28;
  const cy0 = topR + (v.h - topR - botR) / 2;
  const base = Math.max(
    0.1,
    Math.min((v.w - 2 * pad) / hoop.w, (v.h - topR - botR - pad) / hoop.h),
  );
  return { base, cy0 };
}

/** Recompute `s`, `ox` and `oy` from the size, zoom and pan. */
export function layoutView(v: View, hoop: Hoop): View {
  const { base, cy0 } = frame(v, hoop);
  return { ...v, s: base * v.zoom, ox: v.w / 2 + v.panX, oy: cy0 + v.panY };
}

/** Zoom by `factor` so the point under (sx, sy) on screen stays put. */
export function zoomAt(v: View, hoop: Hoop, sx: number, sy: number, factor: number): View {
  const cur = layoutView(v, hoop);
  const { base, cy0 } = frame(cur, hoop);
  const z = clamp(cur.zoom * factor, ZOOM_MIN, ZOOM_MAX);
  const wx = (sx - cur.ox) / cur.s;
  const wy = (sy - cur.oy) / cur.s;
  const s = base * z;
  const ox = sx - wx * s;
  const oy = sy - wy * s;
  return { ...cur, zoom: z, s, ox, oy, panX: ox - cur.w / 2, panY: oy - cy0 };
}

export function zoomFit(v: View, hoop: Hoop): View {
  return layoutView({ ...v, zoom: 1, panX: 0, panY: 0 }, hoop);
}

/** mm (hoop-centred, y down) to board px. */
export function toScreen(v: View, x: number, y: number): [number, number] {
  return [v.ox + x * v.s, v.oy + y * v.s];
}

/** Board px (relative to the board's top left) to mm. */
export function toMM(v: View, sx: number, sy: number): [number, number] {
  return [(sx - v.ox) / v.s, (sy - v.oy) / v.s];
}
