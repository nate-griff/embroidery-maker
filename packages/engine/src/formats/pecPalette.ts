// Ported from pyembroidery 1.5.1 EmbThread.py build_unique_palette (MIT)
import type { RGB, Thread } from '../plan/types';
import { nearestThreadIndex } from './threads/nearest';
import { PEC_THREADS } from './threads/pec';

/** A set member as CPython sees it: its hash and an identity standing in for `__eq__`. */
export interface PySetItem {
  hash: number;
  key: string;
}

/**
 * The iteration order of CPython's `set(list)`. Emulates Objects/setobject.c: an 8 slot table,
 * 9 linear probes then perturbed probing, and a resize to the smallest power of two above
 * used * 4 once fill * 5 >= mask * 3. Items with equal hash and key are kept once (the first);
 * equal hashes with different keys collide and probe on. Returns the distinct items in slot order.
 */
export function pythonSetOrder<T extends PySetItem>(items: readonly T[]): T[] {
  const LINEAR_PROBES = 9;
  const PERTURB_SHIFT = 5;
  let table: (T | null)[] = new Array<T | null>(8).fill(null);
  let mask = 7;
  let used = 0;
  // Probe sequence of set_add_entry / set_insert_clean; returns the slot or -1 for a duplicate.
  const slotFor = (t: (T | null)[], m: number, item: T): number => {
    // CPython casts the hash to size_t, so perturb is unsigned: a negative hash would otherwise
    // settle at -1 after the shifts and cycle on even slots forever. (`>>> 0` is the 32-bit
    // unsigned value; thread hashes are 24-bit colors, so this only guards bad input.)
    let perturb = item.hash >>> 0;
    let i = perturb & m;
    for (;;) {
      const probes = i + LINEAR_PROBES <= m ? LINEAR_PROBES : 0;
      for (let j = 0; j <= probes; j++) {
        const e = t[i + j];
        if (e === null || e === undefined) return i + j;
        if (e.hash === item.hash && e.key === item.key) return -1;
      }
      perturb = Math.floor(perturb / 2 ** PERTURB_SHIFT);
      i = (i * 5 + 1 + perturb) & m;
    }
  };
  for (const item of items) {
    const slot = slotFor(table, mask, item);
    if (slot < 0) continue;
    table[slot] = item;
    used++;
    if (used * 5 < mask * 3) continue; // fill == used: nothing is ever deleted
    let size = 8;
    while (size <= used * 4) size *= 2;
    const old = table;
    table = new Array<T | null>(size).fill(null);
    mask = size - 1;
    for (const e of old) if (e !== null) table[slotFor(table, mask, e)] = e;
  }
  return table.filter((e): e is T => e !== null);
}

/**
 * EmbThread.__hash__ (the 24-bit color) and __eq__ (color, description, catalog number, brand;
 * this model has no details, chart or weight). Empty strings are written as "none", so they
 * count as missing.
 */
const pyThread = (t: Thread): PySetItem & { rgb: RGB } => ({
  rgb: t.rgb,
  hash: (t.rgb[0] << 16) | (t.rgb[1] << 8) | t.rgb[2],
  key: JSON.stringify([t.rgb, t.name || null, t.catalog || null, t.brand || null]),
});

/**
 * EmbThread.build_unique_palette with the PEC thread set: each distinct thread, in Python set
 * order, claims its nearest still-free palette entry, then every thread maps to the nearest
 * claimed color (ties go to the later index, so two distinct threads of one color share the
 * later entry, as in pyembroidery). When more than 64 distinct threads exhaust the palette, the
 * rest map to the nearest claimed entry, as in pyembroidery. Every index is in 1..64.
 */
export function buildUniquePalette(threads: readonly Thread[]): number[] {
  const palette: ({ rgb: RGB } | null)[] = [...PEC_THREADS];
  const chart: ({ rgb: RGB } | null)[] = palette.map(() => null);
  for (const t of pythonSetOrder(threads.map(pyThread))) {
    const index = nearestThreadIndex(t.rgb, palette);
    if (index < 0) break; // no more threads remain in the palette
    palette[index] = null; // entries may not be reused
    chart[index] = t;
  }
  return threads.map((t) => {
    const i = nearestThreadIndex(t.rgb, chart);
    return i >= 1 ? i : nearestThreadIndex(t.rgb, PEC_THREADS);
  });
}
