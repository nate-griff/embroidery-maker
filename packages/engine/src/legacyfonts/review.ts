// The review view of legacy fonts (Stage 5b, Task 10): per-glyph stats and a three-pane SVG (outline,
// skeleton and pieces, stitches) of a word, for the review page (apps/web/review.html) and the CLI
// (scripts/review-fonts.ts). Reads what renderLegacyText produced and draws it; it stitches nothing
// itself. Original code (no upstream source). Not exported from the package index, so the main app
// never loads it.
import type { FabricPreset } from '../design/fabrics';
import type { Density } from '../design/types';
import { stitchElements } from '../elements/sequence';
import { DEFAULT_FRAME } from '../fill/types';
import type { Geom } from '../geometry/geos';
import type { Pt } from '../geometry/point';
import { analyseOutline, type Skeleton } from '../outline';
import { coverageBandMM, measureCoverage } from '../outline/coverage';
import type { OutlineParams } from '../outline/params';
import { planPieces, type OutlineMode, type Piece } from '../outline/pieces';
import { prepareOutline } from '../outline/skeleton';
import type { Thread } from '../plan/types';
import type { LegacyFont } from './glyphSource';
import { renderLegacyTextDetailed, type LegacyRenderedText } from './render';

export interface ReviewOptions {
  sizeMM: number;
  fabric: FabricPreset;
  mode?: OutlineMode;
  density?: Density;
  params?: Partial<OutlineParams>;
}

/** One row of the stats table / CSV. */
export interface GlyphReview {
  ch: string;
  parts: number;
  satin: number;
  fill: number;
  run: number;
  fallbacks: number;
  /** Coverage IoU of the glyph's stitches against its outline (K§3.8); null for a glyph with no ink. */
  iouMin: number | null;
  stitches: number;
  /** Time to stitch the glyph, ms; 0 when it was cached. */
  ms: number;
}

const COLOR: Thread = { rgb: [0, 0, 0], name: 'review' };

function renderOpts(o: ReviewOptions) {
  return {
    sizeMM: o.sizeMM,
    fabric: o.fabric,
    color: COLOR,
    ...(o.mode === undefined ? {} : { mode: o.mode }),
    ...(o.density === undefined ? {} : { density: o.density }),
    ...(o.params === undefined ? {} : { params: o.params }),
  };
}

/**
 * Stats for each non-space character of `text`, each stitched alone (so a row is one glyph, also
 * in a script font, whose words stitch as one outline). `clock` times the stitching, ms.
 */
export function reviewGlyphs(
  font: LegacyFont,
  text: string,
  opts: ReviewOptions,
  geom: Geom,
  clock: () => number,
): GlyphReview[] {
  const out: GlyphReview[] = [];
  for (const ch of [...text]) {
    if (/^\s$/u.test(ch)) continue;
    const { result, units } = renderLegacyTextDetailed(
      font,
      ch,
      renderOpts(opts),
      geom,
      true,
      clock,
    );
    const s = result.stats;
    const groups = stitchElements(result.elements, geom, DEFAULT_FRAME).flat();
    const unit = units[0];
    let iouMin: number | null = null;
    if (unit !== undefined) {
      const lines = groups.map((g) => g.stitches.map((q) => ({ x: q.x, y: q.y })));
      iouMin = measureCoverage(
        lines,
        prepareOutline(unit.rings, geom),
        coverageBandMM(opts.fabric),
        geom,
      ).iou;
    }
    out.push({
      ch,
      parts: s.parts,
      satin: s.satin,
      fill: s.fill,
      run: s.run,
      fallbacks: s.fallbacks,
      iouMin,
      stitches: groups.reduce((n, g) => n + g.stitches.length, 0),
      ms: units.reduce((n, u) => n + u.ms, 0),
    });
  }
  return out;
}

/** Everything the three panes draw, mm. */
export interface WordView {
  rendered: LegacyRenderedText;
  /** The outline as stitched, one ring list per unit. */
  outline: Pt[][][];
  skeletons: Skeleton[];
  pieces: Piece[];
  /** Each stitch group as a polyline. */
  stitches: Pt[][];
}

export function reviewWord(
  font: LegacyFont,
  text: string,
  opts: ReviewOptions,
  geom: Geom,
  clock?: () => number,
): WordView {
  const { result, units } = renderLegacyTextDetailed(
    font,
    text,
    renderOpts(opts),
    geom,
    true,
    clock,
  );
  const skeletons = units.map((u) => analyseOutline(u.rings, geom, opts.params));
  const pieces = skeletons.flatMap((sk) =>
    planPieces(
      sk,
      { satMaxMM: opts.fabric.satMax, mode: opts.mode ?? 'auto', params: opts.params ?? {} },
      geom,
    ),
  );
  const stitches = stitchElements(result.elements, geom, DEFAULT_FRAME)
    .flat()
    .map((g) => g.stitches.map((q) => ({ x: q.x, y: q.y })));
  return { rendered: result, outline: units.map((u) => u.rings), skeletons, pieces, stitches };
}

// ---------------------------------------------------------------------------------------------
// SVG.

export const PANE_COLORS = {
  outline: '#b5b5b5',
  satin: '#2563eb',
  fill: '#16a34a',
  run: '#dc2626',
  node: '#111111',
  rung: '#7c9cf0',
  stitch: '#222222',
} as const;

const n = (v: number): string => String(Math.round(v * 1000) / 1000);
const pathOf = (rings: Pt[][]): string =>
  rings
    .filter((r) => r.length > 1)
    .map((r) => `M${r.map((p) => `${n(p.x)} ${n(p.y)}`).join('L')}Z`)
    .join('');
const lineOf = (pts: Pt[]): string => `M${pts.map((p) => `${n(p.x)} ${n(p.y)}`).join('L')}`;

function boundsOf(view: WordView): [number, number, number, number] {
  const b = view.rendered.boundsMM;
  if (b !== null) return b;
  return [0, 0, 10, 10];
}

/** The outline pane's shapes. */
function outlineSvg(view: WordView, fill: string, opacity: number): string {
  const d = pathOf(view.outline.flat());
  return d === ''
    ? ''
    : `<path d="${d}" fill="${fill}" fill-opacity="${opacity}" fill-rule="evenodd"/>`;
}

/**
 * The skeleton pane. Its satin, fill and run colours are the planned pieces (planPieces), before
 * emit's fallbacks, so a piece that falls back to a fill or a run when stitched still shows as
 * planned here; the stitches pane shows what ships (#62). The pane's label says so.
 */
function skeletonSvg(view: WordView): string {
  const parts: string[] = [outlineSvg(view, PANE_COLORS.outline, 0.35)];
  for (const p of view.pieces) {
    if (p.kind === 'satin') {
      const mid = p.rails[0].map((a, i) => {
        const b = p.rails[1][Math.min(i, p.rails[1].length - 1)]!;
        return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      });
      for (const [a, b] of p.rungs) {
        parts.push(
          `<path d="M${n(a.x)} ${n(a.y)}L${n(b.x)} ${n(b.y)}" stroke="${PANE_COLORS.rung}" stroke-width="0.08" fill="none" data-rung="1"/>`,
        );
      }
      parts.push(
        `<path d="${lineOf(mid)}" stroke="${PANE_COLORS.satin}" stroke-width="0.25" fill="none" data-limb="satin"/>`,
      );
    } else if (p.kind === 'fill') {
      parts.push(
        `<path d="${pathOf(p.rings)}" fill="${PANE_COLORS.fill}" fill-opacity="0.35" stroke="${PANE_COLORS.fill}" stroke-width="0.12" fill-rule="evenodd" data-limb="fill"/>`,
      );
    } else {
      parts.push(
        `<path d="${lineOf(p.polyline)}" stroke="${PANE_COLORS.run}" stroke-width="0.25" fill="none" data-limb="run"/>`,
      );
    }
  }
  for (const sk of view.skeletons) {
    for (const part of sk.parts) {
      for (const node of part.nodes) {
        parts.push(
          `<circle cx="${n(node.center.x)}" cy="${n(node.center.y)}" r="0.35" fill="${PANE_COLORS.node}" data-node="1"/>`,
        );
      }
    }
  }
  return parts.join('');
}

function stitchesSvg(view: WordView): string {
  const d = view.stitches
    .filter((l) => l.length > 1)
    .map(lineOf)
    .join('');
  return d === ''
    ? ''
    : `<path d="${d}" stroke="${PANE_COLORS.stitch}" stroke-width="0.08" fill="none" data-stitches="1"/>`;
}

/**
 * The word as one SVG, mm units: the outline in grey, the skeleton (limbs by kind, nodes, rungs) and
 * the stitches, side by side in three panes of the same scale.
 */
export function reviewSvg(view: WordView): string {
  const [x0, y0, x1, y1] = boundsOf(view);
  const m = 2;
  const w = x1 - x0 + 2 * m;
  const h = y1 - y0 + 2 * m + 3;
  const panes: [string, string, string][] = [
    ['outline', 'outline', outlineSvg(view, PANE_COLORS.outline, 1)],
    ['skeleton', 'skeleton (planned pieces)', skeletonSvg(view)],
    ['stitches', 'stitches', stitchesSvg(view)],
  ];
  const body = panes
    .map(([name, label, shapes], i) => {
      const dx = i * w - x0 + m;
      const dy = -y0 + m + 3;
      return (
        `<g data-pane="${name}"><text x="${n(i * w + m)}" y="2" font-size="2" fill="#666">${label}</text>` +
        `<g transform="translate(${n(dx)} ${n(dy)})">${shapes}</g></g>`
      );
    })
    .join('');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(3 * w)} ${n(h)}" ` +
    `width="${n(3 * w * 4)}" height="${n(h * 4)}" style="background:#fff">${body}</svg>`
  );
}

/** The columns of stats.csv, in order. */
export const CSV_HEADER =
  'font,cat,glyph,parts,satin,fill,run,fallbacks,iou_min,stitches,ms,min_size_woven';

/** One CSV row; a comma, quote or newline in a field is quoted. */
export function csvRow(
  font: string,
  cat: string,
  g: GlyphReview,
  minSizeWoven: number | null,
): string {
  const f = (s: string): string => (/[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  return [
    f(font),
    f(cat),
    f(g.ch),
    g.parts,
    g.satin,
    g.fill,
    g.run,
    g.fallbacks,
    g.iouMin === null ? '' : g.iouMin.toFixed(3),
    g.stitches,
    Math.round(g.ms),
    minSizeWoven === null ? '' : minSizeWoven.toFixed(1),
  ].join(',');
}
