# Stage 5b: Legacy fonts and satin from outlines, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to carry out this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The 76 legacy fonts produce valid stitch plans from their real glyph outlines through algorithm 7 (satin
from outlines, with fill as the fallback), and the design check warns below each font's safe minimum size.

**Architecture:**

- The legacy WOFF2 files ship byte-identical. fontkit reads them lazily in the engine to get outlines and kerning.
- A general `src/outline/` module turns any polygon (mm) into satin, fill and running-stitch elements. It builds a
  constrained Delaunay triangulation and takes its chordal axis, so chords become rungs, and it reuses the existing
  satin and fill ports unchanged.
- `src/legacyfonts/` lays out text with the same placement maths the canvas uses, turns glyphs into polygons and calls the
  outline module.
- A per-font thin-stroke metric drives a new `thin-strokes` safety warning.

**Tech stack:**

- TypeScript and vitest in `@em/engine`;
- geos-wasm 3.1.1 (already in use);
- new pinned dependencies: `fontkit` 3.0.0 (fallback 2.0.4), `delaunator` 5.1.0, `@kninnug/constrainautor` 4.1.0,
  `robust-predicates` (whatever constrainautor requires);
- Vite for the dev-only review page.

**Spec:** `docs/superpowers/specs/2026-11-30-embroidery-maker-design.md` (§3, §6.1, §6.2 item 7, §6.3, §6.4, §6.5
"Definition of done", §10).

**Research (cite as K§n):** `docs/superpowers/research/2026-12-02-legacy-fonts-and-satin-from-outlines.md`. Every
parameter value below comes from K§3.5 unless another source is named. Read the K§ sections a task names before
starting it.

## Global constraints

- **Offline:** everything works offline after the first visit, with no CDN at runtime (SPEC §3).
- **Bundle:** the main app stays at about 1 MB gzipped or less, fonts and geometry excluded. fontkit, delaunator and
  constrainautor load lazily, through dynamic `import()` from the engine's legacy-font entry point, never from
  `src/index.ts`'s eager graph (SPEC §3). `npm run check:bundle` must still pass.
- **Vectors only:** shapes never go through pixels for stitching (SPEC §6.1).
- **Flattening:** the curve tolerance is 0.05 mm (SPEC §6.1).
- **Auto:** satin for strokes narrower than the fabric's `satMax`, fill otherwise, decided per stroke segment. A letter
  may mix both (SPEC §6.3).
- **Wording:** warnings are plain language, for example "This style has thin lines. Make the text at least 3.4 cm tall
  to stitch them cleanly (it is 2.0 cm now)." (K§4.3). The engine returns codes and numbers; the UI words them.
- **Licences:** every font keeps its LICENSE file and attribution in the build (SPEC §6.4, AGENTS never-break rule 5).
  The licence tag comes from google/fonts metadata: 67 OFL-1.1 and 9 Apache-2.0 (K§1.5).
- **Font ids:** stay exactly as legacy names them (`fredoka`, `great-vibes`, ...), because old project files store them
  (K§1.1).
- **Engine error contract (AGENTS.md):** bad input throws `InvalidPlanError` with a message prefix. Over-budget work
  throws `InvalidPlanError('outline too complex: …')`.
- **Determinism:** identical inputs give byte-identical output. Never use `Math.random`, and never iterate a `Map` keyed
  by floats.
- **Ported code:** a file ported from legacy or Ink/Stitch starts with a `// Ported from …` header, as in the existing
  code. The new algorithm 7 code is original and needs no header.
- **Commits:** go straight to `main` (Nathan's standing instruction until v1). End each message with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Gates:** `npm test`, `npm run typecheck` and `npm run lint` stay green at every commit.

## Rulings taken for this plan

The research left these to Nathan. Each is ruled here so work can go on, and each will be listed for Nathan in the
stage report.

- **R13, Reserved Font Names:** keep legacy's files and names unchanged. *Cost if wrong:* rename or drop up to 15 fonts.
- **R12, new dependencies:** add fontkit, delaunator and constrainautor, pinned. Nathan approved installs for the
  project. *Cost if wrong:* swap the adapter.
- **R9, thin-stroke floor:** `minLetter / 5` mm. *Cost if wrong:* change one constant.
- **R11, parts wider than satMax:** fill, not split satin, in 5b. *Cost if wrong:* a later option.
- **R14, the preview drawn from engine outlines:** that belongs to Stage 8. 5b makes it possible by moving the canvas
  placement maths into the engine (Task 7), so both share one function.
- **Font review grades:** fonts are hidden only after Nathan grades them on the review page. Until then
  `review: 'unreviewed'`.

## Review focus

The inputs most likely to hurt a real user that no single test below aims at. Each one is pinned by a test in the task
named.

1. **A character the font lacks** (emoji, Greek, a curly quote missing from a subset). It must render as an
   advance-only gap with a `missing-glyphs` warning, never a throw or a `.notdef` box (Task 7).
2. **Empty, whitespace-only or very long text** (2,000 characters). Empty text gives no elements and no throw; long text
   stays under the work budget or throws the budget error (Task 7).
3. **A size or fabric at the extremes** (size 3 mm, size 300 mm, towel). Tiny text gives runs and fills plus the
   warning, never NaN; huge text gives fill pieces within budget (Task 9).
4. **Degenerate outlines:** a zero-area contour, a self-touching contour, a glyph whose contours overlap (quicksand
   `A`), and a dot smaller than `MIN_PART_AREA`. These are made valid, dropped with a diagnostic or unioned, never
   thrown (Tasks 2 and 4).
5. **Arched text with spacing and several lines.** Engine placement equals the canvas placement for the same measurer,
   so the preview and the stitches agree (Task 7).

---

## File structure

| Path | Responsibility |
|---|---|
| `packages/engine/scripts/build-legacy-fonts.ts` | one-off extractor: legacy `FONT_DATA` / `FONTS` / `FONT_CATS` → WOFF2 files, licences, base catalog |
| `apps/web/public/fonts/legacy/<id>.woff2` | The 76 legacy fonts, byte-identical to legacy (fredoka moves here) |
| `apps/web/public/fonts/legacy/LICENSES/<id>.txt` | each font's licence text (plus NOTICE where upstream has one) |
| `packages/engine/src/legacyfonts/catalog.json` | `LegacyFontEntry[]`: id, label, cat, weight, licence, fam, legacyThin, metrics, review |
| `packages/engine/src/legacyfonts/catalog.ts` | catalog types, `LEGACY_FONTS`, `LEGACY_FONT_CATS`, `legacyFont(id)` |
| `packages/engine/src/geometry/geos.ts` | add `node`, `polygonize` to `Geom` |
| `packages/engine/src/geometry/nonzero.ts` | `nonzeroUnion(rings, geom)` |
| `packages/engine/src/legacyfonts/glyphSource.ts` | fontkit adapter: `loadLegacyFont`, runs, glyph outlines and em-space polygons (cached) |
| `packages/engine/src/outline/params.ts` | `OUTLINE_DEFAULTS` and the `OutlineParams` type |
| `packages/engine/src/outline/triangulate.ts` | densify and CDT (constrainautor, falling back to GEOS) |
| `packages/engine/src/outline/skeleton.ts` | classify, chain, widths, ear-hug and spur pruning → `analyseOutline` |
| `packages/engine/src/outline/pieces.ts` | junction resolution, width split, per-glyph rule → `planPieces` |
| `packages/engine/src/outline/emit.ts` | pieces → `EngineElement`s, coverage check, fallbacks, order, budget → `outlineToElements` |
| `packages/engine/src/outline/index.ts` | public exports |
| `packages/engine/src/legacyfonts/textPlacement.ts` | the canvas `textLayout` maths, moved here from apps/web |
| `packages/engine/src/legacyfonts/render.ts` | `renderLegacyText` |
| `packages/engine/src/legacyfonts/minSize.ts` | `legacyMinSizeMM`, `minStrokeMM` |
| `packages/engine/scripts/legacy-metrics.ts` | computes `thinEm`, `medEm`, `thickEm` into the catalog |
| `packages/engine/src/safety/checks.ts` | `thin-strokes` warning |
| `packages/engine/scripts/review-fonts.ts` | CLI review grid (SVG + CSV) |
| `apps/web/review.html`, `apps/web/src/review/` | dev-only review page |

---

### Task 1: Legacy font files, licences and catalog

**Files:**

- Create:
  - `packages/engine/scripts/build-legacy-fonts.ts`
  - `apps/web/public/fonts/legacy/*.woff2` (76 files)
  - `apps/web/public/fonts/legacy/LICENSES/*`
  - `packages/engine/src/legacyfonts/catalog.json`
  - `packages/engine/src/legacyfonts/catalog.ts`
- Move: `apps/web/public/fonts/fredoka.woff2` → `apps/web/public/fonts/legacy/fredoka.woff2`; delete
  `apps/web/public/fonts/OFL-fredoka.txt`, which is superseded by `legacy/LICENSES/fredoka.txt`
- Modify:
  - `apps/web/src/canvas/fonts.ts` (new path)
  - `packages/engine/package.json` (script `build-legacy-fonts`)
  - `packages/engine/src/index.ts` (export the catalog)
- Test: `packages/engine/test/legacyfonts/catalog.test.ts`

**Interfaces:**

- Produces:

  ```ts
  export type LegacyFontCat = 'bold' | 'fun' | 'classic' | 'script' | 'hand' | 'theme';
  export interface LegacyFontMetrics { thinEm: number; medEm: number; thickEm: number }
  export interface LegacyFontEntry {
    id: string; label: string; cat: LegacyFontCat; weight: number; fam: string; // fam = 'EM <id>'
    licence: 'OFL-1.1' | 'Apache-2.0'; legacyThin: boolean;
    file: string;          // 'fonts/legacy/<id>.woff2', relative to the site root
    licenceFile: string;   // 'fonts/legacy/LICENSES/<id>.txt'
    metrics: LegacyFontMetrics | null; // null until Task 8
    review: 'unreviewed' | 'good' | 'ok' | 'hidden';
  }
  export const LEGACY_FONT_CATS: readonly { id: LegacyFontCat; label: string }[]; // legacy FONT_CATS order and labels
  export const LEGACY_FONTS: readonly LegacyFontEntry[];                           // legacy FONTS order
  export function legacyFont(id: string): LegacyFontEntry | undefined;
  ```

- [ ] **Step 1: Write the failing tests.** In `catalog.test.ts`:
  - `LEGACY_FONTS.length === 76`, and the ids are unique.
  - The category counts are bold 13, fun 17, classic 10, script 14, hand 7, theme 15 (K§0).
  - Licences: 9 entries are `Apache-2.0`, exactly cherry-cream-soda, chewy, luckiest, mountains-of-christmas,
    permanent-marker, satisfy, special-elite, ultra and yellowtail (K§1.5). The other 67 are `OFL-1.1`.
  - Every `file` exists under `apps/web/public/`, starts with the WOFF2 magic `wOF2`, and every `licenceFile` exists
    and is non-empty.
  - `fredoka.woff2` has SHA-256 prefix `ee61b48acab42fcf` (K§1.1).
  - Total bytes of the 76 files = 1,787,240.
  - `legacyThin` is true for exactly great-vibes, allura, parisienne, alex-brush, amatic-sc, indie-flower,
    architects-daughter and monoton (K§1.3).
  - `legacyFont('nope') === undefined`.
- [ ] **Step 2: Run the tests and see them fail.** Run `npm test -w @em/engine -- legacyfonts/catalog`.
- [ ] **Step 3: Write `build-legacy-fonts.ts`.**
  - It parses `legacy/Embroidery-Maker.html` `FONT_DATA` (LEG:1746-1823), `FONT_CATS` (1824-1831) and `FONTS`
    (1832-1910) with regexes or a tiny JS evaluator on those literals only. Never `eval` the whole file.
  - It base64-decodes each font to `<id>.woff2` and writes `catalog.json` with `metrics: null` and
    `review: 'unreviewed'`.
  - The licence tag table is a constant in the script, taken from K§1.7.
  - With `--fetch-licences`, it downloads each family's `OFL.txt` or `LICENSE.txt` (and `NOTICE` if present) once from
    `raw.githubusercontent.com/google/fonts/main/{ofl,apache}/<dir>/`, using K§7.1's directory mapping. Without the
    flag, it reuses the committed files. The build never needs the network.
  - It is re-runnable, and re-running gives an identical tree. It preserves existing `metrics` and `review` values in
    `catalog.json`.
- [ ] **Step 4: Run the script, then write the code.** Run `npm run build-legacy-fonts -w @em/engine -- --fetch-licences`
  once. Then:
  - Write `catalog.ts`, which imports the JSON and validates it at module load: it throws `InvalidPlanError` if the
    shape is wrong.
  - Point `apps/web/src/canvas/fonts.ts` at `fonts/legacy/fredoka.woff2`.
  - Check `apps/web/pwa.config.ts`: the glob precaches `fonts/legacy/**` (K§8 R15) and does not precache
    `fonts/inkstitch/**` beyond `PRECACHED_LETTERING`. Adjust the glob if needed.
- [ ] **Step 5: Run the tests and see them pass.** Run `npm test -w @em/engine -- legacyfonts/catalog` and
  `npm test -w @em/web`.
- [ ] **Step 6: Commit** with the message `feat(fonts): ship the 76 legacy fonts with licences and a catalog`.

### Task 2: Nonzero union in geometry

Read K§2.6 step 4 first.

**Files:**

- Modify: `packages/engine/src/geometry/geos.ts`
- Create: `packages/engine/src/geometry/nonzero.ts`
- Test: `packages/engine/test/geometry/nonzero.test.ts`

**Interfaces:**

- Produces:
  - `Geom.node(h: GeomHandle): GeomHandle` (`GEOSNode`);
  - `Geom.polygonize(lines: GeomHandle[]): GeomHandle` (`GEOSPolygonize`, a collection of polygons);
  - `nonzeroUnion(rings: Pt[][], geom: Geom): PolygonRings[]`, valid polygons in input units with an exterior and
    holes. Rings may come in any orientation.
    1. Node all rings as linework.
    2. Polygonize.
    3. For each face, take an interior point (`GEOSPointOnSurface`; add `pointOnSurface(h): Pt` to `Geom`) and sum the
       signed winding numbers of all input rings around it.
    4. Keep the faces whose sum ≠ 0, union them and return `polygonRings`.

- [ ] **Step 1: Write the failing tests.**
  - Two overlapping same-direction squares give one polygon with no hole, whose area equals the union area.
  - An outer CCW square with an inner CW square gives one polygon with one hole. The same with the inner one CCW (both
    the same direction, as some fonts do) gives no hole.
  - Two disjoint squares give 2 polygons.
  - A figure-8 self-touching ring is valid output, with no throw.
  - Zero-area and fewer-than-3-point rings are ignored.
  - Empty input gives `[]`.
  - Every output passes `isValid`.
- [ ] **Step 2: Run the tests and see them fail.** Run `npm test -w @em/engine -- geometry/nonzero`.
- [ ] **Step 3: Implement** the `Geom` methods (bind the GEOS C functions as the existing methods do) and
  `nonzeroUnion`.
- [ ] **Step 4: Run the tests and see them pass,** together with the existing geometry tests.
- [ ] **Step 5: Commit** with the message `feat(geometry): node, polygonize and nonzero union`.

### Task 3: fontkit glyph source

Read K§2.2-2.6 and K§5.2 first.

**Files:**

- Create: `packages/engine/src/legacyfonts/glyphSource.ts`
- Modify: `packages/engine/package.json` (dependency `fontkit`, exact version `3.0.0`)
- Test: `packages/engine/test/legacyfonts/glyphSource.test.ts`

**Interfaces:**

- Consumes: `LegacyFontEntry` (Task 1) and `nonzeroUnion` (Task 2).
- Produces:

  ```ts
  export interface LegacyRunGlyph { glyphId: number; codePoints: number[]; xAdvanceEm: number; xOffsetEm: number; yOffsetEm: number }
  export interface LegacyFont {
    id: string; unitsPerEm: number; ascentEm: number; descentEm: number; // hhea, descent negative
    /** Shapes a run with kerning on and ligatures as `features` says (default liga on, as canvas). Missing chars → glyphId 0 is never returned: they come back with glyphId -1 and the space advance. */
    layoutRun(text: string, features?: { liga?: boolean }): LegacyRunGlyph[];
    /** Advance of `text` in em, with kerning (the measurer the placement maths uses). */
    advanceEm(text: string): number;
    /** Glyph outline as closed subpaths in em, y down, origin on the baseline at the pen position; quadratics raised to cubics. */
    glyphSubpaths(glyphId: number): Subpath[];
    /** Nonzero-unioned glyph polygons in em (flattened at 0.05 mm ÷ the reference size 50 mm), cached per glyphId. */
    glyphPolygons(glyphId: number, geom: Geom): PolygonRings[];
  }
  export async function loadLegacyFont(id: string, bytes: Uint8Array): Promise<LegacyFont>;
  ```

  `loadLegacyFont` imports `fontkit` dynamically. The import path decides the bundle: use `fontkit`'s core entry plus WOFF2
  if the package exposes one, and check with esbuild that the gzipped lazy chunk is about 129 KB (K§2.2). It throws
  `InvalidPlanError('font: …')` if the bytes don't parse.

- [ ] **Step 1: Write the failing tests.** Load each font from `apps/web/public/fonts/legacy/`.
  - All 76 load.
  - Every character of `AaBbGgKkMmOoQqRrSsWwXxYy&@%0123456789éñ` maps to a glyph that is not `.notdef` in every font.
  - Kerning: `layoutRun('AV')` gives a negative pair adjustment in em for fredoka, lora, baloo-2, merriweather,
    black-ops-one, dm-serif-display and playfair-display. The value must equal K§2.3's font-unit value ÷ `unitsPerEm`
    within 1e-9: fredoka −150, lora −78, baloo-2 −39, merriweather −168, black-ops-one −132, dm-serif-display −113,
    playfair-display −74.
  - quicksand `A`: `glyphPolygons` gives polygons whose total area is within 0.1% of the even-odd-free union, and no
    hole lies where its contours overlap. Assert the polygon count and that area > the largest single contour's area.
  - The quadratic-to-cubic conversion: sample the converted cubic of a known `glyf` contour and fontkit's own quadratic
    path at 50 points each; the maximum distance ≤ 0.01 mm at a 50 mm size.
  - `layoutRun('a☃b')` returns 3 glyphs, with the snowman as `glyphId: -1`.
  - Bad bytes throw `InvalidPlanError` with prefix `font:`.
  - The second `glyphPolygons` call for the same glyph returns the cached array, without re-running GEOS. Use the
    existing `useCountingGeom` helper.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement `glyphSource.ts`.** If fontkit 3.0.0 fails any test for a reason inside fontkit, pin 2.0.4
  instead and record a ruling line in the commit message.
- [ ] **Step 4: Run the tests and see them pass.** Then check the bundle with `npm run build && npm run check:bundle`:
  the main chunk is unchanged and fontkit lands in a lazy chunk.
- [ ] **Step 5: Commit** with the message `feat(legacyfonts): read legacy fonts with fontkit`.

### Task 4: Outline skeleton (`analyseOutline`)

Read K§3.1-3.5 first. This is the core of algorithm 7. Steps 1 to 6 of K§3.4 are implemented here.

**Files:**

- Create:
  - `packages/engine/src/outline/params.ts`
  - `packages/engine/src/outline/triangulate.ts`
  - `packages/engine/src/outline/skeleton.ts`
  - `packages/engine/src/outline/index.ts`
- Modify: `packages/engine/package.json` (`delaunator` 5.1.0 and `@kninnug/constrainautor` 4.1.0, exact)
- Test:
  - `packages/engine/test/outline/shapes.ts` (synthetic shapes, shared by Tasks 4-6)
  - `packages/engine/test/outline/skeleton.test.ts`

**Interfaces:**

- Consumes: `nonzeroUnion` (Task 2) and `Geom.setPrecision`, `densify`, `prepare` / `preparedContains`.
- Produces:

  ```ts
  export interface OutlineParams { /* every K§3.5 name, as camelCase numbers */ hugRatio: number; spurRatio: number; spurMinMM: number; pairTurnDeg: number; pairWidthRatio: number; junctionOverlapMM: number; junctionFillAreaFactor: number; satinFloorMM: number; rungSpacingMM: number; rungTurnDeg: number; rungExtendMM: number; serifSatinLenMM: number; minPartAreaMM2: number; coverageIouMin: number; densifyMinMM: number; densifyMaxMM: number; maxPointsPerPart: number; maxTrianglesPerCall: number }
  export const OUTLINE_DEFAULTS: Readonly<OutlineParams>;
  // values: hugRatio 1.1, spurRatio 2.0, spurMinMM 0.8, pairTurnDeg 45, pairWidthRatio 1.5, junctionOverlapMM 0.3,
  // junctionFillAreaFactor 1.5, satinFloorMM 0.6, rungSpacingMM 1.5, rungTurnDeg 15, rungExtendMM 0.1,
  // serifSatinLenMM 1.2, minPartAreaMM2 0.09, coverageIouMin 0.90, densifyMinMM 0.08, densifyMaxMM 0.25,
  // maxPointsPerPart 20000, maxTrianglesPerCall 2000000
  export interface Chord { a: Pt; b: Pt; mid: Pt; widthMM: number; tri: number }
  export interface Limb { id: number; chords: Chord[]; ends: [LimbEnd, LimbEnd] | null; /* null = closed loop */ lengthMM: number; medianWidthMM: number; maxWidthMM: number; spur: boolean }
  export type LimbEnd = { kind: 'terminal'; tri: number } | { kind: 'junction'; node: number };
  export interface JunctionNode { id: number; tris: number[]; limbs: number[]; areaMM2: number; center: Pt }
  export interface SkeletonPart { polygon: PolygonRings; limbs: Limb[]; nodes: JunctionNode[]; triangles: [Pt, Pt, Pt][]; densifyMM: number }
  export interface Skeleton { parts: SkeletonPart[]; dropped: { reason: 'tiny-part' | 'hole-too-small'; areaMM2: number }[] }
  export function analyseOutline(rings: Pt[][], geom: Geom, params?: Partial<OutlineParams>): Skeleton;
  ```

  `analyseOutline` works on any polygon in mm and knows nothing about fonts. It throws
  `InvalidPlanError('outline too complex: …')` past `maxPointsPerPart` or `maxTrianglesPerCall`.

- [ ] **Step 1: Write `shapes.ts`.** It holds the synthetic shapes from K§5.1 (bar 2 × 20, ring r 10 w 2, `T`, `X`, `Y`,
  S-curve w 1.5, taper 3 → 0.3, square 10 × 10, sliver 0.2 mm, square with a hole, an `I` with square ends) as `Pt[][]`
  in mm.
- [ ] **Step 2: Write the failing tests** in `skeleton.test.ts`.
  - Bar: 1 part, 1 non-spur limb with T ends, every chord width 2 ± d, and length ≈ 20 − 2.
  - Ring: 1 limb with `ends === null`.
  - `T`: 1 junction node with 3 limbs.
  - `X`: the two J triangles merge into 1 node with 4 limbs.
  - `I` with square ends: 1 non-spur limb. The corner spurs are marked `spur: true` and merged (K§3.4 step 6).
  - Taper: chord widths fall monotonically, within the smoothing tolerance.
  - A dot of area 0.05 mm² is dropped, with reason `tiny-part`.
  - Ear-hug: a circle of r 5 densified at 0.25 mm gives 0 junction nodes. Without the rule (`hugRatio: 0`) it gives
    more than 0, which proves the rule matters.
  - Determinism: two runs give deep-equal output.
  - Budget: a 60,000-vertex polygon throws an error whose message starts with `outline too complex:`.
  - Finite: every chord coordinate and width is finite.
  - Every chord midpoint is inside the polygon (prepared `contains`).
- [ ] **Step 3: Run the tests and see them fail.** Run `npm test -w @em/engine -- outline/skeleton`.
- [ ] **Step 4: Implement** `params.ts`, `triangulate.ts` and `skeleton.ts`.
  - **Densify step:** `clamp(w̃/6, densifyMinMM, densifyMaxMM)`, with `w̃ = 2·area/perimeter`.
  - **Triangulation:** delaunator plus constrainautor, with a half-edge flood fill for the inside. On a throw, fall back
    to `GEOSConstrainedDelaunayTriangulation`: add `constrainedDelaunay(h): Pt[][]` to `Geom` if it is missing.
  - **Widths:** use a uniform-grid segment index for chord-midpoint-to-boundary distances. No per-chord GEOS calls
    (K§3.4 step 5).
  - **Order:** sort every collection by index, never by `Map` order.
- [ ] **Step 5: Run the tests and see them pass.** Run them twice, so the determinism test also checks that nothing
  carries across modules.
- [ ] **Step 6: Commit** with the message `feat(outline): chordal-axis skeleton of a polygon (algorithm 7, part 1)`.

### Task 5: Pieces: junctions, width split and the Auto rule (`planPieces`)

Read K§3.4 steps 7-9, K§3.6 and K§3.7 first.

**Files:**

- Create: `packages/engine/src/outline/pieces.ts`
- Test: `packages/engine/test/outline/pieces.test.ts`

**Interfaces:**

- Consumes: `Skeleton` and `OutlineParams` (Task 4).
- Produces:

  ```ts
  export type OutlineMode = 'auto' | 'satin' | 'fill';
  export type Piece =
    | { kind: 'satin'; rails: [Pt[], Pt[]]; rungs: [Pt, Pt][]; widthMM: number; part: number }
    | { kind: 'fill'; rings: Pt[][]; angleDeg: number; part: number }
    | { kind: 'run'; polyline: Pt[]; part: number };
  export function planPieces(sk: Skeleton, opts: { satMaxMM: number; mode: OutlineMode; params?: Partial<OutlineParams> }, geom: Geom): Piece[];
  ```

  The rules:

  - **Rails** are open polylines. A satin piece has ≥ 3 rungs. Each rung is extended by `rungExtendMM` past both rails,
    and each crosses each rail exactly once.
  - **Loops** are cut at their thinnest chord, with a 0.3 mm overlap.
  - **Bends** tighter than 30° split the limb into two satins that overlap by 0.3 mm.
  - **Mode `satin`** forces satin wherever the width ≥ `satinFloorMM`. Junction nodes with no pair still become fill.
  - **Mode `fill`** gives one fill piece per part.
  - **Mode `auto`** applies the per-glyph rule first: if the p90 limb width ≤ satMax, the part is all satin (plus runs);
    if the p10 width > satMax, it is all fill. Only otherwise does it split per segment, with ±10% hysteresis and a
    minimum run of `max(1.5 w, 1.5 mm)`.

- [ ] **Step 1: Write the failing tests,** using `shapes.ts` and `analyseOutline`. Use woven `satMax` 6.5 unless the
  test says otherwise.
  - Bar: 1 satin piece. Every rung length is 2 + 2 × `rungExtendMM` ± d.
  - Ring: 1 satin whose rails are open and overlap past the cut.
  - `T`: the crossbar is one satin through the node. The stem satin's last rung lies within `junctionOverlapMM` ± d
    inside the crossbar.
  - `X`: one diagonal is a single satin; the other is 2 satins.
  - `Y`: a fill piece at the fork, and 3 satins ending at it.
  - S-curve: 1 satin. Rungs are denser at the bends than on the straights: the minimum rung spacing at a bend is less
    than at the middle.
  - Taper 3 → 0.3: satin then run, split where the width crosses 0.6 mm ± 10%.
  - Square 10 × 10 with towel `satMax` 5: 1 fill piece.
  - Sliver 0.2 mm: 1 run piece.
  - Square with a hole: no rail or rung crosses the hole.
  - Mode `fill`: 1 fill per part. Mode `satin` on the 10 × 10 square: satin pieces wider than satMax are allowed.
  - Every rung crosses each of its rails exactly once. Use the same check `classifySatin` uses.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement `pieces.ts`.** Terminals: extend both rails to the apex, as K§3.6 says, and test that
  `classifySatin` accepts it. If it reports `too-many-intersections`, stop the rails one chord short. Record which
  happened in a code comment and in the report.
- [ ] **Step 4: Run the tests and see them pass.**
- [ ] **Step 5: Commit** with the message `feat(outline): satin, fill and run pieces with junction pairing (algorithm 7,
  part 2)`.

### Task 6: Elements, failing safe, order and budget (`outlineToElements`)

Read K§3.4 steps 9-12, K§3.8 and K§3.9 first.

**Files:**

- Create: `packages/engine/src/outline/emit.ts`
- Modify: `packages/engine/src/outline/index.ts` and `packages/engine/src/index.ts` (export the outline API)
- Test: `packages/engine/test/outline/emit.test.ts`

**Interfaces:**

- Consumes:
  - `analyseOutline` and `planPieces` (Tasks 4-5);
  - `satinParamsFor`, `fillParamsFor` and `runningParamsFor` (design/fabric-map.ts);
  - `stitchElements` (elements/sequence.ts) for the coverage check.
- Produces:

  ```ts
  export interface OutlineToStitchOptions { fabric: FabricPreset; density?: Density; color: Thread; mode?: OutlineMode; params?: Partial<OutlineParams> }
  export type OutlineDiagnostic =
    | { code: 'outline-fallback'; part: number; reason: 'threw' | 'satin-rejected' | 'low-coverage' | 'too-small-to-fill'; iou?: number }
    | { code: 'outline-dropped'; reason: 'tiny-part' | 'hole-too-small'; areaMM2: number };
  export interface OutlineStats { parts: number; satin: number; fill: number; run: number; fallbacks: number; runLengthShare: number; thinMM: number }
  export interface OutlineResult { elements: EngineElement[]; diagnostics: OutlineDiagnostic[]; stats: OutlineStats }
  export function outlineToElements(rings: Pt[][], opts: OutlineToStitchOptions, geom: Geom): OutlineResult;
  ```

  The pieces become elements as follows:

  - **Satin:** `{kind: 'satin', subpaths: [rail0, rail1, ...rungs] as line Subpaths, params: satinParamsFor(fabric, density, widthMM), color}`.
    Set `startCommandPoint` and `endCommandPoint` to the nearest ends (K§3.4 step 10).
  - **Fill:** `{kind: 'fill', rings, params: fillParamsFor(fabric, density, {angleDeg}), color}`.
  - **Run:** `{kind: 'stroke', polylines: [polyline], params: {...runningParamsFor(), stitchLengthMM: [1.5]}, color}`.

  Order: fills and junction blobs first, then satins (unpaired before through), then runs, each group greedy
  nearest-end.

  Fail safe per part, in K§3.8's order:

  1. a throw → whole-part fill;
  2. a satin piece whose `stitchSatin` result gives `not-stitchable`, `dangling-rung` or `too-many-intersections` → that
     piece becomes fill if its width > 2 × fill row spacing, else a run;
  3. coverage IoU < `coverageIouMin` → whole-part fill. Coverage is every stitch segment buffered by 0.2 mm, unioned and
     compared with the part polygon;
  4. a fill that stitches to nothing → a run around the outline.

  `stats.thinMM` is the length-weighted p10 of non-spur limb median widths. `runLengthShare` is the run length divided
  by the total limb length.

- [ ] **Step 1: Write the failing tests.**
  - For every synthetic shape, the elements feed `stitchElements` → `assemblePlan` without a throw. No coordinate is
    NaN, and the per-part coverage IoU ≥ 0.90.
  - Bar: exactly 1 satin element, and its params equal `satinParamsFor(woven, 'normal', 2)` field by field, with width
    2 within d.
  - Fallback by injection: with `params: {coverageIouMin: 1.01}`, every part becomes one fill, with a diagnostic
    `outline-fallback` and reason `low-coverage`.
  - With a stubbed satin stage that throws, the part becomes fill with reason `threw`. Make the throw injectable
    through an internal test hook.
  - A dot below `minPartAreaMM2` gives an `outline-dropped` diagnostic and no element.
  - Order: in the `Y` shape, the fill element comes before every satin.
  - Determinism: `JSON.stringify` of two runs is identical.
  - Budget: the 60,000-vertex polygon throws `outline too complex:`.
  - Mode `fill`: only fill elements.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement `emit.ts`.**
- [ ] **Step 4: Run the tests and see them pass,** along with the full engine suite.
- [ ] **Step 5: Commit** with the message `feat(outline): outlineToElements with coverage fallback (algorithm 7, part
  3)`.

### Task 7: Legacy text: shared placement and `renderLegacyText`

Read K§2.5 and K§2.8 first.

**Files:**

- Create:
  - `packages/engine/src/legacyfonts/textPlacement.ts`
  - `packages/engine/src/legacyfonts/render.ts`
- Modify:
  - `apps/web/src/canvas/textLayout.ts`, which becomes a thin wrapper over `placeText`
  - `packages/engine/src/index.ts`
- Test:
  - `packages/engine/test/legacyfonts/textPlacement.test.ts`
  - `packages/engine/test/legacyfonts/render.test.ts`
  - the existing `apps/web` textLayout tests stay green, unchanged

**Interfaces:**

- Consumes: `LegacyFont` (Task 3), `outlineToElements` (Task 6) and `LEGACY_FONTS` (Task 1).
- Produces:

  ```ts
  // textPlacement.ts: moved verbatim in behaviour from apps/web/src/canvas/textLayout.ts `textLayout`
  export interface PlacementMeasurer { width(text: string): number; bounds?(text: string): { asc: number; desc: number; left: number; right: number } } // font units, 100 = size
  export interface PlacementInput { text: string; size: number; arch: number; radius?: number; spacing?: number; outline: boolean; outlineW: number; shadow: boolean }
  export type { Glyph, TextLayout } // the same shapes apps/web exports today
  export function placeText(o: PlacementInput, m: PlacementMeasurer): TextLayout;

  // render.ts
  export interface LegacyRenderOptions { sizeMM: number; arch?: number; radius?: number; spacing?: number; fabric: FabricPreset; density?: Density; color: Thread; mode?: OutlineMode; originMM?: Pt }
  export type LegacyTextWarning = { code: 'missing-glyphs'; chars: string[] } | OutlineDiagnostic;
  export interface LegacyRenderedText { elements: EngineElement[]; glyphs: { ch: string; firstElement: number; endElement: number }[]; boundsMM: [number, number, number, number] | null; warnings: LegacyTextWarning[]; stats: OutlineStats }
  export function renderLegacyText(font: LegacyFont, text: string, opts: LegacyRenderOptions, geom: Geom): LegacyRenderedText;
  ```

  How `renderLegacyText` works:

  - It measures with `font.advanceEm(s) × 100`.
  - It places with `placeText`.
  - Each placed char's glyph polygons are taken in em, scaled by `sizeMM`, rotated by `a` and translated to
    `(x, y) × size/100`, plus `originMM`.
  - The canvas draws each char with `textAlign center` and `textBaseline middle`. The engine therefore centres each
    glyph horizontally on its advance, and puts the baseline at `(ascentEm + descentEm)/2 × size` below the line's
    middle.
  - A straight line, which canvas draws as one string, places glyphs from `layoutRun` (kerning included), centred on
    the line's total advance.
  - For a font whose `cat === 'script'`, it unions each word's glyph polygons with `nonzeroUnion` before
    `outlineToElements` (K§8 R16). Other fonts go glyph by glyph.
  - Missing chars give one `missing-glyphs` warning, listing each char once in first-seen order, and an advance-only
    gap.
  - It caches per `(fontId, glyphId)` em polygons (Task 3) and the per-glyph `OutlineResult` per
    `(fontId, glyphId, round(sizeMM, 1), fabric id, density, mode)`. The cache is module-level, has a bounded size (an
    LRU of 2,000 entries) and is deterministic.

- [ ] **Step 1: Write the failing placement tests.** Use a fake measurer: width = 50 × chars, with `bounds` absent and
  present. These cases must give deep-equal `TextLayout` from engine `placeText` and from the current
  `apps/web/src/canvas/textLayout.ts` `textLayout`:
  - straight;
  - spacing 20;
  - 2 lines;
  - arch 60;
  - arch −60;
  - arch 190;
  - radius 40 with arch ±.

  Snapshot the expected values from the web function before moving it.
- [ ] **Step 2: Write the failing render tests,** with real fredoka and geos.
  - `renderLegacyText(fredoka, 'Hen', {sizeMM: 30, fabric: woven, ...})` gives elements that plan with `stitchElements` and
    `assemblePlan`, with no NaN.
  - `boundsMM` width is within 2% of `advanceEm('Hen') × 30`.
  - `glyphs.length === 3`, and the element ranges are contiguous and cover all elements.
  - Empty text and `'   '` give `elements: []`, `boundsMM: null` and no throw.
  - `'a☃b'` gives one `missing-glyphs` warning with `['☃']` and a gap: b's first x > a's last x plus half a space
    advance.
  - A great-vibes word (`cat: 'script'`) gives fewer parts than its glyph count when the letters touch. Assert
    `stats.parts < 'minimum'.length`.
  - The same call twice gives identical JSON, and the second call does no GEOS work (counting geom).
  - Arch 60: the glyph centroids lie on a circle (fit residual < 0.1 mm).
  - 2,000 characters either finish or throw `outline too complex:`. Nothing else may throw.
- [ ] **Step 3: Run the tests and see them fail.**
- [ ] **Step 4: Move the placement maths.**
  - Move the body of `textLayout` into `placeText`, keeping its `// Ported from legacy …` header.
  - Make `apps/web/src/canvas/textLayout.ts` call it, wrapping `m.width(s, fontCSS(o.font))`.
  - Keep `cachedLayout`, `canvasMeasurer` and `bumpFontEpoch` in apps/web.
  - Then implement `render.ts`.
- [ ] **Step 5: Run the tests and see them pass.** Run `npm test` (all workspaces) and `npm run typecheck`.
- [ ] **Step 6: Commit** with the message `feat(legacyfonts): renderLegacyText on shared text placement`.

### Task 8: Font metrics, minimum size and the `thin-strokes` warning

Read K§4 first.

**Files:**

- Create:
  - `packages/engine/scripts/legacy-metrics.ts`
  - `packages/engine/src/legacyfonts/minSize.ts`
- Modify:
  - `packages/engine/src/legacyfonts/catalog.json` (fill in `metrics`)
  - `packages/engine/src/safety/checks.ts`
  - `packages/engine/package.json` (script `legacy-metrics`)
- Test:
  - `packages/engine/test/legacyfonts/minSize.test.ts`
  - `packages/engine/test/safety/checks.test.ts` (extend)

**Interfaces:**

- Consumes: `analyseOutline` (Task 4), `loadLegacyFont` (Task 3) and `LEGACY_FONTS` (Task 1).
- Produces:

  ```ts
  export function minStrokeMM(fabric: Pick<FabricPreset, 'minLetter'>): number;             // minLetter / 5
  export function legacyMinSizeMM(fontId: string, fabric: Pick<FabricPreset, 'minLetter'>): number | null; // max(minLetter / LETTER_HEIGHT_RATIO, minStrokeMM / thinEm); null if no metrics or not a legacy font
  export function legacyBestLarge(fontId: string): boolean;                                   // woven min size > 25 mm
  // checks.ts
  | { code: 'thin-strokes'; objectId: number; sizeMM: number; minSizeMM: number; fontId: string }
  export function findThinText(doc: Pick<DesignDoc, 'objects'>, fabric: Pick<FabricPreset, 'minLetter'>): Extract<SafetyWarning, { code: 'thin-strokes' }>[];
  ```

  `checkPlanSafety` adds `findThinText` beside `findSmallText`. When both fire for one object, it keeps only the
  warning with the larger minimum, compared in size units (K§4.3).

  `legacy-metrics.ts` runs `analyseOutline` on glyphs `A-Z a-z 0-9` of every font at size 50 mm with `densifyMaxMM` 0.25.
  It takes each non-spur limb's median chord width and computes the length-weighted p10, p50 and p90 divided by 50 →
  `thinEm`, `medEm` and `thickEm`, rounded to 4 decimal places. It writes them into `catalog.json`, preserving the
  other fields.

- [ ] **Step 1: Write the failing tests.**
  - `minStrokeMM(woven) === 1.0` and `minStrokeMM(towel) === 1.6`.
  - With a stubbed catalog entry of `thinEm` 0.025, `legacyMinSizeMM(id, woven) === 40`. With `thinEm` 0.2 it equals
    `5 / 0.7`.
  - `legacyMinSizeMM('caffeine_KOR', woven) === null`, because Ink/Stitch fonts use their own `min_scale`.
  - After the metrics run, every catalog entry has metrics with `0 < thinEm ≤ medEm ≤ thickEm`.
  - bungee-shade's woven min size is > 60 mm.
  - All six didones (abril-fatface, playfair-display, cinzel, cinzel-decorative, dm-serif-display, rozha-one) give
    `legacyBestLarge === true`.
  - At least 15 fonts are limited only by `minLetter` (K§4.3).
  - The median woven min size across the 76 is between 10 and 16 mm (K§1.4 measured 12.8).
  - `checkPlanSafety` on a doc with playfair-display text at size 20 on woven gives one `thin-strokes` warning with
    `minSizeMM` from the catalog and no `small-letters`. Fredoka at size 5 gives `small-letters` only.
  - Hidden objects and blank text give no warning.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement the code, run `npm run legacy-metrics -w @em/engine`, and commit the catalog change.**
- [ ] **Step 4: Run the tests and see them pass.** Note in the report any fonts whose metric differs from K§1.7 by more
  than 15%.
- [ ] **Step 5: Commit** with the message `feat(legacyfonts): computed minimum sizes and the thin-strokes warning`.

### Task 9: Corpus invariants across all 76 fonts

Read K§5.1 first.

**Files:**

- Create:
  - `packages/engine/test/legacyfonts/corpus.test.ts`
  - `packages/engine/test/legacyfonts/goldens.json`
- Modify: `AGENTS.md` (how to update the goldens)

**Interfaces:**

- Consumes: `renderLegacyText`, `legacyMinSizeMM`, `stitchElements` and `assemblePlan`.

The suite runs every font × `AaBbGgKkMmOoQqRrSsWwXxYy&@%0123456789éñ` at three sizes: the woven min size, 2 × that, and
60 mm. At the middle size it also runs with knit, fleece and towel `satMax`. That is about 76 × 6 renders. Keep it under
120 s in CI: split it per category with `describe.each`, and render each word once per size.

- [ ] **Step 1: Write the invariant tests.** For every font × size × fabric:
  1. The plan is valid: no throw, and the plan validator passes.
  2. Every rail, rung and stitch coordinate is finite.
  3. Every satin rung's ends lie within d of the outline, and every midpoint is inside the polygon.
  4. Every rail vertex lies within d of the outline, except the bridging segments.
  5. The per-glyph coverage IoU is ≥ 0.90. This holds by construction; also record the per-font fallback count.
  6. No stitch is longer than the element's max: a satin is at most `satMax + 2 × pull + 0.1`, a fill at most its
     `maxStitchLengthMM + 0.1`, a run at most `1.6` mm.
  7. Density is between 1.5 and 12 stitches per mm² of glyph area. Before relying on these placeholder bounds, measure
     the same statistic on the 5a Ink/Stitch text corpus (`test/corpus/text-*`), and set the bounds to that corpus's
     min ÷ 1.5 and max × 1.5. Put the measured numbers in a comment.
  8. Determinism: two renders give identical JSON.

  **Goldens:** for one font per category (fredoka, anton, playfair-display, great-vibes, caveat, mountains-of-christmas)
  × "Hen" at 25 mm on woven, record the element counts by kind and the stitch count, with ±2% tolerance.

  **Fallback ratchet:** `goldens.json` records the per-font fallback count. The test fails if any font's count grows,
  and passes with a printed note if it shrinks, so `npm run goldens` can lower it.

  **Timing:** log the median ms per glyph for each font. The test fails only if any single 20-letter word takes more
  than 1.5 s in Node (K§6.3).
- [ ] **Step 2: Run the tests.** Every invariant failure is a bug in Tasks 4-7: fix it at its source, with a regression
  test in that task's test file.
  - **A tolerance change is a ruling,** never a silent edit. Record it in the ledger, with its reason, in the
    commit message.
  - **A font that cannot meet the invariants** after a real fix attempt may be listed in `LEGACY_EXPECTED_FAILURES`, with
    the failing invariant and the reason. That list goes in the stage report, and the list must stay short.
- [ ] **Step 3: Write the AGENTS.md section** "legacy fonts (algorithm 7)". It covers:
  - the module map;
  - the parameters and where they are tuned;
  - the goldens and how to update them;
  - the ratchet;
  - deviation rows for anything this stage chose against K§:
    - the canvas `middle` baseline approximation;
    - fontkit pinned at 3.0.0;
    - the script-word union.
- [ ] **Step 4: Run the full suite.** Run `npm test`, `npm run typecheck` and `npm run lint`; all must be green.
- [ ] **Step 5: Commit** with the message `test(legacyfonts): invariants and goldens across all the legacy fonts`.

### Task 10: The review page and CLI for Nathan

Read K§5.3 first.

**Files:**

- Create:
  - `apps/web/review.html`
  - `apps/web/src/review/main.ts`
  - `apps/web/src/review/grid.ts`
  - `packages/engine/scripts/review-fonts.ts`
- Modify:
  - `apps/web/vite.config.ts` (a second input for dev only)
  - `apps/web/pwa.config.ts` (exclude `review.html` and `src/review` from the precache)
  - `packages/engine/package.json` (script `review:fonts`)
  - `docs/superpowers/plans/2026-11-30-embroidery-maker-rebuild.md` (Stage 5 note: "opentype.js" → "fontkit")
  - `LICENSES/` or the third-party notices (add fontkit and its transitive deps, delaunator, constrainautor and
    robust-predicates, each with its licence)
- Test:
  - `packages/engine/test/legacyfonts/reviewCli.test.ts` (the CLI writes the expected files for 2 fonts)
  - `apps/web/e2e/review.spec.ts` (the page loads and draws one font)

**Interfaces:**

- Consumes:
  - `renderLegacyText`, `analyseOutline` and `LEGACY_FONTS`;
  - the existing stitch renderer (`apps/web` "Watch it sew" drawing code, or the engine's plan-to-SVG helper if it
    exists).
- Produces:
  - **The CLI:** `npm run review:fonts -w @em/engine -- [--fonts a,b] [--text "Hen 123"] [--size mm] [--fabric woven]`
    writes `tmp/review-fonts/<font>.svg` (outline, skeleton and stitches side by side) and
    `tmp/review-fonts/stats.csv`. The CSV has the columns font, cat, glyph, parts, satin, fill, run, fallbacks, iou_min,
    stitches, ms, min_size_woven. `tmp/` is gitignored.
  - **The page** (`npm run dev -w @em/web`, then `/review.html`). It shows three panes per word:
    1. the outline in grey;
    2. the skeleton, with limbs coloured satin / fill / run, the nodes, and the rungs as short lines;
    3. the stitches.

    Its controls are font, text, size (with a min-size marker), fabric, Auto / Satin / Fill, and every `OUTLINE_DEFAULTS`
    value as a number input. It shows the per-glyph stats.

    Batch mode is a grid of all 76 × "Hen 123". Each grid row has good / ok / hide buttons, which put a JSON snippet of
    `{id: review}` on the clipboard for Nathan to paste back. The page never writes files.
  - The page is not linked from the app.

- [ ] **Step 1: Write the failing tests.**
  - The CLI test runs the script for fredoka and anton into a temp dir. It asserts 2 SVGs and a CSV with a header and
    one row per glyph per font.
  - The Playwright spec opens `/review.html?font=fredoka&text=Hen`, waits for the stats table, and asserts 3 rows and
    no console errors.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement the CLI and the page.** Reuse an existing renderer; don't write a new stitch renderer.
- [ ] **Step 4: Run the tests and see them pass.** Run `npm run build` and confirm `review.html` is not in the built
  service worker's precache manifest.
- [ ] **Step 5: Generate the grid.** Run `npm run review:fonts -w @em/engine -- --text "Hen 123"` and copy the output to
  `/mnt/project-files/embroidery-maker/stage-5b-review/` for Nathan.
- [ ] **Step 6: Commit** with the message `feat(review): font review page and CLI for legacy fonts`.

---

## Stage 5b exit

- `npm test`, `npm run typecheck`, `npm run lint` and `npm run check:bundle` are green on `main`, and CI is green.
- Every legacy font produces a valid plan at its min size, at 2 × its min size and at 60 mm (Task 9). Any exceptions are
  listed with reasons.
- The `thin-strokes` warning fires below each font's computed minimum (Task 8).
- The review grid is in `/mnt/project-files/embroidery-maker/stage-5b-review/` for Nathan to grade (SPEC §6.5
  definition of done).
