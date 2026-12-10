# Stage 9: Pictures (wizard, tracing, brush, eraser, bucket, clear-under, coloring page)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pictures become real: the "Add picture" wizard (photo → cut out → simplify colours → add, or → trace into shapes and letters) puts a paintable picture on the board; the planner traces each picture into colour regions and stitches them (satin for thin parts, fill for big ones, dark details on top, each colour once); Brush, Eraser and Paint bucket paint on pictures; text clears the picture under it ("Clear it" / "Clear around letters" / "Keep it"); the export screen prints a coloring page; the wizard's "Have an embroidery file you bought?" link opens a stitch file. Exit: Playwright adds a generated PNG through the wizard, removes one colour, adds it, sees the plan stitch it, and saves a PES with one thread per remaining colour, on desktop and the 390 × 844 `mobile` project; a review script writes side-by-sides for Nathan to judge.

**Architecture:** The legacy app's raster helpers (blur, morphology, components, k-means in Lab, mode filter, small-region merging, background detection, lasso masks) are ported as pure functions into `packages/engine/src/picture/`, used by both the web wizard (main thread, as legacy) and the planner. The planner traces a `BitmapObject` at plan time (`picture/trace.ts`: per-label connected regions → pixel-edge rings → simplified, corner-keeping smoothed rings in the picture's mm frame) and stitches each region with Stage 6b's `heldRegion` (algorithm 7), cached by a content hash in the worker. Knockout runs in the planner too: a text above a picture with `clearUnder` clears pixels (or whole specks) before tracing, and cuts or drops traced shapes. In the web, `BitmapObject` joins the editor model; its labels are frozen and shared across undo copies like stitch data; the canvas draws it from a cached label canvas and hit-tests it by pixel. The wizard is a modal; letter recognition's scoring is pure engine code fed by a glyph table the web draws from legacy fonts.

**Tech Stack:** TypeScript, `@em/engine` (GEOS via `loadGeometry`), React 19, Vite 8, Zustand 5, Vitest 5 (happy-dom, @testing-library/react), Playwright 1.65 (CI only), pngjs (web devDependency, Node scripts and e2e only).

**Spec:** `docs/superpowers/specs/2026-11-30-embroidery-maker-design.md` §6.5 Pictures (L161–184: label maps stay paintable; trace at plan time with a cache; "Trace into shapes & text" makes vectors and text; the Ink/Stitch export uses the traced vectors; keep the legacy app's wizard; potrace-style colour regions with specks merged; thin → satin, large → fill, dark details on top; order colours to limit colour changes; done when Nathan judges side-by-sides), §5 (L91–92 brush, eraser, bucket, knockout, the wizard; L100 printables include the coloring page), §8.4 (Playwright). Roadmap row 9 in `docs/superpowers/plans/2026-11-30-embroidery-maker-rebuild.md` (L457: helpers in `packages/engine/src/picture/` with tests; cache by bitmap and version; a dev-only review; the corpus only with Nathan's OK). 6b R5 (pictures and knockout wait for Stage 9), 8c R14 (coloring page) and "After 8c". The port reference is `legacy/Embroidery-Maker.html`, cited as **L<line>**. Read `AGENTS.md` first: "Design model (Stage 6a)", "Design planner (Stage 6b)" and "Web app architecture".

## Rulings taken for this plan

Listed for Nathan in the stage report.

- **R1, scope and order:** one plan, engine first (Tasks 1–5), then the board (6–7), the wizard (8–10), the painting tools (11), the coloring page (12), the review and exit (13). Letter recognition (Task 10) is last among the wizard tasks because the MVP rule may park it. *If wrong:* each piece is its own task.
- **R2, where the raster code runs:** The legacy app's helpers are pure engine functions on `Uint8ClampedArray` / `Int32Array` buffers. The wizard runs them on the main thread with legacy's "Working…" indicator and 40 ms debounce, as legacy did; a worker is not added. *If wrong:* a worker wrapper around the same functions.
- **R3, the tracing cache key is a content hash:** `BitmapObject` has no version field and the worker gets structured clones, so the cache is a module-level LRU of 16 entries in `picture/trace.ts`, keyed by FNV-1a over `w`, `h`, `mmW`, the palette, the RLE labels (after knockout) and the trace options. *If wrong:* a `version` field, which is a design-file change (v5).
- **R4, how a picture is traced:** legacy's own stitching of pictures (L940–1100: `thin`, `tracePaths`, `planEmbroidery`) is not ported; the engine's algorithm 7 stitches instead (spec "satin (alg 7)"). Steps: specks under `MIN_REGION_MM2` = 1 mm² merge into their neighbours (`mergeSmall`, dark details kept down to a fifth, keepLone false); if more than `MAX_REGIONS` = 500 regions remain, the threshold doubles until they fit; each 4-connected region of one label becomes pixel-edge rings (outer and holes), simplified by Douglas–Peucker at `TRACE_SIMPLIFY_PX` = 1, then smoothed by two rounds of Chaikin corner cutting that keep any point turning more than 60°. Neighbouring regions are traced independently, so their shared edge can differ by up to about a pixel; fabric pull compensation covers that. *If wrong:* a shared-edge tracer is a later quality pass.
- **R5, stitch order of a picture:** regions are grouped by palette colour, colours ordered light to dark by Lab L (dark details on top, each colour once), regions within a colour by their top-left pixel. `stitch` choice: `auto`/missing → algorithm 7 `auto`, `satin` → `satin`, `fill` → `fill`, `outline` → a run along each region's rings, `applique` → `auto`. *If wrong:* a different sort in one function.
- **R6, knockout lives in the planner and is drawn the same way:** a visible text with non-empty `text` and `clearUnder` `box` or `letters`, above a picture or a traced shape, knocks it out (legacy `knockersAbove`, L2431; a missing `clearUnder` clears nothing, as legacy). `letters` = the text's stitched ink region grown by 0.7 mm; `box` = the ink's box in the text's own frame, padded by max(0.8, 0.12 × its height) mm. On a picture, `box` also removes whole specks that are at least 30% inside and no bigger than 3× the box, and halo specks at least 50% within 2 px of the hit (legacy `knockMask`, L2470–2510). A traced shape is dropped when at least 30% of it is under the padded box and it is no bigger than 3× the box; under `letters` it has the grown letters cut out. The web draws the same pixels cleared by calling the engine's `knockMask` on a hit mask it rasterizes. New text gets `clearUnder: 'box'`, as legacy `mkText`. *If wrong:* the thresholds are constants in one file.
- **R7, wizard state and the picture's source:** the wizard is a modal (`ModalId` gains `'picture'`) driven by a small store `state/wizard.ts` (`mode: 'add' | 'trace' | 'edit'`, `editId`). The wizard's source image and cut-out (legacy `_src`) live in a module-level `Map<objectId, PictureSource>` in `state/pictureSources.ts`, not on the object, so undo copies don't duplicate megabytes; it lasts for the session only, as legacy's `_` key (never saved). "Change colors & shapes" shows when a source exists. *If wrong:* sources saved in the file, a v5 change.
- **R8, labels are shared and frozen:** like stitch data (8c), a picture's `labels` array is frozen and shared by every copy of the doc (`cloneObjects`), and `planKey` hashes it once per array (`dataKey`). Painting never edits labels in place: a stroke paints into a decoded working buffer and commits a new encoded array on pointer-up, as one undo step. *If wrong:* undo copies get slow with big pictures, as stitch files did before 8c.
- **R9, Brush makes a hoop-sized drawing:** legacy L2693–2720: the first brush stroke after choosing Brush creates a bitmap named 'Drawing' at 4 px/mm covering the hoop (`mmW` = hoop width, centred); later strokes in the same Brush session paint into it. *If wrong:* one constant.
- **R10, letter recognition's glyph table is drawn in the browser:** legacy `buildGlyphDB` (L3960–4000) draws every legacy font with `fillText` at 60 px on a 96 px canvas; the web does the same after loading the legacy app's faces (`ensureFonts`), with a progress line. Matching, rows, words and confidence are pure engine code (`picture/letters.ts`), tested with a synthetic table. *If wrong:* a prebuilt table shipped as data.
- **R11, the review for Nathan is a script:** `apps/web/scripts/review-pictures.ts` runs the engine pipeline (background, simplify at legacy defaults 5 colours / simplicity 4, trace, plan, Ink/Stitch SVG) over synthetic images and any PNGs in an input folder, and writes side-by-side SVGs, the Ink/Stitch SVGs and a stats CSV. The controller writes it to `/mnt/project-files/embroidery-maker/stage-9-review/`. Nathan's Etsy share isn't mounted here, so the report asks him for PNGs (and Ink/Stitch versions) to drop into `/mnt/project-files/embroidery-maker/stage-9-corpus/`. *If wrong:* a dev page like `review.html`.
- **R12, the coloring page:** legacy L4700–4710 from the board drawing: render the design at 4 px/mm with `renderDesign`, double it, quantise each pixel to the nearest design colour (white background its own label), `boundaryMask` → dilate 1 → blur 1 → grey lines on white, printed with `printWindow`. Button `#printColoring` on the export screen beside the other printables. *If wrong:* one function.
- **R13, the "embroidery file you bought" link:** step 1's tip link closes the wizard and opens the existing Open picker for stitch files (8c `openStitchFile` flow), as legacy `wStitchFile` (L4196). *If wrong:* one handler.

## Global Constraints

- Every user-facing string lives in `apps/web/src/strings.ts` (never-break rule 3); components and modules import from it, tests assert against it. `strings.ts` stays free of browser-only and asset imports. Bold runs in strings use `**…**`. Wizard and panel copy is legacy's, verbatim (L289–354, L3027–3040, L3123–3125, L3163–3170, L4146–4415 messages).
- Plain words, second person, no embroidery jargon in the main flow. New warning wording is checked against the jargon list in `apps/web/test/plan/wording.test.ts`.
- Every UI tidy-up versus legacy goes in `docs/ui-changes-from-legacy.md` (never-break rule 4) in the task that makes it; each parity line a task delivers is ticked in `docs/parity-checklist.md` in that task.
- Port faithfully: legacy class names, ids, CSS values, strings, constants and thresholds. Ported files start with `// Ported from legacy/Embroidery-Maker.html <function or section names> (the original MVP, GPL-3.0-or-later)`.
- Legacy `whiteMargin` (L807, unused) is not ported.
- Units: editor and engine float mm, hoop-centred, y down; a picture's pixel (px, py) is at ((px + 0.5)/w − 0.5)·mmW, ((py + 0.5)/h − 0.5)·mmH in its own frame (mmH = mmW·h/w), then `objectMatrix`; pixel-edge corners use px/w, py/h without the 0.5.
- Every localStorage access is wrapped in try/catch.
- Breakpoints 980 px and 680 px; every flow in this stage works on a 375 px-wide touch screen with no horizontal scroll.
- Strict TS, ESLint, Prettier as configured. Node 24: prefix commands with `PATH=/opt/node24/bin:$PATH`.
- Gates at every commit: `npm test`, `npm run typecheck`, `npm run lint`. Playwright runs in CI only; locally `cd apps/web && npx playwright test --list` catches load errors.
- E2E specs must not import `@em/engine`'s index (import `packages/engine/src/formats/index` directly) and call `presetMachine(page)` before `goto`.
- Any task that touches the build or a lazy import ends with `npm run build && REQUIRE_GEOS=1 npm run check:bundle` passing.
- Engine functions new in this stage are exported from `packages/engine/src/index.ts` only where the web needs them.
- Commits go straight to `main`, each ending with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never stage `packages/engine/test/legacyfonts/`, `.superpowers/` or `HANDOFF.md`. Implementers don't push; the controller pushes.
- **MVP rule (Nathan, Dec 2):** "we're going for an MVP, so if something is taking like half a day on a single step, get it to a stable point and we'll do a bunch of bug fixing and finalization stuff after we get a general working product that works for most things". File what's left as a `deferred-review` issue and move on.

## Review Focus

1. **A huge or noisy photo:** a 4000 × 3000 phone photo is scaled to 800 px on its longest side (legacy `WORK`) before anything runs, and a picture of noise plans in bounded time because of `MAX_REGIONS` (Task 3 test: 200 × 200 random labels trace to ≤ 500 regions).
2. **An empty or all-removed picture:** removing every colour, erasing everything or knocking it all out leaves a picture that plans to no elements and no error, and the wizard's Add stays disabled with nothing kept (Tasks 4, 9, 11 tests).
3. **A transparent PNG or a picture with no clear background:** transparent pixels are composited on white (legacy), and "Keep the whole picture" on a busy photo keeps everything (`detectBackground` returns null) rather than eating the subject (Tasks 2, 8 tests).
4. **Undo after painting and big pictures:** one stroke is one undo step; undo restores the exact previous labels array (same reference), and twenty edits of an 800 × 800 picture don't copy its labels (Tasks 6, 11 tests).
5. **A file that isn't a picture, or a HEIC from an iPhone:** legacy's two error strings show and the wizard stays on step 1 (Task 8 test).

## File structure

```
packages/engine/src/picture/
  raster.ts      blur, morphology, components, kuwahara, Lab, k-means, mode filter,
                 mergeSmall, smoothLabels, simplifyColors, simplifyPath      (Task 1)
  cutout.ts      polygonMask, tightenMask, detectBackground, backgroundMask,
                 labDist, applyRemovals, finalizePalette, labelBounds,
                 boundaryMask                                              (Task 2)
  trace.ts       traceRings, simplifyRing, smoothRing, traceBitmap + cache  (Task 3)
  knock.ts       knockMask, knockRegion, Knock                              (Task 5)
  letters.ts     glyph scoring, analyzeTrace, buildTraceObjects             (Task 10)
packages/engine/src/designPlan/bitmap.ts   planBitmap                       (Task 4)
apps/web/src/canvas/bitmap.ts              label canvas, pixel hit, knocked draw (Tasks 6, 7)
apps/web/src/panels/PicturePanel.tsx       (Task 7)
apps/web/src/state/wizard.ts, state/pictureSources.ts                       (Task 8)
apps/web/src/wizard/PictureWizard.tsx, wizard/load.ts, wizard/StepCut.tsx,
  wizard/StepColors.tsx, wizard/StepTrace.tsx, wizard/glyphs.ts             (Tasks 8–10)
apps/web/src/canvas/paint.ts, panels/PaintPanels.tsx                        (Task 11)
apps/web/src/export/coloring.ts                                             (Task 12)
apps/web/scripts/review-pictures.ts, apps/web/e2e/pictures.spec.ts          (Task 13)
```

---

### Task 1: Raster helpers and colour simplifying (engine)

**Files:**
- Create: `packages/engine/src/picture/raster.ts`
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/test/picture/raster.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces (all pure; images are `Uint8ClampedArray` RGBA or RGB as named, masks `Uint8Array` 0/1, label maps `Int32Array` with −1 empty, row-major `w × h`), ported from the cited lines with legacy's constants:
  - `blurR(a: Float32Array, w, h, r): Float32Array` (L445, box blur via `boxH`/`boxV`), `blur3(rgb: Uint8ClampedArray, w, h, r): Uint8ClampedArray` (L472)
  - `dilate(m: Uint8Array, w, h, r): Uint8Array`, `erode(...)` (L481, L499)
  - `components(m: Uint8Array, w, h): { lab: Int32Array; sizes: number[] }` (L508, 4-connected, −1 off-mask)
  - `kuwahara(rgb, w, h, r): Uint8ClampedArray` (L624), `rgbToLab(r, g, b): [number, number, number]` (L658), `mulberry32(seed): () => number` (L666), `kmeans(pts: Float32Array, dim, k, seed, iters = 16): { centers: Float32Array; assign: Int32Array }` (L668)
  - `modeFilter(lab: Int32Array, w, h): Int32Array` (L694), `mergeSmall(lab, w, h, minArea, lightOf: (label) => number, keepLone: boolean): Int32Array` (L709), `smoothLabels(lab, w, h): Int32Array` (L746)
  - `simplifyColors(rgb: Uint8ClampedArray /* RGB */, mask: Uint8Array, w, h, nColors: number, simp: number): { labels: Int32Array; sm: Uint8ClampedArray; k: number }` (L759, seed 12345, ≤ 30000 samples, chroma weight 1.6, the extra white cluster, `minArea = max(6, round(n · 0.0004 · 1.5^(simp − 1)))`)
  - `simplifyPath(pts: [number, number][], eps: number): [number, number][]` (L976, Douglas–Peucker)

- [ ] **Step 1: Write the failing tests:** `components` of a 5 × 5 mask with two blobs gives two labels with the right sizes and −1 elsewhere; `dilate` then `erode` of a single-pixel hole closes it; `rgbToLab(255, 255, 255)[0]` ≈ 100 (±0.5) and `rgbToLab(0, 0, 0)[0]` ≈ 0; `kmeans` of two well-separated point clouds with seed 1 assigns them to two clusters and is identical across two runs; `modeFilter` turns a lone pixel into its neighbours' label; `mergeSmall` merges a 3-pixel speck into its surrounding label at `minArea` 10, but keeps a 3-pixel speck whose L is 18+ darker than its surroundings when `minArea / 5 ≤ 3`; `simplifyColors` of a 60 × 60 image (left half red, right half blue, a 1-pixel noise sprinkle) with `nColors` 2, `simp` 4 gives `k` ≤ 3, two dominant labels split at x = 30 (±1 column) and no label under 6 pixels; the same call twice gives identical labels; `simplifyPath` of a straight 10-point line keeps 2 points and of an L keeps 3.
- [ ] **Step 2: Run** `npm test -w @em/engine -- picture/raster`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the ports in `picture/raster.ts`; export `simplifyColors`, `components`, `dilate`, `blurR`, `rgbToLab`, `simplifyPath` from the index.
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): port the legacy app's raster helpers and colour simplifying`.

### Task 2: Cut-out, background and palette helpers (engine)

**Files:**
- Create: `packages/engine/src/picture/cutout.ts`
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/test/picture/cutout.test.ts`

**Interfaces:**
- Consumes: Task 1's `components`, `dilate`, `erode`, `blurR`, `rgbToLab`.
- Produces, ported with legacy's constants:
  - `polygonMask(pts: [number, number][], w, h): Uint8Array` (L530, even-odd scanline)
  - `tightenMask(rgb, mask, loop: [number, number][], w, h): Uint8Array` (L550–619; returns the loop's mask unchanged when trimming would remove over 80%)
  - `detectBackground(rgb, w, h): [number, number, number] | null` (L825), `backgroundMask(rgb, w, h, bg, mode: 'outside' | 'everywhere'): Uint8Array` (L846), `labDist(a: number[], b: number[]): number` (L864)
  - `applyRemovals(labels: Int32Array, removed: ReadonlySet<number>): Int32Array` (L867)
  - `finalizePalette(labels: Int32Array, sm: Uint8ClampedArray, k: number): { labels: Int32Array; palette: [number, number, number][] }` (L882, palette dark → light, unused labels dropped and renumbered)
  - `labelBounds(labels, w, h): { x: number; y: number; w: number; h: number } | null` (L897; null when every pixel is −1)
  - `boundaryMask(labels, w, h): Uint8Array` (L907)
  - `cropLabels(labels, w, h, box): Int32Array` (the crop step of legacy `wDone`, L4330)

- [ ] **Step 1: Write the failing tests:** `polygonMask` of a 10 × 10 square loop on a 20 × 20 image covers exactly 100 pixels (±10%); `detectBackground` of a red disc on white returns white (each channel ≥ 245) and of a 4-colour checkerboard returns null; `backgroundMask(..., 'outside')` of a white ring around a red disc on white keeps the disc and the white inside the ring, `'everywhere'` drops the inside white too; `tightenMask` of a loop drawn loosely around a red disc on white returns about the disc (IoU ≥ 0.8), and of a loop round a busy pattern returns the loop's own mask; `finalizePalette` of labels {0, 2} with colours black at 2 and white at 0 renumbers to black 0, white 1; `labelBounds` of all −1 is null; `boundaryMask` of a two-label image marks the dividing column only; `applyRemovals` sets removed labels to −1.
- [ ] **Step 2: Run** `npm test -w @em/engine -- picture/cutout`. Expected: FAIL.
- [ ] **Step 3: Implement** and export the web-facing ones (all of the above).
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): port the legacy app's cut-out, background and palette helpers`.

### Task 3: Tracing a picture into regions (engine)

**Files:**
- Create: `packages/engine/src/picture/trace.ts`
- Test: `packages/engine/test/picture/trace.test.ts`

**Interfaces:**
- Consumes: `decodeLabels` (`design/rle.ts`), Task 1's `mergeSmall`, `components`, `simplifyPath`, `rgbToLab`; `BitmapObject`.
- Produces:
  - `MIN_REGION_MM2 = 1`, `MAX_REGIONS = 500`, `TRACE_SIMPLIFY_PX = 1`, `TRACE_CACHE_SIZE = 16`
  - `traceRings(regionMask: Uint8Array, w, h): [number, number][][]` (legacy L3903–3930: closed loops along pixel edges, corners in pixel units, outer ring counter-clockwise, holes clockwise)
  - `smoothRing(ring: [number, number][], rounds = 2, cornerDeg = 60): [number, number][]` (R4 Chaikin)
  - `interface TracedRegion { label: number; color: RGB; rings: Pt[][] /* picture frame mm */ ; areaMM2: number; top: number; left: number }`
  - `traceBitmap(o: Pick<BitmapObject, 'w' | 'h' | 'palette' | 'labels' | 'mmW'>, labels?: Int32Array): TracedRegion[]`: R4's steps, ordered by R5 (colour light → dark, then top, then left); `labels` overrides the decoded labels (knockout passes them); cached by R3's key.
  - `traceCacheStats(): { hits: number; misses: number }` (tests only)

- [ ] **Step 1: Write the failing tests:** `traceRings` of a 4 × 4 square mask gives one 4-corner ring (after collinear points dropped by `simplifyPath`) of area 16; of a square with a 2 × 2 hole gives an outer ring and a hole of opposite winding; `traceBitmap` of a 40 × 20 picture, mmW 40, left half label 0 (white), right half label 1 (black): two regions, white first, each about 400 mm² (±5%), the black region's rings within x ∈ [0, 20] ± 0.6 mm in picture mm (centred frame); a 1-pixel black speck in the white half at mmW 40 is merged (no third region) but at mmW 400 (16 mm² per pixel) is kept; 200 × 200 random labels over 8 colours trace to ≤ 500 regions; tracing the same object twice is one miss and one hit; changing one label value is a miss; an all-−1 picture gives `[]`.
- [ ] **Step 2: Run** `npm test -w @em/engine -- picture/trace`. Expected: FAIL.
- [ ] **Step 3: Implement** in `picture/trace.ts`.
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): trace pictures into colour regions, cached`.

### Task 4: Planning and exporting pictures (engine)

**Files:**
- Create: `packages/engine/src/designPlan/bitmap.ts`
- Modify: `packages/engine/src/designPlan/plan.ts` (bitmaps planned; remove the `bitmap-not-planned` push), `packages/engine/src/designPlan/types.ts` (remove the `bitmap-not-planned` warning), `packages/engine/src/export/designSvg.ts` and `export/inkstitchSvg.ts` (remove `bitmap-not-exported`), `apps/web/src/plan/wording.ts` (drop both cases), `AGENTS.md` (6b R5 note: pictures are planned from Stage 9)
- Test: `packages/engine/test/designPlan/bitmap.test.ts`; update `test/designPlan/plan.test.ts`, `test/export/designSvg.test.ts`, `test/export/inkstitchSvg.test.ts`, `apps/web/test/plan/wording.test.ts`

**Interfaces:**
- Consumes: Task 3's `traceBitmap`; `heldRegion(rings, mode, color, o, ctx)` and `run(rings, color, false)` (`designPlan/shape.ts`); `objectMatrix`; `transformElements`.
- Produces:
  - `planBitmap(o: BitmapObject, ctx: ObjectContext, labels?: Int32Array): PlannedObject`: each traced region's rings mapped through `objectMatrix(o)` to hoop mm, stitched by R5's choice; elements in R5 order; no warnings for an empty picture.
  - `planObjects` plans bitmaps with `planBitmap` (Task 5 adds knockout); `designSvgFrom` exports a picture's elements like any object's.

- [ ] **Step 1: Write the failing tests:** a 40 × 40 picture, mmW 40, a 30 × 30 mm black square on white-removed (label −1 outside) plans one fill-type element set in black whose ink region covers 900 mm² ± 8%; a 40 × 40 picture with a 2-pixel-wide black stripe (2 mm) plans satin (an element of kind `satin`); `stitch: 'fill'` on the same stripe plans `fill`; `stitch: 'outline'` plans only `stroke` elements; a two-colour picture's elements are light colour first; a picture moved by x = 10 and rotated 90° has its elements' bounds moved and turned the same; an all-empty picture plans `elements: []` and no warnings; `planDesign` of a doc with a picture has stitches > 0 and no `bitmap-not-planned`; `designSvgFrom` of it has paths for the picture and no `bitmap-not-exported` note; `wording.test.ts` no longer lists the two codes.
- [ ] **Step 2: Run** `npm test -w @em/engine -- designPlan export` and `npm test -w @em/web -- wording`. Expected: FAIL.
- [ ] **Step 3: Implement** `planBitmap` and wire it.
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): plan and export pictures by their traced regions`.

### Task 5: Clear-under (knockout) in the planner (engine)

**Files:**
- Create: `packages/engine/src/picture/knock.ts`
- Modify: `packages/engine/src/designPlan/plan.ts` (knockers found and planned first), `packages/engine/src/designPlan/shape.ts` (`planShape` takes knocks), `packages/engine/src/index.ts` (export `knockMask`, `KNOCK`)
- Test: `packages/engine/test/picture/knock.test.ts`, additions to `test/designPlan/plan.test.ts`

**Interfaces:**
- Consumes: Task 2's `polygonMask`; Task 1's `components`, `dilate`; `inkRegion`, `objectMatrix`, `planText`; `geom` buffer and difference (as `designPlan/geometry.ts` uses GEOS).
- Produces:
  - `KNOCK = { lettersGrowMM: 0.7, boxPadMinMM: 0.8, boxPadFrac: 0.12, specInside: 0.3, specMaxBox: 3, haloInside: 0.5, haloPx: 2 }`
  - `interface Knock { mode: 'box' | 'letters'; region: Pt[][] /* hoop mm */; boxAreaMM2: number }`
  - `knockRegion(t: TextObject, planned: PlannedObject, geom: Geom): Knock | null` (null when the text planned no elements)
  - `knockMask(lab: Int32Array, w, h, hit: Uint8Array, mode: 'box' | 'letters', maxSpeckPx: number): Uint8Array` (pixels to clear: `hit`, plus for `box` R6's specks and halo; `maxSpeckPx` = 3 × box area in pixels)
  - `knockLabels(o: BitmapObject, knocks: Knock[]): Int32Array` (rasterize each region into the picture's pixels through the inverse of `objectMatrix(o)`, then `knockMask`, cleared pixels −1)
  - `planShape(o, ctx, knocks: Knock[] = [])`: a `traced` shape follows R6 (dropped, or the grown letters cut out); other shapes ignore knocks.
  - In `planObjects`: for each picture or traced shape, its knockers are the visible texts above it with `clearUnder` `box`/`letters` and non-blank `text`; those texts are planned before it (each text planned once; its result reused in its own turn).

- [ ] **Step 1: Write the failing tests:** `knockMask` with a 10 × 10 hit in a 40 × 40 picture, mode `letters`, clears exactly the hit; mode `box` also clears a 6-pixel speck that is half inside, keeps a big region that is half inside, and clears a 3-pixel speck sitting 1 px outside the hit; a doc with a 60 × 60 mm black picture and the text "HI" (size 20, `clearUnder: 'box'`) on top plans the picture with less black ink than without the text, by at least the box area × 0.9; `clearUnder: 'keep'` and a missing `clearUnder` plan the same ink as no text; a hidden text and a text below the picture clear nothing; `letters` clears less than `box`; a traced shape 4 × 4 mm under a 20 mm box is dropped (no elements), a traced shape 200 × 200 mm under it is kept, and under `letters` has less area; a non-traced shape under the text is unchanged; the text itself plans the same elements with and without a picture under it.
- [ ] **Step 2: Run** `npm test -w @em/engine -- picture/knock designPlan/plan`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): text clears the picture under it (clear-under)`.

### Task 6: Pictures on the board

**Files:**
- Create: `apps/web/src/canvas/bitmap.ts`
- Modify: `apps/web/src/doc/model.ts` (re-export the engine's `BitmapObject`; it replaces `OpaqueObject` in `DesignObject`; `isBitmap`), `apps/web/src/doc/clone.ts` (freeze and share `labels`), `apps/web/src/plan/key.ts` (labels hashed by `dataKey`), `apps/web/src/canvas/draw.ts` (`drawObject` draws pictures), `apps/web/src/canvas/geometry.ts` (`hit` tests picture pixels), `apps/web/src/state/store.ts` (`addObject(s)` accept `Omit<BitmapObject, 'id'>`), `apps/web/src/panels/LayersPanel.tsx` (swatches from the palette, L3081), `docs/parity-checklist.md` (tick the "pictures not drawn" and "pictures not hit-tested" gap lines)
- Test: `apps/web/test/canvas/bitmap.test.ts`, additions to `test/doc/clone.test.ts`, `test/plan/key.test.ts`, `test/canvas/geometry.test.ts`

**Interfaces:**
- Consumes: engine `BitmapObject`, `decodeLabels`; `freezeData` pattern in `doc/clone.ts`; `dataKey` in `plan/key.ts`; `objBox`.
- Produces:
  - `decoded(o: BitmapObject): Int32Array` (decoded labels cached in a `WeakMap` keyed by `o.labels`)
  - `labelCanvas(o: BitmapObject, knocked?: Uint8Array): CanvasImageSource` (legacy `bmpCanvas`, L2303: one RGBA pixel per label, −1 transparent; cached per labels array and palette string when not knocked)
  - `drawBitmap(c, o, deps)`: legacy L2386–2394, the label canvas drawn over `mmW × mmH` centred, `imageSmoothingEnabled = true`
  - `bitmapPixel(o, x, y): number` (legacy `bmpPixel`, L2251: the label under a hoop-mm point, −1 outside)
  - `hit` for a picture: legacy L2255, true when any non-empty pixel lies within the hit radius of the point.

- [ ] **Step 1: Write the failing tests:** `cloneObjects` of a doc with a picture keeps the same `labels` reference and that array is frozen; `planKey` of two docs differing only in one label differs, and calling it twice on one labels array stringifies it once (spy on `JSON.stringify` count or a counter export); `drawBitmap` on a recording context draws an image of `mmW × mmH` at `(−mmW/2, −mmH/2)`; drawing twice builds the label canvas once; `bitmapPixel` at the centre of a 2 × 2 picture with labels [0, 1, −1, 1] and mmW 2 returns the right label per quadrant, and −1 outside; `hit` is true on a painted pixel and false on an empty one more than the radius from paint; a rotated picture hit-tests in its turned frame; the layers row shows palette swatches.
- [ ] **Step 2: Run** `npm test -w @em/web -- bitmap clone key geometry`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): draw, select and share picture objects on the board`.

### Task 7: The picture panel and clear-under on the board

**Files:**
- Create: `apps/web/src/panels/PicturePanel.tsx`
- Modify: `apps/web/src/canvas/bitmap.ts` (knocked drawing), `apps/web/src/canvas/draw.ts` and the board's draw loop (pictures and traced shapes drawn knocked when knockers are above), `apps/web/src/canvas/objects.ts` (`newText` sets `clearUnder: 'box'`), `apps/web/src/panels/TextPanel.tsx` (clear-under choice), `apps/web/src/panels/RightPanel.tsx` (a selected picture shows `PicturePanel`), `apps/web/src/components/controls.tsx` (`StitchPick` accepts pictures), `apps/web/src/strings.ts` (`picture` and `clearUnder` groups), `docs/parity-checklist.md` (tick the picture panel lines and Clear-under; the "Clear-under disabled" and "no picture panel" gap lines), `docs/ui-changes-from-legacy.md`
- Test: `apps/web/test/panels/PicturePanel.test.tsx`, additions to `test/panels/TextPanel.test.tsx`, `test/canvas/bitmap.test.ts`

**Interfaces:**
- Consumes: Task 5's `knockMask`, `KNOCK`; Task 6's `decoded`, `labelCanvas`; `objBox`; `Palette`, `Slider`, `Seg`, `StitchPick`, `RotSlider`, `Acts`, `colorName`; `pictureSources` (Task 8 makes it; this task reads `hasSource(id)` from a stub module it creates: `state/pictureSources.ts` exporting `hasSource(id: number): boolean` returning false until Task 8).
- Produces:
  - `knockersAbove(objects, i): TextObject[]` (legacy L2431) and `knockedPixels(o: BitmapObject, knockers: TextObject[], deps): Uint8Array | null` in `canvas/bitmap.ts`: each knocker drawn on an offscreen `w × h` canvas through the picture's inverse transform (legacy `knockDraw`, L2436: `letters` solid text grown 0.7 mm, `box` its `objBox` padded by max(0.8, 0.12·h)), alpha > 0 → hit, then `knockMask`.
  - Traced shapes under knockers: dropped from the drawing by R6's rule (`box`), or drawn with the letters cut out by `destination-out` (`letters`), legacy L2511–2527.
  - `<PicturePanel id />`, legacy L3163–3170: `h3` name (else "Picture"); "Change colors & shapes" button when `hasSource(id)` (calls `openWizard('edit', id)`, Task 8; until then hidden); "Its colors" chips, a chip picks and the `Palette` recolours that palette entry (one undo step); size slider 5..max·1.2 "in wide" (`mmW`, as legacy, one undo step per drag); `StitchPick`; `RotSlider`; `Acts`.
  - Text panel: when a picture or traced shape is under the text (legacy `pictureUnder`), a `Seg` with `box` "Clear it" / `letters` "Clear around letters" / `keep` "Keep it" and legacy's tip for each (L3123–3125).

- [ ] **Step 1: Write the failing tests:** selecting a picture shows `PicturePanel` with its name and one chip per palette colour; picking a chip then a palette colour changes only that palette entry, in one undo step; the size slider changes `mmW`; with a text whose box overlaps a picture, the text panel shows the three-way choice with "Clear it" picked for a new text, and choosing "Keep it" sets `clearUnder: 'keep'`; with no picture under it the choice is absent; `knockedPixels` for a `box` knocker over a 50 × 50 picture marks pixels inside its padded box, and returns null for `keep`; `newText` objects have `clearUnder: 'box'`.
- [ ] **Step 2: Run** `npm test -w @em/web -- PicturePanel TextPanel bitmap`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): picture panel, and text clears the picture under it on the board`.

### Task 8: The picture wizard, steps 1 and 2 (photo and cut-out)

**Files:**
- Create: `apps/web/src/state/wizard.ts`, `apps/web/src/wizard/PictureWizard.tsx`, `apps/web/src/wizard/load.ts`, `apps/web/src/wizard/StepCut.tsx`
- Modify: `apps/web/src/state/pictureSources.ts` (the real store), `apps/web/src/state/store.ts` (`ModalId` adds `'picture'`; `setTool('picture' | 'trace')` opens the wizard and keeps the current tool, legacy L2678), `apps/web/src/App.tsx` (mounts the modal), `apps/web/src/strings.ts` (`wizard` group, legacy L289–354 and L4146–4250 messages verbatim), `apps/web/src/styles/app.css` (legacy wizard CSS), `docs/parity-checklist.md` (tick `#wiz`, step 1 and step 2 ids, `#wStitchFile`; the "picture/trace show coming later" gap line)
- Test: `apps/web/test/wizard/load.test.ts`, `apps/web/test/wizard/PictureWizard.test.tsx`

**Interfaces:**
- Consumes: Task 2's `polygonMask`, `tightenMask`, `detectBackground`, `backgroundMask`, `labDist`; 8c's Open picker for stitch files (the `#openFile` input or the function `TopBar` uses).
- Produces:
  - `useWizard` store: `{ mode: 'add' | 'trace' | 'edit'; editId: number | null; step: 1 | 2 | 3 | 4 }`, `openWizard(mode, editId?: number)`, `closeWizard()`, `setStep(n)`
  - `interface PictureSource { rgb: Uint8ClampedArray /* RGB */; w: number; h: number; mask: Uint8Array; loop: [number, number][] | null; whole: boolean; tighten: boolean; nColors: number; simp: number; removed: number[] }` and `getSource(id)`, `setSource(id, src)`, `hasSource(id)`
  - `WORK = 800`; `loadPicture(file: File): Promise<{ rgb: Uint8ClampedArray; w: number; h: number }>` (legacy `wLoadFile`, L4170: decode with `createImageBitmap`, scale so the longest side is ≤ `WORK`, composite on white; rejects with `'not-image'` for a non-image type and `'cant-open'` when decoding fails, mapped to legacy's two error strings)
  - `computeMask(src): Uint8Array` (legacy `wComputeMask`: whole picture → `detectBackground`, mode `everywhere` when the background's L < 30, else `outside`, null background keeps everything; a loop → `polygonMask`, then `tightenMask` when ticked)
  - Step 1 (L289–300): drop area, "Choose a photo…" (`#file`, `accept="image/*"`), drag and drop and paste (L4200–4215), the tip with the `#wStitchFile` link (R13). Trace mode titles from legacy (`openWizard` L4150–4165).
  - Step 2 (L301–318): `#wCut` canvas showing the photo with the loop drawn (edge colour `rgb(181,71,107)`, outside lightened to 0.18), pointer lasso accepted with > 8 points and length > 0.15·min(W, H) (L4230–4250), `#tighten` (checked), `#redraw`, `#whole`, Back, `#toW3` disabled until a loop or "whole".

- [ ] **Step 1: Write the failing tests:** `loadPicture` of a 1600 × 800 PNG (built with a canvas mock or a tiny real PNG via `createImageBitmap` stub) returns 800 × 400; a transparent pixel comes back white; a `.txt` file rejects `'not-image'`; `computeMask` with `whole` on a red disc on white keeps the disc; choosing the Add picture tool opens `#wiz` on step 1 and the tool stays Select; picking a file goes to step 2 (stub `loadPicture`); a non-image shows legacy's "That doesn't look like a picture. Please choose a JPG or PNG." and stays on step 1; "Keep the whole picture" enables `#toW3`; a 3-point lasso doesn't; the stitch-file link closes the wizard and clicks the Open picker for stitch files; Escape and ✕ close it.
- [ ] **Step 2: Run** `npm test -w @em/web -- wizard`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gates, then `npm run build && REQUIRE_GEOS=1 npm run check:bundle` (the wizard is lazy-loaded with the modal; keep the main bundle within its size check). Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): picture wizard steps 1 and 2 (choose a photo, cut it out)`.

### Task 9: The picture wizard, step 3 (colours) and adding the picture

**Files:**
- Create: `apps/web/src/wizard/StepColors.tsx`
- Modify: `apps/web/src/wizard/PictureWizard.tsx`, `apps/web/src/panels/PicturePanel.tsx` ("Change colors & shapes" now shows), `apps/web/src/strings.ts`, `docs/parity-checklist.md` (tick step 3 ids and `#wDone`)
- Test: `apps/web/test/wizard/StepColors.test.tsx`

**Interfaces:**
- Consumes: Task 1's `simplifyColors`; Task 2's `applyRemovals`, `finalizePalette`, `labelBounds`, `cropLabels`, `boundaryMask`, `labDist`; Task 8's store and sources; `encodeLabels`; `addObject`, `change`; `hoopById`.
- Produces:
  - Step 3 (L319–340): `#wColors` canvas (checker `rgb(214,208,202)` / `rgb(236,232,227)`, boundaries `rgb(70,60,60)`), `#busy3` "Working…" while computing (40 ms debounce, L4260), `#autoNote` (legacy background messages, L4270–4280), `#wPalette` list with ✕ per colour, `#ncolors` 2–10 default 5, `#simp` 1–10 default 4 with "Detailed"/"Simple", tap a shape on the canvas to remove its colour, `#wUndo` "Undo removal", `#wRestore` "Bring back everything", `#wBack3`, `#wTraceBtn`, `#wDone` "Add to my design" (disabled when nothing is kept). Colours within Lab distance 14 of a removed colour (22 for the background fringe) drop too (L4285).
  - `pictureFromWizard(src, hoop): Omit<BitmapObject, 'id'> | null` (legacy `wDone`, L4320–4345: cropped to `labelBounds`, `finalizePalette`, `mmW = min(hoop.w, hoop.h)·0.75` capped so the height ≤ `hoop.h·0.8`, name 'Picture', centred); in edit mode the existing picture keeps its height and position (one undo step) and its source is replaced; in add mode the picture is added, selected, and its source stored.

- [ ] **Step 1: Write the failing tests:** with a stubbed 60 × 60 two-colour source, step 3 lists two palette rows after the debounce; ✕ on one leaves one and "Undo removal" brings it back; "Bring back everything" clears removals; `#ncolors` 3 recomputes; removing every colour disables `#wDone`; `pictureFromWizard` for a 100 × 50 crop on a 100 × 100 mm hoop gives mmW 75; on a 200 × 100 crop on a 100 × 160 hoop, height ≤ 128; `#wDone` in add mode adds one selected picture, `hasSource` true for it; reopening via "Change colors & shapes" starts on step 3 with the stored settings and "Update picture" updates it in one undo step keeping its height.
- [ ] **Step 2: Run** `npm test -w @em/web -- StepColors`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): picture wizard step 3, add or update the picture`.

### Task 10: Trace into shapes and letters (wizard step 4)

**Files:**
- Create: `packages/engine/src/picture/letters.ts`, `apps/web/src/wizard/glyphs.ts`, `apps/web/src/wizard/StepTrace.tsx`
- Modify: `packages/engine/src/index.ts`, `apps/web/src/wizard/PictureWizard.tsx`, `apps/web/src/strings.ts`, `docs/parity-checklist.md` (tick step 4 ids and `#wTraceAdd`)
- Test: `packages/engine/test/picture/letters.test.ts`, `apps/web/test/wizard/StepTrace.test.tsx`

**Interfaces:**
- Consumes: Task 3's `traceRings`, Task 1's `components`, `simplifyPath`; Task 9's step 3 labels; `LEGACY_FONTS` and `ensureFonts` (`canvas/fonts.ts`); `addObjects`.
- Produces, engine (legacy L3930–4145):
  - `GLYPH_CHARS`, `GN = 24`, `CASE_PAIRS = 'cosuvwxzkp'`
  - `interface GlyphEntry { font: string; ch: string; bits: Uint8Array /* GN × GN */; aspect: number }`
  - `normGlyph(mask, w, h, box): { bits: Uint8Array; aspect: number }`, `glyphScores(bits, aspect, db: GlyphEntry[]): { font; ch; score }[]` (0.45·IoU + 0.55·F against the dilated glyph, × aspect penalty)
  - `analyzeTrace(labels: Int32Array, w, h, palette, db, opts: { eps: number; smooth: boolean }): TraceAnalysis` (`TraceAnalysis = { words: { text; font; color; box; conf; comps: number[] }[]; shapes: { color; rings: [number, number][][]; box }[] }`; legacy minArea max(10, N·0.00012), at most 400 components, rows, joins and splits, digits vs letters, a word used when conf ≥ 0.8)
  - `buildTraceObjects(a: TraceAnalysis, w, h, hoop, useWords: ReadonlySet<number>): NewObject[]` (traced `custom` shapes with `rings` normalised to −0.5..0.5 of their box, `smooth`, `traced: true`; text objects sized to their box, `clearUnder: 'box'`)
- Produces, web:
  - `buildGlyphDB(onProgress: (done: number, total: number) => void): Promise<GlyphEntry[]>` (R10; memoised for the session)
  - Step 4 (L341–354): `#wTraceView` 700 × 700 preview, `#busyT` "Tracing…", "Letters found" `#wWords` with a tick per word, `#tSmooth`, `#tDetail` 1–10 default 6 (eps = 3.2 − tDetail·0.28), `#tInfo` (legacy text and its "No letters found…" line), `#wTraceAdd` (legacy "Nothing to add…" when empty); adds every object in one undo step and closes.

- [ ] **Step 1: Write the failing tests (engine):** with a synthetic db of two glyphs ("I" a bar, "O" a ring at GN 24), a picture with a bar and a ring side by side analyses to one word "IO" (or two words) with conf ≥ 0.8; a picture of a random blob gives no words and one shape; `buildTraceObjects` of one shape gives a `custom` shape with `traced: true` and every ring point within −0.5..0.5; un-ticked words come back as shapes. **(web):** step 4 lists the found words with ticks, unticking one changes `#tInfo`, `#wTraceAdd` adds shapes and texts in one undo step; with no letters it shows the "No letters found" line.
- [ ] **Step 2: Run** `npm test -w @em/engine -- picture/letters` and `npm test -w @em/web -- StepTrace`. Expected: FAIL.
- [ ] **Step 3: Implement.** Under the MVP rule, if word grouping or joins/splits run long, ship single-glyph matching with words formed by row adjacency, and file the rest as `deferred-review`.
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat: trace a picture into shapes and letters (wizard step 4)`.

### Task 11: Brush, Eraser and Paint bucket

**Files:**
- Create: `apps/web/src/canvas/paint.ts`, `apps/web/src/panels/PaintPanels.tsx`
- Modify: `apps/web/src/canvas/gestures.ts` (the three tools take pointer input), `apps/web/src/canvas/Editor.ts` (brush and eraser cursor circle, L2581–2586), `apps/web/src/panels/RightPanel.tsx` (routes them; `LaterPanel` deleted if nothing else uses it), `apps/web/src/state/store.ts` (`setTool('brush')` resets the drawing id, R9), `apps/web/src/strings.ts` (`paint` group, L3027–3040), `docs/parity-checklist.md`, `docs/ui-changes-from-legacy.md`
- Test: `apps/web/test/canvas/paint.test.ts`, `apps/web/test/panels/PaintPanels.test.tsx`

**Interfaces:**
- Consumes: Task 6's `decoded`, `bitmapPixel`, `labelCanvas`; `encodeLabels`; `change`, `addObject`, `topHit`, `showToast`; Task 1's `components` (not needed for flood; flood is its own scanline fill).
- Produces (legacy L2693–2800, L2840–2853):
  - `DRAW_PX_PER_MM = 4`
  - `class Stroke` (or functions): begins on pointer-down with a decoded copy of the target's labels, `stampLine(buf, w, h, a, b, r, label)` with step max(0.3, r/3) px, live redraw from the buffer, commit on pointer-up as a new encoded `labels` (and palette, `colorIndex` appends new colours) in one `change`.
  - Brush: paints into the session's 'Drawing' bitmap (created on the first stroke, R9) in the current colour, size slider "Brush size" 1.5–20 step 0.5 mm.
  - Eraser: clears (−1) under the stroke on every picture it touches, "Eraser size" 2–40 mm, radius = size / 2.
  - Bucket `Seg` "Fill with color" / "Erase": fill floods the picture's region under the tap with the current colour (a tap just off a picture searches 4 px); on a text or shape it recolours (an unfilled shape's `outlineColor`); erase clears a picture's region, removes a text (toast "Removed. Press Undo to bring it back."), removes a shape's fill or the shape when it has none.
  - `PaintPanels`: legacy copy and controls for the three tools.

- [ ] **Step 1: Write the failing tests:** a brush stroke on an empty hoop creates one 'Drawing' bitmap of hoop size × 4 px/mm with the stroke's pixels set to the current colour, and a second stroke paints into the same object; choosing Brush again then stroking creates a second drawing; one stroke is one undo step and undo restores the exact previous labels array; the eraser clears pixels on two overlapping pictures; bucket fill on a two-region picture recolours only the tapped region (and adds the colour to the palette once); bucket erase on a text removes it with the toast; on a filled shape removes its fill; on an unfilled shape removes the shape; tapping 3 px off a picture's edge still fills; the panels show legacy's copy and slider ranges.
- [ ] **Step 2: Run** `npm test -w @em/web -- paint PaintPanels`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): brush, eraser and paint bucket`.

### Task 12: The coloring page

**Files:**
- Create: `apps/web/src/export/coloring.ts`
- Modify: `apps/web/src/export/ExportModal.tsx` (`#printColoring` beside `#printThreads`), `apps/web/src/strings.ts`, `docs/parity-checklist.md` (tick `#printColoring`)
- Test: `apps/web/test/export/coloring.test.ts`, addition to the ExportModal test

**Interfaces:**
- Consumes: `renderDesign`, `pictureScale`, `MAX_PICTURE_PX` (`export/pictures.ts`); `printWindow`, `esc` (`export/print.ts`); Task 2's `boundaryMask`, Task 1's `dilate`, `blurR`.
- Produces:
  - `coloringLines(rgba: Uint8ClampedArray, w, h, colors: RGB[]): Uint8ClampedArray` (R12: nearest of `colors` plus white per pixel → labels → `boundaryMask` → dilate 1 → blur 1 → grey RGBA lines on white)
  - `printColoring(doc): boolean` (renders, doubles, lines, PNG data URL in `printWindow(strings.print.coloringTitle, …)`; false when the pop-up is blocked, toasted as the other printables do)

- [ ] **Step 1: Write the failing tests:** `coloringLines` of a 20 × 20 image, left red right blue, gives dark pixels only within 2 columns of x = 10 and white elsewhere; one colour everywhere gives an all-white page; the export screen shows `#printColoring` and clicking it calls `printWindow` with the coloring title.
- [ ] **Step 2: Run** `npm test -w @em/web -- coloring ExportModal`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): print a coloring page of the design`.

### Task 13: The review script, the exit flow, visual diffs and docs

**Files:**
- Create: `apps/web/scripts/review-pictures.ts`, `apps/web/e2e/pictures.spec.ts`
- Modify: `apps/web/package.json` (`review:pictures` script), `apps/web/e2e/fixtures.ts` (`fixturePng()`), `apps/web/e2e/visual.spec.ts` (screen `wizard`), `apps/web/playwright.config.ts` (the `mobile` project also matches `pictures.spec.ts`), `docs/parity-checklist.md`, `docs/ui-changes-from-legacy.md`, `AGENTS.md`
- Test: the specs (CI); the script run once locally

**Interfaces:**
- Consumes: everything above; pngjs; the Vite SSR loader pattern of `packages/engine/scripts/review-fonts.ts`; `readEmbroidery` from `packages/engine/src/formats/index`.
- Produces:
  - `npm run review:pictures -w @em/web -- [--in dir] [--out dir] [--colors 5] [--simp 4] [--mm 100]`: for each synthetic image (a two-colour logo disc with a ring, black block letters "HI" on white, a soft three-colour gradient photo, a thin-line drawing) and each `*.png` in `--in`, the wizard pipeline without a lasso (`detectBackground`, `computeMask` rules, `simplifyColors`, `finalizePalette`, crop) → a picture `--mm` wide → `planDesign` and `designSvgFrom` on Medium hoop, woven. Writes `<out>/<name>.svg` (original, simplified colours, traced regions, stitch preview from `elementsPreview`, side by side), `<out>/<name>.inkstitch.svg`, and `<out>/stats.csv` (`image, w, h, colors, regions, stitches, color_changes, ms`). Default out `<repo>/tmp/review-pictures` (gitignored).
  - `fixturePng(): Buffer`: a 200 × 200 PNG, white background, a red disc (r 60) and a blue square (40 × 40) in a corner, made with pngjs.

- [ ] **Step 1: Write the exit spec** (`pictures.spec.ts`), Chromium and, tagged `@phone`, `mobile`, with `presetMachine(page)`: tap `[data-tool="picture"]`; `#wiz` visible; `setInputFiles('#file', { name: 'logo.png', mimeType: 'image/png', buffer: fixturePng() })`; tap `#whole`, then `#toW3`; wait for `#busy3` hidden; `#wPalette` has 2 or 3 rows; ✕ on the blue row (the row whose swatch is nearest blue); tap `#wDone`; `__em.state()` has one `bitmap`, selected, `#panel h3` "Picture"; wait for `__em.plan().status === 'ready'` with stitches > 0; tap Make embroidery file, `#fmt` `pes`, Save; the bytes read with `readEmbroidery` have stitches > 0 and exactly one thread per remaining palette colour; on the phone `scrollWidth <= 390` on step 3 and with the export screen open.
- [ ] **Step 2: Write the visual screen** `wizard` in both apps (step 3 with `fixturePng()` after "Keep the whole picture"), both viewports, 25% gross-break threshold.
- [ ] **Step 3: Write and run the review script** locally on the synthetic set; expected: four SVG pairs and a CSV with stitches > 0 per row. The controller reruns it with `--out /mnt/project-files/embroidery-maker/stage-9-review --in /mnt/project-files/embroidery-maker/stage-9-corpus` (an empty or missing `--in` folder is fine).
- [ ] **Step 4: Typecheck, lint and list** (`npm run typecheck`, `npm run lint`, `cd apps/web && npx playwright test --list`). Expected: every spec listed.
- [ ] **Step 5: Docs.** Run `node scripts/gen-parity-checklist.mjs`; confirm every Stage 9 line is ticked or labelled "polish before launch"/deferred with an issue number. `docs/ui-changes-from-legacy.md`: wizard, panels, coloring page, R6 (planner knockout), R7 (sources not saved, as legacy). `AGENTS.md`: a "Pictures (Stage 9)" bullet in "Web app architecture" (`picture/` modules, R3 cache, R4–R6, `state/wizard.ts`, `state/pictureSources.ts`, `canvas/bitmap.ts`, `canvas/paint.ts`, R8, `export/coloring.ts`, `review:pictures`), the 6b R5 note updated, and the tests bullet names `pictures.spec.ts`.
- [ ] **Step 6: Commit** `test(web): add a picture through the wizard and save it on desktop and phone; review script; docs`.

---

## Finish

- [ ] Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `REQUIRE_GEOS=1 npm run check:bundle`; push; read CI until green.
- [ ] Final whole-stage review (superpowers:requesting-code-review) over the Stage 9 commits. Fix important findings; file the minor ones as `deferred-review` issues.
- [ ] Run the review script into `/mnt/project-files/embroidery-maker/stage-9-review/`.
- [ ] Stage report for Nathan (`/mnt/project-files/embroidery-maker/stage-9-report.md`): the rulings above, what was parked under the MVP rule, the review folder to grade, and a request for a few Etsy PNGs and their Ink/Stitch versions for `stage-9-corpus/`, since the share isn't reachable from here.

## After 9

Stage 10's remaining launch work (Nathan's go-live) is the only roadmap row left; the deferred-review issues and Nathan's grading of the picture review become the bug-fixing pass he described.
