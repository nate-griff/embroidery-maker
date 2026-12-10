// Ported from legacy/Embroidery-Maker.html yards (L4536) (the original MVP, GPL-3.0-or-later)
import type { PlanStats } from '@em/engine';

/** Millimetres of thread to yards. */
export const yardsOf = (lengthMM: number): number => lengthMM / 914.4;

/** Top thread for one colour, with a little extra (25%) for tie-offs; at least 1. */
export const yards = (mm: number): number => Math.max(1, Math.ceil(yardsOf(mm) * 1.25));

/** The design's thread in yards: the sum of each colour's `yards`. */
export const totalYards = (stats: PlanStats): number =>
  stats.threads.reduce((sum, t) => sum + yards(t.lengthMM), 0);
