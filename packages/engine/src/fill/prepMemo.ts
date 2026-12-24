// Not upstream (issue #112, from #67): the context-free parts of a tatami pass, kept between
// passes over the same shape, and whole passes kept between plans. Original code.
//
// A design's plan stitches every fill piece twice: algorithm 7 stitches each piece on its own to
// check it, and then the plan stitches it again after its neighbours. Where a pass starts and ends
// changes its stitch graph and its path, but not its grating rows or its travel grid, which depend
// on the shape, the angle and the spacings alone. Those are made once here and handed to the
// second pass (and to the next plan, for a shape that did not change), and so are the clamped
// travel runs, which the two passes share where their paths agree (`memoFillPrep`). A replan
// stitches every element again in context, so the design planner's `PlanCache` also keeps whole
// passes whose shape, arguments, start and end are all as before (`FillPassMemo`). Values are pure
// data, shared and never changed by their readers (the clamp memo is a map that only grows); the
// stitches are the same, number for number.

import type { Geom, GeomHandle } from '../geometry/geos';

/** How many grating, travel-grid and clamp results are kept; the least recently used is dropped. */
export const FILL_PREP_MEMO_SIZE = 32;
/** How many whole tatami passes a `FillPassMemo` keeps (#112); the least recently used is dropped. */
export const FILL_PASS_MEMO_SIZE = 256;

interface Entry {
  /** The shape exactly (`shapeCoords`), checked on every hit, so a hash collision never counts. */
  coords: Float64Array;
  value: unknown;
}

/** One least-recently-used store of values by exact shape and question. */
class ShapeMemo {
  readonly entries = new Map<string, Entry>();
  hits = 0;
  misses = 0;
  constructor(readonly max: number) {}

  /**
   * `compute()`, or what it gave last time for the same `what` (the function and its other
   * arguments, as text) on the same shape. A compute that throws is not kept. The value is shared:
   * callers must not change it or anything in it.
   */
  get<T>(geom: Geom, shape: GeomHandle, what: string, compute: () => T): T {
    const coords = shapeCoords(geom, shape);
    if (coords === undefined) return compute();
    const key = `${what}|${hashOf(coords)}`;
    const hit = this.entries.get(key);
    if (hit !== undefined && same(hit.coords, coords)) {
      this.hits++;
      this.entries.delete(key);
      this.entries.set(key, hit);
      return hit.value as T;
    }
    this.misses++;
    const value = compute();
    this.entries.delete(key);
    this.entries.set(key, { coords, value });
    if (this.entries.size > this.max) this.entries.delete(this.entries.keys().next().value!);
    return value;
  }

  stats(): { hits: number; misses: number; size: number } {
    return { hits: this.hits, misses: this.misses, size: this.entries.size };
  }

  clear(): void {
    this.entries.clear();
    this.hits = 0;
    this.misses = 0;
  }
}

/**
 * Whole tatami passes by exact shape and every argument (`tatamiFill`, #112). Opt-in: the design
 * planner's `PlanCache` keeps one and its plans hand it down (`stitchElements`, `FillContext`), so
 * a replan stitches again only the passes whose shape or context changed.
 */
export class FillPassMemo extends ShapeMemo {
  constructor(max = FILL_PASS_MEMO_SIZE) {
    super(max);
  }
}

const prep = new ShapeMemo(FILL_PREP_MEMO_SIZE);

/** Hit and miss counts (tests only). */
export function fillPrepMemoStats(): { hits: number; misses: number; size: number } {
  return prep.stats();
}

/** Empties the memo and zeroes its counters (tests only). */
export function fillPrepMemoClear(): void {
  prep.clear();
}

/**
 * A Polygon or MultiPolygon as numbers: its type, its polygons, each one's ring count and each
 * ring's length and coordinates. Two shapes with the same numbers are the same geometry, to the
 * bit. Undefined for any other type (not memoised).
 */
function shapeCoords(geom: Geom, shape: GeomHandle): Float64Array | undefined {
  const type = geom.typeOf(shape);
  if (type !== 'Polygon' && type !== 'MultiPolygon') return undefined;
  const polys = geom.polygonRings(shape);
  let n = 2;
  for (const p of polys) {
    n += 1;
    for (const r of [p.shell, ...p.holes]) n += 1 + 2 * r.length;
  }
  const out = new Float64Array(n);
  let i = 0;
  out[i++] = type === 'Polygon' ? 1 : 2;
  out[i++] = polys.length;
  for (const p of polys) {
    out[i++] = 1 + p.holes.length;
    for (const r of [p.shell, ...p.holes]) {
      out[i++] = r.length;
      for (const q of r) {
        out[i++] = q.x;
        out[i++] = q.y;
      }
    }
  }
  return out;
}

const words = (a: Float64Array): Uint32Array =>
  new Uint32Array(a.buffer, a.byteOffset, 2 * a.length);

/** Two independent 32-bit hashes of the numbers' bits (FNV-1a and a MurmurHash2-style mix), as hex. */
function hashOf(a: Float64Array): string {
  const w = words(a);
  let h1 = 0x811c9dc5;
  let h2 = 0x9747b28c ^ a.length;
  for (let i = 0; i < w.length; i++) {
    const x = w[i]!;
    h1 = Math.imul(h1 ^ x, 0x01000193);
    let m = Math.imul(x, 0x5bd1e995);
    m ^= m >>> 24;
    m = Math.imul(m, 0x5bd1e995);
    h2 = Math.imul(h2, 0x5bd1e995) ^ m;
  }
  return `${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}`;
}

function same(a: Float64Array, b: Float64Array): boolean {
  if (a.length !== b.length) return false;
  const x = words(a);
  const y = words(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

/**
 * `compute()`, or what it gave last time for the same `what` (the function and its other
 * arguments, as text) on the same shape. A compute that throws is not kept. The value is shared:
 * callers must not change it or anything in it.
 */
export function memoFillPrep<T>(geom: Geom, shape: GeomHandle, what: string, compute: () => T): T {
  return prep.get(geom, shape, what, compute);
}
