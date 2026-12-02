# Stage 8a: Planning in a worker, the export screen and monogram templates

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the app produce embroidery files: `planDesign` runs in a Web Worker behind a live estimate under the hoop, "Make embroidery file" opens the legacy app's export screen (Watch it sew, stats, thread list with yardage, plain-language warnings and appliqué steps, all six formats, Ink/Stitch SVG), Save/Open move to schema v3, and the Monograms templates work in "Sews best" fonts. Exit: Playwright makes a monogram from a template and saves EXP and PES on desktop and on an iPhone-sized screen.

**Architecture:** One module worker (`apps/web/src/plan/worker.ts`) owns GEOS, the font caches and the last `planObjects` result; a small client (`plan/client.ts`) sends it the design, cancels stale runs and hands results to a Zustand store (`plan/store.ts`) that the estimate bar and the export screen read. The engine gains a few hooks (plan once and assemble or export from the same objects, a yield point so a cancel can land between objects, a fill rule for library shapes, and Ink/Stitch letters plus a drawable outline of engine elements so the canvas can draw "Sews best" fonts without GEOS). All wording of engine codes lives in `plan/wording.ts` on top of `strings.ts`. The export screen and Watch it sew are ports of legacy's `#exp` modal.

**Tech Stack:** React 19, TypeScript, Vite 8 (ES-module workers), Zustand 5, Vitest 5 (happy-dom, @testing-library/react), Playwright 1.65 (Chromium, WebKit, the 390 × 844 `mobile` project; CI only), `@em/engine`.

**Spec:** `docs/superpowers/specs/2026-11-30-embroidery-maker-design.md` §5 (export screen, voice, templates, new UI in existing places), §6.6 (formats, "Save for Ink/Stitch"), §7 (engine in a worker, cancellable; Save/Open versioned with migrations), §8.4 (Playwright). Roadmap row 8 and the "Stage 7–8" notes in `docs/superpowers/plans/2026-11-30-embroidery-maker-rebuild.md`. The port reference is `legacy/Embroidery-Maker.html`, cited as **L<line>**. Read `AGENTS.md` first, especially "Web app architecture", "Design model (Stage 6a)" and "Design planner (Stage 6b)".

## Rulings taken for this plan

Listed for Nathan in the stage report.

- **R1, split:** Stage 8 is split. **8a** (this plan) is everything the exit test walks through: worker planning and the live estimate, Save/Open v3, the export screen with Watch it sew, warnings and the Ink/Stitch SVG, canvas drawing of every bundled font, and the template framework with the Monograms category. **8b** (scope at the end) is the font picker, the other template categories, the machine picker and hoop data, Dial-in tuning and the printables. *If wrong:* 8b's pieces are UI on top of 8a's interfaces; the cost is one more plan and review cycle, not rework.
- **R2, cancelling:** `planObjects` awaits an optional `yieldEvery()` before each object; the worker passes a `setTimeout(0)` yield so a `cancel` message is handled between objects. A worker is never terminated to cancel, because that throws away GEOS and the legacy app's glyph cache (#56). *If wrong:* one slow object (a big legacy-font word) still delays a stale run by its own time; the fallback is terminate-and-respawn after 3 s.
- **R3, plan once (#67):** the worker keeps the last `planObjects` result by a design key; the estimate, the export screen and "Save for Ink/Stitch" reuse it through `assembleDesign` and `designSvgFrom`. The double stitching inside `outlineToElements` (#67's first bullet) is not touched.
- **R4, "Sews best" letters on the canvas:** drawn from the engine's own letter elements (`inkstitchTextLetters`, the function `planText` uses), as areas (fills, satins between their rails) and lines (runs), through `elementsPreview`. No GEOS on the main thread. Legacy fonts keep drawing with `FontFace` + `fillText`.
- **R5, template fonts:** The legacy app's layouts are kept; only the fonts change, to the closest "Sews best" font: cinzel → `roman_ags`, playfair-display and abril-fatface → `violin_serif`, pacifico → `pacificlo`. A template letter is shrunk to its font's `maxScale` when the layout asks for more (Ink/Stitch fonts are digitized for a size range); below `minScale` it keeps the size and warns. Each swap is a row in `docs/ui-changes-from-legacy.md`. *If wrong:* one font id per template line.
- **R6, thread names:** the thread list names colours in plain words (`colorName`) for every format; brand thread numbers for PES/JEF are later.
- **R7, results cross the worker boundary by structured clone**, with no packing. *If wrong:* a large picture design posts slowly; pack records into an `Int32Array` then.
- **R8, left for later in the export screen:** legacy's "Style" radios (L377–381) belong to the picture pipeline (Stage 9); "Dial it in…" (L384) and the print/PNG buttons (L417–422) are 8b. Each is an unticked line in the parity checklist, not a tidy-up.
- **R9, default file type:** the last one used (`localStorage` `embroideryMaker.fmt`, L4671), else EXP, until 8b's machine picker sets it.
- **R10, estimate timing:** as legacy (L4549–4565): "Working out stitches…" at once, a plan 1300 ms after the last change, pushed back 700 ms while a drag is in progress.

## Global Constraints

- **Engine edits only in Task 1**, and only the hooks listed there. If another engine change looks needed, stop and report it.
- Every user-facing string lives in `apps/web/src/strings.ts` (never-break rule 3); components and `plan/wording.ts` import from it, tests assert against it. `strings.ts` stays free of browser-only and asset imports (`pwa.config.ts` imports it into Node).
- Plain words, second person, no embroidery jargon in the main flow. `plan/wording.ts` is tested against the jargon list in Task 6.
- Every UI tidy-up versus legacy goes in `docs/ui-changes-from-legacy.md` (never-break rule 4); a gap a later stage fills goes in `docs/parity-checklist.md`, unticked.
- Port faithfully: legacy class names, CSS values (L7–L234), strings, constants and thresholds. Ported files start with `// Ported from legacy/Embroidery-Maker.html <function or section names> (the original MVP, GPL-3.0-or-later)`.
- Units: editor and engine float mm, hoop-centred, y down; plan records 0.1 mm.
- The worker is an ES module (`new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })`); never import `geos-wasm` statically. `npm run check:bundle` must pass, now with `REQUIRE_GEOS=1` on the normal build too (Task 4).
- Breakpoints 980 px and 680 px; every flow in this stage works on a 375 px-wide touch screen with no horizontal scroll.
- Strict TS, ESLint, Prettier as configured. Node 24: prefix commands with `PATH=/opt/node24/bin:$PATH`.
- Gates at every commit: `npm test`, `npm run typecheck`, `npm run lint`. Playwright specs run in CI's `e2e` job only (the cloud workspace has no browser).
- Commits go straight to `main` (Nathan's standing instruction until v1), each ending with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never stage files under `packages/engine/test/legacyfonts/` that a background job left.
- **MVP rule (Nathan, Dec 2):** "we're going for an MVP, so if something is taking like half a day on a single step, get it to a stable point and we'll do a bunch of bug fixing and finalization stuff after we get a general working product that works for most things". File what's left as a `deferred-review` issue and move on.

## Review Focus

1. **Editing while a plan runs** (typing a name letter by letter, dragging, undo during a plan): expect no stale result shown, the bar reading "Working out stitches…" until the newest design is planned, and at most one plan running. Tested in Task 4 (client latest-wins, host cancel between objects) and Task 5 (bar).
2. **A font that won't load in the worker** (offline before the font was ever fetched, a 404): expect that text worded as "couldn't load its letters", the rest planned, export still possible, and a later plan retrying the font. Tested in Task 3 (evicted rejection) and Task 6 (wording).
3. **The worker fails** (GEOS won't start on an old iPhone, an exception): expect the bar to offer a retry and the export screen to say so in plain words with a "Try again" button and Save disabled, never a blank or stuck modal. Tested in Task 4 (client rejects all pending, respawns) and Task 8.
4. **Nothing to sew** (empty design, everything hidden, a design that plans to zero stitches): expect legacy's toast "Add a picture, words or a shape first." instead of an empty export screen, and no plan started for an empty design. Tested in Task 5 and Task 8.
5. **Old and odd design files** (legacy v1 with an unknown font, a v2 file from Stage 6, a v4 file from the future, a name like "José's towel 💖"): expect v1/v2 to open with a toast about replaced letters, v4 to be refused with the open-error toast, Save to write v3, and file names sanitized. Tested in Task 2 and Task 8.

---

## File structure

```
packages/engine/src/designPlan/plan.ts        assembleDesign; yieldEvery; fill rule option
packages/engine/src/designPlan/types.ts       PlanOptions.yieldEvery, .shapeFillRule; ShapeFillRule
packages/engine/src/designPlan/geometry.ts    combine(..., 'union')
packages/engine/src/designPlan/text.ts        inkstitchTextLetters (exported, no geom)
packages/engine/src/designPlan/preview.ts     elementsPreview
packages/engine/src/export/designSvg.ts       designSvgFrom
apps/web/src/doc/file.ts                      v3 Save/Open via the engine
apps/web/src/fonts/load.ts                    font loading for the worker and the canvas
apps/web/src/plan/shapeOutline.ts             library shapes as a ShapeOutline + fill rule
apps/web/src/plan/protocol.ts, host.ts, worker.ts, client.ts, store.ts, key.ts
apps/web/src/plan/summary.ts                  yards, estimate line pieces
apps/web/src/plan/wording.ts                  every engine code in words
apps/web/src/components/EstimateBar.tsx
apps/web/src/export/sewPlayer.ts, SewView.tsx Watch it sew
apps/web/src/export/model.ts, ExportModal.tsx the export screen
apps/web/src/canvas/fonts.ts, inkText.ts      every bundled font on the canvas
apps/web/src/templates/helpers.ts, monograms.ts, build.ts
apps/web/src/panels/TemplatesPanel.tsx
apps/web/e2e/export.spec.ts
```

---

### Task 1: Engine hooks for the UI

**Files:**
- Modify: `packages/engine/src/designPlan/plan.ts`, `types.ts`, `geometry.ts`, `text.ts`, `shape.ts` (fill rule from the context), `packages/engine/src/export/designSvg.ts`, `packages/engine/src/index.ts`
- Create: `packages/engine/src/designPlan/preview.ts`
- Test: `packages/engine/test/designPlan/hooks.test.ts`, `packages/engine/test/designPlan/preview.test.ts`

**Interfaces:**
- Produces:
  - `assembleDesign(doc: DesignDoc, planned: PlannedDesignObject[], opts: Pick<PlanOptions, 'tuning' | 'signal' | 'yieldEvery'>): Promise<PlanResult>` (the body of `planDesign` after `planObjects`); `planDesign(doc, opts)` becomes `assembleDesign(doc, await planObjects(doc, opts), opts)`.
  - `designSvgFrom(doc: DesignDoc, planned: PlannedDesignObject[]): InkstitchExport`; `planDesignSvg` becomes a wrapper.
  - `PlanOptions.yieldEvery?: () => Promise<void>`: awaited before each visible object in `planObjects` and before `stitchElements` in `assembleDesign`; the signal is checked right after it.
  - `type ShapeFillRule = 'evenodd' | 'nonzero' | 'union'`; `PlanOptions.shapeFillRule?: (o: ShapeObject) => ShapeFillRule` (default the existing `shapeFillRule`), carried on `ObjectContext.fillRule` to `shapeRings`. `combine(geom, rings, 'union')` is the union of each ring's polygon (the canvas fills `nonzero` library shapes part by part, `drawShape` in `apps/web/src/canvas/draw.ts`).
  - `inkstitchTextLetters(font: LoadedFont, o: TextObject): { elements: EngineElement[]; warnings: TextWarning[] }`: the letters in the text's own frame, centred, coloured, before turn/flip/move, with no `geom` parameter (an arch is one line, so `renderText` never needs it). `planText` calls it.
  - `type PreviewPart = { kind: 'area'; rings: Pt[][]; rgb: RGB } | { kind: 'line'; lines: Pt[][]; rgb: RGB }`; `elementsPreview(elements: EngineElement[]): PreviewPart[]`: a fill is an area of its rings; a satin is an area of rail 0 followed by rail 1 reversed (rails from `classifySatin`, flattened at `SATIN_FLATTEN_TOL_MM`), or a line of its flattened subpaths when it doesn't classify; a stroke is a line.
  - `fontFamilyOf` and `INKSTITCH_FONT_IDS` exported from the index.

- [ ] **Step 1: Write the failing tests** in `hooks.test.ts` (fonts from `test/designPlan/fonts.ts`, a small doc: a square, the text "AB" in `caffeine_KOR` and a legacy-font text):
  - `assembleDesign reproduces planDesign`: `assembleDesign(doc, await planObjects(doc, o), o)` deep-equals `await planDesign(doc, o)`.
  - `designSvgFrom reproduces planDesignSvg`: same `svg` string and notes.
  - `yieldEvery runs before each object and before stitching`: a counting `yieldEvery` is called `visibleObjects + 1` times.
  - `a signal aborted inside yieldEvery rejects`: aborting on the second call rejects with `name === 'AbortError'`.
  - `union fills overlapping parts`: a `ShapeOutline` that draws two overlapping squares of opposite winding for kind `'two-squares'`; with `shapeFillRule: () => 'nonzero'` no needle position lies in the overlap's middle 2 × 2 mm, with `'union'` some do.
  - `evenodd makes a hole`: two concentric squares with `'evenodd'` leave no needle position in the inner square's middle.
  - `inkstitchTextLetters matches planText`: for an upright text at (0, 0) with no outline or shadow, its elements deep-equal the elements `planObjects` gives that object, and the vertex box of the elements is centred within 1e-6 mm.
- [ ] **Step 2: Write the failing tests** in `preview.test.ts`: a fill gives one area with the same rings; a two-rail satin with rungs gives one area whose ring starts at rail 0's first point and ends at rail 1's first point; a stroke gives one line; every part carries the element's colour; an empty list gives `[]`.
- [ ] **Step 3: Run** `PATH=/opt/node24/bin:$PATH npm test -w @em/engine -- hooks preview`. Expected: FAIL.
- [ ] **Step 4: Implement.** Keep `planDesign` and `planDesignSvg` behaviour byte-identical (the quality corpus and its goldens must not move). Update the "Design planner (Stage 6b)" section of AGENTS.md: the new options and functions, one line each.
- [ ] **Step 5: Run** `npm test && npm run typecheck && npm run lint`. Expected: PASS, quality corpus unchanged.
- [ ] **Step 6: Commit** `feat(engine): plan once and assemble or export, yield points, union fill rule, letter previews`.

### Task 2: Save and Open in schema v3

**Files:**
- Modify: `apps/web/src/doc/file.ts`, `apps/web/src/components/TopBar.tsx`, `apps/web/src/persist/autosave.ts`, `apps/web/src/strings.ts`
- Test: `apps/web/test/doc/file.test.ts` (rewritten for v3), `apps/web/test/components/TopBar.test.tsx`, `apps/web/test/persist/autosave.test.ts`

**Interfaces:**
- Consumes: engine `readDesignFile`, `writeDesignFile`, `DesignDoc`, `ImportNote`, `InvalidDesignError`.
- Produces:
  - `toDesignDoc(doc: LocalDesignDoc): DesignDoc` (adds `app`, `v: DESIGN_VERSION`, drops `_` keys) and `fromDesignDoc(d: DesignDoc): LocalDesignDoc`.
  - `serializeDesign(doc: LocalDesignDoc): string` = `writeDesignFile(toDesignDoc(doc))`.
  - `parseDesign(text: string): { doc: LocalDesignDoc; notes: ImportNote[]; from: number }`; throws `DesignFileError` (with the engine error as `cause`) for anything `readDesignFile` refuses.
  - Remove the `STAGE-6 PLACEHOLDER` markers from `doc/file.ts`.
  - `strings.file.lettersReplaced(n: number)`: "Some words used a letter style this app doesn't have, so they now use Fredoka." (one string; n only picks the plural).

- [ ] **Step 1: Write the failing tests:** Save writes `v: 3`; Save → Open round-trips a doc with text, shape, the fixture's `bitmap` and `stitches`; the legacy v1 fixture opens with its bitmap and stitches objects intact; a v1 file with font `comic-zz` opens with font `fredoka` and one `font-replaced` note; a v2 file opens; `{"app":"embroidery-maker","v":4}` throws `DesignFileError`; `not json`, `{}` and a non-finite `x` throw `DesignFileError`. TopBar: opening the `comic-zz` file shows `strings.top.opened` and then `strings.file.lettersReplaced(1)`. Autosave: a v1 string stored by an older build restores; after the next autosave the stored text has `v: 3`.
- [ ] **Step 2: Run** `npm test -w @em/web -- file TopBar autosave`. Expected: FAIL.
- [ ] **Step 3: Implement.** Update the "Placeholder document model" and "Web types" bullets in AGENTS.md: Save/Open now write v3 through the engine.
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): Save and Open use the v3 design file with migrations`.

### Task 3: Fonts and shape outlines for planning

**Files:**
- Create: `apps/web/src/fonts/load.ts`, `apps/web/src/plan/shapeOutline.ts`
- Test: `apps/web/test/fonts/load.test.ts`, `apps/web/test/plan/shapeOutline.test.ts`, helper `apps/web/test/plan/diskFetch.ts` (a `Fetcher` reading `apps/web/public` with `node:fs`)

**Interfaces:**
- Consumes: engine `loadFont`, `loadLegacyFont`, `legacyFont`, `FontProvider`, `parsePath`, `ShapeOutline`; web `SH`, `libBox`, `shapePath`, `isCodeShape`, `codeFillRule`.
- Produces:
  - `type Fetcher = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer> }>`.
  - `assetUrl(path: string): string` = `new URL(import.meta.env.BASE_URL + path, globalThis.location.href).href` (works in the page and the worker).
  - `loadInkstitchFont(id: string, fetcher?: Fetcher): Promise<LoadedFont>` (fetches `fonts/inkstitch/<id>/font.json` and `glyphs.json`); `loadLegacyFontById(id: string, fetcher?: Fetcher): Promise<LegacyFont>` (the catalog entry's `file`). Both memoized by id; a rejected load is removed from the memo so the next call retries.
  - `webFonts(fetcher?: Fetcher): FontProvider`.
  - `webShapeOutline: ShapeOutline`: code shapes through `shapePath`; library shapes from `SH[kind].d` parsed with `parsePath` and mapped exactly as `libMap` in `draw.ts` (export `libMap` from `draw.ts` or move it to `shapes.ts`), emitted as `moveTo`/`lineTo`/`bezierCurveTo`/`closePath`; unknown kind returns `false`.
  - `webShapeFillRule(o: ShapeObject): ShapeFillRule`: `'evenodd'` for `SH` rule `evenodd`, `'union'` for `SH` rule `nonzero` (drawn part by part), `codeFillRule(o)` otherwise (a library shape without a rule is canvas `nonzero`).

- [ ] **Step 1: Write the failing tests:**
  - `load`: `loadInkstitchFont('caffeine_KOR', diskFetch)` gives a font whose `meta.id` is `caffeine_KOR`; two calls make one fetch per file; a fetcher that 404s once then works rejects the first call and resolves the second; `loadLegacyFontById('fredoka', diskFetch)` resolves; an unknown id rejects.
  - `shapeOutline`: for every `SH` kind at 40 × 30 mm, the flattened outline's box is 40 × 30 within 0.5 mm and centred within 0.5 mm; `heart` at 40 × 30 planned through `planDesign` with `webShapeOutline`, `webShapeFillRule` and `webFonts(diskFetch)` gives stitches and no `shape-outline-unknown` warning; `webShapeFillRule` is `'evenodd'` for `ring` and `'union'` for a kind whose `SH` rule is `nonzero`.
- [ ] **Step 2: Run** `npm test -w @em/web -- load shapeOutline`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): font loading and library shape outlines for the planner`.

### Task 4: The planner worker, its client and the plan store

**Files:**
- Create: `apps/web/src/plan/protocol.ts`, `host.ts`, `worker.ts`, `client.ts`, `store.ts`, `key.ts`
- Modify: `apps/web/src/main.tsx` (start the planner), `.github/workflows/ci.yml` (`REQUIRE_GEOS=1 npm run check:bundle` on the normal build), `AGENTS.md` (GEOS section: the app now has a GEOS consumer)
- Test: `apps/web/test/plan/host.test.ts`, `client.test.ts`, `store.test.ts`, `key.test.ts`

**Interfaces:**
- Consumes: Task 1 `planObjects`, `assembleDesign`, `designSvgFrom`; Task 2 `toDesignDoc`; Task 3 `webFonts`, `webShapeOutline`, `webShapeFillRule`; editor store `useEditor` (`doc`, `busy`).
- Produces:
  - `protocol.ts`: `type PlanRequest = { type: 'plan' | 'svg'; id: number; key: string; doc: DesignDoc; tuning?: TuningSet } | { type: 'cancel'; id: number }` and `type PlanReply = { type: 'plan'; id: number; result: PlanResult } | { type: 'svg'; id: number; svg: InkstitchExport } | { type: 'aborted'; id: number } | { type: 'error'; id: number; message: string }`.
  - `host.ts`: `createPlannerHost(deps: { planObjects; assembleDesign; designSvgFrom; post(r: PlanReply): void; yieldTask(): Promise<void> }): (m: PlanRequest) => void`. Requests run one at a time in arrival order; `cancel` marks a queued or running request aborted (its `PlanSignal`); the host keeps `{ key, planned }` of the last `planObjects` and reuses it for a request with the same key (R3).
  - `worker.ts`: wires the host to `self.onmessage`/`postMessage` with the engine, `webFonts()`, `webShapeOutline`, `webShapeFillRule` and `yieldTask = () => new Promise(r => setTimeout(r, 0))` (R2).
  - `key.ts`: `planKey(doc: LocalDesignDoc): string`: an FNV-1a hash of `JSON.stringify([objects without _ keys, hoop, fabric])` (the name doesn't change stitches).
  - `client.ts`: `type PortLike = { postMessage(m: PlanRequest): void; onmessage: ((e: { data: PlanReply }) => void) | null; onerror: ((e: unknown) => void) | null; terminate(): void }`; `createPlanner(makePort: () => PortLike): Planner` with `plan(doc: DesignDoc, key: string): Promise<PlanResult>` (a newer `plan` cancels the older one, which rejects with `PlanSupersededError`), `svg(doc, key): Promise<InkstitchExport>`, `dispose()`. A port error rejects every pending request with `PlannerCrashedError` and the next request makes a new port.
  - `store.ts`: `usePlan` (Zustand) `{ key: string | null; status: 'idle' | 'working' | 'ready' | 'error'; result: PlanResult | null }` and `startPlanning(planner: Planner, opts?: { delayMs?: number; busyDelayMs?: number }): () => void` (R10: 1300 / 700 ms; status `idle` with no visible object; `working` at once on a change; `ready` only for the current key); `ensurePlan(): Promise<PlanResult>` (plans now, skipping the delay, unless `ready` for the current key); `retryPlan()`; `inkstitchSvg(): Promise<InkstitchExport>`.

- [ ] **Step 1: Write the failing tests:**
  - `host` with fake deps: two `plan` requests with one key call `planObjects` once and `assembleDesign` twice; an `svg` request after a `plan` with the same key reuses `planned`; a `cancel` that arrives during `yieldTask` makes that request reply `aborted` and never `plan`; a throwing `assembleDesign` replies `error` with its message and the next request still runs.
  - `host` integration with the real engine and `webFonts(diskFetch)`: a square plus "AB" in `caffeine_KOR` replies `plan` with `stats.stitches > 0`.
  - `client` with a fake port: a second `plan` posts `cancel` for the first and the first rejects `PlanSupersededError`; a late reply for a cancelled id is ignored; `onerror` rejects all pending with `PlannerCrashedError` and the next `plan` calls `makePort` again.
  - `store` with fake timers and a fake planner: three edits 500 ms apart plan once, 1300 ms after the last; a change while `busy` waits until 700 ms after `busy` clears; a reply for an older key never sets `ready`; an empty doc sets `idle` and plans nothing; `ensurePlan()` while `working` resolves with the current key's result.
  - `key`: same doc, different name → same key; moving an object → different key; `_fit` doesn't change it.
- [ ] **Step 2: Run** `npm test -w @em/web -- plan/`. Expected: FAIL.
- [ ] **Step 3: Implement.** `main.tsx` creates the planner with `() => new Worker(new URL('./plan/worker.ts', import.meta.url), { type: 'module' })` and calls `startPlanning`.
- [ ] **Step 4: Run** the gates, then `npm run build && REQUIRE_GEOS=1 npm run check:bundle`. Expected: PASS, GEOS a separate lazy chunk reached from the worker.
- [ ] **Step 5: Commit** `feat(web): plan the design in a cancellable worker`.

### Task 5: The live estimate under the hoop

**Files:**
- Create: `apps/web/src/plan/summary.ts`, `apps/web/src/components/EstimateBar.tsx`
- Modify: `apps/web/src/components/CanvasStage.tsx` (replace the hidden `.est` button), `apps/web/src/strings.ts`
- Test: `apps/web/test/plan/summary.test.ts`, `apps/web/test/components/EstimateBar.test.tsx`

**Interfaces:**
- Consumes: Task 4 `usePlan`, `retryPlan`; editor store (`openModal('export')` from Task 8, so until then the click calls a no-op prop).
- Produces:
  - `yards(mm: number): number` = `max(1, ceil(mm × 1.25 / 914.4))` (L4536); `totalYards(stats: PlanStats): number` (sum of per-thread `yards`).
  - `<EstimateBar onOpen={() => void} />`: `button.est#est`, hidden when `idle`. `working`: `<span class="dim">` `strings.est.working` ("Working out stitches…"). `ready` with 0 stitches: `strings.est.nothing` ("Nothing inside the hoop yet"). `ready`: `strings.est.line(minutes, stitches, colors, yards | null)` as L4562 (`<b>About N min</b> · 1,234 stitches · 2 colors · ~5 yd thread`, yards left out when narrow), then `strings.est.outside(narrow)` when an `outside-hoop` warning exists and `strings.est.dense` when `dense-spots` exists, each in `.bad`. `error`: `strings.est.failed` ("Couldn't work out the stitches. Tap to try again."), click calls `retryPlan`. Narrow is the `.stagewrap`'s width under 520 px (L4561), read on render and on resize.

- [ ] **Step 1: Write the failing tests:** `yards(914.4)` is 2 and `yards(1)` is 1; the bar is hidden for `idle`; shows the working text for `working`; for a ready result of 1,234 stitches, 2 threads, 13 min, no warnings, reads exactly `strings.est.line(13, 1234, 2, 5)`; with an `outside-hoop` warning shows `.bad` with `strings.est.outside(false)`; at 400 px wide leaves out yards and uses `strings.est.outside(true)`; clicking a ready bar calls `onOpen`; clicking the error bar calls `retryPlan`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** Numbers use `toLocaleString('en-US')`, as legacy's `toLocaleString()` in an English browser.
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): live stitch estimate under the hoop`.

### Task 6: Engine codes in plain words

**Files:**
- Create: `apps/web/src/plan/wording.ts`
- Modify: `apps/web/src/strings.ts` (`warn`, `importNotes`, `exportNotes`, `applique` groups)
- Test: `apps/web/test/plan/wording.test.ts`

**Interfaces:**
- Consumes: engine `PlanWarning`, `ImportNote`, `ExportNote`, `StopKind`; `colorName`.
- Produces:
  - `interface WordingContext { label(objectId: number): string }` (a text's first 20 characters in quotes, a shape's name, as the layers panel names them); `wordingContext(doc: LocalDesignDoc): WordingContext`.
  - `warningText(w: PlanWarning, ctx: WordingContext): string | null`, an exhaustive `switch` on `w.code` (a `never` default, so a new engine code fails the typecheck). Covers: `bitmap-not-planned`, `object-not-planned`, `shape-outline-unknown`, `font-unavailable`, `missing-glyphs`, `hairlines`, `scale-below-min`, `scale-above-max`, `path-too-short`, `dense-spots` (L4657's wording with `count` and `worst`), `outside-hoop` (L4656), `small-letters` (the panel's `strings.text.sizeWarn` idea with the object's label), `thin-strokes`. `tiny-stitches-removed` returns `null` (it is a stats line, L4651).
  - `importNoteText(n: ImportNote): string | null` (only `font-replaced` speaks; the others are silent repairs) and `exportNoteText(n: ExportNote, ctx: WordingContext): string` for every `ExportNote` code (what the Ink/Stitch file leaves out and why, plainly).
  - `appliqueStep(kind: StopKind, color: string): string`: legacy's thread labels turned into steps (L1346–1350): placement → "Then lay your {color} fabric over the stitched line.", tack-down → "Then trim the fabric close to the stitching."
  - `trimsNote(trims: number): string | null`: L4658, over 150 trims.

- [ ] **Step 1: Write the failing tests:** one sample of every `PlanWarning` and `ExportNote` code gives a non-empty string (except `tiny-stitches-removed` → `null`); the `dense-spots` text includes its count and worst value; the `font-unavailable` text names the object label; no output contains any word of `JARGON = ['underlay', 'pull compensation', 'tatami', 'rung', 'rail', 'glyph', 'element', 'objectId', 'scale', 'bitmap', 'stroke', 'undefined', 'NaN']` (case-insensitive, whole words); `appliqueStep('applique-placement', 'red')` mentions red fabric; `trimsNote(150)` is `null` and `trimsNote(151)` mentions 151.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** Port legacy sentences verbatim where legacy had one; write new ones in the legacy app's voice (second person, short, what to do about it).
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): plain-language wording for planner warnings and notes`.

### Task 7: Watch it sew

**Files:**
- Create: `apps/web/src/export/sewPlayer.ts`, `apps/web/src/export/SewView.tsx`
- Modify: `apps/web/src/styles/app.css` (`.stage`, `.busy`, `.simbar`, L176–L200), `apps/web/src/strings.ts` (`sew` group)
- Test: `apps/web/test/export/sewPlayer.test.ts`, `apps/web/test/export/SewView.test.tsx` (the recording context from `test/canvas/recordingContext.ts`)

**Interfaces:**
- Consumes: engine `StitchPlan`; `Hoop`; `colorName`.
- Produces:
  - `class SewPlayer { constructor(c: CanvasRenderingContext2D, size: number); reset(plan: StitchPlan, hoop: Hoop, fabricCSS: string): void; drawTo(target: number, realistic: boolean): void; pos: number; thread: number }`, ported from `simReset`/`simDrawTo` (L4568–4608): background `#f4efe9`, hoop rounded rect radius 10 in the fabric colour with the dashed `#bfae9c` edge, scale `(size − 30) / max(hoop.w, hoop.h) / 10` per 0.1 mm, line width `max(0.8, 4k)`, realistic = a dark stroke `shade(c, 0.68)` plus a highlight `shade(c, 1.35)` at 0.38 width offset by −0.15 lw; flat = `rgbCSS` at 0.9 width; `color` advances the thread, `trim` and `jump` lift the needle, `stop` changes nothing.
  - `stepSize(records: number, speed: 40 | 18 | 7): number` = `max(1, ceil(records / (speed × 60)))` (L4616).
  - `<SewView plan={StitchPlan | null} hoop={Hoop} busy={boolean} />`: `.stage` with `canvas#stitchView` (760 × 760) and the `.busy#busy4` overlay (`strings.sew.busy`, "Working out the stitches…"), `.simbar` with `#simPlay` (`▶ Watch it sew` / `❚❚ Pause`), `#simSpeed` (Slow 40, Normal 18 selected, Fast 7), `#simPos` range, `#simInfo` (`strings.sew.info(i, n, name, pct)` or `strings.sew.finished`), the "Realistic thread look" checkbox `#realistic` (checked) and the "Preview it on fabric" select `#fabric` with legacy's eight colours (L392–396). A new plan resets and draws the whole design; play animates with `requestAnimationFrame` (injectable for tests); dragging the range back resets and redraws to that point.

- [ ] **Step 1: Write the failing tests:** `stepSize(10800, 18)` is 10; after `reset` + `drawTo(Infinity)` on a two-colour plan the recorded strokes use both threads' colours and `thread` is 1; a `trim` between two stitches draws no line across the gap; realistic mode draws two strokes per stitch and flat one; `SewView`: pressing play with a manual `raf` advances `#simPos` by `stepSize` per frame and the button reads Pause; a new `plan` prop stops playback and shows the finished text; the busy overlay shows while `busy`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): Watch it sew playback`.

### Task 8: The export screen

**Files:**
- Create: `apps/web/src/export/model.ts`, `apps/web/src/export/ExportModal.tsx`
- Modify: `apps/web/src/state/store.ts` (`modal: 'export' | null`, `openModal`, `closeModal`), `apps/web/src/components/TopBar.tsx` (enable `#exportBtn`), `apps/web/src/App.tsx`, `apps/web/src/components/CanvasStage.tsx` (bar opens the screen), `apps/web/src/styles/app.css` (`.modal`, `.mcard`, `.mhead`, `.lead`, `.exp-layout`, `.threads`, `.stats`, `.steps-list`, `.btn.huge`, `.nav` and the 980 px rule, L152–L220), `apps/web/src/strings.ts` (`exp` group), `docs/ui-changes-from-legacy.md`
- Test: `apps/web/test/export/model.test.ts`, `apps/web/test/export/ExportModal.test.tsx`

**Interfaces:**
- Consumes: Tasks 4–7; engine `writeEmbroidery`, `FORMATS`, `FormatId`, `TooManyColorsError`, `FABRICS`; `safeName`, `download`, `colorName`, `inch`.
- Produces:
  - `FORMAT_ORDER: FormatId[] = ['exp', 'pes', 'jef', 'vp3', 'xxx', 'dst']`.
  - `exportFile(fmt: FormatId, result: PlanResult, name: string): { bytes: Uint8Array; fileName: string }` (`plan.name = name`, file `${safeName(name)}.${fmt}`); a `TooManyColorsError` becomes `ExportError` with `code: 'too-many-colors'`.
  - `interface ThreadRow { n: number; rgb: RGB; name: string; yards: number; stitches: number; steps: string[] }`; `threadRows(result: PlanResult): ThreadRow[]`: one per block (L4653), each appliqué stop's `appliqueStep` on the block its `afterRecord` falls in.
  - `statsRows(result: PlanResult, doc: LocalDesignDoc): { label: string; value: string; bad?: boolean }[]`, as L4645–4651: time, design size in inches (from `boundsMM`), hoop, stitches, thread (top yards and `max(1, ceil(total / 3))` bobbin), stabilizer (`strings.stabilizer[fabric]` from legacy FABRICS L1013–1020, plus the heavier-stabilizer sentence when stitches per square inch ≥ 1300), safety check (dense spots or "no problem spots found", plus the tiny-stitch clean-up count).
  - `exportNotes(result: PlanResult, doc: LocalDesignDoc): string[]`: `warningText` of each warning (deduplicated, nulls dropped), then `trimsNote`.
  - `<ExportModal />` (shown when `modal === 'export'`), legacy L358–426: heading, lead (`strings.exp.lead('Bernina')`), `SewView` left; right column the "Sewing on" fabric select (`#xFabric`, sets the fabric and replans) and `ul.stats`; `.warn#expWarn` with the notes; "Thread colors, in stitching order" and `ul.threads` (a step line under its thread's row); the File type select `#fmt` with six options (`strings.exp.formats[fmt]`, legacy L404–409 plus VP3 and XXX), remembered per R9; the `#saveExp` button (`strings.exp.saveButton[fmt]`, "Saved to Downloads ✓" for 2500 ms, L4677) and `ol.steps-list#saveSteps` (`strings.exp.steps[fmt]`, L4665–4669 plus new VP3/XXX steps); a `details.more#inkDetails` (collapsed) with a short explanation, the "Save for Ink/Stitch (.svg)" button and the worded export notes; "Back to my design", ✕ and Escape close it. While planning: the busy overlay and Save disabled. On `error`: `strings.exp.failed` and a "Try again" button calling `retryPlan`, Save disabled.
  - `#exportBtn` and the estimate bar call `openExport()`: with no visible object, toast `strings.exp.nothing` ("Add a picture, words or a shape first.", L4538) and stay closed; otherwise open and `ensurePlan()`. If the plan comes back with 0 stitches, the stats list reads `strings.exp.nothingInHoop` (L4637) and Save stays disabled.

- [ ] **Step 1: Write the failing model tests:** `exportFile('pes', r, "José's towel 💖")` names the file `Jos-s-towel.pes` (whatever `safeName` gives; assert against `safeName`) and its bytes read back with `readEmbroidery` to the same stitch count; every `FORMAT_ORDER` format writes bytes that `readEmbroidery` reads; `threadRows` of an appliqué circle plan has the placement and tack-down steps on its first block; `statsRows` of a 1,234-stitch plan on knit includes `strings.stabilizer.knit`; a dense design adds the heavier-stabilizer sentence; `exportNotes` drops `tiny-stitches-removed` and adds the trims note over 150 trims.
- [ ] **Step 2: Write the failing component tests** (a fake planner behind `usePlan`): Make embroidery file on an empty design shows the nothing toast and no modal; with a ready result it opens with the stats and one thread row per block; choosing PES changes the button to `strings.exp.saveButton.pes` and stores `embroideryMaker.fmt`; Save calls `URL.createObjectURL` with bytes and shows the saved label; while `working` Save is disabled and the busy overlay shows; on `error` the Try again button calls `retryPlan`; the details element is closed by default and its button downloads a `.svg`; Escape closes.
- [ ] **Step 3: Run** them. Expected: FAIL.
- [ ] **Step 4: Implement.** Log in `docs/ui-changes-from-legacy.md`: six file types instead of four (VP3 and XXX added, from the spec's machine list); appliqué steps listed under their thread instead of as thread names; the Ink/Stitch option (new, collapsed).
- [ ] **Step 5: Run** the gates. Expected: PASS.
- [ ] **Step 6: Commit** `feat(web): export screen with stats, threads, warnings and every file type`.

### Task 9: Every bundled font on the canvas

**Files:**
- Modify: `apps/web/src/canvas/fonts.ts`, `apps/web/src/canvas/textLayout.ts`, `apps/web/src/canvas/geometry.ts` (`objBox`, `hit` for "Sews best" text), `apps/web/src/canvas/draw.ts` (`drawText` dispatch), `apps/web/src/canvas/Editor.ts`
- Create: `apps/web/src/canvas/inkText.ts`
- Test: `apps/web/test/canvas/fonts.test.ts`, `apps/web/test/canvas/inkText.test.ts`, additions to `draw.test.ts` and `geometry.test.ts`

**Interfaces:**
- Consumes: Task 1 `inkstitchTextLetters`, `elementsPreview`, `fontFamilyOf`; Task 3 `loadInkstitchFont`; engine `LEGACY_FONTS`, `legacyFont`.
- Produces:
  - `fontCSS(id)` for every legacy font (`weight 100px "EM <id>", "Arial Black", Arial, sans-serif` from the catalog entry); an unknown or Ink/Stitch id keeps the Fredoka string for measuring fallbacks.
  - `ensureFont(id): Promise<void>`: a legacy id loads its `FontFace` from the entry's `file`; an Ink/Stitch id loads with `loadInkstitchFont`; both bump the font epoch; never rejects. `ensureFonts(ids: string[]): Promise<boolean>` resolves `false` if any failed (templates use it). `inkFont(id): LoadedFont | undefined` (sync, once loaded).
  - `interface InkTextShape { w: number; h: number; cx: number; cy: number; parts: PreviewPart[] }`; `inkTextShape(o: TextObject, font: LoadedFont): InkTextShape` (cached per object like `cachedLayout`, keyed on text, font, size, arch, radius, spacing): `elementsPreview(inkstitchTextLetters(font, o).elements)` with their box.
  - `objBox` and `hit` use `inkTextShape` for an Ink/Stitch font that is loaded, and the current placement fallback until it is. `drawText` for an Ink/Stitch font: shadow (areas offset by R8's `0.056 × size, 0.08 × size` in `shadowColor`), areas filled `nonzero`, lines stroked 0.4 mm, outline (when `outline`) as a stroke of the areas at `outlineW` in `outlineColor`; nothing drawn and a fallback `fillText` in Fredoka while the font loads.

- [ ] **Step 1: Write the failing tests:** `fontCSS('anton')` uses `EM anton` at the catalog weight; `ensureFont('caffeine_KOR')` with a stubbed `loadInkstitchFont` makes `inkFont` defined and bumps the epoch; a failing load resolves and `ensureFonts` returns `false`; `inkTextShape` of "AB" in `caffeine_KOR` (loaded from disk) has `w > 0`, `|cx| < 0.5`, and doubling `size` doubles `w` within 1%; `objBox` of that text equals its `inkTextShape` box; drawing it records `fill` calls in the text colour and no `fillText`; with `outline: true` it records a stroke in `outlineColor`; the same text before its font loads draws with `fillText`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** Keep the Stage 7 behaviour for Fredoka byte-identical (existing canvas tests must not change).
- [ ] **Step 4: Run** the gates, and `npm run build && npm run check:bundle`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): draw every bundled font on the canvas`.

### Task 10: Templates: the framework and the Monograms

**Files:**
- Create: `apps/web/src/templates/helpers.ts`, `apps/web/src/templates/monograms.ts`, `apps/web/src/templates/build.ts`, `apps/web/src/panels/TemplatesPanel.tsx`
- Modify: `apps/web/src/panels/RightPanel.tsx` (templates tool → TemplatesPanel), `apps/web/src/state/store.ts` (`tplCat`, `tplSel`, `tplVals`, `addObjects`), `apps/web/src/styles/app.css` (`.tplgrid`, `.tplcard`, `.tplprev`, L126–L130), `apps/web/src/strings.ts` (`tpl` group), `docs/ui-changes-from-legacy.md`
- Test: `apps/web/test/templates/helpers.test.ts`, `monograms.test.ts`, `apps/web/test/panels/TemplatesPanel.test.tsx`

**Interfaces:**
- Consumes: Task 9 `objBox`, `unionBox`, `ensureFonts`, `inkFont`; `newShape`-style defaults; `libBox`; catalog `minScale`/`maxScale`/`sizeMM` from the loaded font's `meta`.
- Produces:
  - `helpers.ts`, ported from L3483–3537 with a `TextMeasurer` passed in: `tplColors(main: RGB): { main; con; acc }`, `mkText`, `mkShape` (L2651–2656), `fitT(o, maxW, maxH, m)`, `arcT(o, R, side: 'top' | 'bottom', maxDeg, maxCap, m)` (widths from the straight text's box at size 100 instead of `measureText`, so both font families work), `inner(o, x0, y0, x1, y1)`, `placeIn`, `stackV`, `rowH`, `monoLetters(L, font, color, maxW, bigH, smallH, m)`, and `clampToFont(o: TextObject)`: shrinks `size` so `0.7 × size / font.sizeMM ≤ maxScale` (R5).
  - `interface Template { id: string; cat: TplCat; name: string; fields: TplField[]; fonts: string[]; build(v: Record<string, string>, m: number, C: TplColors, meas: TextMeasurer): DraftObject[] }`; `TPL_CATS` (L3539, all seven, names in `strings.tpl.cats`).
  - `MONOGRAMS: Template[]`: `mono-classic`, `mono-circle`, `mono-scallop`, `mono-diamond`, `mono-heart`, `mono-est`, `mono-script` (L3601–3627), with R5's fonts, `clampToFont` applied to every text after fitting.
  - `buildTemplate(T: Template, vals, hoop: Hoop, main: RGB, meas: TextMeasurer): DraftObject[]` (L3833–3848: `m = min(w, h) × 0.9`, scaled to fit 94% of the hoop, centred).
  - `<TemplatesPanel />` (L3056–3075): the list view (`h3` Templates, tip, `.cats` with every category, `.tplgrid` of `.tplcard` thumbnails for the chosen category, default Monograms; a category with no templates yet shows `strings.later.body`), and the template view (← All templates, `canvas#tplPreview`, one input per field with `maxlength`, Main color palette, `bigbtn solid` "Add to my design"). Before building it awaits `ensureFonts(T.fonts)`; on `false` it toasts `strings.tpl.fontsFailed`. Add calls `addObjects` (one undo step, selects them, tool back to select) and toasts `strings.tpl.added` (L3861).

- [ ] **Step 1: Write the failing tests** (fonts loaded from disk through a stubbed `loadInkstitchFont`, the canvas measurer replaced by the inkText path):
  - `helpers`: `fitT` makes a text's box fit `maxW × maxH` with one side within 1%; `rowH` of three boxes gives equal gaps and a centred total; `clampToFont` leaves a text inside the range alone and shrinks one above `maxScale` to exactly `maxScale`; `tplColors([20,20,20]).con` is light and `tplColors([250,250,250]).con` is dark.
  - `monograms`: `mono-classic` with "ajb" on the medium hoop gives three `roman_ags` texts "A", "J", "B", the middle one tallest, in left-to-right order, all inside the hoop; with "ab" gives one text; every monogram template builds on the small and jumbo hoops with every object's box inside the hoop and no text above its font's `maxScale`.
  - `TemplatesPanel`: Templates shows the Monograms cards; clicking Classic monogram shows the preview and the initials field (maxlength 3); typing "XYZ" and Add to my design adds three text objects and one shape-free selection in one undo step, then Undo removes them all; a font that fails to load shows the fonts-failed toast and adds nothing.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** Render each monogram on the medium and large oval hoops (a throwaway script or the dev server), look at them, and if an R5 font clearly fails the look, pick the next closest in the same catalog group; record the final pick per template in `docs/ui-changes-from-legacy.md` (one row per swapped font: template, legacy font, new font, why, and the max-scale shrink where it applies).
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): templates panel with the monograms in Sews best fonts`.

### Task 11: Exit flow, parity and docs

**Files:**
- Create: `apps/web/e2e/export.spec.ts`
- Modify: `apps/web/playwright.config.ts` (the `mobile` project also matches `export.spec.ts`), `apps/web/src/e2eHooks.ts` (`plan(): PlanState`), `docs/parity-checklist.md`, `docs/ui-changes-from-legacy.md`, `AGENTS.md`, `apps/web/src/strings.ts` (drop `top.exportLater`)
- Test: the spec itself

**Interfaces:**
- Consumes: everything above; engine `readEmbroidery` (imported into the spec, which runs in Node).
- Produces: `window.__em.plan()` returns `usePlan.getState()` in E2E builds.

- [ ] **Step 1: Write the spec** (the exit criterion), as one flow run on Chromium (desktop) and, tagged `@phone`, on the `mobile` project: open the app; tap Templates; tap Classic monogram; type `NJA` in the initials field; tap Add to my design; wait for `__em.plan().status === 'ready'` and the estimate bar to show a stitch count; tap Make embroidery file; wait for `#saveExp` to be enabled; select EXP, click Save, take the `download`, check `readEmbroidery('x.exp', bytes)` has more than 100 stitches; select PES, Save, check the bytes start with `#PES` and read back with at least one thread; on the phone also assert `document.documentElement.scrollWidth <= 390` with the export screen open and that Watch it sew's play button works.
- [ ] **Step 2: Typecheck and lint** (`npm run typecheck`, `npm run lint`).
- [ ] **Step 3: Docs.** Run `node scripts/gen-parity-checklist.mjs` and tick what 8a delivered (`#exp` and its controls except `#xTune`, the Style radios and the print/PNG buttons; `#est`; templates tool; the Monograms templates); leave the rest unticked with "Stage 8b" or "Stage 9" notes. AGENTS.md: a "Planner worker (Stage 8a)" paragraph under "Web app architecture" (worker, client, store, key, R2/R3, how to test without a browser), the export screen and templates in the repo map row for `apps/web`, the wording rule (engine codes are worded only in `plan/wording.ts`). Remove the "Pending Stage 8" note from the Caffeine row in `ui-changes-from-legacy.md` only if 8b has landed; otherwise reword it to "Stage 8b".
- [ ] **Step 4: Push and read CI.** `git push origin main`, then `gh api repos/nate-griff/embroidery-maker/actions/runs?branch=main` and the `e2e` job log. Fix until green; download the `visual-diff` artifact and check that the three Stage 7 screens still pass.
- [ ] **Step 5: Commit** `test(web): monogram template to EXP and PES on desktop and phone; parity and docs`.

---

## Finish

- [ ] Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `REQUIRE_GEOS=1 npm run check:bundle`.
- [ ] Final whole-stage review (superpowers:requesting-code-review) over the 8a commits. Fix important findings; file the minor ones as issues labelled `deferred-review`.
- [ ] Write the Stage 8b plan from the scope below.

---

## Stage 8b scope (plan to be written after 8a)

What the roadmap's Stage 8 row still needs once 8a lands. Each item names the 8a interface it builds on.

- **Font picker** (`#fontsModal`, `#fcats`, `#flist`, L428–440 and its JS): a "Sews best" group of the Ink/Stitch catalog at the top, grouped by `FontGroup`, then the legacy app's categories (`LEGACY_FONT_CATS`) with review grades (`unreviewed` stays visible, `hidden` stays out), the "Personal use only" tag plus a one-line explanation where `tag` is set, each font's licence in its details, previews drawn with Task 9's canvas fonts; the letter-style row in `TextPanel` that opens it. The default "Add words" font becomes `caffeine_KOR` (already logged in `ui-changes-from-legacy.md`), with the font preloaded at start so `newText` fits with real metrics.
- **The other template categories** on Task 10's framework: test sew-outs (`buildTester`, L3561–3594, fixed sizes, switching the fabric, the "needs Medium hoop" toast), names, badges and patches, family and gifts, holidays, work and school (L3628–3832), each font swap logged.
- **Machine picker and hoop data:** `apps/web/src/data/machines.ts` with the spec §6.7 profiles and a source URL per hoop; the first-run dialog, the hoop section of the Design panel and a machine row on the export screen; picking a machine sets the default file type (replacing R9's fallback) and the hoop list, and the export lead's machine name. Hoops beyond the five legacy ids need an engine `HoopId` extension (additive ids accepted by `normalizeDesign`, or a v4 migration); decide in that plan. Warnings for older-machine limits (stitch or colour counts) where cheap.
- **Dial-in tuning** ("Dial in how it sews…" in the Design panel, `#xTune` on the export screen, the test sew-out's "I sewed it: enter my results"): per-fabric adjustments from a results form or a "what went wrong" list, the change log, undo and reset, the shareable tuning code, stored in localStorage and passed to the planner as `tuning` (Task 4's protocol already carries it; `planKey` must add it), with the once-only note that old tuning isn't imported (spec §7).
- **Printables and pictures** (L4680–4728): actual-size placement template, printed thread list, the test setup sheet and checklist (L3864–3900), "Save as a picture" (PNG); the coloring page waits for Stage 9's raster.
- **Opening embroidery files** (`.exp`, `.dst`, `.pes`, `.jef` and the other readers) as a `stitches` object, which the canvas then has to draw (Stage 7 left it opaque).
- **Visual diffs** of the export screen and the templates panel against legacy at 1280 × 800 and 390 × 844 (add screens to `visual.spec.ts`).
