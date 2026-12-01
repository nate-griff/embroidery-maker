// Test-only comparison harness: runs our pipeline (stitchStroke / stitchSatin / stitchFill chained
// in document order, then assemblePlan) on a corpus case and compares the plan with Ink/Stitch
// v3.3.0's reference output (inkstitch.json), plus the top-layer angle-continuity check for
// smooth-curve satins and the coverage metric for fills. Metrics and tolerances are documented in
// AGENTS.md ("Ink/Stitch comparison tolerances").
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  assemblePlan,
  CORPUS_FRAME,
  firstStitchApprox,
  loadGeometry,
  stitchFill,
  stitchSatin,
  stitchStroke,
  type FillContext,
  type Geom,
  type Pt,
  type SatinContext,
  type SatinParams,
  type StitchGroup,
  type StitchPlan,
  type StitchRecord,
  type Thread,
} from '../../src/index';
import { maxZigzagAngleChange } from '../../src/plan/angleContinuity';
import { CORPUS_DIR, loadFixture, type FixtureElement, type FixtureSatin } from './loadFixture';

export interface Metrics {
  stitches: number;
  breaks: number;
  colors: number;
  maxStitchMM: number;
  /** [minX, minY, maxX, maxY] in mm after re-centring on the stitch bounding-box centre. */
  boundsMM: [number, number, number, number];
}

export interface ComparisonResult {
  case: string;
  ours: Metrics;
  ink: Metrics;
  hausdorffMM: number;
  /** Coverage IoU of the two plans (always measured; gated only when `gateCoverage`). */
  coverageIoU: number;
  pass: boolean;
  failures: string[];
}

export interface Tolerances {
  /** Relative stitch-count tolerance (0.1 = ±10%). */
  stitchFraction: number;
  /** Slack added to the allowed max stitch length, mm. */
  maxStitchSlackMM: number;
  /** Allowed difference per bound, mm. */
  boundsMM: number;
  /** Allowed symmetric Hausdorff distance, mm. */
  hausdorffMM: number;
  /** Smallest allowed coverage IoU (fill cases only). */
  coverageIoU: number;
}

export const TOLERANCES: Tolerances = {
  stitchFraction: 0.1,
  maxStitchSlackMM: 0.05,
  boundsMM: 0.5,
  hausdorffMM: 0.4,
  coverageIoU: 0.95,
};

/** Records are in 0.1 mm. */
const MM = 0.1;
/** Hausdorff sampling step along each polyline, mm. */
const SAMPLE_MM = 0.1;

interface P {
  x: number;
  y: number;
}

/** Split a plan into colour blocks (records between 'color' records). */
export function blocks(plan: StitchPlan): StitchRecord[][] {
  const out: StitchRecord[][] = [[]];
  for (const r of plan.records) {
    if (r.cmd === 'color') out.push([]);
    else if (r.cmd !== 'end') out[out.length - 1]!.push(r);
  }
  return out.filter((b) => b.some((r) => r.cmd === 'stitch'));
}

/** Runs of consecutive stitch records within a block, split at jumps and trims (mm). */
function runs(block: readonly StitchRecord[]): P[][] {
  const out: P[][] = [];
  let cur: P[] = [];
  for (const r of block) {
    if (r.cmd === 'stitch') cur.push({ x: r.x * MM, y: r.y * MM });
    else if (r.cmd === 'jump' || r.cmd === 'trim') {
      if (cur.length) out.push(cur);
      cur = [];
    }
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Stitch bounding box in mm, or null when there are no stitches. */
function stitchBounds(plan: StitchPlan): [number, number, number, number] | null {
  let b: [number, number, number, number] | null = null;
  for (const r of plan.records) {
    if (r.cmd !== 'stitch') continue;
    const x = r.x * MM;
    const y = r.y * MM;
    if (!b) b = [x, y, x, y];
    else b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)];
  }
  return b;
}

/** The plan translated so its stitch bounding box is centred on the origin. */
export function recentre(plan: StitchPlan): StitchPlan {
  const b = stitchBounds(plan);
  if (!b) return plan;
  const cx = (b[0] + b[2]) / 2 / MM;
  const cy = (b[1] + b[3]) / 2 / MM;
  return {
    ...plan,
    records: plan.records.map((r) => ({ x: r.x - cx, y: r.y - cy, cmd: r.cmd })),
  };
}

export function metrics(plan: StitchPlan): Metrics {
  const bs = blocks(plan);
  let stitches = 0;
  let breaks = 0;
  let maxStitch = 0;
  for (const b of bs) {
    let seenStitch = false;
    let gap = false;
    let prev: StitchRecord | null = null;
    for (const r of b) {
      if (r.cmd === 'stitch') {
        stitches++;
        if (seenStitch && gap) breaks++;
        else if (prev) maxStitch = Math.max(maxStitch, Math.hypot(r.x - prev.x, r.y - prev.y) * MM);
        seenStitch = true;
        gap = false;
        prev = r;
      } else if (r.cmd === 'jump' || r.cmd === 'trim') {
        gap = true;
      }
    }
  }
  const b = stitchBounds(recentre(plan)) ?? [0, 0, 0, 0];
  return { stitches, breaks, colors: bs.length, maxStitchMM: maxStitch, boundsMM: b };
}

/** Points along a polyline every `step` mm, always including every vertex. */
function sample(run: readonly P[], step: number): P[] {
  const out: P[] = [run[0]!];
  for (let i = 1; i < run.length; i++) {
    const a = run[i - 1]!;
    const b = run[i]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.ceil(len / step);
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

function pointSegDist(p: P, a: P, b: P): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  let t = l2 === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Grid cell size for the nearest-segment index, mm. */
const CELL_MM = 1;

/**
 * Segments of `to` (a one-point run is a zero-length segment) bucketed into a uniform grid by
 * bounding box, so a nearest-segment query only visits nearby cells.
 */
class SegmentGrid {
  private readonly cells = new Map<string, [P, P][]>();
  private readonly bounds: [number, number, number, number] = [
    Infinity,
    Infinity,
    -Infinity,
    -Infinity,
  ];

  constructor(to: readonly P[][]) {
    for (const t of to) {
      if (t.length === 1) this.add(t[0]!, t[0]!);
      for (let i = 1; i < t.length; i++) this.add(t[i - 1]!, t[i]!);
    }
  }

  private add(a: P, b: P): void {
    const x0 = Math.floor(Math.min(a.x, b.x) / CELL_MM);
    const x1 = Math.floor(Math.max(a.x, b.x) / CELL_MM);
    const y0 = Math.floor(Math.min(a.y, b.y) / CELL_MM);
    const y1 = Math.floor(Math.max(a.y, b.y) / CELL_MM);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const k = `${cx},${cy}`;
        const c = this.cells.get(k);
        if (c) c.push([a, b]);
        else this.cells.set(k, [[a, b]]);
      }
    }
    const bd = this.bounds;
    bd[0] = Math.min(bd[0], x0);
    bd[1] = Math.min(bd[1], y0);
    bd[2] = Math.max(bd[2], x1);
    bd[3] = Math.max(bd[3], y1);
  }

  /**
   * Distance from `p` to the nearest segment, searched ring by ring outward from p's cell. Stops as
   * soon as the answer is known to be <= `enough` (the caller only needs to know that), so the
   * value returned is the exact minimum, or some distance <= `enough`.
   */
  nearest(p: P, enough: number): number {
    if (this.cells.size === 0) return Infinity;
    const px = Math.floor(p.x / CELL_MM);
    const py = Math.floor(p.y / CELL_MM);
    const [bx0, by0, bx1, by1] = this.bounds;
    const maxRing = Math.max(px - bx0, bx1 - px, py - by0, by1 - py, 0);
    let best = Infinity;
    for (let r = 0; r <= maxRing; r++) {
      for (let cx = px - r; cx <= px + r; cx++) {
        const edge = cx === px - r || cx === px + r;
        for (let cy = py - r; cy <= py + r; cy += edge ? 1 : 2 * r) {
          const c = this.cells.get(`${cx},${cy}`);
          if (c) for (const [a, b] of c) best = Math.min(best, pointSegDist(p, a, b));
        }
      }
      // every cell beyond ring r is at least r cells away from p
      if (best <= enough || best <= r * CELL_MM) return best;
    }
    return best;
  }
}

/** Directed Hausdorff: max over samples of `from` of the distance to the polylines `to`. */
function directed(from: readonly P[][], to: readonly P[][]): number {
  const grid = new SegmentGrid(to);
  let worst = 0;
  for (const run of from) {
    for (const p of sample(run, SAMPLE_MM)) {
      // a sample nearer than the current worst cannot change the max
      worst = Math.max(worst, grid.nearest(p, worst));
    }
  }
  return worst;
}

/** Symmetric Hausdorff distance between the stitch polylines, per colour block, max over blocks. */
export function hausdorff(a: StitchPlan, b: StitchPlan): number {
  const ba = blocks(a);
  const bb = blocks(b);
  if (ba.length !== bb.length) return Infinity;
  let worst = 0;
  for (let i = 0; i < ba.length; i++) {
    const ra = runs(ba[i]!);
    const rb = runs(bb[i]!);
    worst = Math.max(worst, directed(ra, rb), directed(rb, ra));
  }
  return worst;
}

/**
 * Coverage works on coordinates snapped to this lattice, in 0.1 mm record units (1e-3 = 0.1 µm):
 * far finer than any stitch, far coarser than Ink/Stitch's coordinate noise (~5e-6 mm at 50 mm,
 * see the stitches row in AGENTS.md). Without it a fill edge that lies exactly on a cell boundary
 * (fill-concave's square edges at ±25 mm) lands in one cell column for us and the next column
 * for Ink/Stitch (-25.0000029 mm), and IoU drops to 0.93 for two plans 4e-6 mm apart.
 */
const SNAP_RECORD = 1e-3;

/** Snapped lattice units per mm. */
const SNAP_PER_MM = 1 / (SNAP_RECORD * MM);

/**
 * Add to `out` every grid cell (key `"ix,iy"`) the segment a-b passes through. a, b and the cell
 * size `cell` are in snapped lattice units (integers), so cell boundaries are exact.
 */
function addSegmentCells(a: P, b: P, cell: number, out: Set<string>): void {
  // grid traversal (Amanatides & Woo): step into the x or y neighbour whose boundary comes first
  let cx = Math.floor(a.x / cell);
  let cy = Math.floor(a.y / cell);
  const ex = Math.floor(b.x / cell);
  const ey = Math.floor(b.y / cell);
  out.add(`${cx},${cy}`);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const sx = Math.sign(dx);
  const sy = Math.sign(dy);
  let tx = sx > 0 ? ((cx + 1) * cell - a.x) / dx : sx < 0 ? (cx * cell - a.x) / dx : Infinity;
  let ty = sy > 0 ? ((cy + 1) * cell - a.y) / dy : sy < 0 ? (cy * cell - a.y) / dy : Infinity;
  const stepX = sx ? cell / Math.abs(dx) : Infinity;
  const stepY = sy ? cell / Math.abs(dy) : Infinity;
  // exactly this many cell steps reach b's cell, so the walk always ends there
  for (let n = Math.abs(ex - cx) + Math.abs(ey - cy); n > 0; n--) {
    // a corner crossing (tx === ty) steps y first and may add a corner-touch cell, alike for both plans
    if (tx < ty) {
      cx += sx;
      tx += stepX;
    } else {
      cy += sy;
      ty += stepY;
    }
    out.add(`${cx},${cy}`);
  }
}

/**
 * The `cellMM` grid cells (keys `"ix,iy"`, cell ix covering [ix, ix + 1) × cellMM) crossed by the
 * plan's stitch segments: consecutive stitch records with no jump, trim or colour change between
 * them. Jumps cover nothing; a lone stitch covers its own cell. Coordinates as the plan holds
 * them (compare re-centred plans), snapped to SNAP_RECORD first.
 */
export function coverage(plan: StitchPlan, cellMM = 1): Set<string> {
  const cell = Math.round(cellMM * SNAP_PER_MM);
  if (!(cell > 0)) throw new Error(`coverage cell ${cellMM} mm is too small`);
  const out = new Set<string>();
  let prev: P | null = null;
  for (const r of plan.records) {
    if (r.cmd === 'stitch') {
      const p = { x: Math.round(r.x / SNAP_RECORD), y: Math.round(r.y / SNAP_RECORD) };
      if (prev) addSegmentCells(prev, p, cell, out);
      else out.add(`${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`);
      prev = p;
    } else {
      prev = null;
    }
  }
  return out;
}

/** |A ∩ B| / |A ∪ B| of the two plans' coverage; 1 when both cover nothing. */
export function coverageIoU(a: StitchPlan, b: StitchPlan, cellMM = 1): number {
  const ca = coverage(a, cellMM);
  const cb = coverage(b, cellMM);
  let both = 0;
  for (const k of ca) if (cb.has(k)) both++;
  const union = ca.size + cb.size - both;
  return union === 0 ? 1 : both / union;
}

const f2 = (n: number): string => n.toFixed(2);

/**
 * Compare two plans (each in its own coordinates; both are re-centred on their stitch bounding-box
 * centre). `maxStitchParamMM` is the largest configured stitch length in the design. With
 * `gateCoverage` (fill cases) the coverage IoU must reach `tol.coverageIoU`.
 */
export function comparePlans(
  caseName: string,
  ours: StitchPlan,
  ink: StitchPlan,
  maxStitchParamMM: number,
  tol: Tolerances = TOLERANCES,
  gateCoverage = false,
): ComparisonResult {
  const o = recentre(ours);
  const k = recentre(ink);
  const om = metrics(o);
  const km = metrics(k);
  const hausdorffMM = hausdorff(o, k);
  const iou = coverageIoU(o, k);
  const failures: string[] = [];

  const lo = km.stitches * (1 - tol.stitchFraction);
  const hi = km.stitches * (1 + tol.stitchFraction);
  if (om.stitches < lo || om.stitches > hi) {
    failures.push(
      `stitches ${om.stitches} not within ±${tol.stitchFraction * 100}% of ${km.stitches}`,
    );
  }
  if (om.breaks > km.breaks) failures.push(`breaks ${om.breaks} > Ink/Stitch ${km.breaks}`);
  if (om.colors !== km.colors) failures.push(`colors ${om.colors} != Ink/Stitch ${km.colors}`);
  const maxAllowed = Math.max(km.maxStitchMM, maxStitchParamMM) + tol.maxStitchSlackMM;
  if (om.maxStitchMM > maxAllowed) {
    failures.push(`maxStitchMM ${f2(om.maxStitchMM)} > allowed ${f2(maxAllowed)}`);
  }
  const names = ['minX', 'minY', 'maxX', 'maxY'];
  for (let i = 0; i < 4; i++) {
    const d = Math.abs(om.boundsMM[i]! - km.boundsMM[i]!);
    if (d > tol.boundsMM) {
      failures.push(
        `bounds ${names[i]} ${f2(om.boundsMM[i]!)} vs ${f2(km.boundsMM[i]!)} (off ${f2(d)} mm)`,
      );
    }
  }
  if (!(hausdorffMM <= tol.hausdorffMM)) {
    failures.push(`hausdorffMM ${f2(hausdorffMM)} > ${tol.hausdorffMM}`);
  }
  if (gateCoverage && !(iou >= tol.coverageIoU)) {
    failures.push(`coverage IoU ${iou.toFixed(3)} < ${tol.coverageIoU}`);
  }
  return {
    case: caseName,
    ours: om,
    ink: km,
    hausdorffMM,
    coverageIoU: iou,
    pass: failures.length === 0,
    failures,
  };
}

function hexThread(hex: string): Thread {
  const n = parseInt(hex.slice(1), 16);
  return { rgb: [(n >> 16) & 255, (n >> 8) & 255, n & 255], name: hex.toLowerCase() };
}

/** Ink/Stitch's reference plan for a case (0.1 mm, centred on Ink/Stitch's bbox centre). */
export function loadInkPlan(caseName: string): StitchPlan {
  const raw = JSON.parse(readFileSync(join(CORPUS_DIR, caseName, 'inkstitch.json'), 'utf8')) as {
    records: [number, number, string][];
    threads: string[];
  };
  return {
    records: raw.records.map(([x, y, cmd]) => ({ x, y, cmd: cmd as StitchRecord['cmd'] })),
    threads: raw.threads.map(hexThread),
  };
}

function lastStitch(groups: readonly StitchGroup[]): Pt | undefined {
  const g = groups[groups.length - 1];
  const p = g?.stitches[g.stitches.length - 1];
  return p ? { x: p.x, y: p.y } : undefined;
}

/**
 * Our stitch groups for each element, in document order. Strokes go through stitchStroke. Each
 * satin goes through stitchSatin with a SatinContext and each fill through stitchFill with a
 * FillContext (frame CORPUS_FRAME). previousStitch is the last stitch of the last group an earlier
 * element produced (upstream last_stitch_group.stitches[-1]). A satin's nextStitchApprox is the
 * next element's first stitch: firstStitchApprox for a satin (upstream next_element.first_stitch,
 * see the deviation row on firstStitchApprox), the first stitch of its groups for a stroke, and
 * the first point of its first ring for a fill (F§6: a single approximate point instead of the
 * fill's shape). A fill's next is the next fill's rings (upstream next_stitch uses the shape of a
 * fill, EL:784), else the point a satin's next would get.
 */
export function elementGroups(elements: readonly FixtureElement[], geom: Geom): StitchGroup[][] {
  // strokes take no context, so stitch them first; their first stitch is the next element's target
  const out: (StitchGroup[] | null)[] = elements.map((e) =>
    e.kind === 'stroke' ? stitchStroke(e.polylines, e.params, e.color) : null,
  );
  const firstOf = (i: number): Pt | undefined => {
    const e = elements[i];
    if (!e) return undefined;
    if (e.kind === 'satin') return firstStitchApprox(e.subpaths, e.params);
    if (e.kind === 'fill') {
      const p = e.rings.find((r) => r.length > 0)?.[0];
      return p ? { x: p.x, y: p.y } : undefined;
    }
    const p = out[i]?.[0]?.stitches[0];
    return p ? { x: p.x, y: p.y } : undefined;
  };
  for (let i = 0; i < elements.length; i++) {
    const e = elements[i]!;
    if (e.kind === 'stroke') continue;
    // upstream's last_stitch_group: the last group any earlier element produced
    let prev: Pt | undefined;
    for (let j = i - 1; j >= 0 && !prev; j--) prev = lastStitch(out[j] ?? []);
    const nextEl = elements[i + 1];
    if (e.kind === 'satin') {
      const ctx: SatinContext = {};
      if (prev) ctx.previousStitch = prev;
      const next = firstOf(i + 1);
      if (next) ctx.nextStitchApprox = next;
      out[i] = stitchSatin(e.subpaths, e.params, e.color, ctx).groups;
    } else {
      const ctx: FillContext = { frame: CORPUS_FRAME };
      if (prev) ctx.previousStitch = prev;
      if (nextEl?.kind === 'fill') {
        ctx.next = { kind: 'fill', rings: nextEl.rings };
      } else {
        const next = firstOf(i + 1);
        if (next) ctx.next = { kind: 'point', point: next };
      }
      out[i] = stitchFill(e.rings, e.params, e.color, geom, ctx).groups;
    }
  }
  return out.map((g) => g ?? []);
}

let geomPromise: Promise<Geom> | undefined;

/** GEOS, loaded once for the whole harness. */
export function harnessGeometry(): Promise<Geom> {
  geomPromise ??= loadGeometry();
  return geomPromise;
}

/**
 * Our plan for a case: every element through elementGroups, then assemblePlan with defaults.
 * `maxStitchParamMM` is the largest configured stitch length (0 when there is none): each running
 * stroke's stitch lengths, and each fill's max stitch length, resolved underlay max stitch length
 * and running stitch length. A satin's longest stitch is a rung, bounded by Ink/Stitch's own max.
 */
export async function ourPlan(
  caseName: string,
): Promise<{ plan: StitchPlan; maxStitchParamMM: number; hasFill: boolean }> {
  const { elements } = loadFixture(caseName);
  const geom = await harnessGeometry();
  const groups = elementGroups(elements, geom).flat();
  const maxStitchParamMM = Math.max(
    0,
    ...elements.flatMap((e) => {
      if (e.kind === 'stroke') return e.params.method === 'running' ? e.params.stitchLengthMM : [];
      if (e.kind === 'fill') {
        return [
          e.params.maxStitchLengthMM,
          // FS:732: `or`, so an unset underlay max stitch length is the top layer's
          e.params.underlayMaxStitchLengthMM || e.params.maxStitchLengthMM,
          e.params.runningStitchLengthMM,
        ];
      }
      return [];
    }),
  );
  const hasFill = elements.some((e) => e.kind === 'fill');
  return { plan: assemblePlan(groups), maxStitchParamMM, hasFill };
}

/**
 * ourPlan against inkstitch.json; the coverage gate applies when the case holds a fill. Also
 * returns the plan it compared, so callers (artifacts) need not stitch the case again.
 */
export async function compareToInkstitch(
  caseName: string,
): Promise<{ result: ComparisonResult; plan: StitchPlan }> {
  const { plan, maxStitchParamMM, hasFill } = await ourPlan(caseName);
  const ink = loadInkPlan(caseName);
  const result = comparePlans(caseName, plan, ink, maxStitchParamMM, TOLERANCES, hasFill);
  return { result, plan };
}

// ---------------------------------------------------------------------------------------------
// Satin top-layer angle continuity

export interface AngleTolerances {
  /** Allowed excess over Ink/Stitch's max zigzag angle change, degrees. */
  slackDeg: number;
  /** Absolute cap on our max zigzag angle change, degrees. */
  maxDeg: number;
}

export const ANGLE_TOLERANCES: AngleTolerances = { slackDeg: 3, maxDeg: 15 };

export interface AngleResult {
  oursDeg: number;
  inkDeg: number;
  failures: string[];
}

/** The params with every underlay off (contour, centre walk, zigzag): the top layer alone. */
export function underlaysOff(p: SatinParams): SatinParams {
  return { ...p, contourUnderlay: false, centerWalk: false, zigzagUnderlay: false };
}

function satinElement(caseName: string, index: number): FixtureSatin {
  const e = loadFixture(caseName).elements[index];
  if (e?.kind !== 'satin') throw new Error(`${caseName}: element ${index} is not a satin`);
  return e;
}

/** Our top-layer stitches (mm) for a satin element: stitchSatin with every underlay off. */
export function ourTopLayer(caseName: string, index: number): Pt[] {
  const e = satinElement(caseName, index);
  const { groups } = stitchSatin(e.subpaths, underlaysOff(e.params), e.color);
  return groups.flatMap((g) => g.stitches.map((q) => ({ x: q.x, y: q.y })));
}

/** Consecutive stitches closer than this are one stitch in a plan (the plan-wide min stitch length). */
const DUPLICATE_MM = 0.1;

/**
 * `plan` (stitches as a plan holds them, consecutive duplicates removed) laid out on the indices
 * of `raw` (the same stitches as stitchSatin returns them, duplicates kept): every raw stitch
 * within DUPLICATE_MM of the raw stitch before it gets a copy of the previous plan stitch.
 *
 * maxZigzagAngleChange reads even-index segments as rungs. A satin whose rails meet (a glyph's
 * pointed stroke end) has a zero-length rung there; a plan drops one of its two stitches, which
 * flips the rung parity of everything after it. Re-inserting the duplicate puts the plan's rungs
 * back on even indices. Throws when the two sequences cannot be laid out on each other.
 */
export function alignToRaw(plan: readonly Pt[], raw: readonly Pt[]): Pt[] {
  const out: Pt[] = [];
  let j = 0;
  for (let i = 0; i < raw.length; i++) {
    const prev = raw[i - 1];
    const cur = raw[i]!;
    if (prev && Math.hypot(cur.x - prev.x, cur.y - prev.y) < DUPLICATE_MM && out.length > 0) {
      out.push({ ...out[out.length - 1]! });
    } else {
      const q = plan[j++];
      if (!q) break;
      out.push({ ...q });
    }
  }
  if (out.length !== raw.length || j !== plan.length) {
    throw new Error(
      `cannot align ${plan.length} plan stitches with ${raw.length} raw stitches (${j} used)`,
    );
  }
  return out;
}

/**
 * Ink/Stitch's top-layer stitches (mm) from a top-layer-only variant case (one satin, every
 * underlay off, ties="3" so no lock stitches): its stitch records in order, laid out on the
 * indices of our raw top layer `raw` with alignToRaw.
 */
export function inkTopLayer(variantCase: string, raw: readonly Pt[]): Pt[] {
  const ink = loadInkPlan(variantCase)
    .records.filter((r) => r.cmd === 'stitch')
    .map((r) => ({ x: r.x * MM, y: r.y * MM }));
  return alignToRaw(ink, raw);
}

/** maxZigzagAngleChange of both top layers against ANGLE_TOLERANCES. */
export function compareAngles(
  ours: Pt[],
  ink: Pt[],
  tol: AngleTolerances = ANGLE_TOLERANCES,
): AngleResult {
  const oursDeg = maxZigzagAngleChange(ours);
  const inkDeg = maxZigzagAngleChange(ink);
  const failures: string[] = [];
  if (oursDeg > inkDeg + tol.slackDeg) {
    failures.push(
      `max zigzag angle change ${f2(oursDeg)} deg > Ink/Stitch ${f2(inkDeg)} + ${tol.slackDeg} deg`,
    );
  }
  if (oursDeg > tol.maxDeg) {
    failures.push(`max zigzag angle change ${f2(oursDeg)} deg > ${tol.maxDeg} deg`);
  }
  return { oursDeg, inkDeg, failures };
}

const rgbCss = (t: Thread | undefined): string =>
  t ? `rgb(${t.rgb[0]},${t.rgb[1]},${t.rgb[2]})` : '#808080';

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** One plan drawn into a panel: stitches as polylines in thread colours, jumps dashed grey. */
function panel(plan: StitchPlan, ox: number, oy: number, scale: number): string {
  const parts: string[] = [];
  const X = (r: StitchRecord): string => f2(ox + r.x * MM * scale);
  const Y = (r: StitchRecord): string => f2(oy + r.y * MM * scale);
  let color = 0;
  let run: StitchRecord[] = [];
  let prev: StitchRecord | null = null;
  const flush = (): void => {
    const c = rgbCss(plan.threads[color]);
    if (run.length > 1) {
      const pts = run.map((r) => `${X(r)},${Y(r)}`).join(' ');
      parts.push(`<polyline fill="none" stroke="${c}" stroke-width="1" points="${pts}"/>`);
    }
    for (const r of run) parts.push(`<circle cx="${X(r)}" cy="${Y(r)}" r="1.2" fill="${c}"/>`);
    run = [];
  };
  for (const r of plan.records) {
    if (r.cmd === 'stitch') {
      run.push(r);
      prev = r;
    } else if (r.cmd === 'jump') {
      flush();
      if (prev) {
        parts.push(
          `<line x1="${X(prev)}" y1="${Y(prev)}" x2="${X(r)}" y2="${Y(r)}" stroke="#999" stroke-dasharray="4 3" stroke-width="1"/>`,
        );
      }
      prev = r;
    } else if (r.cmd === 'trim') {
      flush();
    } else if (r.cmd === 'color') {
      flush();
      color++;
    }
  }
  flush();
  return parts.join('\n');
}

/**
 * Side-by-side SVG artifact: ours on the left, Ink/Stitch on the right, both re-centred, with the
 * metrics as text underneath.
 */
export function artifactSVG(result: ComparisonResult, ours: StitchPlan, ink: StitchPlan): string {
  const o = recentre(ours);
  const k = recentre(ink);
  const half = Math.max(
    ...[...result.ours.boundsMM, ...result.ink.boundsMM].map((v) => Math.abs(v)),
    1,
  );
  const W = 500;
  const scale = (W / 2 - 20) / half;
  const textY = W + 30;
  const m = (label: string, x: Metrics): string =>
    `${label}: stitches ${x.stitches}, breaks ${x.breaks}, colors ${x.colors}, maxStitch ${f2(x.maxStitchMM)} mm, bounds [${x.boundsMM.map(f2).join(', ')}]`;
  const lines = [
    `${result.case}: ${result.pass ? 'PASS' : 'FAIL'}   hausdorff ${f2(result.hausdorffMM)} mm   coverage IoU ${result.coverageIoU.toFixed(3)}`,
    m('ours', result.ours),
    m('ink ', result.ink),
    ...result.failures.map((f) => `failure: ${f}`),
  ];
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${2 * W}" height="${textY + lines.length * 18 + 10}" font-family="monospace" font-size="13">`,
    `<rect width="100%" height="100%" fill="#fff"/>`,
    `<text x="10" y="18">ours</text><text x="${W + 10}" y="18">Ink/Stitch v3.3.0</text>`,
    `<line x1="${W}" y1="0" x2="${W}" y2="${W}" stroke="#ccc"/>`,
    panel(o, W / 2, W / 2, scale),
    panel(k, W + W / 2, W / 2, scale),
    ...lines.map((l, i) => `<text x="10" y="${textY + i * 18}">${esc(l)}</text>`),
    `</svg>`,
    '',
  ].join('\n');
}
