// Test-only comparison harness: runs our stroke pipeline (stitchStroke + assemblePlan) on a corpus
// case and compares the plan with Ink/Stitch v3.3.0's reference output (inkstitch.json).
// Metrics and tolerances are documented in AGENTS.md ("Ink/Stitch comparison tolerances").
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  assemblePlan,
  stitchStroke,
  type StitchPlan,
  type StitchRecord,
  type Thread,
} from '../../src/index';
import { CORPUS_DIR, loadFixture, type FixtureStroke } from './loadFixture';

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
}

export const TOLERANCES: Tolerances = {
  stitchFraction: 0.1,
  maxStitchSlackMM: 0.05,
  boundsMM: 0.5,
  hausdorffMM: 0.4,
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

/** Directed Hausdorff: max over samples of `from` of the distance to the polylines `to`. */
function directed(from: readonly P[][], to: readonly P[][]): number {
  let worst = 0;
  for (const run of from) {
    for (const p of sample(run, SAMPLE_MM)) {
      let best = Infinity;
      for (const t of to) {
        if (t.length === 1) best = Math.min(best, Math.hypot(p.x - t[0]!.x, p.y - t[0]!.y));
        for (let i = 1; i < t.length && best > 0; i++) {
          best = Math.min(best, pointSegDist(p, t[i - 1]!, t[i]!));
        }
      }
      worst = Math.max(worst, best);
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

const f2 = (n: number): string => n.toFixed(2);

/**
 * Compare two plans (each in its own coordinates; both are re-centred on their stitch bounding-box
 * centre). `maxStitchParamMM` is the largest configured stitch length in the design.
 */
export function comparePlans(
  caseName: string,
  ours: StitchPlan,
  ink: StitchPlan,
  maxStitchParamMM: number,
  tol: Tolerances = TOLERANCES,
): ComparisonResult {
  const o = recentre(ours);
  const k = recentre(ink);
  const om = metrics(o);
  const km = metrics(k);
  const hausdorffMM = hausdorff(o, k);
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
  return { case: caseName, ours: om, ink: km, hausdorffMM, pass: failures.length === 0, failures };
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

/**
 * Our plan for a case: every stroke through stitchStroke, then assemblePlan with defaults.
 * Satin elements are skipped here: the satin comparison against Ink/Stitch is added in Task 12.
 */
export function ourPlan(caseName: string): { plan: StitchPlan; maxStitchParamMM: number } {
  const strokes = loadFixture(caseName).elements.filter(
    (e): e is FixtureStroke => e.kind === 'stroke',
  );
  const groups = strokes.flatMap((s) => stitchStroke(s.polylines, s.params, s.color));
  const maxStitchParamMM = Math.max(
    0,
    ...strokes.filter((s) => s.params.method === 'running').flatMap((s) => s.params.stitchLengthMM),
  );
  return { plan: assemblePlan(groups), maxStitchParamMM };
}

export function compareToInkstitch(caseName: string): ComparisonResult {
  const { plan, maxStitchParamMM } = ourPlan(caseName);
  return comparePlans(caseName, plan, loadInkPlan(caseName), maxStitchParamMM);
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
    `${result.case}: ${result.pass ? 'PASS' : 'FAIL'}   hausdorff ${f2(result.hausdorffMM)} mm`,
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
