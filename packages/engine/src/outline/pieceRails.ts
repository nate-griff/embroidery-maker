// Rails and rungs of one stretch of a stroke (algorithm 7, K§3.4 step 9): the satin, fill or run
// that planPieces emits for a span of chords, with its end treatments (terminal caps, the push into
// a junction, overlaps) and the rung choice. Original code (no upstream source).

import type { Geom, GeomHandle } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import { intersectionPoints, project } from '../geometry/polyline';
import { PIECE_CONSTANTS as K, type OutlineParams } from './params';
import {
  arcLengths,
  distance,
  flipChord,
  outwardTangent,
  pointAt,
  ptKey,
  pushAll,
  same,
  segmentDistance,
  simplify,
  terminalCap,
  turnDeg,
  unit,
  type OutlineRings,
} from './pieceGeometry';
import type { Chord, SkeletonPart } from './skeleton';

export type OutlineMode = 'auto' | 'satin' | 'fill';
export type Piece =
  | {
      kind: 'satin';
      rails: [Pt[], Pt[]];
      rungs: [Pt, Pt][];
      widthMM: number;
      /** It runs through a junction node (a paired limb), so it is stitched after the limbs ending there (K§3.4 step 10). */
      through: boolean;
      part: number;
    }
  | { kind: 'fill'; rings: Pt[][]; angleDeg: number; part: number }
  | {
      kind: 'run';
      polyline: Pt[];
      part: number;
      /** Set when the span was a fill (a planned one, or a failed satin's) whose area came back empty (#55). */
      emptyFill?: true;
    };

/** What one part's planning shares. */
export interface PartCtx {
  part: SkeletonPart;
  index: number;
  p: OutlineParams;
  satMax: number;
  geom: Geom;
  outline: OutlineRings;
  d: number;
  /** Per junction node: the keys of its triangles' vertices. */
  nodeVerts: Set<string>[];
  /** The part polygon as a GEOS handle, made on first use; planPieces disposes it. */
  polygon(): GeomHandle;
}

/** How a span (or a path) ends. */
export type SpanEnd =
  | { kind: 'terminal' }
  | { kind: 'node'; node: number }
  /** Satin meeting fill: the boundary chord pushed junctionOverlapMM into the fill, as at a node. */
  | { kind: 'push' }
  /** The rails go on `mm` past the end chord; `rung: false` for a loop, whose tail overlaps its start. */
  | { kind: 'overlap'; mm: number; rung?: boolean }
  | { kind: 'plain' }
  /** A loop's start: the rails start at the cut chord, with no rung there (their tail overlaps it). */
  | { kind: 'open' };

/**
 * An open run of chords through one stroke, `a` always on the same side. `gaps[k]` names the
 * junction node a through-satin crosses between chords k and k + 1; elsewhere a gap between
 * chords (a dissolved junction) follows the outline.
 */
export interface Path {
  chords: Chord[];
  gaps: (number | undefined)[];
  start: SpanEnd;
  end: SpanEnd;
}

/** Chords `lo`..`hi` of a path; rungs come from `rungLo`..`rungHi` only (a loop's overlap has none). */
export interface Span {
  lo: number;
  hi: number;
  rungLo: number;
  rungHi: number;
  start: SpanEnd;
  end: SpanEnd;
}

/** Per-path derived data: chord midpoints, their arc lengths, and the stroke direction at each. */
export interface PathShape {
  mids: Pt[];
  s: number[];
  dirs: Pt[];
}

export function shapeOf(path: Path): PathShape {
  const mids = path.chords.map((c) => c.mid);
  const s = arcLengths(mids);
  const h = K.tangentReachMM;
  const dirs = mids.map((_, k) => {
    const a = pointAt(mids, s, s[k]! - h);
    const b = pointAt(mids, s, s[k]! + h);
    return unit({ x: b.x - a.x, y: b.y - a.y });
  });
  return { mids, s, dirs };
}

export function reversePath(path: Path): Path {
  return {
    chords: [...path.chords].reverse().map(flipChord),
    gaps: [...path.gaps].reverse(),
    start: path.end,
    end: path.start,
  };
}

// ---------------------------------------------------------------------------------------------
// Rails.

/** Outline arcs a through-satin may follow across node `g`: only over that node's own vertices. */
function acceptFor(ctx: PartCtx, g: number | undefined): ((between: Pt[]) => boolean) | undefined {
  if (g === undefined) return undefined;
  const verts = ctx.nodeVerts[g]!;
  return (between) => between.every((q) => verts.has(ptKey(q)));
}

const midpoint = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * Rails along chords `lo`..`hi`, plus synthetic rungs across long gaps between chords. `leaves` when
 * the rails part between two chords so that straight stitches across them would leave the outline,
 * or when a rail bridging a junction runs more than d outside it (mountains-of-christmas `A` at
 * 60 mm: a straight rail across the apex cut 0.28 mm into the counter, Task 9 fix round 1).
 */
function coreRails(
  ctx: PartCtx,
  path: Path,
  lo: number,
  hi: number,
): { r0: Pt[]; r1: Pt[]; gapRungs: [Pt, Pt][]; leaves: boolean } {
  const r0: Pt[] = [path.chords[lo]!.a];
  const r1: Pt[] = [path.chords[lo]!.b];
  const gapRungs: [Pt, Pt][] = [];
  let leaves = false;
  for (let k = lo; k < hi; k++) {
    const c = path.chords[k]!;
    const n = path.chords[k + 1]!;
    const accept = acceptFor(ctx, path.gaps[k]);
    const sa = ctx.outline.connect(c.a, n.a, accept);
    const sb = ctx.outline.connect(c.b, n.b, accept);
    const gap = gapRungsOf(ctx, [c.a, ...sa], [c.b, ...sb]);
    if (distance(c.mid, n.mid) > 2 * ctx.d) gapRungs.push(...gap.rungs);
    // A rail the outline walk refused is the straight segment, which can cut across a counter.
    const cuts = (from: Pt, s: Pt[]): boolean =>
      s.length === 1 && leavesOutline(ctx, from, s[0]!, ctx.d / 4);
    leaves ||= gap.leaves || cuts(c.a, sa) || cuts(c.b, sb);
    pushAll(r0, sa);
    pushAll(r1, sb);
  }
  return { r0, r1, gapRungs, leaves };
}

/**
 * Rungs across a stretch with no chords (a junction a satin runs through), at equal fractions of
 * both rail arcs, about every rungSpacingMM. None where one side is a single point: rungs that share
 * a rail point make the satin port drop the section between them. `leaves` is set when a straight
 * line between the arcs at equal fractions (probed every d) has a point more than d outside the
 * outline: one arc walks round a nub the other does not see (a Q's tail joined through on its bowl),
 * so stitches between the rails would cross the notch beside it.
 */
function gapRungsOf(ctx: PartCtx, arcA: Pt[], arcB: Pt[]): { rungs: [Pt, Pt][]; leaves: boolean } {
  const sa = arcLengths(arcA);
  const sb = arcLengths(arcB);
  const la = sa[sa.length - 1]!;
  const lb = sb[sb.length - 1]!;
  if (Math.max(la, lb) < 2 * ctx.d) return { rungs: [], leaves: false };
  const n = Math.floor(Math.max(la, lb) / ctx.p.rungSpacingMM);
  const rungs: [Pt, Pt][] = [];
  let leaves = false;
  for (let j = 1; j <= n; j++) {
    const t = j / (n + 1);
    const u = pointAt(arcA, sa, t * la);
    const v = pointAt(arcB, sb, t * lb);
    if (ctx.outline.contains(midpoint(u, v))) rungs.push([u, v]);
  }
  // Probe the stretch at a finer step for straight rungs that leave the outline.
  const probes = Math.ceil(Math.max(la, lb) / ctx.d);
  for (let j = 1; j < probes && !leaves; j++) {
    const t = j / probes;
    leaves = leavesOutline(ctx, pointAt(arcA, sa, t * la), pointAt(arcB, sb, t * lb));
  }
  return { rungs: Math.min(la, lb) < 2 * ctx.d ? [] : rungs, leaves };
}

/** Whether the segment u–v has a point more than d outside the outline (sampled every `step`). */
function leavesOutline(ctx: PartCtx, u: Pt, v: Pt, step = ctx.d): boolean {
  const steps = Math.ceil(distance(u, v) / step);
  for (let i = 1; i < steps; i++) {
    const q = { x: u.x + ((v.x - u.x) * i) / steps, y: u.y + ((v.y - u.y) * i) / steps };
    if (!ctx.outline.contains(q) && outlineDistance(ctx, q) > ctx.d) return true;
  }
  return false;
}

/** Distance from `q` to the nearest outline edge. */
function outlineDistance(ctx: PartCtx, q: Pt): number {
  let best = Infinity;
  for (const r of ctx.outline.rings) {
    for (let i = 0; i < r.length; i++) {
      best = Math.min(best, segmentDistance(q, r[i]!, r[(i + 1) % r.length]!));
    }
  }
  return best;
}

/** The first `len` mm of a polyline (the polyline itself when shorter). */
function truncate(pl: Pt[], len: number): Pt[] {
  const s = arcLengths(pl);
  if (s[s.length - 1]! <= len) return pl;
  const out: Pt[] = [];
  for (let i = 0; i < pl.length && s[i]! < len; i++) out.push(pl[i]!);
  out.push(pointAt(pl, s, len));
  return out;
}

interface EndPart {
  /** Extra rail points beyond the end chord, outward. */
  ext0: Pt[];
  ext1: Pt[];
  /** The end makes a rung where the rails end (set just inside the rail ends, see insetRung). */
  rung: boolean;
  /** That rung replaces the end chord's own rung (the push into a junction; a plain end). */
  replaces: boolean;
  /** For a run: the point the stroke ends at. */
  tip: Pt | null;
}

const NO_END: EndPart = { ext0: [], ext1: [], rung: false, replaces: false, tip: null };

/** The end treatment beyond chord `k` of `path`, going towards higher indices. */
function endPart(ctx: PartCtx, path: Path, k: number, end: SpanEnd): EndPart {
  const c = path.chords[k]!;
  const inward: Pt[] = [];
  for (let j = k; j >= 0; j--) inward.push(path.chords[j]!.mid);
  const reach = Math.max(K.endTangentRatio * c.widthMM, 1);
  const out = outwardTangent(inward, reach);
  if (end.kind === 'terminal') {
    const cap = terminalCap(ctx.outline, c, path.chords[k - 1], out, ctx.d);
    const last = (side: Pt[], start: Pt): Pt => side[side.length - 1] ?? start;
    const tip =
      cap.rung === null
        ? last(cap.a.length > 0 ? cap.a : cap.b, c.mid)
        : { x: (cap.rung[0].x + cap.rung[1].x) / 2, y: (cap.rung[0].y + cap.rung[1].y) / 2 };
    return { ext0: cap.a, ext1: cap.b, rung: cap.rung !== null, replaces: false, tip };
  }
  if (end.kind === 'node' || end.kind === 'push') return pushInto(ctx, c, out);
  if (end.kind === 'overlap')
    return { ...overlapPast(ctx, path, k, end.mm), rung: end.rung !== false };
  if (end.kind === 'plain') return { ...NO_END, rung: true, replaces: true, tip: c.mid };
  return { ...NO_END, tip: c.mid };
}

/**
 * K§3.4 step 7: a limb that ends at a junction ends with its mouth chord pushed junctionOverlapMM
 * into the junction, so its stitches tuck under what covers the junction (step 8 does the same
 * where satin meets fill). The push shrinks (halving)
 * where it would leave the outline.
 */
function pushInto(ctx: PartCtx, c: Chord, inward: Pt): EndPart {
  let o = ctx.p.junctionOverlapMM;
  for (let tries = 0; tries < 4 && o > 0; tries++, o /= 2) {
    const a = { x: c.a.x + inward.x * o, y: c.a.y + inward.y * o };
    const b = { x: c.b.x + inward.x * o, y: c.b.y + inward.y * o };
    if (ctx.outline.contains(a) && ctx.outline.contains(b)) {
      return { ext0: [a], ext1: [b], rung: true, replaces: true, tip: midpoint(a, b) };
    }
  }
  return { ...NO_END, rung: true, replaces: true, tip: c.mid };
}

/** Rails go on along the outline past chord `k` for `mm`, and end with a rung there. */
function overlapPast(ctx: PartCtx, path: Path, k: number, mm: number): EndPart {
  const c = path.chords[k]!;
  const e0: Pt[] = [c.a];
  const e1: Pt[] = [c.b];
  const longEnough = (pl: Pt[]): boolean => arcLengths(pl)[pl.length - 1]! >= mm;
  for (let j = k; j + 1 < path.chords.length && !(longEnough(e0) && longEnough(e1)); j++) {
    const accept = acceptFor(ctx, path.gaps[j]);
    pushAll(e0, ctx.outline.connect(path.chords[j]!.a, path.chords[j + 1]!.a, accept));
    pushAll(e1, ctx.outline.connect(path.chords[j]!.b, path.chords[j + 1]!.b, accept));
  }
  const t0 = truncate(e0, mm).slice(1);
  const t1 = truncate(e1, mm).slice(1);
  const u = t0[t0.length - 1];
  const v = t1[t1.length - 1];
  const tip = u !== undefined && v !== undefined ? midpoint(u, v) : c.mid;
  return { ext0: t0, ext1: t1, rung: true, replaces: false, tip };
}

/** The end treatment before chord `lo`, as seen going backwards, sides and order restored. */
function startPart(ctx: PartCtx, path: Path, lo: number, start: SpanEnd): EndPart {
  const rev = reversePath(path);
  const e = endPart(ctx, rev, path.chords.length - 1 - lo, start);
  return {
    ext0: [...e.ext1].reverse(),
    ext1: [...e.ext0].reverse(),
    rung: e.rung,
    replaces: e.replaces,
    tip: e.tip,
  };
}

/** Rails of a span with its end treatments, and the end rungs they make. */
function spanRails(
  ctx: PartCtx,
  path: Path,
  span: Span,
): {
  rails: [Pt[], Pt[]];
  gapRungs: [Pt, Pt][];
  leaves: boolean;
  first: EndPart;
  last: EndPart;
} {
  const core = coreRails(ctx, path, span.lo, span.hi);
  const first = startPart(ctx, path, span.lo, span.start);
  const last = endPart(ctx, path, span.hi, span.end);
  const r0: Pt[] = [];
  const r1: Pt[] = [];
  pushAll(r0, [...first.ext0, ...core.r0, ...last.ext0]);
  pushAll(r1, [...first.ext1, ...core.r1, ...last.ext1]);
  return { rails: [r0, r1], gapRungs: core.gapRungs, leaves: core.leaves, first, last };
}

// ---------------------------------------------------------------------------------------------
// Rungs.

const sharesEnd = (x: Chord, y: Chord): boolean =>
  same(x.a, y.a) || same(x.a, y.b) || same(x.b, y.a) || same(x.b, y.b);

/**
 * K§3.4 step 9: keep the first and last chord, and between them a chord wherever the stroke has
 * turned more than rungTurnDeg since the last kept rung, or else every rungSpacingMM; never closer
 * than rungMinChords chords, and never two sharing an end.
 */
function pickRungs(ctx: PartCtx, path: Path, shape: PathShape, lo: number, hi: number): number[] {
  const keep = [lo];
  let last = lo;
  for (let k = lo + 1; k < hi; k++) {
    if (k - last < K.rungMinChords || sharesEnd(path.chords[k]!, path.chords[last]!)) continue;
    const turned = turnDeg(shape.dirs[k]!, shape.dirs[last]!) > ctx.p.rungTurnDeg;
    if (turned || shape.s[k]! - shape.s[last]! >= ctx.p.rungSpacingMM) {
      keep.push(k);
      last = k;
    }
  }
  if (hi > lo) {
    const tooClose = hi - last < K.rungMinChords || sharesEnd(path.chords[hi]!, path.chords[last]!);
    if (tooClose && last !== lo) keep.pop();
    keep.push(hi);
  }
  return keep;
}

/** Each rung reaches rungExtendMM past both of its ends. */
function extend(r: [Pt, Pt], e: number): [Pt, Pt] {
  const u = unit({ x: r[1].x - r[0].x, y: r[1].y - r[0].y });
  return [
    { x: r[0].x - u.x * e, y: r[0].y - u.y * e },
    { x: r[1].x + u.x * e, y: r[1].y + u.y * e },
  ];
}

/**
 * The rungs the satin port can use: each crosses each rail exactly once, away from the rail's ends
 * (RUNG_END_CLEAR_MM) and where the rail does not pass a second time (passesAgain), and, ordered
 * along the rails, each lies strictly further along both rails than the one before (so no two
 * share a rail point and none cross). @internal Exported for tests.
 */
export function cleanRungs(rails: [Pt[], Pt[]], rungs: [Pt, Pt][]): [Pt, Pt][] {
  const arcs = rails.map(arcLengths) as [number[], number[]];
  const lens = arcs.map((s) => s.at(-1)!) as [number, number];
  const clear = (h: Pt, t: number, i: 0 | 1): boolean =>
    t > RUNG_END_CLEAR_MM &&
    t < lens[i] - RUNG_END_CLEAR_MM &&
    !passesAgain(rails[i], arcs[i], h, t);
  const cand: { r: [Pt, Pt]; t0: number; t1: number }[] = [];
  for (const r of rungs) {
    const h0 = intersectionPoints(r, rails[0]);
    const h1 = intersectionPoints(r, rails[1]);
    if (h0.length !== 1 || h1.length !== 1) continue;
    const t0 = project(rails[0], h0[0]!);
    const t1 = project(rails[1], h1[0]!);
    if (!clear(h0[0]!, t0, 0) || !clear(h1[0]!, t1, 1)) continue;
    cand.push({ r, t0, t1 });
  }
  cand.sort((x, y) => x.t0 - y.t0 || x.t1 - y.t1);
  const eps = 1e-3;
  const out: [Pt, Pt][] = [];
  let p0 = -Infinity;
  let p1 = -Infinity;
  for (const c of cand) {
    if (c.t0 > p0 + eps && c.t1 > p1 + eps) {
      out.push(c.r);
      p0 = c.t0;
      p1 = c.t1;
    }
  }
  return out;
}

/**
 * True when `rail` (arc lengths `s`) passes within RUNG_END_CLEAR_MM of `h` away from arc length
 * `t` as well: a rail that touches itself there (a script word whose rail runs back through a
 * vertex). The satin port projects the rung onto the rail and takes whichever pass rounds nearer,
 * which moves with the glyph: lobster's word at woven-min cut its `A` at 0.30 or 13.93 mm along
 * the rail and stitched 4.28 or 7.51 mm long (Task 9 I5).
 */
function passesAgain(rail: readonly Pt[], s: readonly number[], h: Pt, t: number): boolean {
  for (let k = 1; k < rail.length; k++) {
    const a = rail[k - 1]!;
    const b = rail[k]!;
    if (segmentDistance(h, a, b) > RUNG_END_CLEAR_MM) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const u = l2 > 0 ? Math.max(0, Math.min(1, ((h.x - a.x) * dx + (h.y - a.y) * dy) / l2)) : 0;
    if (Math.abs(s[k - 1]! + u * (s[k]! - s[k - 1]!) - t) > 2 * RUNG_END_CLEAR_MM) return true;
  }
  return false;
}

/** Extra rungs at a quarter, half and three quarters of the rails, for a satin left with < 3. */
function synthRungs(rails: [Pt[], Pt[]]): [Pt, Pt][] {
  const s0 = arcLengths(rails[0]);
  const s1 = arcLengths(rails[1]);
  const l0 = s0[s0.length - 1]!;
  const l1 = s1[s1.length - 1]!;
  return [0.25, 0.5, 0.75].map((t) => [
    pointAt(rails[0], s0, t * l0),
    pointAt(rails[1], s1, t * l1),
  ]);
}

// ---------------------------------------------------------------------------------------------
// Pieces of a span.

const median = (xs: number[]): number => {
  const w = [...xs].sort((a, b) => a - b);
  const n = w.length;
  return n === 0 ? 0 : n % 2 === 1 ? w[(n - 1) / 2]! : (w[n / 2 - 1]! + w[n / 2]!) / 2;
};

/** A satin over the span (or, if it cannot keep three good rungs, a fill of its area). */
export function satinOf(ctx: PartCtx, path: Path, shape: PathShape, span: Span): Piece[] {
  const { rails, gapRungs, leaves, first, last } = spanRails(ctx, path, span);
  // A satin run through a junction whose arcs part (see gapRungsOf) would stitch outside it.
  if (leaves) return areaFillOrRun(ctx, path, shape, span, rails);
  const picked = pickRungs(ctx, path, shape, span.rungLo, span.rungHi);
  const chordRungs = picked
    .filter((k) => !(first.replaces && k === span.lo) && !(last.replaces && k === span.hi))
    .map((k): [Pt, Pt] => [path.chords[k]!.a, path.chords[k]!.b]);
  const e = ctx.p.rungExtendMM;
  const raw: [Pt, Pt][] = [...chordRungs, ...gapRungs].map((r) => extend(r, e));
  const inside = (q: Pt): boolean => ctx.outline.contains(q);
  if (first.rung) raw.push(extend(insetRung(rails, false, inside), e));
  if (last.rung) raw.push(extend(insetRung(rails, true, inside), e));
  let rungs = cleanRungs(rails, raw);
  if (rungs.length < 3) {
    rungs = cleanRungs(rails, [...rungs, ...synthRungs(rails).map((r) => extend(r, e))]);
  }
  const widths = path.chords.slice(span.lo, span.hi + 1).map((c) => c.widthMM);
  if (rungs.length < 3 || rails.some((r) => r.length < 2 || same(r[0]!, r[r.length - 1]!))) {
    return areaFillOrRun(ctx, path, shape, span, rails);
  }
  const through = path.gaps.slice(span.lo, span.hi).some((g) => g !== undefined);
  return [{ kind: 'satin', rails, rungs, widthMM: median(widths), through, part: ctx.index }];
}

/**
 * The rung where the rails end, set RUNG_INSET_MM inside the rail ends. A rung through a rail's very
 * end point can miss it once classifySatin snaps the rails to its 1e-5 grid (rails.ts), so the
 * outermost rungs sit just inside. Across a concave end (a flared or cupped terminal) that rung's
 * midpoint can fall outside the outline, so the inset doubles from 0.05 mm (up to a third of the
 * shorter rail) until the midpoint is `inside`.
 */
function insetRung(rails: [Pt[], Pt[]], atEnd: boolean, inside: (q: Pt) => boolean): [Pt, Pt] {
  const s = rails.map(arcLengths) as [number[], number[]];
  const lens = s.map((x) => x[x.length - 1]!) as [number, number];
  const rungAt = (mm: number): [Pt, Pt] =>
    [0, 1].map((i) => {
      const inset = Math.min(mm, lens[i]! / (mm === RUNG_INSET_MM ? 10 : 3));
      return pointAt(rails[i]!, s[i]!, atEnd ? lens[i]! - inset : inset);
    }) as [Pt, Pt];
  const first = rungAt(RUNG_INSET_MM);
  if (inside(midpoint(first[0], first[1]))) return first;
  // Doubling insets from 0.05 mm while they stay within a third of the shorter rail.
  for (let mm = 0.05; mm <= Math.min(lens[0], lens[1]) / 3; mm *= 2) {
    const r = rungAt(mm);
    if (inside(midpoint(r[0], r[1]))) return r;
  }
  return first;
}

const RUNG_INSET_MM = 0.02;

/**
 * A rung must cross each rail at least this far from the rail's ends. A rung through a rail's end
 * vertex (a chord rung at a span's first or last chord) is found or missed by the satin port by
 * rounding on its 1e-5 grid, which moves with the glyph: press-start-2p `1` at 8 mm stitched with
 * its bottom section or without it (IoU 0.907 or 0.836) by where it sat (Task 9 I5). The end rungs
 * sit RUNG_INSET_MM inside, or a tenth of a short rail, so this keeps them.
 */
const RUNG_END_CLEAR_MM = 1e-3;

/** A fill over the span's area (rails closed into a ring, clipped to the part). */
export function fillOf(ctx: PartCtx, path: Path, shape: PathShape, span: Span): Piece[] {
  const { rails } = spanRails(ctx, path, span);
  return areaFillOrRun(ctx, path, shape, span, rails);
}

/**
 * The fill over the span's rails ring, or, when that ring clipped to the part comes back empty (a
 * ring that folds onto itself, which makeValid turns into lines), a run along the span marked
 * `emptyFill`, so the stretch still stitches and emit reports the fallback (issue #55: before, the
 * stretch stitched nothing and only the part's coverage check could notice).
 */
function areaFillOrRun(
  ctx: PartCtx,
  path: Path,
  shape: PathShape,
  span: Span,
  rails: [Pt[], Pt[]],
): Piece[] {
  const fills = areaFill(ctx, rails, axisOf(shape, span.lo, span.hi));
  if (fills.length > 0) return fills;
  const open = (e: SpanEnd): SpanEnd => (e.kind === 'overlap' ? { kind: 'open' } : e);
  return runOf(ctx, path, { ...span, start: open(span.start), end: open(span.end) }).map(
    (q): Piece => (q.kind === 'run' ? { ...q, emptyFill: true } : q),
  );
}

/** A run along the span's chord midpoints, out to where the stroke ends. */
export function runOf(ctx: PartCtx, path: Path, span: Span): Piece[] {
  const first = startPart(ctx, path, span.lo, span.start);
  const last = endPart(ctx, path, span.hi, span.end);
  const pts: Pt[] = [];
  pushAll(pts, [
    ...(first.tip === null ? [] : [first.tip]),
    ...path.chords.slice(span.lo, span.hi + 1).map((c) => c.mid),
    ...(last.tip === null ? [] : [last.tip]),
  ]);
  if (pts.length < 2) pushAll(pts, [path.chords[span.lo]!.a, path.chords[span.lo]!.b]);
  return [{ kind: 'run', polyline: simplify(pts, K.runSimplifyMM), part: ctx.index }];
}

/** Mean stroke direction over chords `lo`..`hi` (doubled-angle average, so ± directions agree). */
function axisOf(shape: PathShape, lo: number, hi: number): Pt {
  let c = 0;
  let s = 0;
  for (let k = lo; k <= hi; k++) {
    const d = shape.dirs[k]!;
    c += d.x * d.x - d.y * d.y;
    s += 2 * d.x * d.y;
  }
  const a = Math.atan2(s, c) / 2;
  return { x: Math.cos(a), y: Math.sin(a) };
}

/**
 * The fill angle whose rows run across `axis` (K§3.4 step 9: perpendicular to the limb axis). Fill
 * rows run along (cos a, −sin a) (fill/row.ts), so a = atan2(−ux, −uy), in [0, 180).
 */
export function fillAngleAcross(axis: Pt): number {
  const deg = (Math.atan2(-axis.x, -axis.y) * 180) / Math.PI;
  const n = ((deg % 180) + 180) % 180;
  return Math.round(n * 1e9) / 1e9;
}

/** Fill pieces for a ring of rails, made valid and clipped to the part. */
function areaFill(ctx: PartCtx, rails: [Pt[], Pt[]], axis: Pt): Piece[] {
  const ring = [...rails[0], ...[...rails[1]].reverse()];
  return clippedFills(ctx, (g) => g.polygon(ring), fillAngleAcross(axis));
}

/** Fill pieces for the part polygon ∩ `make(geom)` (which this disposes). */
export function clippedFills(
  ctx: PartCtx,
  make: (g: Geom) => GeomHandle,
  angleDeg: number,
): Piece[] {
  const g = ctx.geom;
  const owned: GeomHandle[] = [];
  try {
    const raw = make(g);
    owned.push(raw);
    const valid = g.makeValid(raw);
    owned.push(valid);
    const clip = g.intersection(valid, ctx.polygon());
    owned.push(clip);
    const t = g.typeOf(clip);
    if (
      g.isEmpty(clip) ||
      (t !== 'Polygon' && t !== 'MultiPolygon' && t !== 'GeometryCollection')
    ) {
      return [];
    }
    const polys = t === 'GeometryCollection' ? collectionPolygons(g, clip) : g.polygonRings(clip);
    return polys
      .filter((q) => Math.abs(ringArea(q.shell)) > 1e-6)
      .map((q) => ({ kind: 'fill', rings: [q.shell, ...q.holes], angleDeg, part: ctx.index }));
  } finally {
    g.dispose(...owned);
  }
}

function collectionPolygons(g: Geom, h: GeomHandle): { shell: Pt[]; holes: Pt[][] }[] {
  const out: { shell: Pt[]; holes: Pt[][] }[] = [];
  for (let i = 0; i < g.numParts(h); i++) {
    const part = g.part(h, i);
    try {
      const t = g.typeOf(part);
      if (t === 'Polygon' || t === 'MultiPolygon') out.push(...g.polygonRings(part));
    } finally {
      g.dispose(part);
    }
  }
  return out;
}

export function ringArea(r: readonly Pt[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!;
    const b = r[(i + 1) % r.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}
