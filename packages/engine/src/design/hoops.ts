// Ported from legacy/Embroidery-Maker.html HOOPS (the original MVP, GPL-3.0-or-later).
// The hoops a design file names. Stage 8 adds machine profiles with their own hoop lists; a design
// keeps one of these ids. Names are UI strings and live in apps/web/src/strings.ts.

/** The five legacy ids, then machine hoops named `<w>x<h>` in mm (portrait, w <= h). */
export type HoopId =
  | 'small'
  | 'medium'
  | 'oval'
  | 'maxi'
  | 'jumbo'
  | '100x100'
  | '120x120'
  | '140x140'
  | '130x180'
  | '140x200'
  | '150x240'
  | '150x260'
  | '200x260'
  | '200x280'
  | '230x230'
  | '160x260'
  | '200x300';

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

export const isHoopId = (v: unknown): v is HoopId => HOOPS.some((h) => h.id === v);

/** The hoop with this id, or the default hoop for an unknown id (legacy `hoop()`). */
export function hoopById(id: string): Hoop {
  return HOOPS.find((h) => h.id === id) ?? HOOPS.find((h) => h.id === DEFAULT_HOOP)!;
}
