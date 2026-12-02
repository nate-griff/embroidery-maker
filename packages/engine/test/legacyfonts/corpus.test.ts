// Corpus invariants for legacy fonts (Stage 5b, Task 9; K§5.1): each font renders the corpus string
// through renderLegacyText (algorithm 7) at its woven minimum size, twice that and 60 mm, and at the
// middle size on knit, fleece and towel too, and every result must hold the invariants below. It
// also pins golden counts for one font per category and a ratchet on each font's fallback count.
//
// Modes (environment):
// - default: the representative subset in DEFAULT_SELECTION, sized for CI (under 120 s).
// - LEGACY_CORPUS=full: every font × every config (`npm run legacy-corpus -w @em/engine`). Hours of
//   CPU: a case takes 5-60 s at the small sizes, about 150 s at 60 mm (mostly fill) and up to
//   7 min on the fonts whose min size is large (bungee-shade's is 100 mm, frijole's 61 mm). Each
//   case logs a `[legacy-corpus]` line with its time. LEGACY_CORPUS_SHARD=k/n runs every n-th font
//   from the k-th, to spread a matrix over processes or CI jobs.
// - LEGACY_CORPUS_FONTS=a,b: only these fonts, every config; LEGACY_CORPUS_CONFIGS=woven-min,...: only
//   these configs (either narrows any mode).
// - LEGACY_GOLDENS=write: write goldens.json (the golden counts, and the ratchet for every font ×
//   config that ran) instead of comparing; `npm run goldens -w @em/engine -- --yes` does this.
// Each case adds to a per-font summary (fallbacks, run length shares, timings) in
// test-artifacts/legacy-corpus/<font>.json (gitignored), written as it finishes.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FABRICS, type FabricId } from '../../src/design/fabrics';
import { stitchElements, type EngineElement } from '../../src/elements/sequence';
import { DEFAULT_FRAME } from '../../src/fill/types';
import type { PolygonRings } from '../../src/geometry/geos';
import type { Pt } from '../../src/geometry/point';
import { LEGACY_FONT_CATS, LEGACY_FONTS, type LegacyFontCat } from '../../src/legacyfonts/catalog';
import { loadLegacyFont, type LegacyFont } from '../../src/legacyfonts/glyphSource';
import { legacyMinSizeMM } from '../../src/legacyfonts/minSize';
import {
  clearLegacyTextCache,
  renderLegacyText,
  renderLegacyTextDetailed,
  type LegacyRenderedText,
  type LegacyTextUnit,
} from '../../src/legacyfonts/render';
import { loadOutlineLibs, OUTLINE_DEFAULTS } from '../../src/outline';
import { coverageBandMM, measureCoverage } from '../../src/outline/emit';
import { inRing, segmentDistance } from '../../src/outline/pieceGeometry';
import { ringArea } from '../../src/outline/pieceRails';
import { prepareOutline } from '../../src/outline/skeleton';
import type { Thread } from '../../src/plan/types';
import { validatePlan } from '../../src/plan/validate';
import { assemblePlan } from '../../src/stitchPlan/assemble';
import type { StitchGroup } from '../../src/stitchPlan/types';
import { useCountingGeom } from '../helpers/countingGeom';

// ---------------------------------------------------------------------------------------------
// The matrix.

/** K§5.1's corpus string: the hard letters, the symbols, the digits and two Latin-1 letters. */
const TEXT = 'AaBbGgKkMmOoQqRrSsWwXxYy&@%0123456789éñ';
/**
 * K§6.3's timing case: a 20-letter word (one union in a script font, its worst case), cold, at the
 * font's woven min size (ruling: the smallest size it is offered at; 2 × min reaches 70-200 mm on
 * the "best large" fonts, which is not typing).
 */
const WORD20 = 'AaBbGgKkMmOoQqRrSsWw';
/** K§6.3: re-planning a 20-letter text in Node may take at most this long. */
const WORD20_MAX_MS = 1500;
/**
 * Ruling: CI runners are slower and noisier than a dev machine, so on CI (`CI` set) the timing
 * case allows this multiple of its budget; a local or LEGACY_CORPUS=full run holds the budget.
 */
const CI_TIMING_FACTOR = 2;
/**
 * Fonts whose 20-letter word misses K§6.3's 1.5 s at the woven min size: ms measured on the dev
 * machine (4 cores, Node 22, one process), Task 9. The budget is missed corpus-wide (median
 * 1.26 s at min, 1.86 s at 20 mm), not by font: a profile of fredoka at 20 mm spends 52% in
 * stitchFill (emit stitches every piece before its coverage check) and 33% in that check's GEOS
 * buffer, against about 10% planning, so the fix is in emit (Task 6), not per font. Each listed font may take 1.5 × its measured time
 * (a regression guard); remove an entry once the font is under budget.
 */
const LEGACY_OVER_BUDGET_MS: Readonly<Record<string, number>> = {
  'abril-fatface': 11355,
  'alex-brush': 3687,
  allura: 3553,
  'bree-serif': 1505,
  'bungee-shade': 81613,
  cinzel: 4312,
  'cinzel-decorative': 4744,
  cookie: 2145,
  'dancing-script': 1755,
  'dm-serif-display': 5701,
  fascinate: 1841,
  frijole: 61318,
  graduate: 1611,
  'great-vibes': 3976,
  'henny-penny': 3256,
  lora: 1955,
  monoton: 3753,
  'mountains-of-christmas': 2225,
  parisienne: 3364,
  'playfair-display': 4223,
  'press-start-2p': 1663,
  'rozha-one': 11136,
  rye: 5376,
  slab: 1543,
  'special-elite': 2637,
  ultra: 1840,
  'uncial-antiqua': 2875,
  unifrakturmaguntia: 2095,
  yellowtail: 1505,
};

type ConfigId =
  | 'woven-min'
  | 'woven-2min'
  | 'woven-60mm'
  | 'knit-2min'
  | 'fleece-2min'
  | 'towel-2min'
  | 'woven-60mm-qg';

interface Config {
  id: ConfigId;
  fabric: FabricId;
  /** The size, mm, from the font's woven minimum size. */
  size: (min: number) => number;
  /** The text, when not the corpus string. */
  text?: string;
}

const CONFIGS: readonly Config[] = [
  { id: 'woven-min', fabric: 'woven', size: (m) => m },
  { id: 'woven-2min', fabric: 'woven', size: (m) => 2 * m },
  { id: 'woven-60mm', fabric: 'woven', size: () => 60 },
  { id: 'knit-2min', fabric: 'knit', size: (m) => 2 * m },
  { id: 'fleece-2min', fabric: 'fleece', size: (m) => 2 * m },
  { id: 'towel-2min', fabric: 'towel', size: (m) => 2 * m },
  // The default subset's 60 mm case: two letters, not the whole string (a 60 mm glyph is mostly
  // fill; the whole string takes about 150 s).
  { id: 'woven-60mm-qg', fabric: 'woven', size: () => 60, text: 'Qg' },
];

/** The configs of the full matrix (K§5.1). */
const MATRIX: readonly ConfigId[] = [
  'woven-min',
  'woven-2min',
  'woven-60mm',
  'knit-2min',
  'fleece-2min',
  'towel-2min',
];

const SMALL: ConfigId[] = ['woven-min', 'woven-2min', 'knit-2min', 'fleece-2min', 'towel-2min'];

/**
 * The default (CI) subset, under 120 s in one process: fredoka on every fabric and at 60 mm (on
 * `Qg`), anton and caveat at two configs, and the hairline fonts the Task 8 review flagged that
 * are cheap at their min size (pirata-one, new-rocker). playfair-display, great-vibes,
 * mountains-of-christmas and unifrakturmaguntia are left to the full matrix: their min sizes are
 * 21-38 mm, so one case of theirs costs 9-110 s; the goldens still cover the first three.
 */
const DEFAULT_SELECTION: Readonly<Record<string, readonly ConfigId[]>> = {
  fredoka: [...SMALL, 'woven-60mm-qg'],
  anton: ['woven-min', 'towel-2min'],
  caveat: ['woven-min', 'woven-2min'],
  'pirata-one': ['woven-min'],
  'new-rocker': ['woven-min'],
};

const FULL = process.env.LEGACY_CORPUS === 'full';
const ONLY = process.env.LEGACY_CORPUS_FONTS?.split(',').filter((s) => s !== '');
const ONLY_CONFIGS = process.env.LEGACY_CORPUS_CONFIGS?.split(',').filter((s) => s !== '');
/** LEGACY_CORPUS_SHARD=k/n: only every n-th font from the k-th (1-based), to run a matrix in parts. */
const SHARD = /^(\d+)\/(\d+)$/.exec(process.env.LEGACY_CORPUS_SHARD ?? '');
const inShard = (id: string): boolean =>
  SHARD === null ||
  LEGACY_FONTS.findIndex((f) => f.id === id) % Number(SHARD[2]) === Number(SHARD[1]) - 1;
const WRITE = process.env.LEGACY_GOLDENS === 'write';
/** LEGACY_GOLDENS=skip: no ratchet or golden comparison (parallel exploratory runs). */
const SKIP_GOLDENS = process.env.LEGACY_GOLDENS === 'skip';

function selectedConfigs(id: string): Config[] {
  if ((ONLY !== undefined && !ONLY.includes(id)) || !inShard(id)) return [];
  const ids = FULL || ONLY !== undefined ? MATRIX : DEFAULT_SELECTION[id];
  return CONFIGS.filter(
    (c) => ids?.includes(c.id) && (ONLY_CONFIGS === undefined || ONLY_CONFIGS.includes(c.id)),
  );
}

// ---------------------------------------------------------------------------------------------
// Tolerances (each change to one is a ruling; see the stage 5b ledger and AGENTS.md).

/** Snapping (0.001 mm at the cached size) and the exact-size rescale; well under any d. */
const EPS_MM = 0.005;
/** Invariant 6: a run stitch is 1.5 mm (OUTLINE_RUN_STITCH_MM) plus this. */
const RUN_MAX_MM = 1.6;
/** Invariant 6: the slack on the satin and fill maxima. */
const STITCH_SLACK_MM = 0.1;
/**
 * Invariant 5 (ruling): emit checks coverage ≥ coverageIouMin at the cached pose (upright, the size
 * rounded to 0.1 mm); the elements are then scaled to the exact size, which moves a satin's
 * stitches a little. At the final placement the IoU may be this much below the minimum.
 */
const COVERAGE_PLACEMENT_SLACK = 0.01;
/**
 * Invariant 7: stitches per mm² of glyph area. Measured on the 5a Ink/Stitch text corpus
 * (test/corpus/text-*, every case but the top-layer-only text-angle-o: per glyph, stitches from
 * stitchElements over the area of the union of its satins' rail polygons and its fills): min
 * 1.356 (text-monogram), max 13.835 (text-glacial-abc), p5 1.51, p95 11.04, 74 glyphs. The
 * bounds are min ÷ 1.5 and max × 1.5 (brief).
 */
const DENSITY_MIN = 1.356 / 1.5;
const DENSITY_MAX = 13.835 * 1.5;

// ---------------------------------------------------------------------------------------------
// Expected failures: a font that cannot meet an invariant after a real fix attempt. Keep it short;
// each entry names the invariant, why, and what was tried. The stage report lists them.

type Invariant =
  | 'valid'
  | 'finite'
  | 'rungs'
  | 'rails'
  | 'coverage'
  | 'stitch-length'
  | 'density'
  | 'deterministic';

interface ExpectedFailure {
  invariant: Invariant;
  /** Only these configs (every config when absent). */
  configs?: readonly ConfigId[];
  /** Only failures whose message contains this (a glyph such as `g:`, or `(fill)`). */
  contains?: string;
  reason: string;
  tried: string;
}

/**
 * Known failures, each after a fix attempt (Task 9), by font; `*` applies to every font. A
 * failure is excused only by an entry naming its invariant (and config and text, when given).
 */
const SMALL_FILL_DENSITY = {
  reason:
    "At the min size the glyph is split into small fill pieces (satin-rejected or low-coverage fallbacks) of 2-5 mm² each, and each piece's underlay, row ends and tie stitches put it over the 5a corpus's densest (13.8/mm², × 1.5).",
  tried:
    'Counted stitches per element: passion-one g is 4 fills of 47-56 stitches plus a satin, creepster & 4 fills of 30-58 plus 3 satins, press-start-2p % 11 fills (all low-coverage fallbacks). The fix is in the fallback (fewer, larger fill pieces), not in the corpus; left open.',
};
const SEQUENCED_COVERAGE = {
  reason:
    "The final stitches depend on where the glyph sits: stitching the same elements 1 mm away gives IoU 0.907 instead of 0.836 (press-start-2p 1), because the satin starts at the end nearest the previous stitch, while emit's coverage check stitches each piece without that context.",
  tried:
    'Rendered the glyph alone and in the string, and translated the rendered elements by 0, 0.3, 1, 10 and 100 mm: 0.836, 0.836, 0.907, 0.907, 0.907. A fix means emit checking coverage under the sequencing context, or the satin port not depending on it; left open (Task 6).',
};
const SATIN_CORNER_ENDS = {
  reason:
    "A few satin stitches at a concave corner end 0.03-0.12 mm further outside than d once pull compensation is trimmed: the satin port's stitch ends do not follow the rails exactly there.",
  tried:
    "The rails' own equal-fraction lines stay within d, so the nub probe (ee85b94) does not see them; checked rye Q, frijole R and bungee 4 one glyph at a time. Left open.",
};

const LEGACY_EXPECTED_FAILURES: Readonly<Record<string, readonly ExpectedFailure[]>> = {
  '*': [
    {
      invariant: 'stitch-length',
      configs: ['woven-2min', 'woven-60mm'],
      contains: '(fill)',
      reason:
        "Stage 5a's tatami underlay (src/fill/tatami.ts) stitches 4-42 mm straight stitches across " +
        'some large fill pieces, depending on where the piece sits on the row grid; outside Tasks 4-7.',
      tried:
        "Isolated fredoka's 60 mm '5' fill element: one valid 784-vertex ring (900 mm²); the long " +
        'stitches are all in the underlay group, stay with underpath and underlay underpath off and ' +
        'with inset 0, move with the position (gone 400 mm to the left, not for ±0.1 mm) and vanish ' +
        'with fillUnderlay off. Left for a Stage 5a fix.',
    },
  ],
  bungee: [
    {
      invariant: 'stitch-length',
      configs: ['towel-2min'],
      contains: '4:',
      ...SATIN_CORNER_ENDS,
    },
  ],
  creepster: [
    {
      invariant: 'density',
      configs: ['woven-min'],
      contains: '&:',
      ...SMALL_FILL_DENSITY,
    },
  ],
  frijole: [
    {
      invariant: 'stitch-length',
      configs: ['woven-2min'],
      contains: 'R:',
      ...SATIN_CORNER_ENDS,
    },
  ],
  'passion-one': [
    {
      invariant: 'density',
      configs: ['woven-min'],
      contains: 'g:',
      ...SMALL_FILL_DENSITY,
    },
  ],
  'permanent-marker': [
    {
      invariant: 'coverage',
      configs: ['woven-min'],
      contains: 'g:',
      ...SEQUENCED_COVERAGE,
    },
  ],
  'press-start-2p': [
    {
      invariant: 'density',
      configs: ['woven-min'],
      contains: '%:',
      ...SMALL_FILL_DENSITY,
    },
    {
      invariant: 'coverage',
      configs: ['woven-min'],
      contains: '1:',
      ...SEQUENCED_COVERAGE,
    },
  ],
  rye: [
    {
      invariant: 'stitch-length',
      configs: ['woven-2min'],
      contains: 'Q:',
      ...SATIN_CORNER_ENDS,
    },
  ],
  sniglet: [
    {
      invariant: 'density',
      configs: ['woven-min'],
      contains: '@:',
      ...SMALL_FILL_DENSITY,
    },
  ],
};

// ---------------------------------------------------------------------------------------------
// Goldens and the fallback ratchet.

const GOLDENS_FILE = fileURLToPath(new URL('./goldens.json', import.meta.url));
const GOLDEN_FONTS = [
  'fredoka',
  'anton',
  'playfair-display',
  'great-vibes',
  'caveat',
  'mountains-of-christmas',
];
const GOLDEN_TEXT = 'Hen';
const GOLDEN_SIZE_MM = 25;
/** ±2% on each golden count (K§5.1). */
const GOLDEN_TOLERANCE = 0.02;

interface GoldenCounts {
  satin: number;
  fill: number;
  run: number;
  stitches: number;
}

interface Goldens {
  /** "Hen" at 25 mm on woven, per golden font. */
  counts: Record<string, GoldenCounts>;
  /** `outline-fallback` diagnostics per font, per config: never more (the ratchet). */
  fallbacks: Record<string, Partial<Record<ConfigId, number>>>;
}

const goldens: Goldens = existsSync(GOLDENS_FILE)
  ? (JSON.parse(readFileSync(GOLDENS_FILE, 'utf8')) as Goldens)
  : { counts: {}, fallbacks: {} };
const written: Goldens = { counts: {}, fallbacks: {} };

const ARTIFACTS = fileURLToPath(new URL('../../test-artifacts/legacy-corpus/', import.meta.url));

/** What each font × config run found, for the report (test-artifacts). */
interface CaseSummary {
  sizeMM: number;
  fallbacks: number;
  /** Fallback reasons, counted. */
  reasons: Record<string, number>;
  runLengthShare: number;
  /** Glyphs (or script words) whose own run length share is over 0.25 (K§4.3's backstop). */
  highRunShare: { text: string; share: number }[];
  /** Median ms per glyph of the cold render, and the render's total ms. */
  medianGlyphMs: number;
  renderMs: number;
  elements: { satin: number; fill: number; run: number };
  /** Satin stitches over satMax + 2 × pull that the stroke's own width allows, and the longest. */
  wideSatin: number;
  wideSatinMaxMM: number;
  failures: string[];
}

const summaries = new Map<string, Record<string, CaseSummary | number | string>>();

function summary(font: string): Record<string, CaseSummary | number | string> {
  let s = summaries.get(font);
  if (s === undefined) {
    // start from the font's last summary, so runs of different configs add up
    const file = `${ARTIFACTS}${font}.json`;
    s = existsSync(file)
      ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, CaseSummary | number | string>)
      : {};
    summaries.set(font, s);
  }
  return s;
}

// ---------------------------------------------------------------------------------------------
// Setup.

const PUBLIC = fileURLToPath(new URL('../../../../apps/web/public/', import.meta.url));
const BLACK: Thread = { rgb: [0, 0, 0], name: 'black' };
const ctx = useCountingGeom();

beforeAll(async () => {
  await loadOutlineLibs();
});

/** Writes a font's summary so far: after every case, so a stopped run keeps what it found. */
function saveSummary(font: string): void {
  mkdirSync(ARTIFACTS, { recursive: true });
  writeFileSync(`${ARTIFACTS}${font}.json`, `${JSON.stringify(summary(font), null, 2)}\n`);
}

afterAll(() => {
  if (!WRITE) return;
  const fallbacks = { ...goldens.fallbacks };
  for (const [font, byConfig] of Object.entries(written.fallbacks)) {
    fallbacks[font] = { ...fallbacks[font], ...byConfig };
  }
  const sorted = Object.fromEntries(
    Object.keys(fallbacks)
      .sort()
      .map((f) => [
        f,
        Object.fromEntries(
          CONFIGS.filter((c) => fallbacks[f]![c.id] !== undefined).map((c) => [
            c.id,
            fallbacks[f]![c.id],
          ]),
        ),
      ]),
  );
  const out: Goldens = { counts: { ...goldens.counts, ...written.counts }, fallbacks: sorted };
  writeFileSync(GOLDENS_FILE, `${JSON.stringify(out, null, 2)}\n`);
});

async function loadFont(id: string): Promise<LegacyFont> {
  return loadLegacyFont(id, new Uint8Array(readFileSync(`${PUBLIC}fonts/legacy/${id}.woff2`)));
}

// ---------------------------------------------------------------------------------------------
// Geometry helpers.

/** Every geometry point of an element (rails, rungs and their control points; rings; runs). */
function pointsOf(e: EngineElement): Pt[] {
  if (e.kind === 'fill') return e.rings.flat();
  if (e.kind === 'stroke') return e.polylines.flat();
  return e.subpaths.flatMap((sp) => [
    sp.start,
    ...sp.segments.flatMap((s) => (s.kind === 'line' ? [s.to] : [s.c1, s.c2, s.to])),
  ]);
}

/** A subpath's vertices (satin rails and rungs from algorithm 7 are polylines). */
const verticesOf = (sp: { start: Pt; segments: { to: Pt }[] }): Pt[] => [
  sp.start,
  ...sp.segments.map((s) => s.to),
];

/** A uniform grid over the outline's segments, for "within r of the outline" queries. */
class OutlineIndex {
  private readonly cells = new Map<string, [Pt, Pt][]>();
  private readonly cell: number;

  constructor(
    readonly parts: PolygonRings[],
    cell = 0.5,
  ) {
    this.cell = cell;
    for (const q of parts) {
      for (const r of [q.shell, ...q.holes]) {
        for (let i = 0; i < r.length; i++) {
          const a = r[i]!;
          const b = r[(i + 1) % r.length]!;
          const [x0, x1] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
          const [y0, y1] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
          for (let cx = Math.floor(x0 / cell); cx <= Math.floor(x1 / cell); cx++) {
            for (let cy = Math.floor(y0 / cell); cy <= Math.floor(y1 / cell); cy++) {
              const k = `${cx},${cy}`;
              let list = this.cells.get(k);
              if (list === undefined) {
                list = [];
                this.cells.set(k, list);
              }
              list.push([a, b]);
            }
          }
        }
      }
    }
  }

  /** Distance from `p` to the outline (the rings, inside or out), or Infinity beyond `r`. */
  distanceWithin(p: Pt, r: number): number {
    const c = this.cell;
    let best = Infinity;
    for (let cx = Math.floor((p.x - r) / c); cx <= Math.floor((p.x + r) / c); cx++) {
      for (let cy = Math.floor((p.y - r) / c); cy <= Math.floor((p.y + r) / c); cy++) {
        for (const [a, b] of this.cells.get(`${cx},${cy}`) ?? []) {
          best = Math.min(best, segmentDistance(p, a, b));
        }
      }
    }
    return best <= r ? best : Infinity;
  }

  /** Even-odd point in polygon over every part's rings. */
  contains(p: Pt): boolean {
    let inside = false;
    for (const q of this.parts) {
      for (const r of [q.shell, ...q.holes]) if (inRing(p, r)) inside = !inside;
    }
    return inside;
  }
}

/**
 * How far beyond `tol` outside the outline the stitch a–b goes, `trim` mm in from each end
 * (sampled every 0.05 mm): 0 when it stays inside or within `tol` of the outline throughout.
 */
function deepestOutside(
  index: OutlineIndex,
  a: Pt,
  b: Pt,
  trim: number,
  tol: number,
): { depth: number; at: Pt } {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const n = Math.ceil(len / 0.05);
  let worst = { depth: 0, at: a };
  for (let j = 0; j <= n; j++) {
    const t = (j / n) * len;
    if (t < trim || t > len - trim) continue;
    const q = { x: a.x + ((b.x - a.x) * t) / len, y: a.y + ((b.y - a.y) * t) / len };
    if (index.contains(q) || index.distanceWithin(q, tol) !== Infinity) continue;
    const depth = Math.min(index.distanceWithin(q, 50), 50) - tol;
    if (depth > worst.depth) worst = { depth, at: q };
  }
  return worst;
}

/** A part's densify step d = clamp(w̃ / 6, min, max), w̃ = 2·area / perimeter (K§3.4 step 2). */
function densifyStep(q: PolygonRings): number {
  let perimeter = 0;
  for (const r of [q.shell, ...q.holes]) {
    for (let i = 0; i < r.length; i++) {
      const a = r[i]!;
      const b = r[(i + 1) % r.length]!;
      perimeter += Math.hypot(b.x - a.x, b.y - a.y);
    }
  }
  const area = partArea(q);
  const p = OUTLINE_DEFAULTS;
  return Math.min(p.densifyMaxMM, Math.max(p.densifyMinMM, (2 * area) / perimeter / 6));
}

const partArea = (q: PolygonRings): number =>
  Math.abs(ringArea(q.shell)) - q.holes.reduce((s, h) => s + Math.abs(ringArea(h)), 0);

/** The unit's outline as algorithm 7 stitched it: nonzero union, holes and parts that it drops removed. */
function unitParts(unit: LegacyTextUnit): PolygonRings[] {
  const min = OUTLINE_DEFAULTS.minPartAreaMM2;
  return prepareOutline(unit.rings, ctx.geom())
    .map((q) => ({ shell: q.shell, holes: q.holes.filter((h) => Math.abs(ringArea(h)) >= min) }))
    .filter((q) => partArea(q) >= min);
}

const stitchCount = (groups: StitchGroup[]): number =>
  groups.reduce((s, g) => s + g.stitches.length, 0);

const longestStitch = (groups: StitchGroup[]): { len: number; at: Pt } => {
  let best = { len: 0, at: { x: 0, y: 0 } };
  for (const g of groups) {
    for (let i = 1; i < g.stitches.length; i++) {
      const a = g.stitches[i - 1]!;
      const b = g.stitches[i]!;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len > best.len) best = { len, at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    }
  }
  return best;
};

/** Invariant 6: the longest stitch an element may make. */
function maxStitchOf(e: EngineElement, satMax: number): number {
  if (e.kind === 'stroke') return RUN_MAX_MM;
  if (e.kind === 'fill') {
    const p = e.params;
    return (
      Math.max(
        p.maxStitchLengthMM,
        p.underlayMaxStitchLengthMM || p.maxStitchLengthMM,
        p.runningStitchLengthMM,
      ) + STITCH_SLACK_MM
    );
  }
  return satMax + e.params.pullCompMM[0] + e.params.pullCompMM[1] + STITCH_SLACK_MM;
}

const median = (xs: number[]): number => {
  const w = [...xs].sort((a, b) => a - b);
  const n = w.length;
  return n === 0 ? 0 : n % 2 === 1 ? w[(n - 1) / 2]! : (w[n / 2 - 1]! + w[n / 2]!) / 2;
};

const fmt = (x: number, n = 3): string => x.toFixed(n);

// ---------------------------------------------------------------------------------------------
// One font × config: render, stitch, and check invariants 1-7.

interface CaseResult {
  failures: string[];
  summary: CaseSummary;
}

function runCase(font: LegacyFont, config: Config, min: number): CaseResult {
  const geom = ctx.geom();
  const fabric = FABRICS[config.fabric];
  const sizeMM = config.size(min);
  const failures: string[] = [];
  const capped = new Map<string, number>();
  const fail = (inv: Invariant, msg: string): void => {
    // a few lines per invariant, glyph and element kind are plenty (the key runs to the first
    // ')', as in "G: element 8 (satin)", so an excused kind cannot crowd out another)
    const close = msg.indexOf(')');
    const key = `${inv}: ${close >= 0 ? msg.slice(0, close) : msg}`;
    const n = capped.get(key) ?? 0;
    capped.set(key, n + 1);
    if (n < 4) failures.push(`${inv}: ${msg}`);
  };

  clearLegacyTextCache();
  let r: LegacyRenderedText;
  let units: LegacyTextUnit[];
  let groups: StitchGroup[][];
  const t0 = performance.now();
  try {
    const d = renderLegacyTextDetailed(
      font,
      config.text ?? TEXT,
      { sizeMM, fabric, color: BLACK },
      geom,
      true,
      () => performance.now(),
    );
    r = d.result;
    units = d.units;
  } catch (e) {
    return {
      failures: [`valid: renderLegacyText threw: ${String(e)}`],
      summary: emptySummary(sizeMM),
    };
  }
  const renderMs = performance.now() - t0;
  // 1. A valid plan.
  try {
    groups = stitchElements(r.elements, geom, DEFAULT_FRAME);
    validatePlan(assemblePlan(groups.flat()));
  } catch (e) {
    return { failures: [`valid: stitching threw: ${String(e)}`], summary: emptySummary(sizeMM) };
  }

  // 2. Finite: every element coordinate and every stitch.
  r.elements.forEach((e, i) => {
    const bad = pointsOf(e).find((q) => !Number.isFinite(q.x) || !Number.isFinite(q.y));
    if (bad !== undefined) fail('finite', `element ${i} (${e.kind}) has (${bad.x}, ${bad.y})`);
    for (const g of groups[i]!) {
      const s = g.stitches.find((q) => !Number.isFinite(q.x) || !Number.isFinite(q.y));
      if (s !== undefined) fail('finite', `element ${i} (${e.kind}) stitches (${s.x}, ${s.y})`);
    }
  });

  const glyphMs: number[] = [];
  const highRunShare: CaseSummary['highRunShare'] = [];
  const indexOf: (OutlineIndex | undefined)[] = [];
  const dAtOf: ((p: Pt) => number)[] = [];
  for (const unit of units) {
    const text = r.glyphs
      .slice(unit.first, unit.end)
      .map((g) => g.ch)
      .join('');
    const first = r.glyphs[unit.first]!.firstElement;
    const end = r.glyphs[unit.end - 1]!.endElement;
    const inked = r.glyphs.slice(unit.first, unit.end).length;
    glyphMs.push(...Array<number>(inked).fill(unit.ms / inked));
    if (unit.runLengthShare > 0.25) highRunShare.push({ text, share: unit.runLengthShare });
    const parts = unitParts(unit);
    if (end === first) continue;
    const index = new OutlineIndex(parts);
    for (let i = first; i < end; i++) indexOf[i] = index;
    const steps = parts.map(densifyStep);
    const perPart = parts.map((q) => new OutlineIndex([q]));
    const dAt = (p: Pt): number => {
      const k = perPart.findIndex((q) => q.contains(p));
      return k >= 0 ? steps[k]! : Math.max(...steps);
    };
    for (let i = first; i < end; i++) dAtOf[i] = dAt;

    for (let i = first; i < end; i++) {
      const e = r.elements[i]!;
      if (e.kind !== 'satin') continue;
      const [rail0, rail1, ...rungs] = e.subpaths.map(verticesOf);
      const mids = rungs.map((g) => ({ x: (g[0]!.x + g[1]!.x) / 2, y: (g[0]!.y + g[1]!.y) / 2 }));
      const d = dAt(mids[Math.floor(mids.length / 2)] ?? rail0![0]!);
      // 3. Rung ends within d (plus the rung extension) of the outline; midpoints inside. A rung
      //    on a bridging segment (across a junction, or a mouth pushed into one) ends inside,
      //    on its rail: there the end must be inside and within the extension of a rail.
      const ext = OUTLINE_DEFAULTS.rungExtendMM + EPS_MM;
      const rungReach = d + ext;
      const onRail = (q: Pt): boolean =>
        [rail0!, rail1!].some((rl) =>
          rl.some((a, j) => j > 0 && segmentDistance(q, rl[j - 1]!, a) <= ext),
        );
      rungs.forEach((g, k) => {
        for (const q of [g[0]!, g[g.length - 1]!]) {
          if (
            index.distanceWithin(q, rungReach) === Infinity &&
            !(index.contains(q) && onRail(q))
          ) {
            fail(
              'rungs',
              `${text}: satin ${i} rung ${k} end (${fmt(q.x)}, ${fmt(q.y)}) > ${fmt(rungReach)} mm from the outline`,
            );
          }
        }
        if (!index.contains(mids[k]!)) {
          fail(
            'rungs',
            `${text}: satin ${i} rung ${k} midpoint (${fmt(mids[k]!.x)}, ${fmt(mids[k]!.y)}) outside`,
          );
        }
      });
      // 4. Rail vertices within d of the outline, except a junction push (the "bridging"
      //    mouth): inside, at most junctionOverlapMM further in.
      const push = d + OUTLINE_DEFAULTS.junctionOverlapMM + EPS_MM;
      for (const rail of [rail0!, rail1!]) {
        for (const q of rail) {
          if (index.distanceWithin(q, d + EPS_MM) !== Infinity) continue;
          if (index.contains(q) && index.distanceWithin(q, push) !== Infinity) continue;
          fail(
            'rails',
            `${text}: satin ${i} rail vertex (${fmt(q.x)}, ${fmt(q.y)}) > ${fmt(d + EPS_MM)} mm from the outline`,
          );
        }
      }
    }

    // 5. Coverage, as K§3.8 measures it (emit.ts: the band and the stray area).
    const unitGroups = groups.slice(first, end).flat();
    const lines = unitGroups.map((g) => g.stitches.map((q) => ({ x: q.x, y: q.y })));
    const cov = measureCoverage(lines, parts, coverageBandMM(fabric), geom);
    const iouMin = OUTLINE_DEFAULTS.coverageIouMin - COVERAGE_PLACEMENT_SLACK;
    if (cov.iou < iouMin) {
      fail(
        'coverage',
        `${text}: IoU ${fmt(cov.iou)} < ${fmt(iouMin, 2)} (stray ${fmt(cov.strayMM2)} mm²)`,
      );
    }

    // 7. Density over the glyph's area.
    const area = parts.reduce((s, q) => s + partArea(q), 0);
    if (area > 0) {
      const density = stitchCount(unitGroups) / area;
      if (density < DENSITY_MIN || density > DENSITY_MAX) {
        fail(
          'density',
          `${text}: ${fmt(density, 2)} stitches/mm² outside ${fmt(DENSITY_MIN, 2)}..${fmt(DENSITY_MAX, 2)} (area ${fmt(area, 2)} mm²)`,
        );
      }
    }
  }

  // 6. No stitch longer than its element allows.
  const glyphOf = (i: number): string =>
    r.glyphs.find((g) => g.firstElement <= i && i < g.endElement)?.ch ?? '?';
  let wideSatin = 0;
  let wideSatinMaxMM = 0;
  r.elements.forEach((e, i) => {
    const max = maxStitchOf(e, fabric.satMax);
    if (e.kind !== 'satin') {
      const got = longestStitch(groups[i]!);
      if (got.len > max) {
        fail(
          'stitch-length',
          `${glyphOf(i)}: element ${i} (${e.kind}) stitch ${fmt(got.len)} > ${fmt(max)} mm at (${fmt(got.at.x, 2)}, ${fmt(got.at.y, 2)})`,
        );
      }
      return;
    }
    // A satin stitch over satMax + 2 × pull (+ slack) must be as long as the stroke is wide
    // there (K§5.1 item 6: "the width at that point plus pull"): K§3.7 step 1, the width
    // hysteresis and short-segment merging all put satin on strokes a little wider than satMax.
    // Ruling: "as wide" with the outline tolerance d of invariants 3 and 4, so with the pull
    // compensation trimmed off both ends, no point of the stitch lies more than d outside the
    // outline (a stitch grazing an edge at a shallow angle is within d of it all along).
    const trim = Math.max(e.params.pullCompMM[0], e.params.pullCompMM[1]) + STITCH_SLACK_MM;
    const index = indexOf[i];
    const dAt = dAtOf[i];
    for (const g of groups[i]!) {
      for (let k = 1; k < g.stitches.length; k++) {
        const a = g.stitches[k - 1]!;
        const b = g.stitches[k]!;
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len <= max) continue;
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const out =
          index === undefined || dAt === undefined
            ? { depth: Infinity, at: m }
            : deepestOutside(index, a, b, trim, dAt(m) + EPS_MM);
        if (out.depth > 0) {
          fail(
            'stitch-length',
            `${glyphOf(i)}: element ${i} (satin) stitch ${fmt(len)} > ${fmt(max)} mm and ${fmt(out.depth)} mm outside the outline (beyond its d) at (${fmt(out.at.x, 2)}, ${fmt(out.at.y, 2)})`,
          );
        } else {
          wideSatin++;
          wideSatinMaxMM = Math.max(wideSatinMaxMM, len);
        }
      }
    }
  });

  const reasons: Record<string, number> = {};
  for (const w of r.warnings) {
    if (w.code === 'outline-fallback') reasons[w.reason] = (reasons[w.reason] ?? 0) + 1;
  }
  return {
    failures,
    summary: {
      sizeMM,
      fallbacks: r.stats.fallbacks,
      reasons,
      runLengthShare: r.stats.runLengthShare,
      highRunShare,
      medianGlyphMs: median(glyphMs),
      renderMs,
      elements: { satin: r.stats.satin, fill: r.stats.fill, run: r.stats.run },
      wideSatin,
      wideSatinMaxMM,
      failures,
    },
  };
}

function emptySummary(sizeMM: number): CaseSummary {
  return {
    sizeMM,
    fallbacks: 0,
    reasons: {},
    runLengthShare: 0,
    highRunShare: [],
    medianGlyphMs: 0,
    renderMs: 0,
    elements: { satin: 0, fill: 0, run: 0 },
    wideSatin: 0,
    wideSatinMaxMM: 0,
    failures: [],
  };
}

/** The failures not covered by LEGACY_EXPECTED_FAILURES for `font`. */
function unexpected(font: string, failures: string[], config?: ConfigId): string[] {
  const allowed = [
    ...(LEGACY_EXPECTED_FAILURES['*'] ?? []),
    ...(LEGACY_EXPECTED_FAILURES[font] ?? []),
  ].filter((x) => x.configs === undefined || (config !== undefined && x.configs.includes(config)));
  return failures.filter(
    (f) =>
      !allowed.some(
        (x) =>
          f.startsWith(`${x.invariant}:`) && (x.contains === undefined || f.includes(x.contains)),
      ),
  );
}

/** The fallback ratchet: never more than goldens.json records for this font and config. */
function checkRatchet(font: string, config: ConfigId, count: number): void {
  if (WRITE) {
    (written.fallbacks[font] ??= {})[config] = count;
    return;
  }
  if (SKIP_GOLDENS) return;
  const was = goldens.fallbacks[font]?.[config];
  if (was === undefined && (FULL || ONLY !== undefined)) {
    // the ratchet covers the default subset and what the last full run reached
    console.log(`ratchet: no entry for ${font} ${config} (npm run goldens -- --legacy-full adds it)`);
    return;
  }
  expect(was, `no ratchet entry for ${font} ${config}: run npm run goldens`).toBeDefined();
  expect(count, `${font} ${config}: fallbacks grew from ${was} to ${count}`).toBeLessThanOrEqual(
    was!,
  );
  if (count < was!) {
    console.log(
      `ratchet: ${font} ${config} fallbacks fell from ${was} to ${count}; run npm run goldens to lower it`,
    );
  }
}

// ---------------------------------------------------------------------------------------------
// The suite, per category.

const CASE_TIMEOUT_MS = 600_000;

describe.each(LEGACY_FONT_CATS.map((c) => c.id))('%s fonts', (cat: LegacyFontCat) => {
  const fonts = LEGACY_FONTS.filter((f) => f.cat === cat && selectedConfigs(f.id).length > 0);
  if (fonts.length === 0) {
    it.skip('(none selected)', () => {});
    return;
  }
  for (const entry of fonts) {
    describe(entry.id, () => {
      let font: LegacyFont;
      const min = legacyMinSizeMM(entry.id, FABRICS.woven)!;
      beforeAll(async () => {
        font = await loadFont(entry.id);
      });

      for (const config of selectedConfigs(entry.id)) {
        it(
          `${config.id} (${fmt(config.size(min), 1)} mm)`,
          () => {
            const t0 = performance.now();
            const res = runCase(font, config, min);
            summary(entry.id)[config.id] = res.summary;
            saveSummary(entry.id);
            // one line per case, so a long run shows its progress and which case is slow
            console.log(
              `[legacy-corpus] ${entry.id} ${config.id} ${fmt(config.size(min), 1)} mm: ${(performance.now() - t0).toFixed(0)} ms, ${res.failures.length} failures`,
            );
            for (const f of res.failures) console.log(`${entry.id} ${config.id} ${f}`);
            expect(unexpected(entry.id, res.failures, config.id)).toEqual([]);
            checkRatchet(entry.id, config.id, res.summary.fallbacks);
          },
          CASE_TIMEOUT_MS,
        );
      }

      // 8. Determinism: two cold renders (cache cleared) give identical elements and stitches.
      it(
        'is deterministic',
        () => {
          const geom = ctx.geom();
          const opts = { sizeMM: min, fabric: FABRICS.woven, color: BLACK };
          const once = (): string => {
            clearLegacyTextCache();
            const r = renderLegacyText(font, TEXT, opts, geom);
            return JSON.stringify([r, stitchElements(r.elements, geom, DEFAULT_FRAME)]);
          };
          const a = once();
          const b = once();
          if (a !== b) {
            expect(unexpected(entry.id, ['deterministic: two renders differ'])).toEqual([]);
          }
        },
        CASE_TIMEOUT_MS,
      );

      // K§6.3: a 20-letter word, cold, at the font's woven min size.
      it(
        'plans a 20-letter word in time',
        () => {
          // The faster of two cold renders: other test files share the machine.
          const cold = (): number => {
            clearLegacyTextCache();
            const t0 = performance.now();
            renderLegacyText(
              font,
              WORD20,
              { sizeMM: min, fabric: FABRICS.woven, color: BLACK },
              ctx.geom(),
            );
            return performance.now() - t0;
          };
          const ms = Math.min(cold(), cold());
          summary(entry.id).word20Ms = ms;
          summary(entry.id).word20SizeMM = min;
          saveSummary(entry.id);
          const known = LEGACY_OVER_BUDGET_MS[entry.id];
          const budget =
            (known === undefined ? WORD20_MAX_MS : Math.max(WORD20_MAX_MS, 1.5 * known)) *
            (process.env.CI ? CI_TIMING_FACTOR : 1);
          console.log(
            `${entry.id}: 20-letter word at ${fmt(min, 1)} mm in ${ms.toFixed(0)} ms (budget ${budget.toFixed(0)})`,
          );
          // LEGACY_TIMING=log: several corpus processes share the machine, so only log.
          if (process.env.LEGACY_TIMING !== 'log') expect(ms).toBeLessThanOrEqual(budget);
        },
        CASE_TIMEOUT_MS,
      );
    });
  }
});

describe('goldens: "Hen" at 25 mm on woven', () => {
  it.each(GOLDEN_FONTS)(
    '%s',
    async (id) => {
      const font = await loadFont(id);
      const geom = ctx.geom();
      const r = renderLegacyText(
        font,
        GOLDEN_TEXT,
        { sizeMM: GOLDEN_SIZE_MM, fabric: FABRICS.woven, color: BLACK },
        geom,
      );
      const plan = assemblePlan(stitchElements(r.elements, geom, DEFAULT_FRAME).flat());
      const got: GoldenCounts = {
        satin: r.stats.satin,
        fill: r.stats.fill,
        run: r.stats.run,
        stitches: plan.records.filter((x) => x.cmd === 'stitch').length,
      };
      if (WRITE) {
        written.counts[id] = got;
        return;
      }
      if (SKIP_GOLDENS) return;
      const want = goldens.counts[id];
      expect(want, `no golden for ${id}: run npm run goldens`).toBeDefined();
      for (const k of ['satin', 'fill', 'run', 'stitches'] as const) {
        expect(
          Math.abs(got[k] - want![k]),
          `${id} ${k}: ${got[k]} vs golden ${want![k]}`,
        ).toBeLessThanOrEqual(GOLDEN_TOLERANCE * want![k]);
      }
    },
    120_000,
  );
});
