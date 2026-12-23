// Ported from Ink/Stitch v3.3.0 lib/utils/clamp_path.py (GPL-3)
//
// Constrains a path to a polygon: the parts of the path outside it are replaced by the shorter way
// round the polygon's border. px throughout (the 0.01 and 1e-9 constants are upstream's px).

import { InvalidPathError, InvalidPlanError } from '../errors';
import type { Geom, GeomHandle, PreparedHandle } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import { lineLength } from '../geometry/project';
import { lineParts } from '../geometry/shapes';
import { boxOf } from './boxes';
import { checkSame, countFastPath, fastPathMode } from './fastPath';
import { shortestRingPiece } from './ringCut';

/** A piece of path as coordinates: a LineString, or a one-point Point. */
type Piece = Pt[];

const copy = (q: Pt): Pt => ({ x: q.x, y: q.y });

/** CP:11-16 / CP:19-31 `segments_to_path`: contiguous pieces to one point list. */
function segmentsToPath(geom: Geom, segments: Piece[], maxStitchLength: number): Pt[] {
  if (segments.length === 0) return [];
  const coords: Pt[] = [segments[0]![0]!];
  for (const segment of segments) {
    let seg = segment;
    if (maxStitchLength > 0 && seg.length >= 2) {
      const line = geom.lineString(seg);
      try {
        const dense = geom.densify(line, maxStitchLength);
        try {
          seg = geom.coords(dense);
        } finally {
          geom.dispose(dense);
        }
      } finally {
        geom.dispose(line);
      }
    }
    for (let i = 1; i < seg.length; i++) coords.push(seg[i]!);
  }
  return coords.map(copy);
}

/** The geometry as a Point or a LineString handle (the caller disposes it). */
function pieceHandle(geom: Geom, piece: Piece): GeomHandle {
  return piece.length === 1 ? geom.point(piece[0]!) : geom.lineString(piece);
}

/** CP:34-52 `fix_starting_point`: join the two pieces that meet at the ring's starting point. */
function fixStartingPoint(pieces: Piece[]): Piece[] {
  if (pieces.length === 3) {
    // Shapely keeps the starting point of the LinearRing as the start of the first piece.
    return [pieces[1]!, [...pieces[2]!, ...pieces[0]!.slice(1)]];
  }
  // We probably cut exactly at the starting point.
  return pieces;
}

/** CP:55-63 `adjust_line_end`: reverse `line` if necessary so it ends near `end`. */
function adjustLineEnd(geom: Geom, line: Piece, end: GeomHandle): Piece {
  const s = geom.point(line[0]!);
  const e = geom.point(line[line.length - 1]!);
  try {
    if (geom.distance(e, end) < geom.distance(s, end)) return line;
    return [...line].reverse();
  } finally {
    geom.dispose(s, e);
  }
}

/**
 * `shortest(fix_starting_point(ensure_multi_line_string(ring.difference(MultiPolygon((p, q)))).geoms))`
 * (CP:83-84, CP:170-172): the shortest way round the ring between the two buffered points,
 * `line` being the ring as a LineString and `ring` its coordinates. Not upstream (speed, same
 * answer): ringCut.ts answers the inputs it can without GEOS and without building every piece
 * (issue #56).
 */
function shortestBorderPiece(
  geom: Geom,
  line: GeomHandle,
  ring: Pt[],
  p: GeomHandle,
  q: GeomHandle,
): Piece {
  const mode = fastPathMode();
  let answered: Piece | null = null;
  let cuts: Pt[][][] = [];
  if (mode !== 'geos') {
    cuts = [geom.polygonRings(p), geom.polygonRings(q)].flatMap((ps) =>
      ps.map((x) => [x.shell, ...x.holes]),
    );
    answered = shortestRingPiece(ring, cuts);
    countFastPath(answered !== null);
    if (answered !== null && mode === 'fast') return answered;
  }
  const piece = shortest(fixStartingPoint(ringMinusPolygonsGeos(geom, line, p, q)));
  if (answered !== null) checkSame('border piece', answered, piece, { ring, cuts });
  return piece;
}

/**
 * `ensure_multi_line_string(ring.difference(MultiPolygon((p, q)))).geoms` as coordinate lists,
 * `line` being the ring as a LineString. Not upstream (speed, same answer): the difference's lines
 * are read once, not copied into a MultiLineString and read back.
 */
function ringMinusPolygonsGeos(
  geom: Geom,
  line: GeomHandle,
  p: GeomHandle,
  q: GeomHandle,
): Piece[] {
  const polys = geom.multiPolygon([...geom.polygonRings(p), ...geom.polygonRings(q)]);
  try {
    const diff = geom.difference(line, polys);
    try {
      const lines = lineParts(geom, diff);
      // GEOS never gives one, but a line of fewer than 2 points fails as making the
      // MultiLineString of it did
      if (lines.some((l) => l.length < 2)) {
        throw new InvalidPlanError('lineString: needs at least 2 points');
      }
      return lines;
    } finally {
      geom.dispose(diff);
    }
  } finally {
    geom.dispose(polys);
  }
}

/** `min(pieces, key=length)`: the first shortest piece. */
function shortest(pieces: Piece[]): Piece {
  // upstream quirk: min() of an empty list raises ValueError; we throw InvalidPlanError (#31).
  if (pieces.length === 0) {
    throw new InvalidPlanError('clampPathToPolygon: no border piece to follow');
  }
  let best = pieces[0]!;
  let bestLen = lineLength(best); // the GEOS length of the Point or LineString, in JS
  for (let i = 1; i < pieces.length; i++) {
    const l = lineLength(pieces[i]!);
    if (l < bestLen) {
      best = pieces[i]!;
      bestLen = l;
    }
  }
  return best;
}

/** CP:76-91 `clamp_fully_external_path`. */
function clampFullyExternalPath(geom: Geom, path: Pt[], target: ClampPolygon): Pt[] {
  const start = geom.point(path[0]!);
  const end = geom.point(path[path.length - 1]!);
  const exterior = target.ringLine(0);
  const owned: GeomHandle[] = [start, end];
  try {
    const onOutline = (p: GeomHandle): GeomHandle => {
      const near = geom.nearestPoints(p, exterior)[1];
      const pt = geom.point(near);
      try {
        const b = geom.buffer(pt, 0.01, 1);
        owned.push(b);
        return b;
      } finally {
        geom.dispose(pt);
      }
    };
    const startOnOutline = onOutline(start);
    const endOnOutline = onOutline(end);
    const piece = shortestBorderPiece(
      geom,
      exterior,
      target.rings()[0]!,
      startOnOutline,
      endOnOutline,
    );
    // deviation (AGENTS.md): upstream returns the LineString itself, which `travel` then cannot use;
    // we return its points.
    return adjustLineEnd(geom, piece, start).map(copy);
  } finally {
    geom.dispose(...owned);
  }
}

/** `buffered_polygon.contains(piece)` for a path piece. */
function containsPiece(geom: Geom, prepared: PreparedHandle, piece: Piece): boolean {
  const h = pieceHandle(geom, piece);
  try {
    return geom.preparedContains(prepared, h);
  } finally {
    geom.dispose(h);
  }
}

/** The parts of `ensure_geometry_collection(h)` as coordinate lists. */
function collectionPieces(geom: Geom, h: GeomHandle): Piece[] {
  if (geom.isEmpty(h)) return [];
  const t = geom.typeOf(h);
  if (
    t === 'GeometryCollection' ||
    t === 'MultiLineString' ||
    t === 'MultiPoint' ||
    t === 'MultiPolygon'
  ) {
    const pieces: Piece[] = [];
    for (let i = 0; i < geom.numParts(h); i++) {
      const part = geom.part(h, i);
      try {
        pieces.push(geom.rings(part).flat());
      } finally {
        geom.dispose(part);
      }
    }
    return pieces;
  }
  return [geom.rings(h).flat()];
}

/** CP:189-: the pieces of `split_path` that lie inside, joined along the border where they were not. */
function clampPieces(
  geom: Geom,
  split: Piece[],
  prepared: PreparedHandle,
  target: ClampPolygon,
  checkDistance: boolean,
): Piece[] {
  let lastInside: Pt | null = null;
  let wasInside = false;
  const result: Piece[] = [];

  for (const segment of split) {
    if (!containsPiece(geom, prepared, segment)) {
      wasInside = false;
      continue;
    }
    const start = segment[0]!;
    // The first part of this condition checks whether we traveled outside the shape for a while.
    // The second checks whether part of the path was removed by difference() above, because it
    // coincided with part of the shape border.
    if (
      lastInside !== null &&
      (!wasInside ||
        (checkDistance && Math.hypot(lastInside.x - start.x, lastInside.y - start.y) > 0.01))
    ) {
      // We traveled outside or on the border of the shape for a while: add a path along the
      // border between the exiting and entering points, buffered a bit to ensure intersection.
      // every handle is made inside the try, so one that fails frees those made before it (#31)
      const owned: GeomHandle[] = [];
      const own = (h: GeomHandle): GeomHandle => (owned.push(h), h);
      try {
        const exitBuf = own(geom.buffer(own(geom.point(lastInside)), 0.01, 1));
        const entryBuf = own(geom.buffer(own(geom.point(start)), 0.01, 1));
        if (!geom.intersects(exitBuf, entryBuf)) {
          const index = target.findBorderIndex(exitBuf);
          const border = target.ringLine(index);
          // The shortest way to get from the exiting to the entering point along the border;
          // adjustLineEnd works out its direction.
          const piece = shortestBorderPiece(
            geom,
            border,
            target.rings()[index]!,
            entryBuf,
            exitBuf,
          );
          result.push(adjustLineEnd(geom, piece, entryBuf));
        }
      } finally {
        geom.dispose(...owned);
      }
    }
    result.push(segment);
    wasInside = true;
    lastInside = segment[segment.length - 1]!;
  }
  return result;
}

/**
 * The polygon side of `clampPathToPolygon` (its boundary, its 1e-9 buffer prepared for
 * `contains`, its rings), worked out once so a caller clamping many paths to one polygon (the
 * fill's travel) does not redo it per path. Not upstream, which recomputes them on every call;
 * the results are the same. Owns GEOS handles (not the polygon): call `dispose()`.
 */
export class ClampPolygon {
  readonly boundary: GeomHandle;
  private buffered: GeomHandle | undefined;
  private preparedHandle: PreparedHandle | undefined;
  private bufferFailed = false;
  private ringsCache: Pt[][] | undefined;
  private readonly ringLines: (GeomHandle | undefined)[] = [];
  private holes: { length: number; box: [number, number, number, number] }[] | undefined;
  private disposed = false;

  constructor(
    private readonly geom: Geom,
    readonly polygon: GeomHandle,
  ) {
    this.boundary = geom.boundary(polygon);
  }

  /** `prep(polygon.buffer(1e-9))`, or null where buffering fails (CP:111-118); computed on first use. */
  prepared(): PreparedHandle | null {
    this.checkAlive();
    if (this.preparedHandle !== undefined) return this.preparedHandle;
    if (this.bufferFailed) return null;
    try {
      this.buffered = this.geom.buffer(this.polygon, 1e-9);
      this.preparedHandle = this.geom.prepare(this.buffered);
      return this.preparedHandle;
    } catch {
      if (this.buffered !== undefined) this.geom.dispose(this.buffered);
      this.buffered = undefined;
      this.bufferFailed = true;
      return null;
    }
  }

  rings(): Pt[][] {
    return (this.ringsCache ??= this.geom.rings(this.polygon));
  }

  /**
   * Ring `i` (0 the exterior, then the holes) as a LineString, made once (not upstream, which
   * makes it on every call; the same coordinates). Owned by this object.
   */
  ringLine(i: number): GeomHandle {
    this.checkAlive();
    const ring = this.rings()[i];
    if (ring === undefined) throw new Error(`ClampPolygon: no ring ${i}`);
    return (this.ringLines[i] ??= this.geom.lineString(ring));
  }

  /**
   * CP:66-73 `find_border`, as the ring's index (0 for the exterior, `i` for hole `i - 1`): the
   * first hole border over 0.1 long that intersects `point`, else the exterior. Each hole's line,
   * length and box are made once; a hole whose box does not touch the point's cannot intersect it
   * and is skipped without a GEOS call (same answer, fewer calls).
   */
  findBorderIndex(point: GeomHandle): number {
    this.checkAlive();
    const rings = this.rings();
    if (this.holes === undefined) {
      this.holes = [];
      for (let i = 1; i < rings.length; i++) {
        this.holes.push({ length: this.geom.length(this.ringLine(i)), box: boxOf(rings[i]!) });
      }
    }
    const [minx, miny, maxx, maxy] = this.geom.bounds(point);
    for (let i = 0; i < this.holes.length; i++) {
      const h = this.holes[i]!;
      if (h.length <= 0.1) continue;
      if (h.box[0] > maxx || minx > h.box[2] || h.box[1] > maxy || miny > h.box[3]) continue;
      if (this.geom.intersects(this.ringLine(i + 1), point)) return i + 1;
    }
    return 0;
  }

  /** Its lazily made handles would never be freed after `dispose`, so refuse to make them. */
  private checkAlive(): void {
    if (this.disposed) throw new Error('ClampPolygon used after dispose');
  }

  /** Frees the handles this object made; safe to call twice. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.preparedHandle !== undefined) this.geom.disposePrepared(this.preparedHandle);
    if (this.buffered !== undefined) this.geom.dispose(this.buffered);
    for (const h of this.ringLines) if (h !== undefined) this.geom.dispose(h);
    this.geom.dispose(this.boundary);
  }
}

/**
 * `clamp_path_to_polygon(path, polygon, max_stitch_length=0, check_distance=True)` (CP:94-186):
 * constrain a path to a Polygon. The path is expected to have at least some part inside it. A path
 * entirely inside comes back as the same array. `polygon` may be a `ClampPolygon` made once for
 * many calls.
 */
export function clampPathToPolygon(
  geom: Geom,
  path: Pt[],
  polygon: GeomHandle | ClampPolygon,
  maxStitchLength = 0,
  checkDistance = true,
): Pt[] {
  if (path.length < 2)
    throw new InvalidPathError('clampPathToPolygon: a path needs at least 2 points');
  for (const q of path) {
    if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) {
      throw new InvalidPlanError('clampPathToPolygon: path points must be finite');
    }
  }
  if (!Number.isFinite(maxStitchLength)) {
    throw new InvalidPlanError('clampPathToPolygon: maxStitchLength must be finite');
  }
  if (polygon instanceof ClampPolygon) {
    return clampTo(geom, path, polygon, maxStitchLength, checkDistance);
  }
  const target = new ClampPolygon(geom, polygon);
  try {
    return clampTo(geom, path, target, maxStitchLength, checkDistance);
  } finally {
    target.dispose();
  }
}

function clampTo(
  geom: Geom,
  path: Pt[],
  target: ClampPolygon,
  maxStitchLength: number,
  checkDistance: boolean,
): Pt[] {
  const start = path[0]!;
  const end = path[path.length - 1]!;

  // This splits the path at the points where it intersects with the polygon border and returns
  // the pieces in the same order as the original path.
  let splitPath: Piece[];
  const line = geom.lineString(path);
  try {
    const diff = geom.difference(line, target.boundary);
    try {
      splitPath = collectionPieces(geom, diff);
    } finally {
      geom.dispose(diff);
    }
  } finally {
    geom.dispose(line);
  }

  // contains() checks can fail without the buffer. Buffering seems to fail when coordinate values
  // are very high (shape is way off from the canvas); upstream does not try to continue clamping
  // (inkstitch issue 4219).
  const prepared = target.prepared();
  if (prepared === null) return path;

  if (splitPath.length === 1 && containsPiece(geom, prepared, splitPath[0]!)) {
    // The path never intersects with the polygon border, so it's entirely inside.
    return path;
  }

  // Add the start and end points to avoid losing part of the path if the start or end coincides
  // with the polygon boundary.
  const split: Piece[] = [[start], ...splitPath, [end]];
  const clamped = clampPieces(geom, split, prepared, target, checkDistance);
  if (clamped.length === 0) return clampFullyExternalPath(geom, path, target);
  return segmentsToPath(geom, clamped, maxStitchLength);
}
