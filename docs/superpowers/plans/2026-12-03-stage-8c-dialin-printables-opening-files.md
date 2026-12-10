# Stage 8c: Dial-in tuning, printables, opening embroidery files, a custom hoop and frame scaling

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish Stage 8: let people tune each fabric to their own machine ("Dial in how it sews", from a test sew-out, a "what went wrong" list or by hand, with a change log, undo, reset and a shareable code) and have every plan use it; print the actual-size placement template, the thread list and a test's setup sheet; save the design as a picture; open `.exp`, `.dst`, `.pes`, `.jef`, `.vp3` and `.xxx` files as stitch-file objects the canvas draws, selects and recolours; give "Other / not sure" a custom hoop size; and stop template frames from looking roomy on big hoops. Exit: Playwright opens a PES file, dials in woven fabric from "Fix a problem", sees the plan replan, saves a picture, prints the thread list and saves a PES whose stitches match the file it opened, on desktop and on the 390 × 844 `mobile` project.

**Architecture:** The engine only learns custom hoop ids and design file v4 (Task 1); its tuning maths (`applyTuningChanges`, `normalizeTuning`, `tunedFabric`) and file readers (`readEmbroidery`) already exist. Tuning is a small Zustand store backed by localStorage (`state/tuning.ts`) that the plan store reads: the tuning of the design's fabric becomes part of `planKey` and travels to the worker in each `PlanRequest`. Legacy's advice tables (test questions, problems, tips) are pure functions in `tune/advice.ts`; the `#tune` dialog is a modal over them. Printables are HTML strings built by pure functions and written into a pop-up window; pictures are drawn with the board's own `drawObject` on an offscreen canvas. An opened stitch file becomes the engine's existing `StitchesObject`, which the canvas now draws (one path per colour) and hit-tests by its box, with its own panel.

**Tech Stack:** React 19, TypeScript, Vite 8, Zustand 5, Vitest 5 (happy-dom, @testing-library/react), Playwright 1.65 (Chromium, WebKit, the 390 × 844 `mobile` project; CI only), `@em/engine`.

**Spec:** `docs/superpowers/specs/2026-11-30-embroidery-maker-design.md` §5 (voice; "Dial in" tuning; export screen printables and PNG export; Files: open and import embroidery files), §6.7 (machine profiles: "Other / not sure | DST | Custom width × height"; older-machine limits), §7 (migrations; "Legacy tuning values and EMT1 tuning codes aren't imported … the 'Dial in' screen says so once"), §8.4 (Playwright). The scope list is "Stage 8c scope" at the end of `docs/superpowers/plans/2026-12-03-stage-8b-machines-fonts-templates.md`. The port reference is `legacy/Embroidery-Maker.html`, cited as **L<line>**. Read `AGENTS.md` first, especially "Web app architecture" (store, strings rule, planner worker, machines, tests), "Design model (Stage 6a)" (hoops, versions, fabrics and tuning) and "Design planner (Stage 6b)" R9 (imported stitch files).

## Rulings taken for this plan

Listed for Nathan in the stage report.

- **R1, scope:** 8c is the whole "Stage 8c scope" list except older-machine limits (R13) and the coloring page (R14). Nothing is split into an 8d. *If wrong:* each piece is its own task, so dropping one is a plan edit, not rework.
- **R2, a custom hoop is a size-named id:** a custom size is stored as the hoop id `<w>x<h>` in whole mm, the convention 8b's machine hoops already use (`130x180`), so every `hoopById(doc.hoop)` caller keeps working and nothing else in the file changes. `isHoopId` accepts any portrait `<w>x<h>` with both sides in `CUSTOM_HOOP_MM` = [30, 500]; `HOOPS` is unchanged (a custom size never appears in a list of its own). `DESIGN_VERSION` becomes 4 with an identity step in `MIGRATIONS[3]`, so a v3 reader refuses a file it would otherwise open on Medium ("made by a newer version") instead of silently changing its hoop. *If wrong:* a separate `hoopSize` field is a v5 step that turns the id into it.
- **R3, custom size inputs:** two number inputs in inches (step 0.1), as every hoop size in the panel is shown in inches; the size is rounded to whole mm and turned upright (`w ≤ h`) like every other hoop. Only the Other / not sure machine offers it (spec §6.7). *If wrong:* switch the inputs to mm; the stored id is mm either way.
- **R4, tuning storage:** a new localStorage key `embroideryMaker.tuning` in legacy's shape (`{ [fabric]: { v: FabricTuning, log: { d, what }[] } }`, at most 40 log lines per fabric). Legacy's `embroideryMaker.tune` is never read (spec §7). The undo stack lives for the session only, as in legacy. Log times are local (`YYYY-MM-DD HH:MM`), not legacy's UTC, because people read them. *If wrong:* one key name or one date format.
- **R5, the settings code:** codes start `EMT2:` (base64 of UTF-8 JSON `{ tune, app: 'Embroidery Maker', at }`, legacy's body). A pasted `EMT1:` code is refused with its own sentence saying old settings were made for the old stitches, which is the spec's reason. *If wrong:* accept EMT1 through `normalizeTuning`; the clamping is already there.
- **R6, what the plan key carries:** `planKey(doc, tuning)` adds only the tuning of `doc.fabric` (normalized), so tuning another fabric never replans, and a tuning change replans even a design whose stitches don't depend on it (a stitch file), because the key can't know that cheaply. *If wrong:* one more plan per tuning change for stitch-file-only designs.
- **R7, the tune dialog is a modal that returns:** `ModalId` gains `'tune'`; opening it from the export screen (`#xTune`) remembers `back: 'export'`, and Done or ✕ reopens the export screen, as legacy's dialog sat on top of it. *If wrong:* render it on top instead of swapping modals.
- **R8, printing:** legacy's way (L4680–4686): a pop-up window with the page's HTML that prints itself on load; a blocked pop-up toasts "Please allow pop-ups to print." E2E builds (`__E2E__`) leave out the auto-print so Playwright can read the page. A picture canvas is capped at 16 million pixels (`MAX_PICTURE_PX`, under Safari's canvas limit) by lowering the pixels per mm; the printed size in mm is unchanged. *If wrong:* an in-page print view with `@media print`.
- **R9, the setup sheet speaks to the reader:** legacy's sheet says "her bobbin case" and "What she actually used"; the port says "your" and "you" (spec §5 voice: second person). Logged in `docs/ui-changes-from-legacy.md`. *If wrong:* two strings.
- **R10, reading a stitch file into an object:** records become `data` triples as legacy `importStitchFile` (L3423–3438): centred on the stitch bounds, `stitch` 0, `jump` 1, `trim` 2, `color` 3; a `stop` becomes a colour change (code 3, so the machine still pauses there, which is what legacy's readers did with EXP/JEF/DST colour stops); `end` is dropped; trailing colour changes are dropped. A format that stores no colours (EXP, DST) gets legacy's `DEFAULT_THREADS` (L1516) in turn; one that does keeps the file's thread colours. *If wrong:* a `stop` code in `STITCH_CODES`, which is an engine and v5 change.
- **R11, Open takes six formats:** legacy opened `.exp`, `.dst`, `.pes`, `.jef` (L248); the engine reads `.vp3` and `.xxx` too, so Open accepts all six. Logged. *If wrong:* drop two extensions from `accept`.
- **R12, template frame scaling (#73):** `clampToFont` records the size the layout asked for on a runtime key (`_asked`); when the tallest text was clamped, `buildTemplate` builds the template once more with its design size `m` multiplied by that text's clamp ratio, so the frame shrinks with the letters. One rebuild, never for `fixed` templates; `_` keys are dropped before the objects leave `buildTemplate`. *If wrong:* the frames stay roomy on big hoops, as in 8b.
- **R13, older-machine limits still wait (8b R9):** Nathan has been asked for the family's machine models; no stitch or colour limits are guessed, and no `limits` field is added. Its parity line stays unticked as "waits for machine models". *If wrong:* an optional `limits` field per profile and one export-screen line, as 8b R9 says.
- **R14, the coloring page waits for Stage 9:** it is drawn from the picture raster (L4700–4709); `#printColoring` stays unticked as Stage 9 and gets no button now. *If wrong:* one button and one print function, after Stage 9's raster exists.
- **R15, parity relabels:** the "coming later" Brush, Eraser and Paint bucket lines and "Clear-under" move to Stage 9 (roadmap row 9; 6b R5 puts knockout there); the board cursors / hover line and the "Modal, wizard, export and template CSS" line become "polish before launch" (no roadmap stage names them); the hoop-change zoom/pan line is checked and fixed in Task 2. *If wrong:* labels only, changed in one docs edit.
- **R16, the dial-in screen's CSS moves into the app's stylesheet:** legacy injected its own CSS from script (L4970–4980); those rules move to `styles/app.css` with the same values, under the same class names. *If wrong:* none visible; it only changes where the rules live.

## Global Constraints

- **Engine edits only in Task 1**, and only the additions listed there. If another engine change looks needed, stop and report it.
- Every user-facing string lives in `apps/web/src/strings.ts` (never-break rule 3); components, `plan/wording.ts`, `tune/` and `export/` modules import from it, tests assert against it. `strings.ts` stays free of browser-only and asset imports (`pwa.config.ts` imports it into Node). Bold runs in strings use `**…**` (rendered by `Rich`, or by `richHtml` in printed pages).
- Plain words, second person, no embroidery jargon in the main flow. New wording is checked against the jargon list in `apps/web/test/plan/wording.test.ts` where it is engine-code wording.
- Every UI tidy-up versus legacy goes in `docs/ui-changes-from-legacy.md` (never-break rule 4) in the task that makes it; a gap a later stage fills goes in `docs/parity-checklist.md`, unticked, and a line a task delivers is ticked in that task.
- Port faithfully: legacy class names, CSS values (L7–L234, L4970–4980), strings, constants and thresholds. Ported files start with `// Ported from legacy/Embroidery-Maker.html <function or section names> (the original MVP, GPL-3.0-or-later)`.
- Units: editor and engine float mm, hoop-centred, y down; plan records and stitch-object `data` 0.1 mm.
- Every localStorage access is wrapped in try/catch (private mode); a refused write never breaks the screen.
- Breakpoints 980 px and 680 px; every flow in this stage works on a 375 px-wide touch screen with no horizontal scroll.
- Strict TS, ESLint, Prettier as configured. Node 24: prefix commands with `PATH=/opt/node24/bin:$PATH`.
- Gates at every commit: `npm test`, `npm run typecheck`, `npm run lint`. Playwright specs run in CI's `e2e` job only (the cloud workspace has no browser); locally, `npx playwright test --list` in `apps/web` catches spec load errors.
- E2E specs run in Node and must not import `@em/engine`'s index; import `packages/engine/src/formats/index` directly, as `e2e/export.spec.ts` does. New e2e specs call `presetMachine(page)` before `goto`.
- Any task that touches the build or a lazy import ends with `npm run build && REQUIRE_GEOS=1 npm run check:bundle` passing.
- Commits go straight to `main` (Nathan's standing instruction until v1), each ending with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never stage files under `packages/engine/test/legacyfonts/` or `.superpowers/`.
- **MVP rule (Nathan, Dec 2):** "we're going for an MVP, so if something is taking like half a day on a single step, get it to a stable point and we'll do a bunch of bug fixing and finalization stuff after we get a general working product that works for most things". File what's left as a `deferred-review` issue and move on.

## Review Focus

1. **Files that aren't what they say** (a 0-byte `.dst`, a JPEG renamed `.pes`, a `.art` or extension-less file, a PES with only colour changes): expect "Sorry, that embroidery file couldn't be opened.", nothing added, no undo step, no console error left uncaught. A 100,000-stitch file opens and redraws without rebuilding its paths every frame. Tested in Task 10 and Task 9 (path cache).
2. **Tuning while a plan runs or the export screen is open:** a tap on "Fix a problem" with the export screen behind it must never leave the old plan's stats or file on screen; the screen shows busy, then the new plan. Tuning knit while the design is on woven doesn't replan. Tested in Task 4.
3. **Pasted settings codes** (an `EMT1:` code, a truncated code, a code with `pull: 5` and a fabric `silk`, a code with 500 log lines, text around the code in an email): expect the old-code sentence, the didn't-work sentence, or values clamped to `TUNE_LIMITS`, unknown fabrics dropped, logs cut to 40, and Undo putting every fabric back. Tested in Task 3.
4. **Custom hoop inputs** (empty, `0`, `-3`, `1`, `25`, `5,5` with a comma, `8` × `5` landscape): expect Use this size disabled with the limits hint for anything outside 1.2–19.7 in, a comma read as a decimal point, and 8 × 5 stored as `127x203`. Tested in Task 2.
5. **Pictures and print pages on the biggest hoops** (Jumbo, a custom 500 × 500, a blocked pop-up): expect a canvas of at most 16 million pixels at the right printed size in mm, and the pop-up toast instead of a silent click. Tested in Tasks 7 and 8.

---

## File structure

```
packages/engine/src/design/hoops.ts, types.ts, migrate.ts   custom hoop ids, DESIGN_VERSION 4
apps/web/src/data/machines.ts                                MachineProfile.custom
apps/web/src/doc/model.ts                                    hoopName, StitchesObject in the editor model
apps/web/src/panels/CustomHoop.tsx                           the custom size entry
apps/web/src/state/tuning.ts                                 useTuning, tuneSet, undo, reset, code, paste, openTune
apps/web/src/tune/words.ts                                   tuneLine, fabricLabel, fabricWord
apps/web/src/tune/advice.ts                                  TIPS, testQuestions, testChanges, PROBLEMS
apps/web/src/components/TuneDialog.tsx                       #tune
apps/web/src/export/print.ts                                 esc, richHtml, printWindow
apps/web/src/export/pictures.ts                              pictureScale, renderDesign, savePicture, placementTemplate
apps/web/src/export/sheets.ts                                threadListHtml, testSheetHtml
apps/web/src/canvas/stitches.ts                              stitchPathData, drawStitches
apps/web/src/panels/StitchesPanel.tsx                        the stitch-file panel
apps/web/src/doc/stitchFile.ts                               stitchesFromPlan, openStitchFile
apps/web/e2e/fixtures.ts, dialin.spec.ts                     stitch-file bytes, the 8c exit flow
```

---

### Task 1: Custom hoop ids and design file v4 (engine)

**Files:**
- Modify: `packages/engine/src/design/hoops.ts`, `packages/engine/src/design/types.ts` (`DESIGN_VERSION = 4`), `packages/engine/src/design/migrate.ts` (`MIGRATIONS[3]`), `packages/engine/src/index.ts`, `AGENTS.md` ("Design model (Stage 6a)": custom ids under Hoops, v4 under Versions), any test that asserts a written `v: 3` (now `v: 4`)
- Test: additions to `packages/engine/test/design/hoops.test.ts` and `packages/engine/test/design/migrate.test.ts`

**Interfaces:**
- Produces:
  - `type CustomHoopId = \`${number}x${number}\``; `HoopId` = the existing union `| CustomHoopId` (the existing size-named ids already match it).
  - `CUSTOM_HOOP_MM: readonly [number, number] = [30, 500]`.
  - `customHoopId(w: number, h: number): CustomHoopId | null`: both rounded to whole mm, ordered so `w ≤ h`, `null` when either is non-finite or outside `CUSTOM_HOOP_MM`.
  - `parseHoopSize(id: string): { w: number; h: number } | null`: `/^(\d+)x(\d+)$/`, portrait, inside the limits; else `null`.
  - `isHoopId(v)`: in `HOOPS`, or a string `parseHoopSize` accepts. `hoopById(id)`: the `HOOPS` entry, else `{ id, ...parseHoopSize(id) }`, else Medium (unchanged).
  - `DESIGN_VERSION = 4`; `MIGRATIONS[3] = (d) => ({ ...d, v: 4 })`.

- [ ] **Step 1: Write the failing tests:** `customHoopId(140, 203)` is `'140x203'`; `customHoopId(203.2, 139.7)` is `'140x203'`; `customHoopId(29, 100)`, `customHoopId(100, 501)` and `customHoopId(NaN, 100)` are `null`; `parseHoopSize('180x240')` is `{ w: 180, h: 240 }`, `parseHoopSize('240x180')`, `'10x20'`, `'180x240mm'` and `'1e2x200'` are `null`; `isHoopId('180x240')` is true and `isHoopId('240x180')` false; `hoopById('180x240')` is `{ id: '180x240', w: 180, h: 240 }`; `HOOPS` is unchanged (same ids, same order); a v3 file with hoop `180x240` reads with that hoop, `from: 3`, and writes `"v":4`; a v4 file with hoop `240x180` opens on `medium`; a file with `v: 5` throws `InvalidDesignError`; a legacy v1 file still migrates to v4 with its hoop kept.
- [ ] **Step 2: Run** `PATH=/opt/node24/bin:$PATH npm test -w @em/engine -- hoops migrate`. Expected: FAIL.
- [ ] **Step 3: Implement.** The quality corpus and goldens must not move. Update the web's `doc/file.test.ts` expectations of `v: 3` if any (the web writes `DESIGN_VERSION`).
- [ ] **Step 4: Run** `npm test && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): custom hoop sizes as size-named ids, design file v4`.

### Task 2: A custom hoop size for "Other / not sure"

**Files:**
- Create: `apps/web/src/panels/CustomHoop.tsx`
- Modify: `apps/web/src/data/machines.ts` (`custom?: true` on `other`; `hoopsFor` keeps a custom current hoop), `apps/web/src/doc/model.ts` (`hoopName`), `apps/web/src/panels/DesignPanel.tsx` (list `hoopsFor` with `hoopById`, then `<CustomHoop />` when the profile is `custom`), `apps/web/src/canvas/draw.ts` and `apps/web/src/export/model.ts` (use `hoopName` instead of `strings.hoops[hp.id]`), `apps/web/src/canvas/Editor.ts` (only if the zoom/pan test below fails), `apps/web/src/strings.ts` (`hoopCustom` group), `apps/web/src/styles/app.css` (`.customhoop`, reusing `.control`/`.hoopbtn` values), `docs/ui-changes-from-legacy.md`, `docs/parity-checklist.md` (the hoop-change zoom/pan line)
- Test: `apps/web/test/panels/CustomHoop.test.tsx`, additions to `test/data/machines.test.ts`, `test/panels/DesignPanel.test.tsx`, `test/canvas/Editor.test.ts`

**Interfaces:**
- Consumes: Task 1 `customHoopId`, `parseHoopSize`, `CUSTOM_HOOP_MM`, `hoopById`; 8b `MACHINES`, `hoopsFor`, `useMachine`; `useEditor.setHoop`.
- Produces:
  - `MachineProfile.custom?: true` (set on `other` only).
  - `hoopsFor(machine, current)`: unchanged for listed hoops; a current hoop that `parseHoopSize` accepts and isn't in `HOOPS` is appended last.
  - `hoopName(id: HoopId): string`: `strings.hoops[id]` when there is one, else `strings.hoopCustom.name` ("Your hoop").
  - `parseInches(s: string): number | null` (in `CustomHoop.tsx`, exported for tests): trims, reads a comma as a decimal point, `null` for anything that isn't a finite positive number.
  - `<CustomHoop />`: `button.opt.hoopbtn[data-hoop="custom"]` (`<b>` `strings.hoopCustom.button` "Custom size", `<span>` `strings.hoopCustom.buttonTip` "Type your hoop's sewing area"), which shows `div.customhoop` with `input#customW` and `input#customH` (`type="number"`, `inputmode="decimal"`, step 0.1, labels `strings.hoopCustom.width` "Width (in)" and `.height` "Height (in)", prefilled with the current hoop in inches), `p.tip.small` `strings.hoopCustom.limits` ("Between 1.2 and 19.7 inches each way. We stand it upright like the other hoops."), and `button.btn.primary#customUse` (`strings.hoopCustom.use` "Use this size"), disabled until both inputs give a `customHoopId`; pressing it calls `setHoop(customHoopId(w × 25.4, h × 25.4))`. A custom current hoop shows as an `.on` `hoopbtn` named `hoopName` with its inches, like the others.
- [ ] **Step 1: Write the failing tests:** `MACHINES.other.custom` is true and no other profile has it; `hoopsFor('other', '140x203')` ends with `'140x203'`, `hoopsFor('brother', '140x203')` ends with it too (R4 of 8b: never hide the design's hoop); `hoopName('130x180')` is `strings.hoops['130x180']` and `hoopName('140x203')` is `strings.hoopCustom.name`; `parseInches('5,5')` is 5.5, `parseInches('')`, `'0'`, `'-3'`, `'abc'` are `null`; on Other, typing 5.5 and 8 and pressing `#customUse` sets the hoop to `'140x203'` in one undo step and the panel shows an `.on` button with `5.5 × 8.0 in`; typing 8 and 5 gives `'127x203'`; with `1` or `25` or an empty input `#customUse` is disabled; on Bernina `[data-hoop="custom"]` is absent; the export screen's hoop row and the canvas hoop label read `strings.hoopCustom.name` for a custom hoop; after zooming in on the board, changing the hoop leaves `view()` at zoom 1 and pan 0 (legacy L3228).
- [ ] **Step 2: Run** `npm test -w @em/web -- CustomHoop machines DesignPanel Editor`. Expected: FAIL (the zoom/pan test may already pass; if so, keep it as a guard).
- [ ] **Step 3: Implement.** Log in `docs/ui-changes-from-legacy.md`: the custom size entry for Other / not sure (new, spec §6.7). In `docs/parity-checklist.md` tick "Hoop change resetting zoom/pan" with "matches L3228, guarded in Editor.test".
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): a custom hoop size for "Other / not sure"`.

### Task 3: The tuning store and the settings code

**Files:**
- Create: `apps/web/src/state/tuning.ts`, `apps/web/src/tune/words.ts`
- Modify: `apps/web/src/strings.ts` (`tune` group: `words`, `value`, `result`, `why` and code sentences)
- Test: `apps/web/test/state/tuning.test.ts`, `apps/web/test/tune/words.test.ts`

**Interfaces:**
- Consumes: engine `applyTuningChanges`, `normalizeTuning`, `tunedFabric`, `TUNE_LIMITS`, `FABRICS`, `FABRIC_IDS`, `TuningSet`, `FabricTuning`, `TuningChange`, `FabricId`.
- Produces:
  - `tune/words.ts`: `tuneLine(c: TuningChange): string` = `` `${strings.tune.words[c.key]}: ${strings.tune.value[c.key](c.from)} → ${strings.tune.value[c.key](c.to)}` ``. Labels and formats are legacy `TUNE_WORDS` (L4766–4774): `pull` "Edge overlap", `v.toFixed(2) + ' mm'`; `dens` "Stitch coverage", `Math.round(100 / v) + '%'`; `ul` "Support stitches under fills" and `satUl` "Support stitches under satin", `` `rows ${(v / 10).toFixed(1)} mm apart` ``; `satMax` "Widest satin", `v.toFixed(1) + ' mm'`; `minLetter` "Smallest letters", `` v.toFixed(1) + ' mm (' + (v / 25.4).toFixed(2).replace(/^0/, '') + ' in)' ``; `edgeRun` "Holding line around shapes", `on`/`off`. `fabricWord(id: FabricId): string` = `strings.fabrics[id].split(':')[0]` (legacy's `label.split(':')[0]`); `fabricLabel(id, tuning: TuningSet): string` = `strings.fabrics[id]` plus `strings.tune.tunedMark` ("  ✓ tuned") when `tuning[id]` has a key.
  - `state/tuning.ts`: `TUNING_KEY = 'embroideryMaker.tuning'`; `interface TuneLogEntry { d: string; what: string }`; `useTuning` (Zustand) `{ tuning: TuningSet; log: Partial<Record<FabricId, TuneLogEntry[]>>; canUndo: boolean }`, read once from storage through `normalizeTuning` (a broken value reads as empty); `tuneSet(fab: FabricId, changes: FabricTuning, why: string): string[]` (legacy `tuneSet`, L4776–4792: applies through `applyTuningChanges`, returns `tuneLine` of each change; with changes, pushes an undo entry, appends `{ d: localStamp(), what: why + ': ' + lines.join('; ') }`, keeps the last 40 entries, saves; a fabric with no values and no log is dropped); `tuneUndo(): boolean`; `tuneReset(fab): string[]` (legacy L4802: undoable, returns `[strings.tune.result.reset(fabricWord(fab))]`, "Woven is back to the normal settings."; nothing when the fabric isn't stored); `tuneCode(): string` (R5); `tunePaste(text: string): string[]` (legacy L4941–4957: finds `/EMT2:([A-Za-z0-9+/=]+)/` anywhere in the text; cleans each fabric with `normalizeTuning`, unknown fabrics dropped, each log cut to its last 40 entries with `d` to 20 and `what` to 400 characters, plus `strings.tune.why.pasted` "Settings pasted from a code"; replaces everything as one undo step; returns `[strings.tune.result.loaded(words)]` "Settings loaded: Woven, T-shirt or stretchy knit." or `…all normal.`; an `EMT1:` code returns `[strings.tune.result.oldCode]` ("That code is from the old Embroidery Maker. Its settings were made for the old stitches, so they can't be used here."); anything else returns `[strings.tune.result.badCode]` ("That code didn't work. Copy the whole thing, starting with EMT2:")); `isTuned(fab): boolean`; `localStamp(date = new Date()): string` (`YYYY-MM-DD HH:MM`, local).
- [ ] **Step 1: Write the failing tests:** `tuneLine({ key: 'pull', from: 0.25, to: 0.35 })` is `Edge overlap: 0.25 mm → 0.35 mm`; `dens` 1 → 1.3 reads `Stitch coverage: 100% → 77%`; `minLetter` 5 → 14 reads `Smallest letters: 5.0 mm (.20 in) → 14.0 mm (.55 in)`; `ul` 20 → 22 reads `Support stitches under fills: rows 2.0 mm apart → rows 2.2 mm apart`; `fabricLabel('woven', { woven: { pull: 0.35 } })` ends with `✓ tuned` and `fabricLabel('knit', {})` doesn't; `tuneSet('woven', { pull: 0.35 }, 'Fabric shows')` returns one line, stores `{ woven: { v: { pull: 0.35 }, log: [one entry] } }` under `TUNING_KEY`, and the entry's `d` matches `/^\d{4}-\d\d-\d\d \d\d:\d\d$/`; `tuneSet('woven', { pull: 0.25 }, …)` on an untuned woven returns `[]` and stores nothing; `tuneSet('woven', { pull: 5 }, …)` stores 0.8; 41 calls keep 40 log entries; `tuneUndo()` after a set restores the previous fabric state and `canUndo` goes false when the stack is empty; `tuneReset('woven')` clears woven only and Undo brings it back; `tunePaste(tuneCode())` round-trips the values and adds one log line per fabric; a code built with `pull: 5` on woven and a `silk` entry loads woven at 0.8 and drops silk; a code inside "Here you go: EMT2:… thanks" loads; `EMT1:abc` gives `strings.tune.result.oldCode`; `EMT2:%%%` and a cut-off code give `strings.tune.result.badCode` and change nothing; after a paste, `tuneUndo()` restores every fabric; the store never reads `embroideryMaker.tune` (set it to a valid legacy value; `useTuning` starts empty); with `localStorage.setItem` throwing, `tuneSet` still updates the store.
- [ ] **Step 2: Run** `npm test -w @em/web -- tuning words`. Expected: FAIL.
- [ ] **Step 3: Implement.** Base64 of UTF-8 with `TextEncoder`/`TextDecoder` and `btoa`/`atob` over the bytes (no `escape`/`unescape`).
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): per-fabric tuning with a change log, undo, reset and a settings code`.

### Task 4: Tuning reaches the planner

**Files:**
- Modify: `apps/web/src/plan/key.ts`, `apps/web/src/plan/client.ts`, `apps/web/src/plan/store.ts`, `apps/web/src/export/ExportModal.tsx` (key with tuning; `#xFabric` labels with `fabricLabel`), `apps/web/src/panels/DesignPanel.tsx` (`#dFabric` labels with `fabricLabel`), `apps/web/src/panels/TextPanel.tsx` (the small-letter warning reads `tunedFabric(fabric, tuning).minLetter` instead of its `MIN_LETTER` table), `apps/web/test/plan/fixtures.ts` (fake planner takes `tuning`)
- Test: additions to `test/plan/key.test.ts`, `test/plan/client.test.ts`, `test/plan/store.test.ts`, `test/export/ExportModal.test.tsx`, `test/panels/TextPanel.test.tsx`, `test/panels/DesignPanel.test.tsx`

**Interfaces:**
- Consumes: Task 3 `useTuning`, `tuneSet`, `fabricLabel`; engine `normalizeTuning`, `tunedFabric`; 8a protocol (`PlanRequest` already has `tuning?`), host (already keys its kept plan by tuning).
- Produces:
  - `planKey(doc: LocalDesignDoc, tuning: TuningSet = {}): string`: hashes `[objects without _ keys, hoop, fabric, normalizeTuning(tuning)[doc.fabric] ?? null]` (R6).
  - `Planner.plan(doc, key, tuning?: TuningSet)` and `Planner.svg(doc, key, tuning?: TuningSet)`: the request message carries `tuning`.
  - The plan store reads `useTuning.getState().tuning` wherever it computes a key or starts a request (`runNow`, `onDoc`, `ensurePlan`, `retryPlan`, `inkstitchSvg`), and `startPlanning` also subscribes to `useTuning`: a tuning change runs the same path as a doc change (new key: `working` at once, plan after `delayMs`).
- [ ] **Step 1: Write the failing tests:** `planKey(doc, { woven: { pull: 0.35 } })` differs from `planKey(doc)` for a woven doc and equals it for a knit doc; `planKey(doc, { woven: { pull: 0.25 } })` (the preset value) equals `planKey(doc)`; the client posts `tuning` in `plan` and `svg` messages; with the fake planner, a `tuneSet('woven', { pull: 0.35 })` on a woven design with a ready plan sets the store to `working` with a new key and the fake planner then receives `tuning.woven.pull === 0.35`; `tuneSet('knit', …)` on that design leaves the store `ready` and plans nothing; the export screen, open with a ready plan, shows the busy state and disables `#saveExp` right after a `tuneSet` on its fabric, then shows the new plan's stats when it lands (R3 of 8a: never a stale plan); `#dFabric` and `#xFabric` read `fabricLabel` (a tuned fabric ends in `✓ tuned`); a size-10 text on woven (letters 7 mm by the panel's `size × 0.7`) shows no small-letter warning at the preset (5 mm) and shows it after `tuneSet('woven', { minLetter: 9 })`; the `MIN_LETTER` table is deleted.
- [ ] **Step 2: Run** `npm test -w @em/web -- key client store ExportModal TextPanel DesignPanel`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): the plan key and every plan request carry the fabric's tuning`.

### Task 5: Dial-in advice (test questions, problems and tips)

**Files:**
- Create: `apps/web/src/tune/advice.ts`
- Modify: `apps/web/src/strings.ts` (`tune.tips`, `tune.questions`, `tune.problems`)
- Test: `apps/web/test/tune/advice.test.ts`

**Interfaces:**
- Consumes: 8b `TESTERS`, `TesterSpec`, `INCH` (`templates/testers.ts`); engine `FabricPreset`, `FabricTuning`, `FabricId`.
- Produces (ported from L4809–4882; question and problem wording, tips and answers copied verbatim into strings, with legacy's `<b>` as `**`):
  - `type TipId = 'nest' | 'topTight' | 'topLoose' | 'pucker' | 'thinLine' | 'stretch'`; words in `strings.tune.tips`.
  - `interface TuneQuestion { k: string; q: string; opts?: readonly (readonly [string, string])[]; nums?: readonly (readonly [string, string])[] }`; `testQuestions(fab: FabricId): { spec: TesterSpec; qs: TuneQuestion[] }`: the tester whose `fabric` is `fab` (else `TESTERS[0]`), questions `bars`, `gap`, `pucker`, `circle` (only with `spec.circle`), `rings` (only with `spec.rings`), `dens`, `letters`, `back`, `nest`, in that order, options built from the spec as L4813–4832.
  - `testChanges(fab: FabricId, f: FabricPreset, a: Record<string, string | undefined>): { changes: FabricTuning; tips: TipId[] }`: legacy `applyTestAnswers` (L4839–4855) without applying, `f` being the fabric's tuned preset.
  - `interface Problem { k: string; label: string; fix: ((f: FabricPreset) => FabricTuning) | null; tip?: TipId }`; `PROBLEMS: readonly Problem[]`, the twelve of L4861–4874 in order.
- [ ] **Step 1: Write the failing tests:** `testQuestions('fleece').qs.map(q => q.k)` is `['bars','gap','pucker','rings','dens','letters','back','nest']` and `testQuestions('knit')` has `circle` (with `nums` `cw`, `ch`) and no `rings`; woven's `bars` options are `1.5 mm` … `8 mm` then `All look good`; `testChanges('woven', FABRICS.woven, { bars: '4', gap: 'gap' })` is `{ changes: { satMax: 4.5, pull: 0.35 }, tips: [] }` (keys in that order); `{ bars: 'all' }` gives `satMax: 9`; `{ pucker: 'lots' }` gives `ul: 16`, `dens: 1.07` and tip `pucker`; `{ pucker: 'some', dens: 'dense' }` gives `ul: 18` and `dens: 0.8` (no +0.03, L4844); knit with `{ cw: '24', ch: '26' }` gives `pull: 0.5` and tip `stretch`, with `{ cw: '24', ch: '25.5' }` `pull: 0.5` and no tip; fleece `{ rings: 'neither' }` gives `edgeRun: true`, `satUl: 10` and tip `thinLine`; woven `{ letters: 'none' }` gives `minLetter` = `INCH[spec.letters[0]] × 1.15` (unclamped; the store clamps to 14) and `{ letters: <the second size> }` gives that size's `INCH` value; `{ back: 'front', nest: 'yes' }` gives tips `['topTight', 'nest']` and no changes; `PROBLEMS.map(p => p.k)` is `gap, fat, thin, stiff, pucker, loopy, blocky, sink, letters, nest, front, back`; `stiff`'s fix on woven is `{ dens: 1.06, ul: 22 }`; `nest`, `front` and `back` have `fix: null` and tips `nest`, `topTight`, `topLoose`; no question, problem or tip string contains `<`.
- [ ] **Step 2: Run** `npm test -w @em/web -- advice`. Expected: FAIL.
- [ ] **Step 3: Implement.** Floating results go through the store's clamping (`clampTune` rounds to 0.01), so `testChanges` returns raw sums (`0.25 + 0.1`); compare with `toBeCloseTo` in tests.
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): dial-in test questions, problems and tips`.

### Task 6: The "Dial in how it sews" screen

**Files:**
- Create: `apps/web/src/components/TuneDialog.tsx`
- Modify: `apps/web/src/state/store.ts` (`ModalId` adds `'tune'`), `apps/web/src/state/tuning.ts` (`useTuneUI`, `openTune`, `closeTune`), `apps/web/src/App.tsx`, `apps/web/src/panels/DesignPanel.tsx` (enable the tune button: `button.bigbtn#tuneBtn` → `openTune('fix', fabric)`), `apps/web/src/export/ExportModal.tsx` (`button.btn.plain#xTune`, `strings.exp.tune` "Didn't like how it sewed? Dial it in…", under `#xFabric` → `openTune('fix', doc.fabric, 'export')`), `apps/web/src/panels/TemplatesPanel.tsx` (for a `test` template, `button.bigbtn[data-act="tunetest"]` `strings.tpl.tuneTest` "I sewed it: enter my results" after Add → `openTune('test', T.fabric)`), `apps/web/src/styles/app.css` (R16: `.tq`, `.chips`, `.tnum`, `.tprob`, `.tresult`, `.ttip`, `.tslider`, `.trow`, `.tback`, `.tfoot`, `.dim` with L4970–4980's values), `apps/web/src/strings.ts` (`tune` screen strings), `docs/ui-changes-from-legacy.md`, `docs/parity-checklist.md` (tick `#xTune`, `#tPaste`, `#tFabric`, `#tBody`; the tune half of the "Clear-under and … tune button" line)
- Test: `apps/web/test/components/TuneDialog.test.tsx`, additions to `test/panels/DesignPanel.test.tsx`, `test/export/ExportModal.test.tsx`, `test/panels/TemplatesPanel.test.tsx`

**Interfaces:**
- Consumes: Tasks 3–5 (`useTuning`, `tuneSet`, `tuneUndo`, `tuneReset`, `tuneCode`, `tunePaste`, `isTuned`, `fabricLabel`, `fabricWord`, `testQuestions`, `testChanges`, `PROBLEMS`); engine `tunedFabric`, `FABRICS`, `TUNE_LIMITS`.
- Produces:
  - `type TuneTab = 'test' | 'fix' | 'hand'`; `useTuneUI` (Zustand) `{ tab: TuneTab; fabric: FabricId; back: ModalId | null }`; `openTune(tab: TuneTab, fabric: FabricId, back?: ModalId): void` (sets it and `openModal('tune')`); `closeTune(): void` (`closeModal()`, then `openModal(back)` when set, R7). `NOTE_SEEN_KEY = 'embroideryMaker.tuneNoteSeen'`.
  - `<TuneDialog />` (when `modal === 'tune'`), ported from `renderTune` and `setupTune` (L4884–5012): `.modal#tune > .mcard` (width `min(820px, 100%)`), `.mhead` `h2` `strings.tune.title` "Dial in how it sews" with ✕ (`data-tclose`); on the first open ever, `p.warn#tuneOldNote` `strings.tune.oldNote` ("Settings from the old Embroidery Maker don't carry over: they were made for its old stitches, so every fabric starts from the normal settings.") and `NOTE_SEEN_KEY` is written; `.control` with `select#tFabric` (options `fabricLabel`); `.seg` of `button.opt[data-ttab]` ("I sewed a test", "Fix a problem", "Fine-tune"); `#tBody` with, when there is a last result, `.tresult` (`b` `strings.tune.changedFor(fabricWord(fab).toLowerCase())` when the first line has `→`, the lines as `li`, tips as `p.ttip` "💡 …", `button[data-tact="undo"]` "↶ Undo that" while `canUndo`, the "New files you make for this fabric use these settings. Sew the test again to check." tip); then the tab body: **test**: the lead (`strings.tune.testLead(testerName)`), one `.tq` per question with `button.opt[data-tq][data-tv]` chips (tap again to clear) or `label.tnum` number inputs (`data-tnum`, min 10, max 40, step 0.5), and `button.btn.primary.huge[data-tact="apply"]` "Update my settings", which runs `tuneSet(fab, testChanges(...).changes, strings.tune.why.test)` and shows the lines, or `strings.tune.result.noChange` when there are none, with the tips; **fix**: the lead and `.tprob` of `button.opt[data-tprob]`, each tap one `tuneSet(fab, P.fix(tuned), P.label)`, with `strings.tune.result.atLimit` when a fix changes nothing and `strings.tune.result.machine` for a `fix: null` problem, plus its tip; **hand**: the lead and six `.tslider`s (`input[type=range][data-tsl]`: `dens` reversed 0.65–1.45 step 0.05, `pull` 0–0.8 step 0.05, `ul` reversed 8–32 step 1 (also sets `satUl = round(v × 0.75)`), `satUl` reversed 6–26 step 1, `satMax` 3–9 step 0.5, `minLetter` 3–14 step 0.5), each showing its value and either a `button.tback[data-tdef]` "normal: …" or `(normal)`, plus `input[type=checkbox][data-tedge]` for the holding line; then `.tfoot`: "Put woven back to normal" (`data-tact="reset"`, only when tuned, else "This fabric uses the normal settings."), "Copy my settings to send for help" (`data-tact="share"`: clipboard, toast `strings.tune.copied`; without a clipboard, the result shows "Copy this code:" and the code), "Paste settings I was sent" (`data-tact="paste"` toggles `textarea#tPaste` and `button[data-tact="pasteok"]` "Use these settings"), and `details` "What has changed (n)" listing the log newest first. `.nav` has Done (`data-tclose`). Escape closes.
- [ ] **Step 1: Write the failing tests:** the Design panel's `#tuneBtn` is enabled and opens `#tune` on the Fix tab for the design's fabric; the first open shows `#tuneOldNote` and a second open (after closing) doesn't; tapping `[data-tprob="gap"]` on woven shows a `.tresult` whose `li` is `Edge overlap: 0.25 mm → 0.35 mm`, and `#tFabric`'s woven option ends in `✓ tuned`; "↶ Undo that" removes the mark; tapping `loopy` six times ends with `strings.tune.result.atLimit`; `nest` shows `strings.tune.result.machine` and the nest tip; on the test tab for knit, choosing `bars` 4 mm, typing `cw` 24 and `ch` 26 and pressing apply shows `Widest satin: 6.0 mm → 4.5 mm`, `Edge overlap: 0.40 mm → 0.50 mm` and the stretch tip, and clears the answers; apply with no answers shows `strings.tune.result.noChange`; on Fine-tune, setting `ul` to 16 also sets `satUl` to 12 (woven) in one log entry, and `[data-tdef="ul"]` puts only `ul` back to 20 (legacy's reset button sets one setting); reset empties woven; share with a stubbed `navigator.clipboard.writeText` writes a string starting `EMT2:` and toasts; paste of that string in `#tPaste` shows `Settings loaded: …`; the log lists entries newest first; opening from the export screen's `#xTune` and pressing Done reopens `#exp`; the tester panel's `[data-act="tunetest"]` opens the test tab for the tester's fabric even when the design is on another fabric; changing `#tFabric` clears the result and answers; at 375 px the dialog has no element wider than its card (no `min-width` over 375 px in the new CSS).
- [ ] **Step 2: Run** `npm test -w @em/web -- TuneDialog DesignPanel ExportModal TemplatesPanel`. Expected: FAIL.
- [ ] **Step 3: Implement.** Log in `docs/ui-changes-from-legacy.md`: the once-only note about old settings (spec §7), the `EMT2:` code and the old-code sentence (R5), and local times in the change log (R4). Update the "Test sew-out note and buttons" row: the results button is back.
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): the Dial in how it sews screen, from the design panel, export screen and test sew-outs`.

### Task 7: Save as a picture and the actual-size template

**Files:**
- Create: `apps/web/src/export/print.ts`, `apps/web/src/export/pictures.ts`
- Modify: `apps/web/src/export/ExportModal.tsx` (the `.nav` left group: `button.btn.plain#printTemplate`, `#printThreads` (wired in Task 8), `#savePng`), `apps/web/src/strings.ts` (`print` group), `docs/parity-checklist.md` (tick `#printTemplate`, `#savePng`)
- Test: `apps/web/test/export/print.test.ts`, `apps/web/test/export/pictures.test.ts`, additions to `test/export/ExportModal.test.tsx`

**Interfaces:**
- Consumes: `drawObject`, `DrawDeps` (`canvas/draw.ts`), `canvasMeasurer`, `browserPath`, `ensureFonts`, `hoopById`, `download`, `safeName`; Task 9's stitch drawing arrives later through `drawObject` with no change here.
- Produces:
  - `print.ts`: `esc(s: string): string` (`& < > " '`); `richHtml(s: string): string` (escape, then `**x**` → `<b>x</b>`); `printWindow(title: string, bodyHtml: string): boolean` (legacy L4680–4686: `window.open('', '_blank')`; `null` toasts `strings.print.popupBlocked` "Please allow pop-ups to print." and returns false; writes `<!DOCTYPE html><title>…</title><body style="font:18px sans-serif;margin:24px">…` plus `<script>onload=()=>{print()}</script>` unless `__E2E__` (R8)).
  - `pictures.ts`: `MAX_PICTURE_PX = 16_000_000`; `pictureScale(hoop: Hoop, pxPerMM: number): number` = `min(pxPerMM, floor(sqrt(MAX_PICTURE_PX / (w × h)) × 100) / 100)`; `renderDesign(c: CanvasRenderingContext2D, doc: LocalDesignDoc, R: number, deps: DrawDeps, alpha = 1): void` (white fill, then every visible object with `drawObject` under `setTransform(R, 0, 0, R, cw / 2, ch / 2)`); `savePicture(doc): Promise<void>` (legacy `savePng`, L4719–4727: `R = pictureScale(hoop, 8)`, fonts ensured first, `toBlob` → `download(blob, safeName(doc.name) + '.png')`, toast `strings.print.pictureSaved` "Picture saved to Downloads"); `placementTemplate(doc): Promise<boolean>` (legacy `printTemplate`, L4687–4704: `R = pictureScale(hoop, 10)`, objects at alpha 0.85, the 2-px centre crosshair, 1 cm ticks 8 px each side, the dashed `[12, 10]` hoop edge inset 2 px; then `printWindow(strings.print.templateTitle, …)` with `strings.print.templateHelp` as `richHtml`, the image at `${w}mm × ${h}mm`, and the 50.8 mm "2 inches" bar).
- [ ] **Step 1: Write the failing tests:** `esc('<a&"b">')` is `&lt;a&amp;&quot;b&quot;&gt;`; `richHtml('Print at **100%** <now>')` is `Print at <b>100%</b> &lt;now&gt;`; `printWindow` with `window.open` returning `null` returns false and toasts `strings.print.popupBlocked`; with a stub window it writes HTML containing the escaped title and, under `__E2E__ === false`, `print()`; `pictureScale(hoopById('medium'), 10)` is 10, `pictureScale(hoopById('jumbo'), 10)` is 10 (2600 × 4000 = 10.4 M), and for `'500x500'` it is 8 (5000 × 5000 would be 25 M); `renderDesign` on a recording context draws a hidden object never and a visible square once, after one white `fillRect` covering the canvas; `placementTemplate` on a stubbed canvas and window writes an `<img` with `width:100mm;height:130mm` for Medium, the 2-inch bar at `50.8mm` and `strings.print.templateHelp`'s bold part in `<b>`; Save as a picture downloads `My-design.png` (the default name through `safeName`) and toasts; the three buttons are in the export screen's `.nav`, `#savePng` and `#printTemplate` enabled even while planning (they draw the design, not the plan).
- [ ] **Step 2: Run** `npm test -w @em/web -- print pictures ExportModal`. Expected: FAIL.
- [ ] **Step 3: Implement.** Canvas work goes through `document.createElement('canvas')`; tests mock `getContext` and `toBlob`/`toDataURL` as `SewView.test.tsx` does.
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): save the design as a picture and print an actual-size template`.

### Task 8: The printed thread list and the test setup sheet

**Files:**
- Create: `apps/web/src/export/sheets.ts`
- Modify: `apps/web/src/export/ExportModal.tsx` (wire `#printThreads`, enabled when `canSave`), `apps/web/src/panels/TemplatesPanel.tsx` (for a `test` template, `button.bigbtn[data-act="checklist"]` `strings.tpl.checklist` "Print the setup sheet & checklist" before the Task 6 button), `apps/web/src/templates/testers.ts` (note restores the setup-sheet sentence; `what` in bold), `apps/web/src/strings.ts` (`print.threads*`, `sheet` group with `TEST_SETUP` (L3893–3898) per fabric, the rows, checklist items and closing paragraph of L3871–3905; `tpl.testNote` adds "Print the setup sheet first: it lists the needle, stabilizer and machine settings to use, plus the checklist to fill in."), `docs/ui-changes-from-legacy.md` (R9; the "Test sew-out note and buttons" row now only records what still differs), `docs/parity-checklist.md` (tick `#printThreads` and the tester buttons)
- Test: `apps/web/test/export/sheets.test.ts`, additions to `test/export/ExportModal.test.tsx`, `test/panels/TemplatesPanel.test.tsx`, `test/templates/testers.test.ts`

**Interfaces:**
- Consumes: Task 7 `printWindow`, `esc`, `richHtml`; 8a `threadRows`, `ThreadRow`, `SewPlayer`; 8b `TESTERS`, `TesterSpec`; `strings.fabrics`, `strings.stabilizer`.
- Produces:
  - `planPicture(plan: StitchPlan, hoop: Hoop, fabricCSS: string, size = 760): string`: a data URL of the whole plan drawn by `SewPlayer` (`reset`, then `drawTo(plan.records.length, true)`) on an offscreen canvas (legacy prints `#stitchView`, L4706).
  - `threadListHtml(name: string, rows: ThreadRow[], pictureUrl: string): string`: legacy L4705–4708, `h2` `strings.print.threadsTitle(name)` ("…: thread colors in order"), a table with each row's number, a 26-px colour dot, its name and `strings.print.threadStitches(n)` ("1,234 stitches"), each appliqué step as a row under its colour, then the picture 340 px wide; every text escaped.
  - `testSheetHtml(spec: TesterSpec, name: string): string`: legacy `TEST_SHEET` (L3864–3890) for `spec.fabric`, in second person (R9).
- [ ] **Step 1: Write the failing tests:** `threadListHtml('Emma <3', rows, 'data:x')` contains `Emma &lt;3`, one `<tr>` per colour plus one per step, `1,234 stitches` for a 1,234-stitch row, and `width:340px`; `testSheetHtml` for `sampler` has the bars `1.5, 2.5, 4, 6, 8 mm`, no `rings` item, the outline-circle item, the woven needle line and `strings.stabilizer.woven`, and for `test-knit` the gold circle item with `26 mm`; no sheet string contains "her" or "she" as a word; the export screen's `#printThreads` writes the thread list into the stubbed pop-up and is disabled while planning; the tester panel shows `[data-act="checklist"]` and `[data-act="tunetest"]` for `test-towel` and neither for `mono-classic`, and the checklist button writes the towel sheet; the tester note is the legacy note with the setup-sheet sentence and its `what` in `**…**`.
- [ ] **Step 2: Run** `npm test -w @em/web -- sheets ExportModal TemplatesPanel testers`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): print the thread list and a test sew-out's setup sheet`.

### Task 9: Stitch files on the board and their panel

**Files:**
- Create: `apps/web/src/canvas/stitches.ts`, `apps/web/src/panels/StitchesPanel.tsx`
- Modify: `apps/web/src/doc/model.ts` (re-export the engine's `StitchesObject`; `DesignObject` adds it; `isStitches`), `apps/web/src/canvas/draw.ts` (`drawObject` draws stitches), `apps/web/src/canvas/geometry.ts` (`hit` accepts stitches), `apps/web/src/state/store.ts` (`addObject` and `addObjects` accept `Omit<StitchesObject, 'id'>`), `apps/web/src/panels/RightPanel.tsx` (a selected stitches object shows `StitchesPanel`), `apps/web/src/panels/LayersPanel.tsx` (swatches: the first four of `colors`, L3081), `apps/web/src/strings.ts` (`stitchFile` group), `docs/parity-checklist.md` (tick `#pScaleWarn`, the `${esc(o.name)}` heading and the stitch half of the two "Opaque / picture or stitch-file" gap lines; reword them to "pictures — Stage 9")
- Test: `apps/web/test/canvas/stitches.test.ts`, `apps/web/test/panels/StitchesPanel.test.tsx`, additions to `test/canvas/draw.test.ts`, `test/canvas/geometry.test.ts`, `test/panels/MultiLayersRight.test.tsx`

**Interfaces:**
- Consumes: engine `StitchesObject`, `STITCH_CODES`; `PathFactory`, `DrawDeps`; `Slider`, `Palette`, `RotSlider`, `Acts` (`components/controls.tsx`); `editObject`, `colorName`.
- Produces:
  - `stitchPathData(o: StitchesObject): string[]`: legacy `stitchPaths` (L2365–2377) as SVG path data, one string per colour block in mm (`data / 10`), a jump or the first stitch after a trim is `M`, a stitch after a stitch `L`; a colour code starts the next string.
  - `drawStitches(c, o, deps)`: legacy `drawStitchObj` (L2378–2383): `scale(o.scale, o.scale)`, `lineWidth = 0.45 / o.scale`, round caps and joins, block `i` stroked in `o.colors[i] ?? [0, 0, 0]`; the `Path2D`s are cached per `data` array (a `WeakMap` keyed by `o.data` and the path factory), so a redraw doesn't rebuild them.
  - `hit` and `topHit` find a stitches object by its box (`objBox`, which already measures it).
  - `<StitchesPanel id />`, legacy L3153–3162: `h3` the object's `name` (else `strings.layers.stitches`), `p.tip.small` `strings.stitchFile.info(stitches, colors)` ("An embroidery file · 1,234 stitches · 2 colors"; stitches = codes 0 in `data`), `h4` `strings.stitchFile.colors` "Its thread colors", one `button.chip[data-chip]` per colour (`title` = `colorName`), then either `strings.stitchFile.pickTip` with a `Palette` that recolours that chip (one undo step; the chip stays picked) or `strings.stitchFile.chipTip`; `Slider` `#pScale` "Size" 50–200 %, step 1 (one undo step per drag, as other sliders); `p.warnline#pScaleWarn` `strings.stitchFile.scaleWarn` shown when `|pct − 100| > 20`; `RotSlider`; `Acts`.
- [ ] **Step 1: Write the failing tests:** `stitchPathData` of `data = [0,0,1, 10,0,0, 20,0,0, 0,0,2, 30,10,0, 40,10,0, 0,0,3, 0,0,1, 0,20,0]` is `['M0 0L1 0L2 0M3 1L4 1', 'M0 0L0 2']` (assert by parsing numbers, not by exact spacing); drawing that object on a recording context strokes twice, in `rgb(…)` of `colors[0]` and `colors[1]`, with line width `0.45 / scale`; a third block with no colour strokes black; drawing it twice calls the path factory only for the first draw; `hit` is true at the object's centre and false 1 mm outside its scaled box, and true for a rotated object at a point inside its turned box; selecting it shows `StitchesPanel` with its name and `strings.stitchFile.info(5, 2)`; clicking chip 1 then a palette colour recolours `colors[1]` only, in one undo step; the size slider at 150 shows `#pScaleWarn` and at 110 hides it; the layers row shows its first colours.
- [ ] **Step 2: Run** `npm test -w @em/web -- stitches StitchesPanel draw geometry MultiLayersRight`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): draw, select and recolour stitch-file objects`.

### Task 10: Opening embroidery files

**Files:**
- Create: `apps/web/src/doc/stitchFile.ts`
- Modify: `apps/web/src/components/TopBar.tsx` (`accept` adds `.exp,.dst,.pes,.jef,.vp3,.xxx`; a file with one of those extensions goes to `openStitchFile`; clear a pending import-notes timer before starting another, #70's first bullet), `apps/web/src/strings.ts` (`stitchFile.added(name)` "Added rose. You can move, turn and recolor it.", `.tooBig(name)` "rose is bigger than this hoop. Pick a bigger hoop or make it smaller.", `.openError` "Sorry, that embroidery file couldn't be opened."), `docs/ui-changes-from-legacy.md` (R11), `docs/parity-checklist.md` (tick "Open accepts `.json` only")
- Test: `apps/web/test/doc/stitchFile.test.ts`, additions to `test/components/TopBar.test.tsx`

**Interfaces:**
- Consumes: engine `readEmbroidery`, `FORMATS`, `UnsupportedFormatError`, `CorruptFileError`, `STITCH_CODES`, `StitchPlan`; Task 9 `addObject` with stitches; `hoopById`.
- Produces:
  - `DEFAULT_THREADS: readonly RGB[]` (legacy L1516, twelve colours).
  - `stitchesFromPlan(plan: StitchPlan, name: string, storesColors: boolean): Omit<StitchesObject, 'id'> | null` (R10): `null` when the plan has no `stitch` record; `x: 0, y: 0, rot: 0, flip: false`, `scale: 1`, `baseW`/`baseH` = stitch bounds / 10 (at least 1), `colors` = the plan's thread colours when `storesColors`, else `DEFAULT_THREADS` in turn, one per block.
  - `openStitchFile(fileName: string, bytes: Uint8Array): { object: Omit<StitchesObject, 'id'>; tooBig: boolean } | null` given the current hoop through `useEditor` (`tooBig` when `baseW > hoop.w` or `baseH > hoop.h`), `null` for anything `readEmbroidery` throws or `stitchesFromPlan` refuses. The name is the file name without its extension.
- [ ] **Step 1: Write the failing tests:** a plan written by the engine's `writePES` from a two-colour, 300-stitch square (made in the test), read back with `readEmbroidery('rose.pes', bytes)` and passed to `stitchesFromPlan`, gives `data.length % 3 === 0`, 300 stitch codes within the writer's split tolerance (assert ≥ 300), centred bounds (the min and max x sum to 0 ± 1), two `colors` equal to the thread colours, and no trailing code 3; the same design through `writeDST` and `writeEXP` gives `DEFAULT_THREADS[0]` and `[1]`; a plan with a `stop` between blocks gives a code 3 there and an `end` record adds nothing; `openStitchFile('x.dst', new Uint8Array())`, a JPEG's first bytes named `x.pes`, `x.art` and `x` all return `null`; a 300 × 300 mm design on Medium returns `tooBig: true`; in the TopBar, choosing `rose.pes` adds one stitches object named `rose`, selects it, toasts `strings.stitchFile.added('rose')` and Undo removes it; a bad file toasts `strings.stitchFile.openError` and adds nothing; `#openFile`'s `accept` lists all six extensions; a `.json` file still opens as a design; two Opens 1 s apart show only the second file's notes.
- [ ] **Step 2: Run** `npm test -w @em/web -- stitchFile TopBar`. Expected: FAIL.
- [ ] **Step 3: Implement.** Read the file with `arrayBuffer()`.
- [ ] **Step 4: Run** the gates, then `npm run build && REQUIRE_GEOS=1 npm run check:bundle` (the readers join the main chunk with the writers). Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): open .exp, .dst, .pes, .jef, .vp3 and .xxx files as stitch-file objects`.

### Task 11: Template frames scale with clamped letters (#73)

**Files:**
- Modify: `apps/web/src/templates/helpers.ts` (`DraftText` gains `_asked?: number`; `clampToFont` sets it when it shrinks a size), `apps/web/src/templates/build.ts` (`buildTemplate` rebuild, R12), `docs/ui-changes-from-legacy.md` (one row: frames on big hoops), `docs/parity-checklist.md` (tick the template-sizing gap's "frame scaling" follow-up; keep the "below the smallest good size" half as a note)
- Test: additions to `apps/web/test/templates/helpers.test.ts`, `apps/web/test/templates/monograms.test.ts`, `apps/web/test/templates/names.test.ts`

**Interfaces:**
- Consumes: 8b `clampToFont`, `fontForSize`, `buildTemplate`, `checkExtremes` (`test/templates/extremes.ts`), fonts from disk (`test/templates/fontsFromDisk.ts`).
- Produces: `clampToFont(o)` sets `o._asked = <size before clamping>` only when it lowers `o.size`; `buildTemplate(T, vals, hoop, main, meas)`: when `!T.fixed` and some text has `_asked`, take the text with the largest `_asked`, `k = size / _asked`, and when `k < 0.98` build once more with `m × k`; then the existing fit-to-hoop scaling; no returned object has a key starting `_`.
- [ ] **Step 1: Write the failing tests:** `clampToFont` of a `roman_ags` text at size 80 sets `_asked: 80` and the font's max size, and of one at size 10 leaves no `_asked`; `mono-circle` with `ajb` on `oval`: the tallest letter is still within 2% of `roman_ags`'s max size, the union box is narrower than without frame scaling (build `T.build` directly at the full `m` for the comparison), and the frame's width divided by the middle letter's height is within 15% of the same ratio on `small` (where nothing is clamped); `name-frame` with "Emma" on `jumbo` likewise; no object from any template on `jumbo` has an `_asked` key; every `sampler` object is unchanged (fixed); the existing extremes matrix and the 8b monogram tests still pass unchanged.
- [ ] **Step 2: Run** `npm test -w @em/web -- templates`. Expected: FAIL.
- [ ] **Step 3: Implement.** Render `mono-circle`, `mono-heart`, `mono-scallop`, `mono-est` and `name-frame` on Large oval and Jumbo (dev server or a throwaway script) and look; note in the ui-changes row which templates now sit smaller in the hoop.
- [ ] **Step 4: Run** the gates. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): template frames shrink with letters held at their font's largest size`.

### Task 12: Visual diffs, the exit flow, parity and docs

**Files:**
- Create: `apps/web/e2e/fixtures.ts`, `apps/web/e2e/dialin.spec.ts`
- Modify: `apps/web/e2e/visual.spec.ts` (screens `tune` and `stitchfile`), `apps/web/playwright.config.ts` (the `mobile` project also matches `dialin.spec.ts`), `docs/parity-checklist.md`, `docs/ui-changes-from-legacy.md`, `AGENTS.md`
- Test: the specs themselves (CI)

**Interfaces:**
- Consumes: everything above; `writePES`, `writeDST`, `readEmbroidery` from `packages/engine/src/formats/index`; `strings` from `src/strings`; `presetMachine`.
- Produces: `fixtureBytes(fmt: 'pes' | 'dst'): Uint8Array` in `e2e/fixtures.ts`: a two-colour plan (a 30 × 30 mm zigzag square in red, a 20 mm one in blue, about 400 stitches) written by the engine's writer, so both apps can open it.

- [ ] **Step 1: Write the visual screens,** like the existing ones, both viewports: `tune` (legacy: Design panel's `[data-act="tune"]`; new: `#tuneBtn`; after the first-open note is dismissed in the new app by presetting `embroideryMaker.tuneNoteSeen` in an init script, so the two screens compare like for like) and `stitchfile` (`setInputFiles('#openFile', { name: 'rose.dst', buffer: fixtureBytes('dst') })` in both apps, after the toast clears, the object selected and its panel showing). The 25% gross-break threshold applies.
- [ ] **Step 2: Write the exit spec** (`dialin.spec.ts`), one flow on Chromium and, tagged `@phone`, on `mobile`, with `presetMachine(page)`: open the app; `setInputFiles('#openFile', { name: 'rose.pes', mimeType: 'application/octet-stream', buffer: fixtureBytes('pes') })`; the toast reads `strings.stitchFile.added('rose')`; `__em.state()` has one `stitches` object, selected, and `#panel h3` reads `rose`; tap an empty corner of the board, then the object's centre (`__em.toScreen(0, 0)`): it is selected again; tap the empty corner; wait for `__em.plan().status === 'ready'` and keep its `key`; tap `#tuneBtn`; `#tune` is visible; tap `[data-ttab="fix"]` and `[data-tprob="gap"]`; `.tresult li` reads `Edge overlap: 0.25 mm → 0.35 mm`; on the phone assert `scrollWidth <= 390`; tap Done; `#dFabric option[value="woven"]` ends with `✓ tuned`; wait for `__em.plan()` to be `ready` with a different `key`; tap Make embroidery file; `#savePng` downloads a file ending `.png` whose first bytes are `89 50 4E 47`; `#printThreads` opens a popup (`page.waitForEvent('popup')`) whose content contains `strings.print.threadsTitle(…)` for the design name and two colour rows; close it; `#fmt` select `pes`; Save; the bytes read back with `readEmbroidery` with at least as many stitches as `readEmbroidery('rose.pes', fixtureBytes('pes'))` and at most 5% more, and two threads; on the phone assert `scrollWidth <= 390` with the export screen open.
- [ ] **Step 3: Typecheck, lint and list** (`npm run typecheck`, `npm run lint`, `cd apps/web && npx playwright test --list`). Expected: every spec listed.
- [ ] **Step 4: Docs.** Run `node scripts/gen-parity-checklist.mjs`, then: confirm every line Tasks 2–11 ticked; `#printColoring` stays "Stage 9" (R14); the R15 relabels (Brush, Eraser, Paint bucket and their tools and headings, and Clear-under: "Stage 9"; cursors/hover and the CSS line: "polish before launch"); add an unticked "Older-machine stitch and colour limits — waits for the family's machine models (8b R9, 8c R13)". `docs/ui-changes-from-legacy.md`: replace any "Pending Stage 8c" wording; name the new `tune-*` and `stitchfile-*` artifact folders. `AGENTS.md` "Web app architecture": a "Dial-in, printables and stitch files (Stage 8c)" bullet (`state/tuning.ts` and its two localStorage keys, R4–R6, `planKey(doc, tuning)`, `tune/advice.ts`, `#tune` and `openTune(..., back)`, `export/print.ts` with the `__E2E__` no-print rule and `MAX_PICTURE_PX`, `export/sheets.ts`, `canvas/stitches.ts`, `doc/stitchFile.ts` and R10), the "Document model and files" bullet says v4, and the tests bullet names `dialin.spec.ts`; the repo map's `apps/web` row mentions Dial-in, printables and opening stitch files.
- [ ] **Step 5: Push and read CI.** `git push origin main`, then the `e2e` job log via `gh api repos/nate-griff/embroidery-maker/actions/runs?branch=main`. Fix until green. Look at the `visual-diff` artifact's `tune-*` and `stitchfile-*` folders if downloads work (#77 says they may be blocked from the workspace; then say so in the stage report). Fix gross breaks; log deliberate differences.
- [ ] **Step 6: Commit** `test(web): open a PES, dial in, save a picture, print threads and save on desktop and phone; parity and docs`.

### Task 13: Your machine's own limits (R13b)

Added during the run. Nathan doesn't know his family's machine models ("Idk what machines they use", Dec 3), so **R13b** replaces R13's wait: the limits are the user's own, typed in, and no number is guessed for any model. Per-model presets wait for a deferred-review issue.

**Files:**
- Modify: `apps/web/src/state/machine.ts`, `apps/web/src/export/ExportModal.tsx`, `apps/web/src/strings.ts`, `apps/web/src/styles/app.css` (only if a style is needed), `docs/parity-checklist.md`, `docs/ui-changes-from-legacy.md`, `AGENTS.md`
- Test: `apps/web/test/state/machine.test.ts` (create it if it doesn't exist), `apps/web/test/export/ExportModal.test.tsx` (or whichever file already tests ExportModal)

**Interfaces:**
- Consumes: `useMachine`, the guarded localStorage pattern in `state/machine.ts`; ExportModal's `result.stats.stitches`, its `threads` rows and its `notes` warning list (`#expWarn`).
- Produces, in `state/machine.ts`:
  - `export const LIMITS_KEY = 'embroideryMaker.machineLimits'`
  - `export interface MachineLimits { maxStitches?: number; maxColors?: number }`
  - `export const useLimits` (a zustand store `{ limits: MachineLimits }`, read from storage on load)
  - `export function setLimits(next: MachineLimits): void` (stores valid values and drops the rest)
  - `export function normalizeLimits(v: unknown): MachineLimits`. A value is kept only if it's a whole number, with maxStitches from 1000 to 1,000,000 and maxColors from 1 to 99. Anything else, a missing value included, means no limit. Garbage JSON gives `{}`.
  - `export function overLimits(stitches: number, colors: number, l: MachineLimits): { stitches?: [number, number]; colors?: [number, number] }` (pairs are [count, limit]; only exceeded ones present).

- [ ] **Step 1: Write failing unit tests.**
  - `normalizeLimits`: round-trips valid values. It drops 0, negatives, fractions, strings, NaN, and anything out of range. It gives `{}` for `null`, `'x'` and arrays.
  - `setLimits` then a fresh read from storage gives the same values. It survives `localStorage.setItem` throwing.
  - `overLimits(12000, 3, { maxStitches: 10000 })` gives `{ stitches: [12000, 10000] }`. At exactly the limit it gives `{}`. With `{}` it gives `{}`.
- [ ] **Step 2: ExportModal tests.**
  - The export screen has a collapsed `<details id="xLimits">`, below the machine row, whose summary reads `strings.limits.summary`.
  - Inside it are two number inputs: `#xMaxStitches` (step 1000, min 1000) and `#xMaxColors` (min 1, max 99). Each starts empty when no limit is set, and changing one calls `setLimits`. Clearing a field removes that limit.
  - When the design's stitch count or colour count (the `threads` rows) is over a set limit, `#expWarn` shows `strings.limits.overStitches(count, limit)` and/or `strings.limits.overColors(count, limit)`, after any existing notes.
  - The warnings never disable Save, because the user knows their machine.
  - With no limits set, nothing new shows.
- [ ] **Step 3: Implement** to pass. Strings, in plain second person:
  - `limits.summary`: "Your machine's limits (optional)"
  - `limits.tip`: "If your machine can't sew big designs or lots of colors, put its limits here and we'll warn you. Leave them empty if you're not sure."
  - `limits.maxStitches` label: "Most stitches"
  - `limits.maxColors` label: "Most colors"
  - `overStitches(n, max)`: `This design has ${n.toLocaleString()} stitches, more than the ${max.toLocaleString()} you said your machine takes.`
  - `overColors(n, max)`: `This design has ${n} colors, more than the ${max} you said your machine takes.`
  Legacy has no such section. Log it in `docs/ui-changes-from-legacy.md` as a new row ("Your machine's limits: new, optional; R13b").
- [ ] **Step 4: Docs.**
  - `docs/parity-checklist.md`: the "Older-machine stitch and colour limits" line becomes ticked as "user-set limits (8c R13b); per-model presets wait for the machine models".
  - `AGENTS.md`: one clause in the Stage 8c bullet naming `LIMITS_KEY` and R13b.
- [ ] **Step 5: Verify.** Run `npm test`, `npm run typecheck`, `npm run lint`, and `REQUIRE_GEOS=1 npm run check:bundle` (the bundle must stay within its size check). Expected: all pass.
- [ ] **Step 6: Commit** `feat(web): optional limits for your own machine, with export warnings (R13b)`. Don't push; the controller pushes.

---

## Finish

- [ ] Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `REQUIRE_GEOS=1 npm run check:bundle`.
- [ ] Final whole-stage review (superpowers:requesting-code-review) over the 8c commits. Fix important findings; file the minor ones as issues labelled `deferred-review`. Comment on #73 (frame scaling landed; the "below the smallest good size" half stays open) and #70 (the Open timer).
- [ ] File a deferred-review issue: per-model stitch and colour limit presets once the family's machine models are known (R13b).
- [ ] Stage report for Nathan: the rulings above, anything parked under the MVP rule, and that machine limits are user-set (R13b).

## After 8c

Stage 8's roadmap row is then done except the older-machine limits, which wait on Nathan's answer. Stage 9 (pictures) picks up the wizard, tracing, Brush/Eraser/bucket, Clear-under, the coloring page and the "Have an embroidery file you bought?" link in the picture wizard (L290), which can call Task 10's `openStitchFile`.
