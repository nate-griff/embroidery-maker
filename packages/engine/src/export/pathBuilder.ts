// A path sink with the drawing calls a 2D canvas context has (the ones the web app's shapePath and
// legacy's shape drawing use), building engine subpaths (lines and cubics, float mm). Arcs and
// ellipses become cubics of at most 90°. Also the affine transform of an object and the SVG path
// text writer used by the Ink/Stitch export.
import type { Pt } from '../geometry/point';
import type { Segment, Subpath } from '../geometry/svgPath';

/** The canvas calls a shape outline may make (same names and arguments as CanvasRenderingContext2D). */
export interface PathSink {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void;
  arcTo(x1: number, y1: number, x2: number, y2: number, r: number): void;
  ellipse(
    x: number,
    y: number,
    rx: number,
    ry: number,
    rot: number,
    start: number,
    end: number,
    ccw?: boolean,
  ): void;
  rect(x: number, y: number, w: number, h: number): void;
  closePath(): void;
}

const P = (x: number, y: number): Pt => ({ x, y });
const near = (a: Pt, b: Pt) => Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9;

export class SubpathBuilder implements PathSink {
  readonly subpaths: Subpath[] = [];
  private cur: Subpath | null = null;

  private get last(): Pt | null {
    if (!this.cur) return null;
    const s = this.cur.segments;
    return s.length ? s[s.length - 1]!.to : this.cur.start;
  }

  /** Canvas joins a new arc to the current point with a line, or starts there if there is none. */
  private ensure(p: Pt): void {
    if (!this.cur) this.moveTo(p.x, p.y);
    else if (!near(this.last!, p)) this.cur.segments.push({ kind: 'line', to: p });
  }

  /** A canvas call that takes a radius throws on a negative one (IndexSizeError); so does this. */
  private static radius(name: string, ...r: number[]): void {
    if (r.some((v) => v < 0)) throw new RangeError(`${name}: negative radius (${r.join(', ')})`);
  }

  moveTo(x: number, y: number): void {
    this.cur = { start: P(x, y), segments: [], closed: false };
    this.subpaths.push(this.cur);
  }

  lineTo(x: number, y: number): void {
    if (!this.cur) this.moveTo(x, y);
    else this.cur.segments.push({ kind: 'line', to: P(x, y) });
  }

  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void {
    // With no current point, canvas starts at the first control point.
    if (!this.cur) this.moveTo(c1x, c1y);
    const [c1, c2, to] = [P(c1x, c1y), P(c2x, c2y), P(x, y)];
    // A curve that never leaves the current point draws nothing: drop it, so a lone one can't
    // make a zero-size closed ring (#44).
    const p0 = this.last!;
    if (near(p0, c1) && near(p0, c2) && near(p0, to)) return;
    this.cur!.segments.push({ kind: 'cubic', c1, c2, to });
  }

  ellipse(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    rot: number,
    start: number,
    end: number,
    ccw = false,
  ): void {
    SubpathBuilder.radius('ellipse', rx, ry);
    // Canvas: a full turn when the sweep in the drawing direction reaches 2π, else the sweep modulo 2π.
    const full = 2 * Math.PI;
    const mod = (v: number) => ((v % full) + full) % full;
    const sweep = !ccw
      ? end - start >= full
        ? full
        : mod(end - start)
      : start - end >= full
        ? -full
        : -mod(start - end);
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const at = (t: number, dx = 0, dy = 0): Pt => {
      const ex = rx * Math.cos(t) + dx;
      const ey = ry * Math.sin(t) + dy;
      return P(cx + ex * cos - ey * sin, cy + ex * sin + ey * cos);
    };
    this.ensure(at(start));
    if (sweep === 0) return;
    const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9));
    const step = sweep / n;
    const k = (4 / 3) * Math.tan(step / 4);
    for (let i = 0; i < n; i++) {
      const a = start + i * step;
      const b = a + step;
      const c1 = at(a, -k * rx * Math.sin(a), k * ry * Math.cos(a));
      const c2 = at(b, k * rx * Math.sin(b), -k * ry * Math.cos(b));
      // `at(t, dx, dy)` offsets along the tangent in the ellipse's own frame, before rotation.
      this.cur!.segments.push({ kind: 'cubic', c1, c2, to: at(b) });
    }
  }

  arcTo(x1: number, y1: number, x2: number, y2: number, r: number): void {
    SubpathBuilder.radius('arcTo', r);
    const p0 = this.last;
    if (!p0) {
      this.moveTo(x1, y1);
      return;
    }
    const v1 = P(p0.x - x1, p0.y - y1);
    const v2 = P(x2 - x1, y2 - y1);
    const l1 = Math.hypot(v1.x, v1.y);
    const l2 = Math.hypot(v2.x, v2.y);
    const cross = v1.x * v2.y - v1.y * v2.x;
    if (r === 0 || l1 === 0 || l2 === 0 || Math.abs(cross) < 1e-12) {
      // Canvas draws a straight line to (x1, y1); one that goes nowhere is dropped (#44).
      this.ensure(P(x1, y1));
      return;
    }
    const angle = Math.acos(Math.max(-1, Math.min(1, (v1.x * v2.x + v1.y * v2.y) / (l1 * l2))));
    const t = r / Math.tan(angle / 2);
    const t1 = P(x1 + (v1.x / l1) * t, y1 + (v1.y / l1) * t);
    const t2 = P(x1 + (v2.x / l2) * t, y1 + (v2.y / l2) * t);
    this.ensure(t1); // no zero-length line when the arc starts at the current point
    // The arc turns by π - angle; a single cubic is exact enough below 90°, and a rounded corner
    // turns by exactly 90°.
    const turn = Math.PI - angle;
    const k = (4 / 3) * Math.tan(turn / 4) * r;
    const d1 = P(-v1.x / l1, -v1.y / l1);
    const d2 = P(v2.x / l2, v2.y / l2);
    this.cur!.segments.push({
      kind: 'cubic',
      c1: P(t1.x + d1.x * k, t1.y + d1.y * k),
      c2: P(t2.x - d2.x * k, t2.y - d2.y * k),
      to: t2,
    });
  }

  rect(x: number, y: number, w: number, h: number): void {
    this.moveTo(x, y);
    this.lineTo(x + w, y);
    this.lineTo(x + w, y + h);
    this.lineTo(x, y + h);
    this.closePath();
  }

  closePath(): void {
    if (!this.cur) return;
    this.cur.closed = true;
    const start = this.cur.start;
    this.cur = { start, segments: [], closed: false };
    // Canvas starts a new subpath at the closed one's start; an empty one is dropped at the end.
    this.subpaths.push(this.cur);
  }

  /** The subpaths drawn, without empty ones. A subpath ending at its start counts as closed. */
  result(): Subpath[] {
    return this.subpaths
      .filter((s) => s.segments.length > 0)
      .map((s) => {
        const end = s.segments[s.segments.length - 1]!.to;
        return { ...s, closed: s.closed || near(end, s.start) };
      });
  }
}

/** An affine map: x' = a x + c y + e, y' = b x + d y + f. */
export interface Affine {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

/** Object local → design mm: flip (mirror x), then rotate by `rotDeg`, then move to (x, y). */
export function objectAffine(x: number, y: number, rotDeg: number, flip = false): Affine {
  const r = (rotDeg * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const s = flip ? -1 : 1;
  return { a: cos * s, b: sin * s, c: -sin, d: cos, e: x, f: y };
}

export function applyAffine(m: Affine, p: Pt): Pt {
  return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f };
}

export function transformSubpathsAffine(subpaths: readonly Subpath[], m: Affine): Subpath[] {
  const t = (p: Pt) => applyAffine(m, p);
  return subpaths.map((s) => ({
    start: t(s.start),
    closed: s.closed,
    segments: s.segments.map((g): Segment =>
      g.kind === 'line'
        ? { kind: 'line', to: t(g.to) }
        : { kind: 'cubic', c1: t(g.c1), c2: t(g.c2), to: t(g.to) },
    ),
  }));
}

/** A number for SVG: at most 4 decimals (0.1 µm in mm), no trailing zeros, no -0. */
export function fmt(n: number): string {
  const v = Math.round(n * 1e4) / 1e4;
  return Object.is(v, -0) || v === 0 ? '0' : String(v);
}

/** SVG path data (absolute M, L, C and Z). */
export function pathData(subpaths: readonly Subpath[]): string {
  const pt = (p: Pt) => `${fmt(p.x)},${fmt(p.y)}`;
  return subpaths
    .map((s) => {
      const parts = [`M ${pt(s.start)}`];
      for (const g of s.segments)
        parts.push(g.kind === 'line' ? `L ${pt(g.to)}` : `C ${pt(g.c1)} ${pt(g.c2)} ${pt(g.to)}`);
      if (s.closed) parts.push('Z');
      return parts.join(' ');
    })
    .join(' ');
}
