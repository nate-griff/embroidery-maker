# Stage 6b: planDesign, Auto stitch choice, appliqué and text export

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One engine call, `planDesign(doc, opts)`, that turns a whole design (text in either font family, shapes, borders, appliqué, imported stitch files) into a safety-checked `StitchPlan` with the stats the export screen shows, plus an Ink/Stitch SVG of the same thing.

**Architecture:** A new folder `packages/engine/src/designPlan/` plans each visible object into engine elements (`EngineElement`, mm, hoop coordinates). Shapes and text outlines go through algorithm 7 (`outlineToElements`), which already implements the legacy app's Auto choice (satin under the fabric's `satMax`, fill above, per stroke segment). The elements are stitched in layer order with `stitchElements`, assembled with a lock-stitch mask, and checked with the existing safety checks. The SVG export writes the same elements.

**Tech Stack:** TypeScript, vitest, GEOS (geos-wasm) through `loadGeometry`, existing engine modules (Stages 2–6a).

**Spec:** `docs/superpowers/specs/2026-11-30-embroidery-maker-design.md` (§6.2 items 6 and 8, §6.3, §6.4 "Text features to keep", §6.6 "Save for Ink/Stitch", §8.3). Roadmap row 6 and its interfaces: `docs/superpowers/plans/2026-11-30-embroidery-maker-rebuild.md`. Stage 6a's plan (`2026-12-01-stage-6a-design-model.md`) lists what it left for 6b.

## Global Constraints

- License GPL-3.0-or-later. Ported files keep "Ported from <project> <version> <path>" headers; code new in this stage needs none.
- Engine units: float mm, origin at the hoop centre, y down, until `assemblePlan`, which writes 0.1 mm records.
- No DOM in the engine: `planDesign` must run in a Web Worker and in Node. Fonts and shape outlines come from the caller.
- Engine strings are codes and numbers only; the UI words them (`apps/web/src/strings.ts`). No user-facing English in the engine.
- Main app bundle ≤ ~1 MB gzipped: fontkit, delaunator and constrainautor stay lazy (`npm run check:bundle` guards it).
- Commits go straight to `main` (Nathan's standing instruction until v1), each ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Gates at every commit: `npm test`, `npm run typecheck`, `npm run lint`.
- **MVP rule (Nathan, Dec 2):** if a step is taking about half a day, get it to a stable point, file what's left as a deferred-review issue, and move on.
- The web app's Save and Open stay on the legacy v1 shape until Stage 8 (its tests pin `v: 1`). Wiring `planDesign` into a worker and the UI is Stage 8.

## Rulings taken for this plan

Listed for Nathan in the stage report.

- **R1, font ids:** The legacy app's 76 font ids equal legacy `FONTS` keys, and no Ink/Stitch font id clashes with them (checked: 0 overlap), so `TextObject.font` stays a bare id. The v2 → v3 migration replaces an unknown font name with `fredoka` (legacy's own fallback) and notes it. *If wrong:* add a prefix later in another migration.
- **R2, Ink/Stitch text size:** `scale = LETTER_HEIGHT_RATIO × size / font.sizeMM` (0.7 × size is legacy's letter height). *If wrong:* text sizes are off by one constant factor.
- **R3, stitch choice on Ink/Stitch fonts:** these are hand-digitized, so `auto`, `satin` and `fill` all stitch them as digitized. `outline` gives a triple run around the letters. Legacy fonts honour every choice through algorithm 7's mode. *If wrong:* a mode switch later.
- **R4, colour order:** objects stitch in layer order (bottom first), as they are drawn. Consecutive same-colour elements share one block (assemblePlan already joins them). No reordering across other colours, so layering stays right. *If wrong:* more colour changes than needed in some designs.
- **R5, pictures and knockout:** bitmap objects aren't planned until Stage 9 (tracing). They get a `bitmap-not-planned` warning. `clearUnder` and traced-shape knockout are Stage 9 too.
- **R6, outside-hoop rule (#43):** keep the 6a rule (needle positions, stitches and jumps), because that's what the machine actually does. *If wrong:* switch to object boxes.
- **R7, appliqué wording:** the engine reports each appliqué stop as `{ kind: 'applique-placement' | 'applique-tackdown', objectId, afterBlock }`; the UI words the instructions. Placement and tack-down are single running stitches (legacy `runAlong(pts, 25)`, 2.5 mm), and the edge is a satin `fabric.appW / 10` mm wide (3 mm on woven).
- **R8, shadow:** the shadow region is the letters offset by 8% of the size (legacy `off = 8` font units), rotated with the text, minus the letters and their outline. Only the visible part is stitched.
- **R9, imported stitch files:** a `stitches` object keeps its own stitches (scaled, flipped, rotated and moved), with no lock stitches added. Its jumps become jumps and its trims become trims.

## Review Focus

1. **Objects that give no stitches** (hidden, empty or whitespace-only text, a zero-size shape, a custom shape with fewer than 3 points): expect them skipped, with no throw and no empty colour block. Tested in Task 6.
2. **A font that doesn't load** (offline, a catalog id with no files): expect a `font-unavailable` warning for that object and the rest of the design planned. Tested in Task 5.
3. **A design edited while it plans:** expect `planDesign` to reject with an `AbortError` when `opts.signal` aborts, never resolve with a partial plan. Tested in Task 6.
4. **Same colour twice:** two adjacent objects of one colour give one block, and the same colour split by another colour gives three blocks. Tested in Task 6.
5. **Objects partly outside the hoop:** expect a plan plus an `outside-hoop` warning, not a throw. Tested in Task 8.

---

## File structure

```
packages/engine/src/design/types.ts         DESIGN_VERSION 3
packages/engine/src/design/migrate.ts       MIGRATIONS[2]
packages/engine/src/design/fontIds.ts       fontFamilyOf(id)
packages/engine/src/lettering/catalog.json  copy of the Ink/Stitch catalog, written by build-fonts
packages/engine/src/stitchPlan/assemble.ts  assemblePlanDetailed (ties mask)
packages/engine/src/safety/checks.ts        ties-aware cleanup
packages/engine/src/designPlan/types.ts     PlanOptions, PlanResult, PlanStats, PlanWarning, PlannedObject
packages/engine/src/designPlan/geometry.ts  shapeRings, borderRegion, inkRegion, transforms
packages/engine/src/designPlan/shape.ts     planShape (Auto choice, borders, appliqué)
packages/engine/src/designPlan/text.ts      planText (both font families, outline, shadow)
packages/engine/src/designPlan/stitchFile.ts stitchesGroups
packages/engine/src/designPlan/plan.ts      planDesign, planObjects
packages/engine/src/designPlan/stats.ts     planStats
packages/engine/src/export/elementsSvg.ts   engine elements → Ink/Stitch paths
packages/engine/src/export/designSvg.ts     planDesignSvg
packages/engine/test/designPlan/*.test.ts
```

---

### Task 1: Schema v3 and legacy font mapping

**Files:**
- Modify: `packages/engine/src/design/types.ts` (`DESIGN_VERSION = 3`), `packages/engine/src/design/migrate.ts`, `packages/engine/src/design/validate.ts` (a new `ImportNote` code), `packages/engine/scripts/build-fonts.ts` (also writes `src/lettering/catalog.json`)
- Create: `packages/engine/src/design/fontIds.ts`, `packages/engine/src/lettering/catalog.json`
- Test: `packages/engine/test/design/migrate.test.ts`, `packages/engine/test/design/fontIds.test.ts`

**Interfaces:**
- Produces: `fontFamilyOf(id: string): 'legacy' | 'inkstitch' | undefined`; `INKSTITCH_FONT_IDS: readonly string[]`; `MIGRATIONS[2]`; `ImportNote` code `'font-replaced'` with `{ objectId, from: string, to: 'fredoka' }`.

- [ ] **Step 1: Write failing tests.**
  - `fontFamilyOf('fredoka') === 'legacy'`, `fontFamilyOf('caffeine_KOR') === 'inkstitch'`, `fontFamilyOf('nope') === undefined`.
  - The legacy and Ink/Stitch id sets don't overlap.
  - `src/lettering/catalog.json` deep-equals `apps/web/public/fonts/inkstitch/catalog.json`.
  - Migration: a v1 file with fonts `fredoka`, `caffeine_KOR` and `comic-zz` migrates to `v: 3`. The first two are unchanged, the third becomes `fredoka`, and the import notes hold one `font-replaced` note with `from: 'comic-zz'`.
  - A file already at v2 migrates to v3. A file at v3 is unchanged. v4 is rejected as newer (the existing newer-version test, bumped).
  - `writeDesignFile(readDesignFile(x))` is still stable.
- [ ] **Step 2: Run** `npm test -w @em/engine -- design`. Expected: FAIL.
- [ ] **Step 3: Implement.** `MIGRATIONS[2]` maps each text object's `font` through `fontFamilyOf` and sets `v: 3`. Non-text objects pass through. `build-fonts.ts` writes the same catalog to both places. Update the stale "Stage 6b maps them" comment on `TextObject.font`.
- [ ] **Step 4: Run** `npm test && npm run typecheck && npm run lint`. Expected: PASS. The web tests still pin `v: 1` for Save.
- [ ] **Step 5: Commit** `feat(design): schema v3 maps legacy font names to font ids`.

### Task 2: Lock-stitch mask through assembly and safety (#43)

**Files:**
- Modify: `packages/engine/src/stitchPlan/assemble.ts`, `packages/engine/src/safety/checks.ts`, `packages/engine/src/index.ts`, `AGENTS.md` (outside-hoop rule, R6)
- Test: `packages/engine/test/stitchPlan/assemble.test.ts`, `packages/engine/test/safety/checks.test.ts`

**Interfaces:**
- Produces:
  - `assemblePlanDetailed(groups: StitchGroup[], opts?: AssembleOptions): { plan: StitchPlan; ties: boolean[] }`, where `ties.length === plan.records.length` and `ties[i]` is true for lock-stitch records.
  - `assemblePlan` returns `assemblePlanDetailed(...).plan` (no behaviour change).
  - `cleanTinyStitches(plan, ties?)` returns `{ plan, removed, ties? }`, keeping the mask aligned.
  - `SafetyOptions.ties?: boolean[]`.

- [ ] **Step 1: Write failing tests.**
  - The mask is true exactly on the records `lockStitches` produced, for a two-group, two-colour plan.
  - With a mask, a 4-stitch run of 0.1 mm stitches (no locks) is cleaned completely, and the lock records survive.
  - Without a mask, the old `TIE_GUARD` behaviour is unchanged. Add #43's gap tests: a tiny stitch at index 5 vs 6 of a run, text at exactly `minLetter`, and `applyTuningChanges` with `edgeRun: undefined`.
- [ ] **Step 2: Run** the two test files. Expected: FAIL.
- [ ] **Step 3: Implement.** `assemble.ts` already tracks `Rec.lock`; return it. `cleanTinyStitches` with a mask protects only masked records and drops the guard heuristic.
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(safety): clean tiny stitches by the real lock-stitch mask (#43)`.

### Task 3: Object geometry

**Files:**
- Create: `packages/engine/src/designPlan/geometry.ts`, `packages/engine/src/designPlan/types.ts` (the types in this task's and Task 6's Interfaces)
- Test: `packages/engine/test/designPlan/geometry.test.ts`

**Interfaces:**
- Consumes: `ShapeOutline`, `defaultShapeOutline`, `shapeFillRule` (export/shapeOutline.ts), `SubpathBuilder` (export/pathBuilder.ts), `flattenSubpaths`, `Geom`.
- Produces:
  - `objectMatrix(o: ObjectBase): Matrix`: translate (x, y) · rotate (rot°) · flip (scale −1, 1 when `flip`).
  - `shapeRings(o: ShapeObject, outline: ShapeOutline, geom: Geom): Pt[][] | null`: the shape's filled region in hoop mm, as rings, with the fill rule applied (evenodd rings resolved with GEOS). Returns null when the outline is unknown or the area is < 0.01 mm².
  - `borderRegion(rings: Pt[][], widthMM: number, geom: Geom): Pt[][]`: the band of `widthMM` centred on every ring's boundary (outer buffer minus inner buffer, mitre joins).
  - `inkRegion(elements: EngineElement[], geom: Geom): Pt[][]`: the union of each satin's area (rail 1 + reversed rail 2 as one ring per section), each fill's rings and each stroke buffered by 0.2 mm.
  - `transformElements(es: EngineElement[], m: Matrix): EngineElement[]`.

- [ ] **Step 1: Write failing tests.**
  - A 20×10 `rect` at (5, 5), rotated 90°, gives a ring with bounds [0, −5, 10, 15] (±1e-6).
  - `flip` mirrors x about the object's centre.
  - `band` with `inner: 0.5` has one hole, with area `π(R² − r²)` within 1%.
  - An unknown library kind with no caller outline gives null.
  - `borderRegion` of a 20 mm square at width 2 has area 160 mm² (22² − 18²) within 1%.
  - `inkRegion` of one satin between rails y = 0 and y = 2 over x 0..10 has area 20 within 1%.
- [ ] **Step 2: Run** `npm test -w @em/engine -- designPlan/geometry`. Expected: FAIL.
- [ ] **Step 3: Implement** with GEOS through the existing `Geom` wrapper (buffer, union, difference). Flatten curves at 0.05 mm.
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(designPlan): object geometry, borders and ink regions`.

### Task 4: Shapes, Auto stitch choice and appliqué

**Files:**
- Create: `packages/engine/src/designPlan/shape.ts`
- Test: `packages/engine/test/designPlan/shape.test.ts`

**Interfaces:**
- Consumes: Task 3; `outlineToElements` (+ `loadOutlineLibs`), `runningParamsFor`, `FabricPreset`.
- Produces: `planShape(o: ShapeObject, ctx: ObjectContext): PlannedObject`, with

```ts
interface ObjectContext { fabric: FabricPreset; geom: Geom; shapeOutline: ShapeOutline }
interface PlannedObject {
  objectId: number;
  elements: EngineElement[];   // stitch order, hoop mm
  stops: { kind: 'applique-placement' | 'applique-tackdown'; afterElement: number }[];
  warnings: PlanWarning[];
}
```

Rules, by `o.stitch ?? 'auto'`:

| Choice | Filled region | Border (`outline` true) |
|---|---|---|
| `auto` | `outlineToElements(rings, { mode: 'auto' })` | `borderRegion(rings, outlineW)` → mode `auto`, `outlineColor` |
| `satin` | mode `satin` | as auto |
| `fill` | mode `fill` | as auto |
| `outline` | a triple run (bean, `beanRepeats: [1]`, 2.5 mm) along every ring, `o.color`; no fill, no border | none |
| `applique` | placement run (stop) → tack-down run (stop) → satin edge `borderRegion(rings, appW / 10)` mode `satin`, all `o.color` | border after the edge, as auto |

The fill comes before the border. `density` passes through. `filled: false` skips the filled region (the border still sews).

- [ ] **Step 1: Write failing tests.**
  - A 4 mm × 40 mm filled bar, auto, woven: only satin elements.
  - A 40 mm square, auto: at least one fill element, and no satin over `satMax`.
  - The same square with `stitch: 'satin'` gives what mode `satin` gives.
  - `outline` choice: exactly one stroke element per ring, with `beanRepeats` [1].
  - Appliqué heart: elements in order run, run, satin(s); two stops after the first and second element, kinds placement then tack-down; the edge's satin width ≈ 3 mm on woven.
  - A border of width 1.5 mm gives satin elements in `outlineColor`, after the fill.
  - `filled: false` with a border: border only.
  - An unknown shape kind: no elements and one `shape-outline-unknown` warning.
- [ ] **Step 2: Run** the test file. Expected: FAIL.
- [ ] **Step 3: Implement `planShape`.**
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(designPlan): shapes with Auto stitch choice, borders and appliqué`.

### Task 5: Text

**Files:**
- Create: `packages/engine/src/designPlan/text.ts`
- Test: `packages/engine/test/designPlan/text.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 3, 4's `PlannedObject`; `renderText`, `renderLegacyText`, `fontFamilyOf`, `LETTER_HEIGHT_RATIO`, `placeText`.
- Produces: `planText(o: TextObject, ctx: TextContext): Promise<PlannedObject>`, with

```ts
interface FontProvider {
  inkstitch(id: string): Promise<LoadedFont>;   // from loadFont(meta, glyphs)
  legacy(id: string): Promise<LegacyFont>;            // from loadLegacyFont(id, bytes)
}
interface TextContext extends ObjectContext { fonts: FontProvider }
```

Rules:
- **Order:** shadow, then outline, then letters (legacy's parts order).
- **legacy fonts:** `renderLegacyText` with `sizeMM: size`, `arch`, `radius`, `spacing`, `density`, `color`, `originMM: (x, y)`, and `mode` from the stitch choice (`auto`/`satin`/`fill`; `outline` → a triple run around `inkRegion` of the auto result instead of the letters). Then rotate and flip about (x, y).
- **Ink/Stitch fonts:** `renderText` at R2's scale, centred on (x, y) by its `boundsMM`. Then rotate and flip. With `arch ≠ 0`, the text follows a circular arc, using `placeText`'s radius for the same arch and text width. R3 applies to the stitch choice.
- **Outline part** (`outline` true): `borderRegion(inkRegion(letters), outlineW)` → mode `auto`, `outlineColor`.
- **Shadow part** (`shadow` true): R8, mode `auto`, `shadowColor`.
- **No letters** when `filled === false`.
- **Warnings:** carry the renderer's warnings with the object id. A font that fails to load, or an id with no family, gives `{ code: 'font-unavailable', objectId, font }` and no elements.

- [ ] **Step 1: Write failing tests,** with fonts read from disk (`apps/web/public/fonts/...`) through a test `FontProvider`.
  - "Ann" in `fredoka` at 20 mm: elements present; their bounds' centre is (x, y) within 0.5 mm for `arch: 0`.
  - "Ann" in an Ink/Stitch font at size 20: the letter height ≈ 14 mm (R2) within 10%.
  - `rot: 90` swaps the bounds' width and height.
  - `outline: true, outlineW: 1.5`: the first elements are in `outlineColor`, then the letters.
  - `shadow: true`: the first elements are in `shadowColor`, and none of the shadow's stitches lie inside the letters' ink region by more than 0.3 mm.
  - `filled: false, outline: true`: outline colour only.
  - A provider that rejects: a `font-unavailable` warning, no elements, no throw.
  - Empty and whitespace-only text: no elements, no warnings.
- [ ] **Step 2: Run** the test file. Expected: FAIL.
- [ ] **Step 3: Implement `planText`.**
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(designPlan): text in both font families, with outline and shadow`.

### Task 6: planDesign and stats

**Files:**
- Create: `packages/engine/src/designPlan/plan.ts`, `packages/engine/src/designPlan/stitchFile.ts`, `packages/engine/src/designPlan/stats.ts`
- Modify: `packages/engine/src/index.ts`, `AGENTS.md` (repo map row, the rulings R4–R9)
- Test: `packages/engine/test/designPlan/plan.test.ts`, `packages/engine/test/designPlan/stitchFile.test.ts`

**Interfaces:**
- Consumes: Tasks 2–5; `stitchElements`, `fillParamsFor`/`satinParamsFor` via algorithm 7, `checkPlanSafety`, `tunedFabric`, `hoopById`, `loadGeometry`, `loadOutlineLibs`.
- Produces:

```ts
interface PlanOptions {
  fonts: FontProvider;
  shapeOutline?: ShapeOutline;   // default defaultShapeOutline
  tuning?: TuningSet;
  signal?: AbortSignal;
}
type PlanWarning =
  | SafetyWarning
  | ({ objectId: number } & (
      | { code: 'bitmap-not-planned' }
      | { code: 'shape-outline-unknown' }
      | { code: 'font-unavailable'; font: string }
      | LegacyTextWarning | TextWarning));
interface PlanStats {
  stitches: number; trims: number; jumps: number; colors: number; stops: number;
  threads: { rgb: RGB; stitches: number; lengthMM: number }[];
  boundsMM: [number, number, number, number] | null;
  minutes: number;   // legacy estMinutes: max(1, round(stitches / 650 + trims × 6 / 60 + colors × 0.5))
  safety: SafetyResult['summary'];
}
interface PlanResult {
  plan: StitchPlan;
  stats: PlanStats;
  warnings: PlanWarning[];
  stops: { kind: 'applique-placement' | 'applique-tackdown'; objectId: number; afterRecord: number }[];
}
function planObjects(doc: DesignDoc, opts: PlanOptions): Promise<PlannedObject[]>;   // used by Task 7
function planDesign(doc: DesignDoc, opts: PlanOptions): Promise<PlanResult>;
function stitchesGroups(o: StitchesObject): StitchGroup[];
```

Steps inside `planDesign`: load GEOS and the outline libraries once. Take visible objects bottom first. Check `signal` before each object. Bitmaps get R5's warning. `stitches` objects become groups (R9). All other objects' elements go through `stitchElements` in one call (so travel between objects is planned), with each appliqué stop as `stopAfter` on its element. Then `assemblePlanDetailed`, then `checkPlanSafety` with `ties`, the hoop, the tuned fabric and the doc. The plan returned is the cleaned one. `stats` come from it.

- [ ] **Step 1: Write failing tests.**
  - An empty design: a valid plan with 0 stitches, `minutes: 1`, no warnings.
  - Review Focus 1: hidden objects, empty text, a 0×0 shape and a 2-point custom shape give no stitches and no throw.
  - Review Focus 3: an aborted signal rejects with `name === 'AbortError'`.
  - Review Focus 4: two adjacent red squares give 1 block. Red, blue, red gives 3.
  - A bitmap gives `bitmap-not-planned` and the rest plans.
  - An appliqué shape gives 2 `stop` records and 2 entries in `stops`, at those records.
  - `stitchesGroups`: a 2-colour stitch file at scale 2, rotated 90°, keeps its stitch count, its colour count, and bounds rotated and doubled; its jumps and trims carry over.
  - The legacy sample (`docs/review/2026-11-30/app_plan.json` wrapped as a legacy design, as 6a's tests do) imports and plans without throwing.
  - `stats.threads` lengths add up to `threadLengthsMM(plan)`, and `minutes` follows the formula on a hand-made plan.
- [ ] **Step 2: Run** the test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): planDesign plans a whole design with safety checks and stats`.

### Task 7: Ink/Stitch SVG of the whole design (#44)

**Files:**
- Create: `packages/engine/src/export/elementsSvg.ts`, `packages/engine/src/export/designSvg.ts`
- Modify: `packages/engine/src/export/inkstitchSvg.ts` (share the document skeleton; update the "Stage 6b" header notes), `packages/engine/src/index.ts`
- Test: `packages/engine/test/export/designSvg.test.ts`

**Interfaces:**
- Consumes: Task 6's `planObjects`; the 6a export's skeleton, version metadata and colour groups.
- Produces:
  - `elementsToPaths(es: EngineElement[], sink: SvgSink): void`. A satin becomes one path holding its subpaths (rails then rungs) with `inkstitch:satin_column="True"` and its `SatinParams` as `inkstitch:*` attributes. A fill becomes a path of its rings with fill attributes. A stroke becomes a running-stitch path. `stopAfter` and `trimAfter` become `inkstitch:stop_after` and `inkstitch:trim_after`.
  - `planDesignSvg(doc: DesignDoc, opts: PlanOptions): Promise<InkstitchExport>`. Every planned object goes in, colour-grouped in stitch order. A text object becomes a group of paths (spec §6.6). Bitmaps and stitch files are skipped with the existing notes. Borders and appliqué now export as real satin columns (#44).

- [ ] **Step 1: Write failing tests.**
  - The SVG has the version metadata.
  - A design with text, a bordered shape and an appliqué shape reads back through `test/corpus/loadFixture.ts`. Its elements stitch, with the same element count and kinds as `planObjects` gave.
  - Satin paths carry `inkstitch:satin_column`. The appliqué's first two paths carry `inkstitch:stop_after`.
  - A reopen test through `tools/inkstitch/run.sh`, skipped when Ink/Stitch isn't installed, exits 0 and gives stitches.
- [ ] **Step 2: Run** the test file. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gates, plus the reopen test locally (`/opt/inkstitch` is installed here). Expected: PASS.
- [ ] **Step 5: Commit** `feat(export): Ink/Stitch SVG of the whole design, text and borders as satin columns (#44)`.

### Task 8: Full-design quality corpus (spec §8.3, the stage exit gate)

**Files:**
- Create: `packages/engine/test/designPlan/fixtures/*.json` (8 designs), `packages/engine/test/designPlan/quality.test.ts`
- Modify: `AGENTS.md` (the corpus and its checks)

**Interfaces:**
- Consumes: Task 6.

The designs: the legacy sample; "Emma" in a legacy script font; a 3-letter monogram in an Ink/Stitch monogram font; a filled heart with a border; an appliqué circle; bold text with outline and shadow; arched text; and a mix with a stitch file, partly outside the hoop.

Checks on each cleaned plan:
- **Stitch length:** no stitch (not jump) longer than `satMax + 2 × pull + 0.1` mm, or under 0.3 mm unless the ties mask marks it.
- **Density:** `findDenseSpots(plan).hot === 0`.
- **Hoop:** every needle position inside the hoop, except the outside-hoop fixture, which must warn `outside-hoop` (Review Focus 5).
- **Ties:** every colour block starts with a tie-in and ends with a tie-off (ties mask true at its first and last stitch).
- **Time:** the whole corpus plans in under 60 s on CI.

- [ ] **Step 1: Write the fixtures and the test.**
- [ ] **Step 2: Run it.** Fix real failures at their source in Tasks 3–6's code. A failure that would take more than about half a day goes into an `EXPECTED_FAILURES` table with its issue number, filed with the bug label (MVP rule).
- [ ] **Step 3: Run** the gates. Expected: PASS.
- [ ] **Step 4: Commit** `test(designPlan): full-design quality corpus (spec 8.3)`.
