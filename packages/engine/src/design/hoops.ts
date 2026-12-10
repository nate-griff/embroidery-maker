// Ported from legacy/Embroidery-Maker.html HOOPS (the original MVP, GPL-3.0-or-later).
// The hoops a design file names. Stage 8 adds machine profiles with their own hoop lists; a design
// keeps one of these ids. Names are UI strings and live in apps/web/src/strings.ts.

/** A machine or custom hoop named `<w>x<h>` in mm (portrait, w <= h). */
export type CustomHoopId = `${number}x${number}`;

/** The five legacy ids, then hoops named `<w>x<h>` in mm (portrait, w <= h; custom sizes too). */
export type HoopId = 'small' | 'medium' | 'oval' | 'maxi' | 'jumbo' | CustomHoopId;

/** Smallest and largest side of a custom hoop, mm. */
export const CUSTOM_HOOP_MM: readonly [number, number] = [30, 500];

/** A sewing field, w by h mm, centred on the origin. */
export interface Hoop {
  id: HoopId;
  w: number;
  h: number;
}

export const HOOPS: readonly Hoop[] = [
  { id: 'small', w: 50, h: 72 },
  { id: 'medium', w: 100, h: 130 },
  { id: 'oval', w: 145, h: 255 },
  { id: 'maxi', w: 210, h: 400 },
  { id: 'jumbo', w: 260, h: 400 },
  // Machine hoops, by area. Ids are additive: an id never changes size once shipped (R2).
  { id: '100x100', w: 100, h: 100 },
  { id: '120x120', w: 120, h: 120 },
  { id: '140x140', w: 140, h: 140 },
  { id: '130x180', w: 130, h: 180 },
  { id: '140x200', w: 140, h: 200 },
  { id: '150x240', w: 150, h: 240 },
  { id: '150x260', w: 150, h: 260 },
  { id: '160x260', w: 160, h: 260 },
  { id: '200x260', w: 200, h: 260 },
  { id: '230x230', w: 230, h: 230 },
  { id: '200x280', w: 200, h: 280 },
  { id: '200x300', w: 200, h: 300 },
];

/** The hoops Stage 6 shipped, listed first in `HOOPS`. */
export const LEGACY_HOOP_IDS: readonly HoopId[] = ['small', 'medium', 'oval', 'maxi', 'jumbo'];

/** Legacy's default hoop. */
export const DEFAULT_HOOP: HoopId = 'medium';

/** The id of a custom hoop of this size (whole mm, portrait), or null when out of limits. */
export function customHoopId(w: number, h: number): CustomHoopId | null {
  if (!Number.isFinite(w) || !Number.isFinite(h)) return null;
  const a = Math.round(Math.min(w, h));
  const b = Math.round(Math.max(w, h));
  const [lo, hi] = CUSTOM_HOOP_MM;
  if (a < lo || b > hi) return null;
  return `${a}x${b}`;
}

/** The size a `<w>x<h>` id names: portrait and inside the custom limits, else null. */
export function parseHoopSize(id: string): { w: number; h: number } | null {
  const m = /^(\d+)x(\d+)$/.exec(id);
  if (!m) return null;
  const w = Number(m[1]);
  const h = Number(m[2]);
  const [lo, hi] = CUSTOM_HOOP_MM;
  if (w > h || w < lo || h > hi) return null;
  return { w, h };
}

export const isHoopId = (v: unknown): v is HoopId =>
  HOOPS.some((h) => h.id === v) || (typeof v === 'string' && parseHoopSize(v) !== null);

/** The hoop with this id, or the default hoop for an unknown id (legacy `hoop()`). */
export function hoopById(id: string): Hoop {
  const known = HOOPS.find((h) => h.id === id);
  if (known) return known;
  const size = parseHoopSize(id);
  if (size) return { id: id as CustomHoopId, ...size };
  return HOOPS.find((h) => h.id === DEFAULT_HOOP)!;
}
