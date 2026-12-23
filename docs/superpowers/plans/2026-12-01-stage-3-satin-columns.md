# Stage 3: Satin Columns Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn Ink/Stitch-style satin columns (two rails plus rungs) into stitch groups that match Ink/Stitch v3.3.0. That covers underlays, pull and push compensation, split stitches and short stitches. The output is proven on synthetic shapes and on glyphs from three Ink/Stitch fonts, and it passes an angle-continuity metric that the legacy app's 45° steps would fail.

**Architecture:** This is a pure-TS port inside `packages/engine`. GEOS is not needed: all satin geometry is polyline work, so a new `geometry/polyline.ts` does it. The satin code lives in `src/satin/`, one file per concern. The element entry point `stitchSatin()` in `src/elements/satin.ts` returns at most one `StitchGroup`, which the existing `assemblePlan` turns into a plan. The Stage 2 corpus harness is extended to satin cases.

**Tech Stack:** TypeScript 6, Vitest 5. Ink/Stitch v3.3.0 runs locally only, through `tools/inkstitch/run.sh`, to make references.

**Spec:** `docs/superpowers/specs/2026-11-30-embroidery-maker-design.md`, §6.2 (satin) and §8.2/§8.3. Also the roadmap Stage 3 row and its notes in `docs/superpowers/plans/2026-11-30-embroidery-maker-rebuild.md`. **The port reference is `docs/superpowers/research/2026-12-01-inkstitch-satin.md`** (cited below as **R§n**). It holds upstream line numbers, the px-constant table, every param default and pseudo-code for each algorithm. Implementers read the relevant R sections and the upstream source in `.reference/inkstitch/`. Read `AGENTS.md` first.

## Global Constraints

- GPL-3.0-or-later. Every ported file starts with `// Ported from Ink/Stitch v3.3.0 <exact upstream path> (GPL-3)`.
- Engine `src` stays Node-free and DOM-free. It works in float **mm**, y down, hoop-centred. Only `assemblePlan` converts to 0.1 mm.
- **Upstream px constants are converted to mm**: `const PX = 25.4 / 96`, and every hard-coded upstream length is written as `n * PX` with a comment citing the upstream line (R§0 table). The one exception: SC:1340 is already 0.1 **mm**.
- Satin rails are flattened at **0.1 px = 0.0265 mm** (`SATIN_FLATTEN_TOL_MM = 0.1 * PX`), the same as upstream's `cspsubdiv`. Strokes keep 0.05 mm.
- Error contract (AGENTS.md):
  - Non-finite input or params throw `InvalidPlanError`.
  - Malformed path data throws `InvalidPathError`.
  - A satin that upstream calls NotStitchable (no rails, or empty output) returns `{ groups: [], diagnostics: [{ code: 'not-stitchable', … }] }`. It never throws.
  - No input may hang.
- Upstream quirks that change output are ported **literally**, each with a `// upstream quirk:` comment (R§Risks 3):
  - `cutMultiple` puts a null in the middle.
  - The centre walk uses `running_stitch_tolerance`.
  - The contour inset is reused as push compensation.
  - The zigzag-underlay inset defaults to half the contour inset.
  - The S-stitch has dead code.
- Not ported in this stage (record each in the AGENTS.md "Deliberate deviations" table where output can differ):
  - stroke-to-satin (single-subpath satin)
  - every `random_*` param and `random_split_phase`
  - the SVG `starting_point`/`ending_point` commands
  - the split/reverse/flip editor helpers
  - per-stitch `min_stitch_length`
- Ink/Stitch never runs in CI. References are committed. All tests run in plain `npm test`.

## Review Focus

1. **Rung endpoints lying exactly on a rail**, and rungs that only come near a rail. Font glyphs do this all the time. Expect correct rail/rung classification and sections. Tested in Tasks 1 and 3.
2. **Degenerate columns:**
   - one rail almost zero length (a V tip or teardrop)
   - rails with very different lengths
   - a rung crossing the rails more than twice
   - a column narrower than the zigzag spacing

   Expect finite output with no hang. Tested in Tasks 4 and 5.
3. **Wide columns:** with `max_stitch_length_mm` set, no top-layer row stitch is longer than that length + 0.01 mm. The diagonals between rows reuse the row's split count, as upstream does (ruling R6), so they can be longer: a 6 mm row at 2 mm spacing with a 3 mm max gives 3.16 mm diagonals. Short stitches never cross the column centre. Tested in Task 6.
4. **Twisted or crossing rails** (rails swapped halfway, or automatic reverse needed). Expect `reverse_rails=automatic` to fix the order, and a twisted ladder to still terminate. Tested in Tasks 3 and 5.
5. **Large inputs:** a 200 mm curved column at 0.4 mm spacing with all three underlays plans in under 300 ms in Node. Tested in Task 7.

---

## File structure

```
packages/engine/src/
  geometry/polyline.ts      length table, interpolate, project, substring, cut, cutMultiple,
                            nearestPoints, intersection helpers, scale, snap
  satin/
    types.ts                SatinParams, DEFAULT_SATIN, SatinDiagnostic, Pair = [Pt, Pt]
    offset.ts               offsetPoints, stitchDistance          (GEO:225, SC:1215)
    rails.ts                classifySatin: rails, rungs, reverse/swap, synthesized rungs, diagnostics
    sections.ts             applyPushComp, extendLine, flattenedSections
    plot.ts                 plotPointsOnRails
    split.ts                split points (default, simple, staggered), insetShortStitches
    topLayer.ts             doSatin, doZigzag, doEStitch, doSStitch
    underlay.ts             centerLine, centerWalk, contourUnderlay, zigzagUnderlay
    connect.ts              addRunningStitches, connectAndAdd
    endpoints.ts            start/end-at-nearest-point plumbing (Task 10)
  elements/satin.ts         stitchSatin(subpaths, params, color, ctx?) -> { groups, diagnostics }
packages/engine/test/
  geometry/polyline.test.ts
  satin/*.test.ts, elements/satin.test.ts
  corpus/satin-*/{input.svg, inkstitch.json, LICENSE?}   (Task 11)
docs/superpowers/research/2026-12-01-inkstitch-satin.md  (already written; the port reference)
```

---

### Task 1: Polyline toolkit

**Files:** Create `packages/engine/src/geometry/polyline.ts`. Test `packages/engine/test/geometry/polyline.test.ts`.

**Interfaces:**
- Consumes: `Pt` and its helpers (`geometry/point.ts`).
- Produces. A `Polyline` is `readonly Pt[]` with at least 2 points; functions that accept fewer say so.
  - `polylineLength(p)`
  - `cumulativeLengths(p): number[]`
  - `interpolate(p, d)`, absolute and clamped
  - `interpolateNormalized(p, t)`, with t clamped to 0..1
  - `project(p, q): number`, the arc length of the nearest point, first minimum on ties
  - `substring(p, start, end)`. Shapely semantics: a negative value counts from the end. It returns a Polyline, or a single-point polyline when start == end.
  - `cut(p, d): [Polyline | null, Polyline | null]` (GEO:17)
  - `cutMultiple(p, ds): (Polyline | null)[]` (GEO:47), a literal port that keeps the null-in-the-middle quirk
  - `nearestPoints(a, b): [Pt, Pt]`, the closest pair: point on a, point on b
  - `intersectionPoints(a, b, eps = 1e-9): Pt[]`. Inclusive (touching counts), with points deduped within eps.
  - `intersects(a, b): boolean`
  - `scaleAboutBBoxCentre(p, f)`
  - `snapToGrid(p, grid = 1e-5)`. It rounds coordinates and drops consecutive duplicates (shapely `set_precision`).
  - `reversePolyline(p)`

- [ ] **Step 1: Write failing tests.**
  - Length and interpolation on an L shape, including clamping and the normalized form.
  - `project` gives the right arc length for a point off the line, for a vertex, and returns the first minimum when equidistant.
  - `substring(p, 1, -1)` trims 1 from each end. `substring` with start ≥ end gives a single point.
  - `cut`: d ≤ 0 gives `[null, p]`, d ≥ length gives `[p, null]`, and an exact vertex cut reuses the vertex.
  - `cutMultiple(p, [0, 5])` reproduces the quirk. Hand-trace GEO:47-78 and assert the exact array, null placement included.
  - `nearestPoints` handles crossing segments (distance 0), parallel segments and endpoint-to-segment.
  - `intersectionPoints`:
    - a rung whose endpoint lies exactly on a rail gives 1 point
    - a rung crossing two rails gives 2
    - collinear overlap gives the segment endpoints, as GEOS does
  - `snapToGrid` merges points within 1e-5.
  - Non-finite input throws `InvalidPlanError`.
- [ ] **Step 2: Run** `npm test -w @em/engine -- polyline`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use O(n) scans with a cumulative-length table. `nearestPoints` and `intersectionPoints` may be O(n·m), since rungs are short.
- [ ] **Step 4: Run.** Expected: PASS. Then run lint and typecheck.
- [ ] **Step 5: Commit** `feat(engine): polyline toolkit for satin geometry`.

### Task 2: Satin types, offsets and stitch distance

**Files:** Create `src/satin/types.ts` and `src/satin/offset.ts`. Test `test/satin/offset.test.ts`.

**Interfaces:**
- Produces:
  - `type Pair = readonly [Pt, Pt]`
  - `interface SatinParams`. One field per R§2 row that this stage ports. Lengths are in mm, percents are numbers (15 means 15%), and "split" params are `[number, number]`. The fields are:
    - `satinMethod`, `zigzagSpacingMM`, `pullCompMM`, `pullCompPercent`, `pushCompMM`
    - `shortStitchInset: number[]`, `shortStitchDistanceMM`
    - `splitMethod: 'default'|'simple'|'staggered'`, `maxStitchLengthMM: number|null`, `splitStaggers`
    - `reverseRails: 'automatic'|'none'|'first'|'second'|'both'`, `swapRails`
    - `runningStitchLengthMM`, `runningStitchToleranceMM`, `runningStitchPosition`
    - `startAtNearestPoint`, `endAtNearestPoint`
    - `contourUnderlay`, `contourStitchLengthMM`, `contourStitchToleranceMM`, `contourInsetMM`, `contourInsetPercent`
    - `centerWalk`, `centerWalkStitchLengthMM`, `centerWalkRepeats`, `centerWalkPosition`
    - `zigzagUnderlay`, `zigzagUnderlaySpacingMM`, `zigzagUnderlayInsetMM: [number,number] | null`, `zigzagUnderlayInsetPercent: [number,number] | null`, `zigzagUnderlayMaxStitchLengthMM: number|null`
    - `minStitchLengthMM`, `minJumpLengthMM`
    - `lockStart`, `lockEnd`, `forceLock`
  - The two `null` underlay insets mean "derive half of the contour value" (R§2).
  - `const DEFAULT_SATIN: SatinParams`, using the R§2 defaults. `runningStitchToleranceMM` defaults to 0.2, the code fallback.
  - `interface SatinDiagnostic { code: 'not-stitchable'|'closed-path'|'no-rung'|'unequal-points'|'two-rungs'|'dangling-rung'|'too-many-intersections'; point?: Pt }`
  - `offsetPoints(p1, p2, offMM: [number, number], offProp: [number, number]): Pair` (R§3.1). The degenerate threshold is `0.0001 * PX`.
  - `stitchDistance(pos0, pos1, prev0, prev1): number` (R§3.3), with both thresholds at `0.01 * PX`.
  - `const PX = 25.4 / 96`, exported from types.ts.

- [ ] **Step 1: Write failing tests.**
  - `offsetPoints` expands outward by mm.
  - A proportional offset of 0.1 on a 10 mm pair moves each point 1 mm.
  - A negative total larger than d is clamped so both points meet, never crossing.
  - The centre line at p = 30 (`offProp = [-0.3, -0.7]`) collapses both points onto the point 30% of the way from p1.
  - `d < 0.0001 * PX` returns the inputs unchanged.
  - `stitchDistance` is the perpendicular spacing on a straight ladder. On a curve it returns the outer (max) spacing. A previous pair shorter than 0.01 px falls back to point-segment distance.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Validate finite inputs.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): satin params, offsets and stitch distance`.

### Task 3: Rails, rungs and diagnostics

**Files:** Create `src/satin/rails.ts`. Test `test/satin/rails.test.ts`.

**Interfaces:**
- Consumes: `Subpath` (svgPath.ts, which keeps bezier node endpoints as segment `to` points), `flattenSubpath`, the Task 1 polyline functions and the Task 2 types.
- Produces: `classifySatin(subpaths: Subpath[], params: Pick<SatinParams,'reverseRails'|'swapRails'>): { rails: [Polyline, Polyline] | null; rungs: Polyline[]; diagnostics: SatinDiagnostic[] }`. This ports R§1:
  - flatten at `SATIN_FLATTEN_TOL_MM`
  - drop subpaths with ≤ 1 point
  - `railIndices`, with the 3-path and ≥4-path rules and the longest-two fallback
  - rails kept in original order
  - swap, then the reverse rules, including automatic 10-sample voting that reverses the second rail
  - `snapToGrid`
  - synthesized rungs for exactly 2 subpaths, from **segment node endpoints**, not flattened points (scale 1.1, and the `interpolate(0.2 * PX)` single rung)
  - the warnings
- One subpath means stroke-satin, which is deferred. It returns `rails: null` with the diagnostic `not-stitchable`.

- [ ] **Step 1: Write failing tests.**
  - 3 subpaths (2 rails + 1 rung) give rails in document order.
  - 5 subpaths (2 rails + 3 rungs) work.
  - The medium_font `O` style: closed-ring rails with start == end and 3 short rungs. Copy the `d` string from R§6 or extract it with `xz -dc`.
  - A rung endpoint exactly on a rail counts as intersecting.
  - A hash `#` shape, where every path crosses 2 others, falls back to the two longest.
  - `swapRails` works.
  - `reverseRails: 'automatic'` on rails drawn in opposite directions reverses the second rail. `'both'` reverses both.
  - A 2-subpath, 2-node satin gets 1 synthesized rung near the start (0.2 px along). A 2-subpath, 4-node satin gets rungs at the interior nodes.
  - Diagnostics are emitted for no-rung, unequal-points, dangling-rung and too-many-intersections.
  - A single subpath gives `rails: null` with `not-stitchable`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): satin rail and rung classification`.

### Task 4: Flattened sections and push compensation

**Files:** Create `src/satin/sections.ts`. Test `test/satin/sections.test.ts`.

**Interfaces:**
- Produces:
  - `applyPushComp(rail: Polyline, startMM: number, endMM: number): Polyline` (SC:677). Negative values extend, using `extendLine`. The no-op guard is `start + end >= length - 0.5 * PX`.
  - `flattenedSections(rails, rungs, pushCompMM: [number, number]): [Polyline, Polyline][]` (R§1). It skips rungs that cross the rails more than twice. Cuts use `project(nearestPoints(rung, rail)[1])`. It applies `cutMultiple` and filters pairs where both sides are non-null.

- [ ] **Step 1: Write failing tests.**
  - A ladder with 3 rungs gives 4 sections.
  - A rung at the very start, at distance 0, triggers the null quirk. Assert the section count matches a hand trace of upstream.
  - A rung that crosses the rails 3 times is ignored.
  - A rung that only comes near a rail (0.2 mm gap) still cuts.
  - `pushCompMM = [1, 1]` shortens both rails by 1 mm at each end. `[-1, 0]` extends the start by 1 mm along the first segment's direction.
  - A V tip with one rail of length 0.05 mm gives finite sections. This is Review Focus 2.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): satin flattened sections and push compensation`.

### Task 5: plotPointsOnRails

**Files:** Create `src/satin/plot.ts`. Test `test/satin/plot.test.ts`.

**Interfaces:**
- Consumes: `flattenedSections` output and `offsetPoints`/`stitchDistance`.
- Produces: `plotPointsOnRails(sections, spacingMM: number, offMM: [number,number] = [0,0], offProp: [number,number] = [0,0]): Pair[]`. This is an exact port of R§3.4 with no randomness, so the spacing multiple is always 1.
  - `numPoints` uses the **longer** rail.
  - The loop allows at most 2 revisions per stitch.
  - `toTravel` carries over between sections.
  - The final pair is added when its `stitchDistance` from the previous pair is more than 0.1 mm.

- [ ] **Step 1: Write failing tests.**
  - A straight 10 mm ladder 4 mm wide at spacing 0.4 gives 26 pairs, each perpendicular, with spacing 0.4 ± 1e-6. Derive the exact count by hand from the algorithm and pin it.
  - A V-shaped column, rails diverging 2 → 8 mm, keeps perpendicular spacing within 5% of 0.4 at every pair. That is the revision loop at work.
  - A 3-section ladder (rungs in the middle) has no spacing jump at section boundaries.
  - An offset `[1, 1]` widens every pair by 2 mm.
  - Empty sections give `[]`.
  - Spacing ≤ 0 throws `InvalidPlanError`.
  - A twisted ladder (rails cross halfway) terminates, with a pair count below 10 × length/spacing. This is Review Focus 4.
  - A column narrower than the spacing (0.2 mm wide, spacing 0.4) gives finite pairs. This is Review Focus 2.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Keep the upstream variable names (`toTravel`, `cursor`, `iterations`) and comments.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): satin plotPointsOnRails`.

### Task 6: Top layer, split stitches and short stitches

**Files:** Create `src/satin/split.ts`, `src/satin/topLayer.ts` and `src/satin/connect.ts`. Test `test/satin/topLayer.test.ts`.

**Interfaces:**
- Produces:
  - `insetShortStitches(pairs: Pair[], p: SatinParams): Pair[]` (R§3.5).
  - `splitPoints(a, b, aShort, bShort, p: SatinParams, count: number|null, rowNum: number, fromEnd: boolean): [Pt[], number|null]`. This covers default even-dist/even-n, simple (staggered with staggers = 1) and staggered (R§3.6). There is no jitter and no random phase.
  - `doSatin(pairs, p): Pt[]` (R§3.7). It takes `centerWalkIsOdd` from `p`.
  - `doZigzag(pairs, p): { stitches: Pt[]; peaks: { a: number[]; b: number[] } }`. `peaks` are stitch indices for the zigzag-method contour trim. An empty or 1-point input gives an empty result, where upstream crashes.
  - `doEStitch(pairs, p)` and `doSStitch(pairs, p)`. The S-stitch keeps the dead-code behaviour.
  - `topLayer(sections, p): { stitches: Pt[]; peaks? }`. It calls `plotPointsOnRails(sections, zigzagSpacingMM, pullCompMM, pullCompPercent/100)`, then dispatches on `satinMethod`. The zigzag method plots at spacing/2 inside `doZigzag`, as upstream does.
  - `addRunningStitches(from: Pt, to: Pt, out: Pt[], runLenMM)` and `connectAndAdd(group: Pt[], next: Pt[], runLenMM): Pt[]` (R§3.8). The junction duplicate is kept, because the assembly filter removes it.
- Note: e/s stitch are kept because appliqué edges (Stage 6) may use the e-stitch, and each is under 60 lines.

- [ ] **Step 1: Write failing tests.**
  - `doSatin` on a 4 mm straight ladder, no split, gives a zigzag alternating rail0/rail1 with 2 stitches per pair.
  - `maxStitchLengthMM` 3 on an 8 mm wide ladder, default method: every stitch in a split row (and its diagonals) is ≤ 3 + 0.01, and the row and the following diagonal have the same count. This is Review Focus 3. The guarantee covers stitches in split rows only: a diagonal after an unsplit row (row at or under the max) may exceed the max, as upstream does (see Task 6 review).
  - `staggered`, staggers 4: split points shift by L/4 per row. Hand-compute rows 1–3.
  - `simple`: no stagger.
  - Short stitches on a tight curve (inner rail radius 1 mm, outer 5 mm, distance 0.25, inset 15%): the inner-rail points get inset, no inset point crosses the column centre, and the outer rail is untouched.
  - `doZigzag` alternates sides at half spacing and returns peak indices. `[]` gives `[]`.
  - `doEStitch` gives per-row `[a, …, b, …, a]`.
  - `doSStitch` alternates direction per row.
  - `centerWalkIsOdd` reverses the output.
  - `connectAndAdd` inserts even running stitches when the gap is longer than the running length, and joins directly otherwise.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): satin top layer with split and short stitches`.

### Task 7: Underlays and single-group assembly

**Files:** Create `src/satin/underlay.ts`. Modify `src/satin/connect.ts` if needed. Test `test/satin/underlay.test.ts`.

**Interfaces:**
- Consumes: Tasks 4–6, plus `evenRunningStitch` (stitches/runningStitch.ts).
- Produces:
  - `centerLine(sections, positionPct, stitchLenMM, p): Pt[]` (R§4.1). It samples at `runningStitchToleranceMM` and adds a duplicate when only 1 stitch comes out.
  - `centerWalk(sections, p): Pt[]`, with repeats.
  - `contourUnderlay(sections, top, p): Pt[]` (R§4.2). Push compensation by the inset on both sides, and the odd/even reversal. When `satinMethod === 'zigzag'`, it trims to the peaks.
  - `zigzagUnderlay(sections, p): Pt[][]` (R§4.3). It returns the fwd and back groups and splits by `zigzagUnderlayMaxStitchLengthMM`.
  - `satinStitches(sections, p): Pt[]`. The R§4 fold with no start or end point: center walk → contour → zigzag underlay → top, joined by `connectAndAdd`.

- [ ] **Step 1: Write failing tests.**
  - The center walk on a straight ladder runs down the 50% line and back with repeats 2. With repeats 3 it goes down-back-down, and the top layer is reversed.
  - `centerWalkPosition` 25 shifts the line toward rail0.
  - The contour underlay on a ladder:
    - with inset 0.4 mm, both sides lie 0.4 mm inside the rails
    - the ends are shortened by 0.4 mm (the quirk)
    - it goes up one side and back down the other
  - The zigzag underlay is inset by 0.2 mm by default, half the contour inset even when the contour is off. Fwd + back form a lattice, and the max length splits long legs.
  - `satinStitches` with all three underlays gives segments in the order centre → contour → zigzag → top. Assert using y-extent signatures.
  - **Performance (Review Focus 5):** a 200 mm S-curve column 5 mm wide at spacing 0.4 with all underlays runs in under 300 ms.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): satin underlays`.

### Task 8: Satin element API and attribute mapping

**Files:** Create `src/elements/satin.ts`. Modify `src/index.ts` (export `stitchSatin`, `DEFAULT_SATIN`, the types and the polyline functions) and AGENTS.md (the deviations rows from Global Constraints, plus a "Satin (Stage 3)" repo-map line). Test `test/elements/satin.test.ts`.

**Interfaces:**
- Produces:
  - `interface SatinContext { previousStitch?: Pt; nextStitchApprox?: Pt }`. It is used by Task 10, and ignored until then.
  - `stitchSatin(subpaths: Subpath[], params: SatinParams, color: Thread, ctx?: SatinContext): { groups: StitchGroup[]; diagnostics: SatinDiagnostic[] }`:
    - it validates params, throwing `InvalidPlanError` for non-finite values, spacing ≤ 0, or empty `shortStitchInset` entries that are non-finite
    - it classifies rails and builds sections
    - it calls `satinStitches`
    - it returns one `StitchGroup` with `lockStart`/`lockEnd`/`forceLock`/`minJumpLengthMM` taken from params
    - empty output gives `groups: []` plus `not-stitchable`
  - `satinParamsFromAttributes(attrs: Record<string, string>): SatinParams`. It maps every `inkstitch:*` attribute in R§2:
    - booleans accept `yes|y|true|t|1`, case-insensitive
    - split params take one or two numbers, and an invalid value falls back to the default
    - `ties` maps to locks as in the Stage 2 loader
    - an unknown enum value falls back to the default
  - It lives in src so that Stage 6's SVG import can reuse it. It takes a plain record, so there is no DOM.

- [ ] **Step 1: Write failing tests.**
  - The medium_font `A` crossbar attributes map to the expected `SatinParams`.
  - `True`/`False` parse. `"0.2"` vs `"0.2 0.3"` split params parse.
  - An invalid enum gives the default.
  - `stitchSatin` on a ladder returns 1 group whose stitches are all finite, and passes `assemblePlan` → `validatePlan` → `writeEmbroidery('pes')`.
  - A single-subpath input gives `groups: []` with `not-stitchable`.
  - NaN spacing throws `InvalidPlanError`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Add the AGENTS.md rows.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): satin element API and attribute mapping`.

### Task 9: Angle-continuity metric

**Files:** Create `packages/engine/src/plan/angleContinuity.ts`. It is in src because Stage 6's quality checks reuse it. Test `test/plan/angleContinuity.test.ts`.

**Interfaces:**
- Produces: `maxZigzagAngleChange(stitches: Pt[], opts?: { minLenMM?: number }): number`, in degrees.
  - It takes the top-layer stitch sequence of a satin and finds each "rung stitch". That is the direction of every second stitch (rail0 → rail1), ignoring stitches shorter than `minLenMM` (default 0.5).
  - It returns the max absolute direction change between consecutive rung stitches.
  - This is the roadmap's metric: "max angle change between consecutive zigzags on a smooth curve. The legacy 45° steps must fail it."

- [ ] **Step 1: Write failing tests.**
  - A satin on a 20 mm-radius ring at spacing 0.4 has a max change of about 1.15° (0.4/20 rad), within 0.3°.
  - A synthetic legacy-style column whose rung directions are quantized to 0/45/90/135° along the same ring gives ≥ 44°.
  - Fewer than 2 rung stitches gives 0.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): satin angle-continuity metric`.

### Task 10: Start and end at the nearest point

**Files:** Create `src/satin/endpoints.ts`. Modify `src/elements/satin.ts`. Test `test/satin/endpoints.test.ts`.

**Interfaces:**
- Consumes: `SatinContext`. `previousStitch` is the last stitch of the previous element. `nextStitchApprox` is the next element's approximate first stitch; upstream's `next_stitch()` — read EL/SC to see how it approximates.
- Produces: the R§4.4 port. It covers `startPoint`, `endPoint` (dropped within `5 * PX` of the centre-line end), `compensatedShape`, `findCutPoints`/`splitLinestringAtEndPoint`, `sortStitchGroups`, `connectStitchGroupWithPoint` and `doEndPath`. It is wired into `stitchSatin` when the matching params are true **and** the context provides the point. Without context, the result is identical to Task 8.
- Also produces `firstStitchApprox(subpaths, params): Pt`. This is the satin's own answer to upstream's `first_stitch`/`next_stitch`, so callers (the Task 11 corpus driver, and Stage 6) can chain elements.

- [ ] **Step 1: Write failing tests.**
  - Without context, the output equals Task 8's.
  - With `previousStitch` beside the middle of a long ladder, the output's first stitch lies within 0.5 mm of the centre line at the nearest point. The column is still fully covered: the union of stitch y-extents equals the rails' extent ± spacing.
  - `nextStitchApprox` near the far end, within `5 * PX` of the centre-line end, is ignored.
  - `nextStitchApprox` beside the middle gives a last stitch within 0.5 mm of the compensated outline at that point.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): satin start/end at nearest point`.

### Task 11: Satin reference corpus

**Files:**
- Create `packages/engine/test/corpus/satin-<case>/input.svg` for each case below, plus `inkstitch.json`, and for glyph cases a copy of the font's `LICENSE`.
- Modify `test/corpus/loadFixture.ts`. Route elements the way upstream does (R§1 routing): `inkstitch:satin_column` true and more than 1 subpath means satin, otherwise stroke. Return a discriminated union `{ kind: 'stroke' | 'satin', … }`, with satin carrying `subpaths` (transformed, hoop-centred) and `params` from `satinParamsFromAttributes`.
- Modify `scripts/update-inkstitch-refs.ts` only if needed.

**Interfaces:**
- Produces: these fixtures. Each is 100 × 100 mm with `viewBox 0 0 100 100`, built from `tools/inkstitch/template.svg`, with a one-line comment.
  1. `satin-ladder`: a straight 60 mm column 4 mm wide, 3 rungs, defaults.
  2. `satin-ring`: a closed ring, rails at r 18 and 22 mm, 4 rungs, contour underlay. The angle-continuity case.
  3. `satin-s-curve`: an S column 5 mm wide, 5 rungs, center walk + zigzag underlay, pull comp 0.2 mm.
  4. `satin-wide-split`: a 12 mm wide column, `max_stitch_length_mm=4`, in three variants (`split_method` default, simple, staggered), one path each.
  5. `satin-short`: a tight 180° curve, `short_stitch_distance_mm=0.25`, `short_stitch_inset=15`.
  6. `satin-norung`: an old-style 2-subpath satin with matching node counts.
  7. `satin-methods`: the same column three times, with `satin_method` zigzag, e_stitch and s_stitch.
  8. `satin-glyph-medium`: medium_font `A` (the 3 satin paths) and `O` (`path7411`), attributes verbatim, glyph layer translated into the frame.
  9. `satin-glyph-tt`: tt_masters `A` (`path262`, `path233`, `path292`) and `S` (`path841`). Start and end at nearest are left at default true, which exercises Task 10 when chained in document order.
  10. `satin-glyph-initials`: initials_medium `A` (`path4003`, `path3989`) and `S` (`path168007`), with zigzag underlay.
- Glyph extraction: `xz -dc /opt/inkstitch/fonts/src/<font>/ltr.svg.xz` (read-only). Copy each satin path's `d` and every `inkstitch:*` attribute verbatim, set a stroke colour, and apply a group translate (plus a scale where the glyph's units differ) so it sits inside the frame. Note the font name and OFL license in the SVG comment, and copy `LICENSE` into the case directory.
- References: `npm run inkstitch-refs -w @em/engine -- --yes satin-…`. Check that every case produces stitches.

- [ ] **Step 1: Write failing loader tests.**
  - Each case loads.
  - Satin elements route as satin. The stroke cases in the Stage 2 corpus still route as stroke.
  - Glyph params match the verbatim attributes.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Write the fixtures, extend the loader and generate references.** Summarise the per-case counts in the report.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `test(engine): Ink/Stitch satin reference corpus`.

### Task 12: Satin comparison, the Stage 3 exit gate

**Files:** Modify `test/corpus/compare.ts` and `test/corpus/corpus.test.ts`, and AGENTS.md (the tolerance table plus a satin section).

**Interfaces:**
- Consumes: `loadFixture` (union), `stitchStroke`, `stitchSatin` (with `SatinContext` chaining in document order using `firstStitchApprox` and the previous group's last stitch), `assemblePlan`, and `maxZigzagAngleChange`.
- Produces:
  - `compareToInkstitch` handles satin cases, reusing the Stage 2 metrics and tolerances (stitches ±10%, breaks ≤ Ink/Stitch, colors equal, maxStitch, bounds 0.5 mm, Hausdorff 0.4 mm).
  - For cases tagged with a smooth curve (`satin-ring`, `satin-s-curve`, and the glyph `O`/`S`), it adds **angle continuity**:
    - our `maxZigzagAngleChange` ≤ Ink/Stitch's + 3°
    - and ≤ 15° absolute
    - measured on the top-layer stitches only; the test extracts them by running `stitchSatin` with all underlays forced off, and from the reference by taking the case's top-layer-only variant
  - Each smooth-curve fixture includes a second copy of the path with underlays off for this purpose, so add those copies in this task and regenerate their references.
  - A unit test feeds the angle metric a legacy-style 45°-quantized column and asserts it fails the ≤ 15° gate.
  - The side-by-side SVG artifacts are written as in Stage 2.

- [ ] **Step 1: Write failing tests.** Add `it.each` over the satin cases, and the angle-continuity assertions.
- [ ] **Step 2: Run** `npm test -w @em/engine -- corpus`. Fix real porting bugs in the owning src file, each with a focused regression test there, until it passes. Never loosen a tolerance without a recorded reason in AGENTS.md. A mismatch caused by a documented deviation gets a commented per-case expectation.
- [ ] **Step 3: Run** the full engine suite, lint, typecheck and build. Open 3 artifacts (ring, a glyph `S`, wide-split) and describe them.
- [ ] **Step 4: Commit** `test(engine): satin comparison and angle continuity; satin corpus passes`. Push and confirm CI is green (check, oracle, e2e).

**Stage 3 exit:** all satin corpus cases and all Stage 2 cases pass in CI, and angle continuity passes on the smooth-curve cases. Then write the Stage 4 plan (auto-fill), starting from `.reference/inkstitch/lib/stitches/auto_fill.py` and `fill.py`.
