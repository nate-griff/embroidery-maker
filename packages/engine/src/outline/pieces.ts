// Satin, fill and run pieces from a chordal-axis skeleton (algorithm 7, part 2: K§3.4 steps 7-9,
// K§3.6 and K§3.7). Junctions are resolved (pairs run through, the rest end in them or become fill
// blobs), each stroke is split by width into satin, fill and run, and each satin gets two open
// rails and its rungs. Original code (no upstream source). It works on any skeleton and knows
// nothing of fonts.

import { InvalidPlanError } from '../errors';
import type { Geom, GeomHandle } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import { PIECE_CONSTANTS as K, resolveOutlineParams, type OutlineParams } from './params';
import {
  distance,
  flipChord,
  OutlineRings,
  outwardTangent,
  polygonDistance,
  polylineDistance,
  ptKey,
  simplify,
  turnDeg,
} from './pieceGeometry';
import {
  clippedFills,
  fillAngleAcross,
  fillOf,
  ringArea,
  runOf,
  satinOf,
  shapeOf,
  type OutlineMode,
  type PartCtx,
  type Path,
  type PathShape,
  type Piece,
  type Span,
  type SpanEnd,
} from './pieceRails';
import type { Chord, Limb, Skeleton, SkeletonPart } from './skeleton';

export type { OutlineMode, Piece } from './pieceRails';

/**
 * The pieces of every part of `sk`. `satMaxMM` is the fabric's widest satin; `mode` is the user's
 * Satin / Fill / Auto switch (K§3.7). Throws `InvalidPlanError` for a bad satMax, mode or param.
 */
export function planPieces(
  sk: Skeleton,
  opts: { satMaxMM: number; mode: OutlineMode; params?: Partial<OutlineParams> },
  geom: Geom,
): Piece[] {
  const { satMaxMM, mode } = opts;
  if (typeof satMaxMM !== 'number' || !Number.isFinite(satMaxMM) || satMaxMM <= 0) {
    throw new InvalidPlanError(`outline: bad satMax (${String(satMaxMM)})`);
  }
  if (mode !== 'auto' && mode !== 'satin' && mode !== 'fill') {
    throw new InvalidPlanError(`outline: bad mode (${String(mode)})`);
  }
  const p = resolveOutlineParams(opts.params);
  const out: Piece[] = [];
  sk.parts.forEach((part, i) => {
    const ctx = partCtx(part, i, satMaxMM, p, geom);
    try {
      out.push(...dropFillSlivers(planPart(ctx, mode)));
    } finally {
      ctx.dispose();
    }
  });
  return out;
}

/**
 * #161: a part's pieces without its fill slivers (mean width under K.sliverFillWidthMM), unless
 * every piece is one, so a part always keeps its stitches.
 * @internal Exported for the tests.
 */
export function dropFillSlivers(pieces: Piece[]): Piece[] {
  const kept = pieces.filter(
    (q) => q.kind !== 'fill' || meanWidthMM(q.rings[0]!) >= K.sliverFillWidthMM,
  );
  return kept.length > 0 ? kept : pieces;
}

/** A ring's mean width: its area over half its perimeter (a thin strip's width, about). */
function meanWidthMM(r: readonly Pt[]): number {
  let half = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!;
    const b = r[(i + 1) % r.length]!;
    half += Math.hypot(b.x - a.x, b.y - a.y) / 2;
  }
  return half > 0 ? Math.abs(ringArea(r)) / half : 0;
}

function partCtx(
  part: SkeletonPart,
  index: number,
  satMax: number,
  p: OutlineParams,
  geom: Geom,
): PartCtx & { dispose(): void } {
  let poly: GeomHandle | undefined;
  const nodeVerts = part.nodes.map((n) => {
    const s = new Set<string>();
    for (const t of n.tris) for (const v of part.triangles[t]!) s.add(ptKey(v));
    return s;
  });
  return {
    part,
    index,
    p,
    satMax,
    geom,
    outline: new OutlineRings(part.polygon),
    d: part.densifyMM,
    nodeVerts,
    polygon: () => (poly ??= geom.polygon(part.polygon.shell, part.polygon.holes)),
    dispose: () => {
      if (poly !== undefined) geom.dispose(poly);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// One part: modes, the per-glyph rule, junctions, strokes and spurs.

interface Classes {
  /** Wide stretches may become fill (Auto, per segment); otherwise they stay satin. */
  fill: boolean;
  /** Junctions bigger than junctionFillAreaFactor × w² become fill (Auto only). */
  junctionArea: boolean;
}

function planPart(ctx: PartCtx, mode: OutlineMode): Piece[] {
  if (mode === 'fill') return wholeFill(ctx);
  const real = ctx.part.limbs.filter((l) => !l.spur);
  if (real.length === 0) return blob(ctx);
  let classes: Classes = { fill: false, junctionArea: false };
  if (mode === 'auto') {
    // K§3.7 step 1, per glyph: all fill when p10 > satMax. Its other half (all satin when p90 ≤
    // satMax) is not taken: a satin chord wider than satMax would stitch past satMax + 2 × pull,
    // so every stretch wider than satMax becomes fill (plan ruling R11; Task 9 ruling I1).
    // Interpretation (#57): so Auto applies the junction-area fill rule even to a part whose
    // every stretch is narrow enough for satin; only mode satin turns it off.
    const p10 = widthP10(real);
    if (p10 > ctx.satMax) return wholeFill(ctx);
    classes = { fill: true, junctionArea: true };
  }
  const nodes = resolveNodes(ctx, classes.junctionArea);
  const pieces: Piece[] = [];
  for (const n of nodes) if (n.fill) pieces.push(...nodeFill(ctx, n));
  for (const path of buildPaths(ctx, nodes)) pieces.push(...strokePieces(ctx, path, classes.fill));
  pieces.push(...strandedSpurs(ctx, pieces));
  return pieces;
}

/** Mode fill, or Auto's all-fill rule: one fill of the whole part. */
function wholeFill(ctx: PartCtx): Piece[] {
  const { shell, holes } = ctx.part.polygon;
  return [
    { kind: 'fill', rings: [shell, ...holes], angleDeg: partFillAngle(ctx), part: ctx.index },
  ];
}

/**
 * A part with no real limb (a full stop, a round dot): a fill, or a run round its outline when it
 * is smaller than a satinFloorMM-wide stroke along its centreline (params.ts, controller ruling).
 */
function blob(ctx: PartCtx): Piece[] {
  const rings = [ctx.part.polygon.shell, ...ctx.part.polygon.holes];
  const area =
    Math.abs(ringArea(rings[0]!)) - rings.slice(1).reduce((s, r) => s + Math.abs(ringArea(r)), 0);
  let perimeter = 0;
  for (const r of rings) for (let i = 1; i < r.length; i++) perimeter += distance(r[i - 1]!, r[i]!);
  if ((2 * area) / perimeter >= ctx.p.satinFloorMM) return wholeFill(ctx);
  return [{ kind: 'run', polyline: simplify(rings[0]!, K.runSimplifyMM), part: ctx.index }];
}

/** Length-weighted p10 of the real limbs' smoothed chord widths. */
function widthP10(real: Limb[]): number {
  const items: { w: number; weight: number }[] = [];
  for (const l of real) {
    const w = smoothWidths(l.chords, l.ends === null);
    l.chords.forEach((c, k) => {
      const prev = l.chords[k - 1]?.mid ?? c.mid;
      const next = l.chords[k + 1]?.mid ?? c.mid;
      items.push({ w: w[k]!, weight: (distance(prev, c.mid) + distance(c.mid, next)) / 2 || 1e-9 });
    });
  }
  items.sort((a, b) => a.w - b.w);
  const total = items.reduce((s, x) => s + x.weight, 0);
  let acc = 0;
  for (const x of items) {
    acc += x.weight;
    if (acc >= 0.1 * total) return x.w;
  }
  return items[items.length - 1]!.w;
}

/** Running median of widthMedianChords chord widths (K§3.4 step 8); circular for a loop. */
function smoothWidths(chords: Chord[], closed: boolean): number[] {
  const n = chords.length;
  const h = Math.floor(K.widthMedianChords / 2);
  return chords.map((_, k) => {
    const win: number[] = [];
    for (let j = k - h; j <= k + h; j++) {
      const c = closed ? chords[((j % n) + n) % n] : chords[j];
      if (c !== undefined) win.push(c.widthMM);
    }
    win.sort((a, b) => a - b);
    return win[(win.length - 1) >> 1]!;
  });
}

/** The fill angle for a whole part: across its real limbs' mean axis, or its principal axis. */
function partFillAngle(ctx: PartCtx): number {
  let c = 0;
  let s = 0;
  for (const l of ctx.part.limbs) {
    if (l.spur) continue;
    for (let k = 1; k < l.chords.length; k++) {
      const a = l.chords[k - 1]!.mid;
      const b = l.chords[k]!.mid;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      c += dx * dx - dy * dy;
      s += 2 * dx * dy;
    }
  }
  if (c === 0 && s === 0) {
    // No limb: the principal axis of the triangles (area-weighted centroid second moments).
    let sx = 0;
    let sy = 0;
    let w = 0;
    const cs = ctx.part.triangles.map(([a, b, q]) => {
      const area = Math.abs((b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x)) / 2;
      const m = { x: (a.x + b.x + q.x) / 3, y: (a.y + b.y + q.y) / 3, area };
      sx += m.x * area;
      sy += m.y * area;
      w += area;
      return m;
    });
    const mx = sx / (w || 1);
    const my = sy / (w || 1);
    for (const m of cs) {
      const dx = m.x - mx;
      const dy = m.y - my;
      c += m.area * (dx * dx - dy * dy);
      s += m.area * 2 * dx * dy;
    }
  }
  const a = Math.atan2(s, c) / 2;
  return fillAngleAcross({ x: Math.cos(a), y: Math.sin(a) });
}

// ---------------------------------------------------------------------------------------------
// Junctions (K§3.4 step 7).

/** A real limb's end at a junction node. */
interface Attachment {
  limb: number;
  end: 0 | 1;
  /** Direction along the limb into the node. */
  inward: Pt;
  width: number;
}

interface NodePlan {
  id: number;
  fill: boolean;
  /** The pair that runs through the node as one satin, if any. */
  through: [Attachment, Attachment] | null;
  attachments: Attachment[];
}

/** The limb's chords oriented so that `end` comes last. */
function towards(l: Limb, end: 0 | 1): Chord[] {
  return end === 1 ? l.chords : [...l.chords].reverse().map(flipChord);
}

function attachment(l: Limb, end: 0 | 1): Attachment {
  const chords = towards(l, end);
  const inwardMids = chords.map((c) => c.mid).reverse();
  const reach = Math.min(l.lengthMM, Math.max(K.endTangentRatio * l.medianWidthMM, 1));
  return { limb: l.id, end, inward: outwardTangent(inwardMids, reach), width: l.medianWidthMM };
}

/**
 * Pairs at each node: two limbs pair when they continue each other (turn < pairTurnDeg, width
 * ratio < pairWidthRatio). A limb with two such partners is a fork (Y), so neither pairing counts;
 * that is what makes PAIR_TURN "reject Y forks" (K§3.5) when the arms meet the stem at under 45°.
 * Of the rest, the best (least turn) runs through; every other limb ends at the node. A node with
 * no pair, or (Auto) larger than junctionFillAreaFactor × w², is a fill blob.
 */
function resolveNodes(ctx: PartCtx, areaRule: boolean): NodePlan[] {
  const limbs = ctx.part.limbs;
  return ctx.part.nodes.map((node) => {
    const atts: Attachment[] = [];
    for (const id of node.limbs) {
      const l = limbs[id]!;
      if (l.spur || l.ends === null) continue;
      for (const e of [0, 1] as const) {
        const end = l.ends[e];
        if (end.kind === 'junction' && end.node === node.id) atts.push(attachment(l, e));
      }
    }
    const ok = (x: Attachment, y: Attachment): boolean =>
      turnDeg(x.inward, { x: -y.inward.x, y: -y.inward.y }) < ctx.p.pairTurnDeg &&
      Math.max(x.width, y.width) / Math.max(1e-9, Math.min(x.width, y.width)) <
        ctx.p.pairWidthRatio;
    const partners = atts.map((x, i) => atts.filter((y, j) => j !== i && ok(x, y)).length);
    let best: { i: number; j: number; turn: number } | null = null;
    for (let i = 0; i < atts.length; i++) {
      for (let j = i + 1; j < atts.length; j++) {
        if (partners[i] !== 1 || partners[j] !== 1 || !ok(atts[i]!, atts[j]!)) continue;
        const turn = turnDeg(atts[i]!.inward, { x: -atts[j]!.inward.x, y: -atts[j]!.inward.y });
        if (best === null || turn < best.turn) best = { i, j, turn };
      }
    }
    const through: [Attachment, Attachment] | null =
      best === null ? null : [atts[best.i]!, atts[best.j]!];
    const w = through === null ? 0 : (through[0].width + through[1].width) / 2;
    const tooBig = areaRule && node.areaMM2 > ctx.p.junctionFillAreaFactor * w * w;
    const fill = atts.length > 0 && (through === null || tooBig);
    return { id: node.id, fill, through: fill ? null : through, attachments: atts };
  });
}

/** A junction blob: its triangles buffered by junctionBufferMM, clipped to the outline. */
function nodeFill(ctx: PartCtx, n: NodePlan): Piece[] {
  const tris = ctx.part.nodes[n.id]!.tris.map((t) => ctx.part.triangles[t]!);
  let c = 0;
  let s = 0;
  for (const a of n.attachments) {
    c += a.width * (a.inward.x * a.inward.x - a.inward.y * a.inward.y);
    s += a.width * 2 * a.inward.x * a.inward.y;
  }
  const ang = Math.atan2(s, c) / 2;
  const make = (g: Geom): GeomHandle => {
    const mp = g.multiPolygon(tris.map((t) => ({ shell: [...t], holes: [] })));
    try {
      const u = g.unaryUnion(mp);
      try {
        return g.buffer(u, K.junctionBufferMM);
      } finally {
        g.dispose(u);
      }
    } finally {
      g.dispose(mp);
    }
  };
  return clippedFills(ctx, make, fillAngleAcross({ x: Math.cos(ang), y: Math.sin(ang) }));
}

// ---------------------------------------------------------------------------------------------
// Strokes: real limbs joined through their node pairs into paths.

interface Stroke {
  path: Path;
  /** A closed loop (Task 4's loop limbs, or limbs paired round into a ring). */
  closed: boolean;
}

function buildPaths(ctx: PartCtx, nodes: NodePlan[]): Stroke[] {
  const limbs = ctx.part.limbs;
  const partner = new Map<string, { limb: number; end: 0 | 1; node: number }>();
  for (const n of nodes) {
    if (n.through === null) continue;
    const [x, y] = n.through;
    partner.set(`${x.limb}:${x.end}`, { limb: y.limb, end: y.end, node: n.id });
    partner.set(`${y.limb}:${y.end}`, { limb: x.limb, end: x.end, node: n.id });
  }
  const used = new Uint8Array(limbs.length);
  const out: Stroke[] = [];
  for (const l of limbs) {
    if (l.spur || used[l.id]) continue;
    if (l.ends === null) {
      used[l.id] = 1;
      out.push({
        path: {
          chords: l.chords,
          gaps: l.chords.map(() => undefined),
          start: { kind: 'plain' },
          end: { kind: 'plain' },
        },
        closed: true,
      });
      continue;
    }
    // Walk back to the chain's free start (or round a ring back to l).
    let cur = l.id;
    let free: 0 | 1 = 0; // the end of `cur` the chain starts from
    for (;;) {
      const q = partner.get(`${cur}:${free}`);
      if (q === undefined || q.limb === l.id) break;
      cur = q.limb;
      free = q.end === 0 ? 1 : 0;
    }
    out.push(chainFrom(ctx, cur, free, partner, used));
  }
  return out;
}

/** The chain starting at end `free` of limb `first`, following pairs to its other end. */
function chainFrom(
  ctx: PartCtx,
  first: number,
  free: 0 | 1,
  partner: Map<string, { limb: number; end: 0 | 1; node: number }>,
  used: Uint8Array,
): Stroke {
  const limbs = ctx.part.limbs;
  const chords: Chord[] = [];
  const gaps: (number | undefined)[] = [];
  const endKind = (l: Limb, e: 0 | 1): SpanEnd => {
    const x = l.ends![e];
    return x.kind === 'terminal' ? { kind: 'terminal' } : { kind: 'node', node: x.node };
  };
  const start = endKind(limbs[first]!, free);
  let cur = first;
  let from = free;
  let gap: number | undefined; // the node crossed to reach `cur`
  for (;;) {
    used[cur] = 1;
    const l = limbs[cur]!;
    const to: 0 | 1 = from === 0 ? 1 : 0;
    towards(l, to).forEach((c, k) => {
      if (chords.length > 0) gaps.push(k === 0 ? gap : undefined);
      chords.push(c);
    });
    const q = partner.get(`${cur}:${to}`);
    if (q === undefined) {
      return { path: { chords, gaps, start, end: endKind(l, to) }, closed: false };
    }
    if (used[q.limb]) {
      // Round a ring: the wrap gap crosses this node.
      gaps.push(q.node);
      return {
        path: { chords, gaps, start: { kind: 'plain' }, end: { kind: 'plain' } },
        closed: true,
      };
    }
    gap = q.node;
    cur = q.limb;
    from = q.end;
  }
}

// ---------------------------------------------------------------------------------------------
// Width split (K§3.4 step 8) and emission.

type Cls = 'run' | 'satin' | 'fill';

interface Segment {
  lo: number;
  hi: number;
  cls: Cls;
}

/**
 * Schmitt-trigger classes per chord, each switch moved back to the nominal threshold crossing. The
 * band round satMax lies below it (satin to fill above satMax, back below satMax × (1 − hysteresis)):
 * a satin chord is never wider than satMax (Task 9 ruling I1).
 */
function classify(w: number[], floor: number, satMax: number, allowFill: boolean): Cls[] {
  const hy = K.hysteresis;
  const nominal = (x: number): Cls =>
    x < floor ? 'run' : allowFill && x > satMax ? 'fill' : 'satin';
  const out: Cls[] = [];
  let state = nominal(w[0]!);
  let boundary = 0;
  for (let k = 0; k < w.length; k++) {
    const x = w[k]!;
    let next = state;
    if (state === 'run' && x > floor * (1 + hy)) {
      next = allowFill && x > satMax ? 'fill' : 'satin';
    } else if (state === 'satin') {
      if (x < floor * (1 - hy)) next = 'run';
      else if (allowFill && x > satMax) next = 'fill';
    } else if (state === 'fill' && x < satMax * (1 - hy)) {
      next = x < floor * (1 - hy) ? 'run' : 'satin';
    }
    if (next !== state) {
      let j = k;
      while (j - 1 > boundary && nominal(w[j - 1]!) === next) j--;
      for (let m = j; m < k; m++) out[m] = next;
      boundary = j;
      state = next;
    }
    out[k] = state;
  }
  return out;
}

function segmentsOf(cls: Cls[]): Segment[] {
  const segs: Segment[] = [];
  cls.forEach((c, k) => {
    const last = segs[segs.length - 1];
    if (last !== undefined && last.cls === c) last.hi = k;
    else segs.push({ lo: k, hi: k, cls: c });
  });
  return segs;
}

/**
 * Satin and run segments shorter than max(1.5 w, 1.5 mm) merge into their longer neighbour (K§3.4
 * step 8). Fill segments stay, however short (ruling: merging one into satin would make a satin
 * wider than satMax).
 */
function mergeShort(segs: Segment[], s: number[], w: number[]): Segment[] {
  const length = (g: Segment): number => s[g.hi]! - s[g.lo]!;
  const minOf = (g: Segment): number => {
    const ws = w.slice(g.lo, g.hi + 1).sort((a, b) => a - b);
    return Math.max(K.minSegmentRatio * ws[(ws.length - 1) >> 1]!, K.minSegmentMM);
  };
  let out = segs.map((g) => ({ ...g }));
  while (out.length > 1) {
    let worst = -1;
    for (let i = 0; i < out.length; i++) {
      // A fill never merges away: a satin wider than satMax is what the split exists to avoid.
      if (out[i]!.cls === 'fill' || length(out[i]!) >= minOf(out[i]!)) continue;
      if (worst < 0 || length(out[i]!) < length(out[worst]!)) worst = i;
    }
    if (worst < 0) break;
    const left = out[worst - 1];
    const right = out[worst + 1];
    const into =
      left === undefined
        ? right!
        : right === undefined
          ? left
          : length(left) >= length(right)
            ? left
            : right;
    out[worst]!.cls = into.cls;
    out = segmentsOf(out.flatMap((g) => Array.from({ length: g.hi - g.lo + 1 }, () => g.cls)));
  }
  return out;
}

/** The pieces of one stroke. */
function strokePieces(ctx: PartCtx, stroke: Stroke, allowFill: boolean): Piece[] {
  const { path, closed } = stroke;
  const w = smoothWidths(path.chords, closed);
  if (closed) {
    // Twice round, keeping the second lap: the trigger's state at chord 0 then comes from the loop
    // itself, not from where chord 0 happens to fall.
    const twice = classify([...w, ...w], ctx.p.satinFloorMM, ctx.satMax, allowFill);
    return loopPieces(ctx, path, w, twice.slice(w.length));
  }
  const cls = classify(w, ctx.p.satinFloorMM, ctx.satMax, allowFill);
  const shape = shapeOf(path);
  return emit(ctx, path, shape, mergeShort(segmentsOf(cls), shape.s, w), false);
}

/**
 * A closed stroke. Its short segments merge round the loop first, so the result does not depend on
 * where chord 0 falls. All one class then: cut at its thinnest chord, rails overlapping
 * loopOverlapMM past the cut (K§3.4 step 9). Mixed: opened at a class change, so its pieces meet as
 * in an open stroke.
 */
function loopPieces(ctx: PartCtx, path: Path, w: number[], cls: Cls[]): Piece[] {
  const n = path.chords.length;
  const lab = mergeShortLoop(path, w, cls);
  const changeAt = (want?: Cls): number =>
    lab.findIndex((c, k) => c !== lab[(k - 1 + n) % n] && (want === undefined || c === want));
  if (changeAt() < 0) return uniformLoop(ctx, path, lab[0]!);
  // Opened where a satin starts when there is one: fill and run spans reach out to both their
  // neighbours' boundary chords, and the opening chord is the last segment's end too.
  const change = changeAt('satin') >= 0 ? changeAt('satin') : changeAt();
  const extra = overlapChords(path, change, K.bendOverlapMM);
  const open = unroll(path, change, n + 1 + extra);
  const cs = open.chords.map((_, k) => lab[(change + k) % n]!).slice(0, n + 1);
  cs[n] = cs[n - 1]!;
  return emit(ctx, open, shapeOf(open), segmentsOf(cs), true);
}

/** A loop of one class, cut at its thinnest chord (K§3.4 step 9). */
function uniformLoop(ctx: PartCtx, path: Path, c: Cls): Piece[] {
  const n = path.chords.length;
  let cut = 0;
  path.chords.forEach((ch, k) => {
    if (ch.widthMM < path.chords[cut]!.widthMM) cut = k;
  });
  const open = unroll(path, cut, n + 1 + overlapChords(path, cut, K.loopOverlapMM));
  const shape = shapeOf(open);
  // No rung where the rails' tail overlaps their start: it would cross a rail twice there.
  const clear = 2 * K.loopOverlapMM + 2 * ctx.d;
  const cutChord = open.chords[n]!;
  let rungLo = 1;
  while (rungLo < n - 1 && shape.s[rungLo]! < clear) rungLo++;
  let rungHi = n - 1;
  while (
    rungHi > rungLo &&
    (shape.s[n]! - shape.s[rungHi]! < 2 * ctx.d || touches(open.chords[rungHi]!, cutChord))
  )
    rungHi--;
  const end: SpanEnd = { kind: 'overlap', mm: K.loopOverlapMM, rung: false };
  const span: Span = { lo: 0, hi: n, rungLo, rungHi, start: { kind: 'open' }, end };
  if (c === 'run') return runOf(ctx, open, { ...span, end: { kind: 'open' } });
  if (c === 'fill') return fillOf(ctx, open, shape, { ...span, end: { kind: 'open' } });
  return splitBends(ctx, open, shape, span).flatMap((sp) => satinOf(ctx, open, shape, sp));
}

/**
 * mergeShort round a loop: the classes per chord after short satin and run segments merge into
 * their longer neighbour, the first and last segments being neighbours. Fill segments stay.
 */
function mergeShortLoop(path: Path, w: number[], cls: Cls[]): Cls[] {
  const n = path.chords.length;
  const lab = [...cls];
  const step = (k: number): number =>
    distance(path.chords[k % n]!.mid, path.chords[(k + 1) % n]!.mid);
  for (;;) {
    const at = lab.findIndex((c, k) => c !== lab[(k - 1 + n) % n]);
    if (at < 0) return lab;
    // Segments in loop order from a class change: start chord and chord count.
    const segs: { lo: number; count: number; cls: Cls; mm: number; minMM: number }[] = [];
    for (let k = 0; k < n; k++) {
      const c = lab[(at + k) % n]!;
      const last = segs[segs.length - 1];
      if (last !== undefined && last.cls === c) {
        last.mm += step(at + k - 1);
        last.count++;
      } else segs.push({ lo: at + k, count: 1, cls: c, mm: 0, minMM: 0 });
    }
    for (const g of segs) {
      const ws = Array.from({ length: g.count }, (_, k) => w[(g.lo + k) % n]!).sort(
        (a, b) => a - b,
      );
      g.minMM = Math.max(K.minSegmentRatio * ws[(ws.length - 1) >> 1]!, K.minSegmentMM);
    }
    let worst = -1;
    segs.forEach((g, i) => {
      if (g.cls === 'fill' || g.mm >= g.minMM) return;
      if (worst < 0 || g.mm < segs[worst]!.mm) worst = i;
    });
    if (worst < 0) return lab;
    const m = segs.length;
    const left = segs[(worst - 1 + m) % m]!;
    const right = segs[(worst + 1) % m]!;
    const into = left.mm >= right.mm ? left : right;
    const g = segs[worst]!;
    for (let k = 0; k < g.count; k++) lab[(g.lo + k) % n] = into.cls;
  }
}

const touches = (x: Chord, y: Chord): boolean =>
  [x.a, x.b].some((p) => [y.a, y.b].some((q) => p.x === q.x && p.y === q.y));

/** How many chords past `from` (round the loop) cover `mm` of midpoint arc, plus one. */
function overlapChords(path: Path, from: number, mm: number): number {
  const n = path.chords.length;
  let acc = 0;
  let k = 0;
  while (k < n - 1 && acc < 2 * mm) {
    acc += distance(path.chords[(from + k) % n]!.mid, path.chords[(from + k + 1) % n]!.mid);
    k++;
  }
  return k + 1;
}

/** A closed path opened at chord `at`, `count` chords long (repeating round the loop). */
function unroll(path: Path, at: number, count: number): Path {
  const n = path.chords.length;
  const chords: Chord[] = [];
  const gaps: (number | undefined)[] = [];
  for (let k = 0; k < count; k++) {
    chords.push(path.chords[(at + k) % n]!);
    if (k < count - 1) gaps.push(path.gaps[(at + k) % n]);
  }
  return { chords, gaps, start: { kind: 'plain' }, end: { kind: 'plain' } };
}

/**
 * Emits each segment. A fill shares its neighbours' boundary chords; a satin next to a fill reaches
 * junctionOverlapMM into it; a run spans to its neighbours' boundary chords. `wrap`: the first and
 * last segments of an opened loop are neighbours.
 */
function emit(ctx: PartCtx, path: Path, shape: PathShape, segs: Segment[], wrap: boolean): Piece[] {
  const out: Piece[] = [];
  const last = segs.length - 1;
  segs.forEach((g, i) => {
    const prev = segs[i - 1] ?? (wrap && last > 0 ? segs[last] : undefined);
    const next = segs[i + 1] ?? (wrap && last > 0 ? segs[0] : undefined);
    const atStart = i === 0 && !wrap;
    const atEnd = i === last && !wrap;
    const side = (n: Segment | undefined, pathEnd: SpanEnd, isEnd: boolean): SpanEnd =>
      isEnd
        ? pathEnd
        : n?.cls === 'fill' && g.cls === 'satin'
          ? { kind: 'push' }
          : { kind: 'plain' };
    const start = side(prev, path.start, atStart);
    const end = side(next, path.end, atEnd);
    const lo = g.cls !== 'satin' && prev !== undefined && g.lo > 0 ? g.lo - 1 : g.lo;
    const hi =
      g.cls !== 'satin' && next !== undefined && g.hi < path.chords.length - 1 ? g.hi + 1 : g.hi;
    const span: Span = { lo, hi, rungLo: lo, rungHi: hi, start, end };
    if (g.cls === 'run') out.push(...runOf(ctx, path, span));
    else if (g.cls === 'fill') out.push(...fillOf(ctx, path, shape, span));
    else
      for (const sp of splitBends(ctx, path, shape, span))
        out.push(...satinOf(ctx, path, shape, sp));
  });
  return out;
}

/**
 * Bends tighter than tightBendDeg (the stroke turns more than 180° − that within
 * tightBendWindowRatio × its width) split the satin into two that overlap by bendOverlapMM
 * (K§3.6), so the inner rail does not get very short sections.
 */
function splitBends(ctx: PartCtx, path: Path, shape: PathShape, span: Span): Span[] {
  const limit = 180 - K.tightBendDeg;
  const cuts: number[] = [];
  for (let k = span.rungLo; k < span.rungHi;) {
    const reach = K.tightBendWindowRatio * path.chords[k]!.widthMM;
    let best = -1;
    let turn = 0;
    for (let j = k + 1; j <= span.rungHi && shape.s[j]! - shape.s[k]! <= reach; j++) {
      const t = turnDeg(shape.dirs[k]!, shape.dirs[j]!);
      if (t > turn) {
        turn = t;
        best = j;
      }
    }
    if (best < 0 || turn <= limit) {
      k++;
      continue;
    }
    const mid = (shape.s[k]! + shape.s[best]!) / 2;
    let m = k;
    for (let j = k; j <= best; j++)
      if (Math.abs(shape.s[j]! - mid) < Math.abs(shape.s[m]! - mid)) m = j;
    if (m > span.rungLo && m < span.rungHi) cuts.push(m);
    k = best + 1;
  }
  if (cuts.length === 0) return [span];
  const half: SpanEnd = { kind: 'overlap', mm: K.bendOverlapMM / 2 };
  const out: Span[] = [];
  let lo = span.lo;
  let rungLo = span.rungLo;
  let start = span.start;
  for (const m of cuts) {
    out.push({ lo, hi: m, rungLo, rungHi: m, start, end: half });
    lo = m;
    rungLo = m;
    start = half;
  }
  out.push({ lo, hi: span.hi, rungLo, rungHi: span.rungHi, start, end: span.end });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Spurs (K§3.4 step 6 / controller ruling): absorbed into a neighbouring piece, else a run when
// thin, else part of a fill of what the pieces leave uncovered round them. Never a satin alone.

function strandedSpurs(ctx: PartCtx, pieces: Piece[]): Piece[] {
  const extra: Piece[] = [];
  const wide: Pt[] = [];
  for (const l of ctx.part.limbs) {
    if (!l.spur) continue;
    const tol = Math.max(ctx.d, l.maxWidthMM / 2);
    const loose = l.chords.filter((c) => !pieces.some((q) => near(q, c.mid, ctx.d, tol)));
    if (loose.length === 0) continue;
    if (l.medianWidthMM < ctx.p.satinFloorMM) {
      const polyline = simplify(
        l.chords.map((c) => c.mid),
        K.runSimplifyMM,
      );
      if (polyline.length >= 2) extra.push({ kind: 'run', polyline, part: ctx.index });
    } else {
      wide.push(...loose.map((c) => c.mid));
    }
  }
  if (wide.length > 0) extra.push(...residueFill(ctx, pieces, wide));
  return extra;
}

/**
 * Fills for the parts of the outline that `pieces` leave uncovered and that hold one of `seeds`
 * (stranded wide spurs, with the junction triangles between them), each buffered by
 * junctionBufferMM so it tucks under its neighbours. Every handle is freed whatever throws (#57).
 */
function residueFill(ctx: PartCtx, pieces: Piece[], seeds: Pt[]): Piece[] {
  const g = ctx.geom;
  const owned: GeomHandle[] = [];
  let area: GeomHandle;
  let angle: number;
  try {
    let covered = g.emptyCollection();
    owned.push(covered);
    for (const q of pieces) {
      const step: GeomHandle[] = [];
      try {
        const h = coverOf(g, q, ctx.p.satinFloorMM / 2);
        step.push(h);
        const v = g.makeValid(h);
        step.push(v);
        covered = g.union(covered, v);
        owned.push(covered);
      } finally {
        g.dispose(...step);
      }
    }
    const rest = g.difference(ctx.polygon(), covered);
    owned.push(rest);
    const keep = polygonsOf(g, rest).filter((r) =>
      seeds.some((q) => polygonDistance(q, [r.shell, ...r.holes]) <= ctx.d),
    );
    if (keep.length === 0) return [];
    angle = principalFillAngle(keep.flatMap((r) => r.shell));
    const mp = g.multiPolygon(keep);
    owned.push(mp);
    area = g.buffer(mp, K.junctionBufferMM);
  } finally {
    g.dispose(...owned);
  }
  // clippedFills takes `area` over and frees it
  return clippedFills(ctx, () => area, angle);
}

/** The polygons of `h`: none when it is empty or holds none, a collection's taken part by part. */
function polygonsOf(g: Geom, h: GeomHandle): { shell: Pt[]; holes: Pt[][] }[] {
  if (g.isEmpty(h)) return [];
  const t = g.typeOf(h);
  if (t === 'Polygon' || t === 'MultiPolygon') return g.polygonRings(h);
  if (t !== 'GeometryCollection') return [];
  const out: { shell: Pt[]; holes: Pt[][] }[] = [];
  for (let i = 0; i < g.numParts(h); i++) {
    const part = g.part(h, i);
    try {
      out.push(...polygonsOf(g, part));
    } finally {
      g.dispose(part);
    }
  }
  return out;
}

/** A GEOS polygon of what a piece covers: a satin's rails ring, a fill, a run buffered by `half`. */
function coverOf(g: Geom, q: Piece, half: number): GeomHandle {
  if (q.kind === 'fill') return g.polygon(q.rings[0]!, q.rings.slice(1));
  if (q.kind === 'satin') return g.polygon([...q.rails[0], ...[...q.rails[1]].reverse()]);
  const l = g.lineString(q.polyline);
  try {
    return g.buffer(l, half);
  } finally {
    g.dispose(l);
  }
}

/** The fill angle across the principal axis of a point cloud (0 when it has none). */
function principalFillAngle(pts: Pt[]): number {
  const n = pts.length || 1;
  const mx = pts.reduce((a, q) => a + q.x, 0) / n;
  const my = pts.reduce((a, q) => a + q.y, 0) / n;
  let c = 0;
  let s = 0;
  for (const q of pts) {
    c += (q.x - mx) ** 2 - (q.y - my) ** 2;
    s += 2 * (q.x - mx) * (q.y - my);
  }
  const a = Math.atan2(s, c) / 2;
  return fillAngleAcross({ x: Math.cos(a), y: Math.sin(a) });
}

/** Whether `q` lies on piece `piece` (within `tol` of a satin or fill, `runTol` of a run). */
function near(piece: Piece, q: Pt, tol: number, runTol: number): boolean {
  if (piece.kind === 'run') return polylineDistance(q, piece.polyline) <= runTol;
  if (piece.kind === 'fill') return polygonDistance(q, piece.rings) <= tol;
  return polygonDistance(q, [[...piece.rails[0], ...[...piece.rails[1]].reverse()]]) <= tol;
}
