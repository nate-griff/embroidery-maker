// Ported from Ink/Stitch v3.3.0 lib/stitch_plan/lock_stitch.py (GPL-3)
//
// Lock (tie-in / tie-off) stitches. `lockStitches(stitches, 'start' | 'end', lock)` returns the
// lock stitches to put before the first stitch ('start') or after the last stitch ('end').
// Units are float millimetres. Upstream works in px; every px constant below is converted
// (1 px = 25.4 / 96 mm) and the SVG lock shapes, which upstream scales px-per-mm, are used as mm
// directly. The 'custom' lock is not ported (no UI for it).
//
// Deviations from upstream:
// - Inputs with fewer than two stitches: upstream raises (SVG/absolute locks index stitches[1]);
//   here the direction falls back to (1, 0), as the relative lock already does upstream.
// - The absolute lock's negative-position branch (extrapolation backwards, only reachable from
//   custom paths) is not ported: the only built-in absolute lock never produces a negative.
// - Zero-length stitch pairs behave as upstream's angle=atan2(0,0)=0 (direction +x).

import { InvalidPlanError } from '../errors';
import { type Pt } from '../geometry/point';
import { parsePath } from '../geometry/svgPath';
import type { LockSpec, LockType, Stitch } from './types';

/** 1 px (CSS, 96 dpi) in mm. Upstream's PIXELS_PER_MM is its inverse. */
const MM_PER_PX = 25.4 / 96;

/** Half-stitch fallback length when no usable neighbour is found: upstream's 0.5 px, in mm. */
const FALLBACK_LENGTH_MM = 0.5 * MM_PER_PX;
/** Upstream: neighbours within 0.5 mm are skipped; the length is clamped to [0.5, 1.5] mm. */
const MIN_RELATIVE_MM = 0.5;
const MAX_RELATIVE_MM = 1.5;
/** Upstream gives up after trying 15 neighbours. */
const MAX_TRIES = 15;

const HALF_STITCH_PATH = [0, 0.5, 1, 0.5, 0];
const BACK_FORTH_PATH = [1, 1, -1, -1];

/** SVG lock shapes, in mm, verbatim from upstream. The last two nodes are anchor and direction tip. */
const SVG_PATHS: Record<Exclude<LockType, 'half_stitch' | 'back_forth'>, string> = {
  arrow: 'M 0.5,0.3 0.3,1.31 -0.11,0.68 H 0.9 L 0.5,1.31 0.4,0.31 V 0.31 1.3',
  bowtie: 'M 0,0 -0.39,0.97 0.3,0.03 0.14,1.02 0,0 V 0.15',
  cross: 'M 0,0 -0.7,-0.7 0.7,0.7 0,0 -0.7,0.7 0.7,-0.7 0,0 -0,-0.7',
  star: 'M 0.67,-0.2 C 0.27,-0.06 -0.22,0.11 -0.67,0.27 L 0.57,0.33 -0.5,-0.27 0,0.67 V 0 -0.5',
  simple: 'M -0.03,0 0.09,0.81 0,1.49 V 0 0.48',
  triangle: 'M -0.26,0.33 H 0.55 L 0,0.84 V 0 L 0.34,0.82',
  zigzag: 'M -0.25,0.2 0.17,0.77 -0.22,1.45 0.21,2.05 -0.03,3 0,0',
};

const nodeCache = new Map<string, Pt[]>();

/** Node end points of a path (start plus each segment's end point; curves are not flattened). */
function nodes(type: keyof typeof SVG_PATHS): Pt[] {
  let n = nodeCache.get(type);
  if (!n) {
    n = [];
    for (const sp of parsePath(SVG_PATHS[type])) {
      n.push(sp.start);
      for (const seg of sp.segments) n.push(seg.to);
    }
    nodeCache.set(type, n);
  }
  return n;
}

const lock = (p: Pt): Stitch => ({ x: p.x, y: p.y, lock: true });

function relativeLock(stitches: Pt[], pos: 'start' | 'end'): Stitch[] {
  let path = HALF_STITCH_PATH;
  // Omit the first path point from end locks to avoid a duplicated stitch in the result.
  if (pos === 'end') path = path.slice(1);

  let dir: Pt = { x: 1, y: 0 };
  let length = FALLBACK_LENGTH_MM;
  const s0 = stitches[0]!;
  for (let i = 1; i <= MAX_TRIES && i < stitches.length; i++) {
    const to = stitches[i]!;
    const dx = to.x - s0.x;
    const dy = to.y - s0.y;
    const l = Math.hypot(dx, dy);
    if (l <= MIN_RELATIVE_MM) continue;
    dir = { x: dx / l, y: dy / l };
    length = Math.min(Math.max(l, MIN_RELATIVE_MM), MAX_RELATIVE_MM);
    break;
  }
  return path.map((d) => lock({ x: s0.x + d * length * dir.x, y: s0.y + d * length * dir.y }));
}

/** Point at distance `d` along a polyline, clamped to its ends (shapely `interpolate`). */
function interpolate(line: Pt[], d: number): Pt {
  let rest = d;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l > 0 && rest <= l) {
      const t = rest / l;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    rest -= l;
  }
  return line[line.length - 1]!;
}

function absoluteLock(stitches: Pt[], pos: 'start' | 'end', scaleMM: number): Stitch[] {
  // Cumulative positions along the path: for 'start' walk the pattern backwards negating, so the
  // result ends at the first stitch's side; for 'end' walk forwards.
  const positions: number[] = [];
  let acc = 0;
  if (pos === 'start') {
    for (const t of [...BACK_FORTH_PATH].reverse()) {
      acc -= t * scaleMM;
      positions.unshift(acc);
    }
  } else {
    for (const t of BACK_FORTH_PATH) {
      acc += t * scaleMM;
      positions.push(acc);
    }
  }
  const maxLen = Math.max(...positions);

  // Collect just enough of the path. Upstream compares each stitch's distance from the previous
  // stitch (not from the start) against the longest lock position; replicated as-is.
  const upcoming: Pt[] = [stitches[0]!];
  for (const s of stitches.slice(1)) {
    const prev = upcoming[upcoming.length - 1]!;
    upcoming.push(s);
    if (Math.hypot(s.x - prev.x, s.y - prev.y) >= maxLen) break;
  }
  return positions.map((d) => lock(interpolate(upcoming, d)));
}

function svgLock(
  stitches: Pt[],
  pos: 'start' | 'end',
  type: keyof typeof SVG_PATHS,
  scalePercent: number,
): Stitch[] {
  const k = scalePercent / 100;
  const pts = nodes(type).map((p) => ({ x: p.x * k, y: p.y * k }));
  const anchor = pts[pts.length - 2]!;
  const tip = pts[pts.length - 1]!;
  const lockAngle = Math.atan2(tip.y - anchor.y, tip.x - anchor.x);

  const s0 = stitches[0]!;
  const s1 = stitches[1];
  const stitchAngle = s1 ? Math.atan2(s1.y - s0.y, s1.x - s0.x) : 0;
  const c = Math.cos(stitchAngle - lockAngle);
  const s = Math.sin(stitchAngle - lockAngle);

  // Rotate about the anchor, then move the anchor onto the first stitch. Drop the anchor and
  // direction tip (the last two nodes).
  const out = pts.slice(0, -2).map((p) => {
    const dx = p.x - anchor.x;
    const dy = p.y - anchor.y;
    return lock({ x: s0.x + dx * c - dy * s, y: s0.y + dx * s + dy * c });
  });
  return pos === 'end' ? out.reverse() : out;
}

/**
 * Lock stitches for the start or end of a stitch run.
 *
 * For `'end'` the lock is built from the reversed run, so `stitches[0]` of the reversed list
 * (the last real stitch) plays the role of the first stitch, and the result is in stitching order.
 */
export function lockStitches(stitches: Pt[], pos: 'start' | 'end', lockSpec: LockSpec): Stitch[] {
  for (const s of stitches) {
    if (!Number.isFinite(s.x) || !Number.isFinite(s.y)) {
      throw new InvalidPlanError(`non-finite stitch coordinate (${s.x}, ${s.y})`);
    }
  }
  // Only the scale the lock type uses is checked: half_stitch uses neither, back_forth uses
  // scaleMM, the SVG-path locks use scalePercent.
  if (lockSpec.type !== 'half_stitch') {
    const [name, v] =
      lockSpec.type === 'back_forth'
        ? (['scaleMM', lockSpec.scaleMM] as const)
        : (['scalePercent', lockSpec.scalePercent] as const);
    if (!Number.isFinite(v) || v <= 0) throw new InvalidPlanError(`invalid lock ${name} ${v}`);
  }
  if (stitches.length === 0) return [];

  const run = pos === 'end' ? [...stitches].reverse() : stitches;
  switch (lockSpec.type) {
    case 'half_stitch':
      return relativeLock(run, pos);
    case 'back_forth':
      return absoluteLock(run, pos, lockSpec.scaleMM);
    default:
      return svgLock(run, pos, lockSpec.type, lockSpec.scalePercent);
  }
}
