// Ported from legacy/Embroidery-Maker.html HOOPS (the original MVP, GPL-3.0-or-later).
// The hoops a design file names. Stage 8 adds machine profiles with their own hoop lists; a design
// keeps one of these ids. Names are UI strings and live in apps/web/src/strings.ts.

export type HoopId = 'small' | 'medium' | 'oval' | 'maxi' | 'jumbo';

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
];

/** Legacy's default hoop. */
export const DEFAULT_HOOP: HoopId = 'medium';

export const isHoopId = (v: unknown): v is HoopId => HOOPS.some((h) => h.id === v);

/** The hoop with this id, or the default hoop for an unknown id (legacy `hoop()`). */
export function hoopById(id: string): Hoop {
  return HOOPS.find((h) => h.id === id) ?? HOOPS.find((h) => h.id === DEFAULT_HOOP)!;
}
