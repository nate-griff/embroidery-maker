# Stage 7: UI Shell and Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the `apps/web` placeholder with the legacy app's editor: the same top bar, toolbar, canvas and right panel, with words and shapes you can add, move, turn, resize and undo, autosaved to IndexedDB and saved/opened as the legacy `.json` design file.

**Architecture:** React 19 renders the chrome (top bar, toolbar, panels). The canvas is an imperative module in `src/canvas/` (view transform, drawing, hit testing, gestures), split into pure functions that Vitest covers in Node and one `Editor` class that binds them to a `<canvas>`. One Zustand store holds the document, the selection and the tool, with the legacy app's undo history (80 deep, same-key edits within 1500 ms coalesce). The document type is a **local placeholder** (`src/doc/model.ts`, marked `STAGE-6 PLACEHOLDER`) that mirrors legacy objects; Stage 6 replaces it with the engine's `DesignDoc`. Nothing in this stage calls `planDesign`, and `packages/engine` is not edited.

**Tech Stack:** React 19, TypeScript 6, Vite 8, Zustand 5, Vitest 5 with happy-dom and @testing-library/react, fake-indexeddb, Playwright 1.65 (Chromium and WebKit, CI only), pixelmatch and pngjs for the visual diff.

**Spec:** `docs/superpowers/specs/2026-11-30-embroidery-maker-design.md` §5 (UI: keep the legacy app's layout, look and voice) and §7 (architecture, persistence). Roadmap row 7 and the "Stage 7–8" notes in `docs/superpowers/plans/2026-11-30-embroidery-maker-rebuild.md`. **The port reference is `legacy/Embroidery-Maker.html`**, cited as **L<line>**. Read `AGENTS.md` first.

## Global Constraints

- **Do not edit `packages/engine`.** Importing its public exports (`parsePath`, `flattenSubpaths`, `RGB`) is fine. If an engine change looks needed, stop and report it.
- Every user-facing string lives in `apps/web/src/strings.ts` (never-break rule 3). Components import from it; tests assert against it, not literal copies.
- Every UI tidy-up versus legacy goes in `docs/ui-changes-from-legacy.md` with before/after and the reason (never-break rule 4). A temporary gap that a later stage fills is not a tidy-up; it goes in `docs/parity-checklist.md` as unticked.
- Port faithfully: same class names, CSS values, strings, constants, thresholds and behaviour as legacy. Files ported from legacy start with `// Ported from legacy/Embroidery-Maker.html <function or section names> (the original MVP, GPL-3.0-or-later)`.
- Editor units are float **mm**, origin at the hoop centre, y down; `rot` is in degrees. Screen px only inside `src/canvas/view.ts` and gesture code.
- The document model carries `// STAGE-6 PLACEHOLDER` on every exported type and function, so Stage 6 can find and replace them.
- The saved file stays legacy v1: `{ app: 'embroidery-maker', v: 1, name, hoop, fabric, objects }`, keys starting `_` stripped, objects of types this stage doesn't draw (`bitmap`, `stitches`) kept byte-for-byte so a round trip loses nothing.
- Breakpoints 980 px and 680 px as legacy. Every Stage 7 flow works on a 375 px-wide touch screen with no horizontal scroll.
- Main bundle about 1 MB gzipped or less (`npm run check:bundle`). Fonts are static files under `apps/web/public/fonts/`, loaded on demand, each with its licence file.
- Strict TS (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`), ESLint with react-hooks, Prettier (`singleQuote`, `trailingComma: all`, `printWidth: 100`).
- Node 24: prefix commands with `PATH=/opt/node24/bin:$PATH`. This cloud workspace has no browser: Playwright specs are written here and run in CI's `e2e` job. Unit tests run in Vitest (happy-dom).
- Commit to `rebuild/stage-7-shell` only. Never push to `main`.

## Review Focus

1. **A file that isn't a clean v1 design:** bad JSON, `app` missing, a legacy file with `bitmap` and `stitches` objects, missing `name`/`hoop`/`fabric`, an unknown fabric, duplicate or missing ids, a 50 MB file. Expect the legacy error toast or a loaded design with defaults, unknown objects preserved on re-save, ids repaired, never a crash. Tested in Task 1 and Task 7.
2. **IndexedDB unavailable or failing** (Safari private mode, quota, blocked): expect a visible warning that the design isn't being kept, editing still works, and the warning clears after the next successful save. Tested in Task 10.
3. **Reload within the 700 ms autosave debounce:** expect the last edit kept, by flushing on `pagehide` and `visibilitychange` to hidden. Tested in Task 10 (unit) and Task 11 (e2e reload right after a move).
4. **Ctrl+Z while typing in the words box or design name, or mid-drag:** expect the browser's own text undo while typing (legacy skips its undo when typing), and no history entry torn in half by a drag. Tested in Task 6.
5. **Phone touch at 375 px:** two fingers landing during a one-finger drag, a tap that wobbles a few px, handles at the coarse radius 19. Expect pinch to take over without moving the object further, a wobble under the tap threshold to select rather than move, and the layout stacked with no horizontal scroll. Tested in Task 5 and Task 11.

---

## File structure

```
apps/web/
  index.html                       # title, root, font preload removed (fonts load on demand)
  vite.config.ts                   # + __E2E__ define, vitest config moved to vitest.config.ts
  vitest.config.ts                 # happy-dom, setup file
  package.json                     # + test script and deps
  public/fonts/fredoka.woff2       # extracted from legacy FONTS.fredoka
  public/fonts/OFL-fredoka.txt
  scripts/gen-shape-boxes.ts       # writes src/canvas/shapeBoxes.generated.ts
  src/
    main.tsx, App.tsx              # App = layout grid
    strings.ts                     # every user string
    styles/tokens.css              # :root tokens + base element styles (L7-L234)
    styles/app.css                 # layout and component classes (L7-L234)
    doc/model.ts                   # STAGE-6 PLACEHOLDER: types, HOOPS, COLORS, FABRIC_IDS, defaults
    doc/file.ts                    # serializeDesign / parseDesign
    state/history.ts               # pure undo history
    state/store.ts                 # Zustand editor store
    canvas/shapes.ts               # SH library, BASIC_OLD, categories
    canvas/shapeBoxes.generated.ts # libBox table
    canvas/textLayout.ts           # textLayout with injected measurer
    canvas/geometry.ts             # objBox, toLocal, toWorld, aabb, unionBox, hit, topHit
    canvas/objects.ts              # newText, newShape, fitText, finishPen
    canvas/fonts.ts                # font registry (Fredoka only this stage)
    canvas/view.ts                 # layoutView, zoomAt, zoomFit, toScreen, toMM
    canvas/draw.ts                 # drawScene: background, hoop, grid, rulers, objects, selection
    canvas/snap.ts                 # move/rotate snapping
    canvas/gestures.ts             # pointer state machine
    canvas/Editor.ts               # binds canvas element, DPR, resize, rAF, store subscription
    keyboard.ts                    # global shortcuts
    persist/idb.ts                 # tiny IndexedDB key-value wrapper
    persist/autosave.ts            # debounced autosave, flush, restore
    components/TopBar.tsx, Toolbar.tsx, icons.tsx, CanvasStage.tsx, Toast.tsx, SaveWarning.tsx
    components/controls.tsx        # Palette, Slider, Seg, Acts, ShapeGallery
    panels/RightPanel.tsx          # picks the panel from tool + selection
    panels/DesignPanel.tsx, TextPanel.tsx, ShapePanel.tsx, AddShapePanel.tsx, PenPanel.tsx,
    panels/MultiPanel.tsx, LayersPanel.tsx, LaterPanel.tsx
    e2eHooks.ts                    # window.__em, only when __E2E__
  test/                            # Vitest specs mirror src/ paths
  e2e/editor.spec.ts, e2e/visual.spec.ts
scripts/gen-parity-checklist.mjs   # writes/merges docs/parity-checklist.md
docs/parity-checklist.md, docs/ui-changes-from-legacy.md
.github/workflows/ci.yml           # e2e job uploads screenshots
```

**Stage boundaries.** Tools that need later stages render their toolbar button and a `LaterPanel` (heading from legacy plus `strings.later.body`): Add picture, Trace letters, Brush, Eraser, Templates, Paint bucket (Stages 8–9). "Make embroidery file", the estimate bar, "Dial in how it sews…", the letter-style picker and opening `.exp/.dst/.pes/.jef` are Stage 8. Each is an unticked line in the parity checklist.

---

### Task 1: Web test harness, document model and design file

**Files:**
- Modify: `apps/web/package.json`, `apps/web/vite.config.ts`, `apps/web/tsconfig.json`
- Create: `apps/web/vitest.config.ts`, `apps/web/test/setup.ts`, `apps/web/src/strings.ts`, `apps/web/src/doc/model.ts`, `apps/web/src/doc/file.ts`
- Test: `apps/web/test/doc/file.test.ts`, fixture `apps/web/test/fixtures/legacy-design.json`

**Interfaces:**
- Produces (all `STAGE-6 PLACEHOLDER`):
  - `type RGB = [number, number, number]`
  - `type HoopId = 'small' | 'medium' | 'oval' | 'maxi' | 'jumbo'`; `HOOPS: readonly { id: HoopId; w: number; h: number }[]` (L1916, names come from `strings.hoops[id]`); `hoopById(id: string): Hoop` (unknown → medium).
  - `type FabricId = 'woven' | 'knit' | 'fleece' | 'towel'`; `FABRIC_IDS`; labels in `strings.fabrics`.
  - `COLORS: readonly RGB[]` (L1923, 28 entries).
  - `type StitchChoice = 'auto' | 'satin' | 'fill' | 'outline' | 'applique'`, `type Density = 'light' | 'normal' | 'dense'`.
  - `interface TextObject { id; type: 'text'; x; y; rot; flip?; hidden?; text; font; size; color: RGB; arch; filled; outline; outlineColor; outlineW; shadow; shadowColor; spacing?; radius?; stitch?; density?; _fit?: number }` (fields per L2638 and L3023–3190).
  - `interface ShapeObject { id; type: 'shape'; x; y; rot; flip?; hidden?; kind: string; w; h; color; filled; outline; outlineColor; outlineW; pts?: [number, number][]; smooth?: boolean; stitch?; density? }` (L2647, L2665).
  - `interface OpaqueObject { id: number; type: string; x: number; y: number; [k: string]: unknown }` for `bitmap`/`stitches`, kept as read.
  - `type DesignObject = TextObject | ShapeObject | OpaqueObject`; `isText(o)`, `isShape(o)`.
  - `interface LocalDesignDoc { name: string; hoop: HoopId; fabric: FabricId; objects: DesignObject[] }`; `emptyDoc(): LocalDesignDoc` (name `strings.defaultName` = "My design", hoop medium, fabric woven).
  - `serializeDesign(doc: LocalDesignDoc): string` and `parseDesign(text: string): LocalDesignDoc`, which throws `DesignFileError` for anything that isn't ours.

- [ ] **Step 1: Add the harness.** Dev deps: `vitest`, `happy-dom`, `@testing-library/react`, `@testing-library/user-event`, `@testing-library/jest-dom`, `fake-indexeddb`, `pixelmatch`, `pngjs`, `@types/pngjs`. Deps: `zustand`. Script `"test": "vitest run"` so root `npm test` runs it. `vitest.config.ts`: environment `happy-dom`, `setupFiles: ['test/setup.ts']` (imports jest-dom matchers), include `test/**/*.test.{ts,tsx}`. Add `test` to the tsconfig includes, or a `tsconfig.test.json` referenced from the root `tsconfig.json`, so `tsc -b` checks tests.
- [ ] **Step 2: Write the failing tests** in `test/doc/file.test.ts`:
  - `round-trips a design`: `parseDesign(serializeDesign(doc))` deep-equals `doc` for a doc with one text and one shape.
  - `matches the legacy shape`: `JSON.parse(serializeDesign(doc))` has exactly keys `app, v, name, hoop, fabric, objects` with `app: 'embroidery-maker'`, `v: 1`.
  - `strips underscore keys`: a text object with `_fit: 30` serializes without `_fit`.
  - `keeps objects it cannot draw`: the fixture (a real-shaped legacy save with a `bitmap` whose `labels` is an RLE number array, and a `stitches` object) parses and re-serializes with those two objects deep-equal to the input.
  - `fills defaults`: `{"app":"embroidery-maker","v":1}` parses to `emptyDoc()`; an unknown fabric becomes `woven`; an unknown hoop becomes `medium`.
  - `repairs ids`: objects with ids `[3, 3, undefined]` come back with unique positive integer ids, the first keeping 3.
  - `rejects foreign files`: `parseDesign('not json')`, `parseDesign('{}')` and `parseDesign('{"app":"other"}')` each throw `DesignFileError`.
  - `rejects non-finite geometry`: an object with `x: "abc"` or `size: Infinity` makes `parseDesign` throw `DesignFileError` rather than load a design that breaks drawing.
- [ ] **Step 3: Run to see them fail.** `PATH=/opt/node24/bin:$PATH npm test -w @em/web` → FAIL, modules not found.
- [ ] **Step 4: Implement** `model.ts`, `file.ts` and the first `strings.ts` (`defaultName`, `hoops`, `fabrics` labels from L FABRICS, `file.openError` = "Sorry, that file isn't a saved design from this app."). Validation checks only the fields drawing relies on (`x`, `y`, `rot`, and per type `size` or `w`/`h`); opaque objects need finite `x`/`y` only.
- [ ] **Step 5: Run to see them pass,** then `npm run typecheck && npm run lint` from the root.
- [ ] **Step 6: Commit** `feat(web): test harness, local design model and v1 file format`.

### Task 2: Undo history and editor store

**Files:**
- Create: `apps/web/src/state/history.ts`, `apps/web/src/state/store.ts`
- Test: `apps/web/test/state/history.test.ts`, `apps/web/test/state/store.test.ts`

**Interfaces:**
- Consumes: Task 1 model.
- Produces:
  - `interface Snapshot { objects: DesignObject[]; hoop: HoopId }` (legacy `snap()`, L2142: name and fabric are not in history).
  - `createHistory(opts?: { limit?: number; coalesceMs?: number }): History` with `begin(current: Snapshot, key: string | null, now: number): void`, `undo(current: Snapshot): Snapshot | null`, `redo(current: Snapshot): Snapshot | null`, `clear()`, `canUndo`, `canRedo`. Defaults 80 and 1500. Snapshots are deep copies of objects (`structuredClone`).
  - `type ToolId = 'select' | 'picture' | 'trace' | 'text' | 'shape' | 'pen' | 'brush' | 'eraser' | 'templates' | 'layers' | 'bucket'`.
  - `useEditor` (Zustand `create`) with state `{ doc, sel: number | null, multi: number[], tool: ToolId, color: RGB, shapeCat: string, pen: [number, number][], penSmooth: boolean, grid: boolean, canUndo: boolean, canRedo: boolean, version: number, toast: { id: number; text: string } | null, saveFailed: boolean }` and actions:
    - `change(key: string | null, recipe: (doc: LocalDesignDoc) => void): void` (history `begin`, then an immutable update via `structuredClone` + recipe, then `version++`).
    - `addObject(o: Omit<TextObject, 'id'> | Omit<ShapeObject, 'id'>): number` (L2628: new id, select it, tool back to `select`).
    - `setSel(ids: number[])`, `clearSel()`, `selIds(): number[]`, `selList(): DesignObject[]` (L2117–2123).
    - `deleteSelected()`, `undo()`, `redo()`, `setTool(t: ToolId, keepSel?: boolean)` (L2678), `setColor(c)`, `setName(name)` (no history entry), `setHoop(id)` and `setFabric(id)` (hoop goes through `change('hoop')`, fabric is a direct set as legacy).
    - `newDesign()` (history `begin`, then `emptyDoc()` keeping nothing, so Undo brings the old design back, L3420), `loadDoc(doc, opts?: { history?: boolean })`.
    - `showToast(text)`, `setGrid(on)` (persists `embroideryMaker.grid` in localStorage like L2112), `setSaveFailed(b)`.
  - Undo/redo keep only selected ids that still exist (L2149).

- [ ] **Step 1: Write the failing history tests:** `coalesces the same key within 1500 ms` (two `begin(s, 'move1', t)` at t=0 and t=1499 give one undo step; a third at 3100 gives two); `does not coalesce null keys`; `caps at 80`; `begin clears redo`; `undo then redo restores both snapshots exactly`; `snapshots are isolated` (mutating the current objects after `begin` doesn't change what `undo` returns).
- [ ] **Step 2: Write the failing store tests:** `addObject selects the new object and returns tool to select`; `change + undo restores objects and hoop but not name`; `undo drops a deleted selection`; `newDesign is undoable`; `setGrid persists`; `deleteSelected removes every multi-selected object in one undo step`. Reset the store between tests with `useEditor.setState(initialState())`, exported for tests.
- [ ] **Step 3: Run to see them fail.**
- [ ] **Step 4: Implement** `history.ts` (inject `now` so tests need no fake timers) and `store.ts` (`Date.now()` at the call site).
- [ ] **Step 5: Run to see them pass.**
- [ ] **Step 6: Commit** `feat(web): undo history and editor store`.

### Task 3: Shape library, text layout and object geometry

**Files:**
- Create: `apps/web/src/canvas/shapes.ts`, `apps/web/scripts/gen-shape-boxes.ts`, `apps/web/src/canvas/shapeBoxes.generated.ts`, `apps/web/src/canvas/textLayout.ts`, `apps/web/src/canvas/geometry.ts`, `apps/web/src/canvas/objects.ts`, `apps/web/src/canvas/fonts.ts`, `apps/web/public/fonts/fredoka.woff2`, `apps/web/public/fonts/OFL-fredoka.txt`
- Test: `apps/web/test/canvas/shapes.test.ts`, `textLayout.test.ts`, `geometry.test.ts`, `objects.test.ts`

**Interfaces:**
- Consumes: Task 1 model; engine `parsePath`, `flattenSubpaths` (in the script only).
- Produces:
  - `SH: Record<string, { d: string; rule?: 'evenodd' | 'nonzero'; cat: string; name: string }>` and the category list, ported verbatim (L1941–2050); `BASIC_OLD` (L2051); `SHAPE_KINDS`. Shape names and category labels move to `strings.shapes` / `strings.shapeCats`.
  - `libBox(kind: string): [number, number, number, number]` reading `SHAPE_BOXES` from the generated file. The script reproduces L2099's sampling (1.5 grid over 0–100, inside test with the shape's fill rule on the flattened path, padded by 1.5 and clamped to 0–100; `[0,0,100,100]` when empty) so the browser needs no canvas to know a box.
  - `interface TextMeasurer { width(text: string, font: string): number }` where `font` is the legacy `fontCSS(f)` string at 100px (L1930). `canvasMeasurer()` wraps an offscreen canvas.
  - `textLayout(o: TextObject, m: TextMeasurer): TextLayout` ported from L2165–2224 (straight, multi-line, letter spacing, arch, circle), returning glyph positions in mm and `w`, `h`.
  - `objBox(o, m): { w: number; h: number }`, `toLocal(o, x, y, m)`, `toWorld(o, lx, ly, m)`, `aabb(o, m): [x0, y0, x1, y1]`, `unionBox(list, m)`, `hit(o, x, y, m): boolean`, `topHit(objects, x, y, m): DesignObject | null` (L2225–2276). Opaque objects never hit.
  - `newText(hoop: Hoop, color: RGB, m): Omit<TextObject, 'id'>` (L2635, with `fitText` L2669: words fit in 85% of hoop width, size floor 5), `newShape(kind: string, hoop: Hoop, color: RGB): Omit<ShapeObject, 'id'>` (L2643, banner 1.6m × 0.45m), `finishPen(pts, smooth, color): Omit<ShapeObject, 'id'>` (L2658).
  - `FONTS_STAGE7 = { fredoka: { fam: 'EM fredoka', weight: 700 } }`, `fontCSS(id)`, `ensureFont(id): Promise<void>` (FontFace from `/fonts/fredoka.woff2`). Any unknown font id draws with Fredoka's stack until Stage 8.

- [ ] **Step 1: Extract the font.** Decode `FONTS.fredoka` (L1760) to `public/fonts/fredoka.woff2`; write `OFL-fredoka.txt` (SIL OFL 1.1 with the Fredoka copyright line). Check the file starts with `wOF2`.
- [ ] **Step 2: Write the failing tests:**
  - `shapes`: every `SH` kind has a box in `SHAPE_BOXES`; `generated table is current` (run the generator in-process and compare to the committed file); `heart box is narrower than tall`; every shape's box lies inside 0–100.
  - `textLayout` with a fake measurer (`width = text.length * 50` at 100px): straight "AB" at size 20 has the `w` and `h` that L2165's formulas give for that measurer (work them out in a comment next to the assertion); multi-line height grows by the legacy line factor; `arch` > 0 bends glyph y; empty text gives `w = 0` and no glyphs without throwing.
  - `geometry`: `toWorld(toLocal(p))` round-trips for `rot` 37 and `flip` true; `hit` is true at the centre and false 1 mm outside the box; `topHit` returns the last (front-most) hit; `aabb` of a 90°-rotated 10×20 shape is 20×10.
  - `objects`: `newText` on the medium hoop uses size `round(min(100,130) * 0.2) = 20` and font `fredoka`; a long text shrinks to fit 85 mm; `newShape('banner')` is `80 × 22.5` on medium (m = 50); `newShape('heart')` keeps libBox's aspect.
- [ ] **Step 3: Run to see them fail.**
- [ ] **Step 4: Implement.** Run `node apps/web/scripts/gen-shape-boxes.ts` to write the table; it imports from `@em/engine`.
- [ ] **Step 5: Run to see them pass,** and `npm run check:bundle` stays under the limit (the generator isn't bundled; the engine import stays out of `src/`).
- [ ] **Step 6: Commit** `feat(web): shape library, text layout and object geometry`.

### Task 4: View transform and drawing

**Files:**
- Create: `apps/web/src/canvas/view.ts`, `apps/web/src/canvas/draw.ts`
- Test: `apps/web/test/canvas/view.test.ts`, `apps/web/test/canvas/draw.test.ts`, helper `apps/web/test/canvas/recordingContext.ts`

**Interfaces:**
- Consumes: Tasks 1 and 3.
- Produces:
  - `interface View { w: number; h: number; s: number; ox: number; oy: number; zoom: number; panX: number; panY: number; coarse: boolean }`.
  - `layoutView(v: View, hoop: Hoop): View` (L2400: pad 40, or 30 when coarse; topR 40; botR 28, or 62 below 680 px wide), `zoomAt(v, hoop, sx, sy, factor): View` (zoom clamped 0.5–12, point under the cursor fixed, L2413), `zoomFit(v, hoop)`, `toScreen(v, x, y): [number, number]`, `toMM(v, sx, sy): [number, number]`. `ZOOM_STEP = 1.35`.
  - `interface Scene { doc: LocalDesignDoc; sel: number | null; multi: number[]; grid: boolean; pen: [number, number][]; guides: Guide[]; hover?: number | null }`.
  - `drawScene(c: CanvasRenderingContext2D, v: View, scene: Scene, deps: { measure: TextMeasurer; path: (d: string) => Path2D }): void`, ported from L2528–2627 and L2386: background `#e8e1d8`, hoop rounded rect radius 12 `#fffdf9` with shadow, dashed centre cross `#efe6da`, half-inch grid `#f1e9df` / `#e4d6c6` with inch rulers when `grid`, objects, the outside-hoop overlay `rgba(232,225,216,.82)`, dashed border `#bfae9c`, the hoop label `strings.canvas.hoopLabel(name, wIn, hIn)` in 15px `#7b6f66`, the two empty-state lines `strings.canvas.empty1/2`, the selection box (dashed `#b5476b`) with handles of radius `HR = coarse ? 19 : 14`, multi-selection box, snap guides `#e0457b`, pen points.
  - `handlePoints(v, o, m): { scale: [number, number]; rotate: [number, number] }` in screen px, shared by drawing and gestures.

- [ ] **Step 1: Write the recording context** (a `CanvasRenderingContext2D`-shaped object that logs calls and property sets, with `measureText` from the fake measurer).
- [ ] **Step 2: Write the failing tests:**
  - `view`: medium hoop in an 800 × 600 view fits with pad 40 (assert `s` and `ox, oy` from L2400); `zoomAt` keeps the point under the cursor at the same mm before and after; zoom stays within 0.5–12 after 20 steps either way; `toMM(toScreen(p)) == p`.
  - `draw`: an empty doc draws both empty-state strings and the hoop label; a doc with one shape does not draw them; selecting the shape draws the dashed `#b5476b` box and two handle arcs of radius 14 (19 when `coarse`); `grid: true` adds ruler text; a hidden object isn't drawn; opaque objects draw nothing and don't throw.
- [ ] **Step 3: Run to see them fail.**
- [ ] **Step 4: Implement.** Text drawing follows L3110 (fill, outline, shadow) using `fontCSS`.
- [ ] **Step 5: Run to see them pass.**
- [ ] **Step 6: Commit** `feat(web): canvas view transform and drawing`.

### Task 5: Gestures and snapping

**Files:**
- Create: `apps/web/src/canvas/snap.ts`, `apps/web/src/canvas/gestures.ts`
- Test: `apps/web/test/canvas/snap.test.ts`, `apps/web/test/canvas/gestures.test.ts`

**Interfaces:**
- Consumes: Tasks 2–4.
- Produces:
  - `snapMove(o, dx, dy, others, hoop, v, m): { x: number; y: number; guides: Guide[] }` (snap to hoop centre, hoop edges and other objects' centres and edges within 7 screen px, L2806–2932).
  - `snapAngle(deg: number): number` (to −180, −90, 0, 90, 180 within 5°).
  - `class Gestures { constructor(deps: GestureDeps); down(e: PtrEvent): void; move(e: PtrEvent): void; up(e: PtrEvent): void; cancel(e: PtrEvent): void; wheel(sx: number, sy: number, deltaY: number): void; guides: Guide[] }` where `PtrEvent = { id: number; sx: number; sy: number; shift: boolean; mod: boolean; pointerType: 'mouse' | 'touch' | 'pen' }` and `GestureDeps = { get: () => EditorState; actions: Pick<EditorActions, 'change' | 'setSel' | 'clearSel' | 'addPenPoint' | 'finishPen'>; view: () => View; setView: (v: View) => void; measure: TextMeasurer }`.
  - Behaviour ported from L2806–2957: a press on a handle scales or rotates (one history key per drag: `'drag' + id + downTime`); a press on an object selects it and moves it; Shift/Ctrl/Meta toggles it in the multi-selection; a press on empty space pans, and a release that moved under the tap threshold deselects; group move and corner group-scale for multi-selection; text scale clamps size 3–400, shape `w`/`h` 3–800; a second touch pointer cancels the drag and starts a pinch (zoom about the midpoint, pan with it); `wheel` zooms with `zoomAt`. In `pen` tool a tap adds a point and a tap on the first point (within HR) finishes the shape.

- [ ] **Step 1: Write the failing tests** with a real store and a fixed 800 × 600 view:
  - `snap`: a move ending 5 px from the hoop centre snaps to 0 and returns a guide; 9 px away doesn't; `snapAngle(87) = 90`, `snapAngle(80) = 80`.
  - `gestures`: down–move–up on a shape moves it by the drag in mm and adds exactly one undo step; a drag on the rotate handle sets `rot` from the pointer angle with snapping; a scale drag on text clamps at 400; shift-click on a second object makes `multi` hold both; a tap on empty space clears the selection, a pan drag doesn't; a 3 px touch wobble on an object selects without changing `x`; a second touch during a drag stops the object moving and changes `view.zoom`; four pen taps then a tap on the first point add one custom shape.
- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement.** Keep the class free of DOM types so it runs in Node.
- [ ] **Step 4: Run to see them pass.**
- [ ] **Step 5: Commit** `feat(web): canvas gestures and snapping`.

### Task 6: Editor module, canvas stage and keyboard

**Files:**
- Create: `apps/web/src/canvas/Editor.ts`, `apps/web/src/components/CanvasStage.tsx`, `apps/web/src/keyboard.ts`
- Test: `apps/web/test/canvas/Editor.test.ts`, `apps/web/test/keyboard.test.ts`

**Interfaces:**
- Consumes: Tasks 2–5.
- Produces:
  - `class Editor { constructor(canvas: HTMLCanvasElement, opts?: { context?: (c: HTMLCanvasElement) => CanvasRenderingContext2D | null; measure?: TextMeasurer; raf?: (cb: () => void) => number }); zoomIn(); zoomOut(); fit(); destroy(); view(): View }`. It sizes the backing store by `devicePixelRatio`, re-lays out on `ResizeObserver`, re-lays out when the hoop changes, subscribes to `useEditor` and redraws once per frame, forwards pointer and wheel events to `Gestures`, calls `ensureFont` and redraws when it resolves.
  - `<CanvasStage />`: `.stagewrap` with `<canvas id="board">`, the hidden `.est` button and the `.zoombar` (Grid with `aria-pressed`, −, Fit, +; labels and aria-labels from `strings.zoom`).
  - `installKeyboard(target: Window): () => void` ported from L3352: Ctrl/Cmd+Z undo, Ctrl/Cmd+Y or Shift+Ctrl/Cmd+Z redo, both skipped while typing (textarea, select, text-like input) or with a modal open; Delete/Backspace deletes the selection; Escape clears selection and pen points; arrows nudge 1 mm (Shift 5 mm) with history key `'nudge' + id`.

- [ ] **Step 1: Write the failing tests:**
  - `Editor`: with a recording context and a manual `raf`, a store change schedules one draw; two changes before the frame still draw once; `destroy()` unsubscribes (a change after it draws nothing); the backing store is `clientWidth * devicePixelRatio`.
  - `keyboard`: Ctrl+Z calls undo; Ctrl+Z with focus in a `<textarea>` does not, and doesn't `preventDefault`; Shift+Ctrl+Z redoes; ArrowRight ×3 within 1500 ms moves 3 mm in one undo step; Shift+ArrowUp moves −5 mm in y; Backspace in the design-name input doesn't delete the object; a Ctrl+Z while a gesture drag is active is ignored until pointer up.
- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement.** Expose `Gestures.active` for the drag guard.
- [ ] **Step 4: Run to see them pass.**
- [ ] **Step 5: Commit** `feat(web): editor module, canvas stage and keyboard shortcuts`.

### Task 7: Layout, styles, top bar and toolbar

**Files:**
- Create: `apps/web/src/styles/tokens.css`, `apps/web/src/styles/app.css`, `apps/web/src/components/TopBar.tsx`, `Toolbar.tsx`, `icons.tsx`, `Toast.tsx`, `docs/ui-changes-from-legacy.md`
- Modify: `apps/web/src/App.tsx`, `apps/web/src/main.tsx`, `apps/web/index.html`
- Test: `apps/web/test/components/TopBar.test.tsx`, `Toolbar.test.tsx`, `apps/web/test/styles.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 6.
- Produces:
  - `tokens.css`: the `:root` variables exactly as L7 (`--bg:#f6f1ea; --card:#fff; --ink:#2b2522; --soft:#6b615b; --accent:#b5476b; --accent-dark:#8f3354; --accent-soft:#fbeef2; --line:#e6ddd3; --warn-bg:#fff4dc; --warn-ink:#7a4b00; --danger:#b3261e`) and base rules (body `18px/1.45 "Segoe UI", system-ui, -apple-system, Helvetica, Arial, sans-serif`). `app.css`: the rest of L7–L234 that this stage renders, class names unchanged, including both media queries (980 px, 680 px). Modal, wizard, export and template CSS waits for Stage 8.
  - `<App />`: `.topbar` then `.app` grid (`112px minmax(0,1fr) 340px`) with `<Toolbar/>`, `<CanvasStage/>`, `<RightPanel/>` (Task 8 fills it; a stub `aside.panel` until then), `<Toast/>`, `<SaveWarning/>` (Task 10).
  - `<TopBar />` per L238: brand, name input (`aria-label` "Design name"), Undo ("Undo (Ctrl+Z)") and Redo disabled from `canUndo`/`canRedo`, spacer, New, Open, Save, the primary "Make embroidery file" (short label "Make file" under 680 px via the legacy span classes; disabled with `strings.top.exportLater` as its title until Stage 8), hidden file input accepting `.json,application/json`.
    - New: if there are objects, `window.confirm(strings.top.newConfirm)`, then `newDesign()`.
    - Save: download `<safeName>.json` (port `safeName` and `download`), toast `strings.top.saved`.
    - Open: `parseDesign`, then `loadDoc(doc, { history: true })` and toast "Design opened"; on `DesignFileError` toast `strings.file.openError`.
  - `<Toolbar />` per L252: the eleven buttons in legacy order with `<hr>` separators, `data-tool`, `.tool`, `.add`, `.on`, inline SVG icons copied verbatim into `icons.tsx`. Clicking "Add words" adds a text object at once (legacy `newText`), other tools call `setTool`.
  - `<Toast />`: `.toast`, hides after 3200 ms.

- [ ] **Step 1: Write the failing tests:**
  - `styles`: `tokens.css` contains each of the eleven legacy token declarations verbatim; `app.css` contains `@media (max-width: 980px)` and `@media (max-width: 680px)`.
  - `TopBar`: typing in the name input sets `doc.name`; Undo is disabled on a fresh store and enabled after `addObject`; New on a non-empty doc calls `confirm` and, when accepted, empties the doc; New on an empty doc doesn't call `confirm`; Save calls `URL.createObjectURL` with a JSON blob whose text parses back to the doc and shows the saved toast; opening `not json` shows the open-error toast and leaves the doc unchanged; opening a valid file replaces the doc and Undo brings the old one back.
  - `Toolbar`: renders eleven `.tool` buttons in legacy order; the current tool has `.on`; clicking "Add words" adds a text object and selects it.
- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement.** Create `docs/ui-changes-from-legacy.md` with a short intro and the table `| Area | Before (legacy) | After | Why | Screenshots |`, and add a row for any tidy-up this task makes. Screenshots are filled in during Task 12.
- [ ] **Step 4: Run to see them pass;** `npm run build` and `npm run check:bundle`.
- [ ] **Step 5: Commit** `feat(web): app layout, legacy styles, top bar and toolbar`.

### Task 8: Right panel

**Files:**
- Create: `apps/web/src/components/controls.tsx`, `apps/web/src/panels/RightPanel.tsx`, `DesignPanel.tsx`, `TextPanel.tsx`, `ShapePanel.tsx`, `AddShapePanel.tsx`, `MultiPanel.tsx`, `LayersPanel.tsx`, `LaterPanel.tsx`
- Test: `apps/web/test/panels/*.test.tsx`

**Interfaces:**
- Consumes: Tasks 1–3, 7.
- Produces:
  - `controls.tsx`: `<Palette value onPick />` (L2965: 28 `.sw` swatches plus a custom colour input), `<Slider id label min max step value out onInput onCommit />` (L2971; drags coalesce under one history key), `<Seg options value onChange />` (`.seg` / `.opt`), `<Acts>` (L2999: Copy, Center on hoop, Flip or "Center left–right" for text, Bring to front, Send to back, Delete as `.act` / `.act.danger`), `<ShapeGallery active cat onCat onPick />` (L2978–2998: `.cats` tabs and `.shapebtn` SVG previews).
  - `<RightPanel />` chooses, in legacy order (L3023–3190): tool panels (`shape` → AddShapePanel, `pen` → PenPanel from Task 9, `layers` → LayersPanel, picture/trace/brush/eraser/templates/bucket → LaterPanel), then multi-selection → MultiPanel, then the selected object (text → TextPanel, shape → ShapePanel), else DesignPanel.
  - `DesignPanel`: "Your design" with hoop buttons (`.hoopbtn`, name and inches), fabric select "What will you sew on?", the "Dial in how it sews…" `details.more` shown disabled-looking per LaterPanel copy, and "When you're done".
  - `TextPanel` in legacy order: textarea `#pText` (edits coalesce under `'text' + id`), Letters seg (Filled / Outlined / Filled + outline), Letter color, Outline color and thickness, Word shape seg (Straight / Arch up / Arch down / Around a circle), Circle size or How much curve, Space between letters, Size shown as "x in tall" (`size * 0.7`), the size warning, Shadow, Stitches picker (auto, satin, fill, outline, applique with tips) and Density (light, normal, dense) stored on the object, Turn slider `pRot`, Acts. The letter-style picker is Stage 8.
  - `ShapePanel`, `AddShapePanel` ("Add a shape", the tip, "✎ Draw my own shape" `.bigbtn`, gallery, colour), `MultiPanel`, `LayersPanel` (`.layer` rows, select on click, hide toggle, opaque objects listed by `strings.layers[type]`), `LaterPanel` (legacy heading for the tool and `strings.later.body`).

- [ ] **Step 1: Write the failing tests:** DesignPanel's Large oval button changes the hoop and is undoable; the fabric select changes `doc.fabric`; TextPanel edits text and three quick edits make one undo step; "Arch up" sets `arch > 0` and shows "How much curve"; "Around a circle" shows "Circle size"; the size readout for size 20 reads `strings.text.tall('0.6')`; Delete removes the object; Bring to front moves it last in `objects`; AddShapePanel: clicking the Holiday tab then a shape adds that shape kind; MultiPanel deletes all selected in one undo step; LayersPanel lists objects front-first and toggles `hidden`; the Brush tool shows LaterPanel with the legacy "Brush" heading.
- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement.** Strings come from L3023–3190 verbatim into `strings.ts`.
- [ ] **Step 4: Run to see them pass.**
- [ ] **Step 5: Commit** `feat(web): right panel with design, words, shape, layers and multi-select panels`.

### Task 9: Draw my own shape

**Files:**
- Create: `apps/web/src/panels/PenPanel.tsx`
- Modify: `apps/web/src/state/store.ts` (pen actions), `apps/web/src/canvas/draw.ts` (pen preview), `RightPanel.tsx`
- Test: `apps/web/test/panels/PenPanel.test.tsx`, additions to `draw.test.ts`

**Interfaces:**
- Consumes: Tasks 3–5, 8.
- Produces: store actions `addPenPoint(x, y)`, `undoPenPoint()`, `cancelPen()`, `finishPen()` (adds a `kind: 'custom'` shape with normalized `pts`, `smooth`, via Task 3 `finishPen`); `<PenPanel />` per L3047 ("Draw my own shape", tip, Smooth curves checkbox, Remove last point, Cancel, Finish shape enabled at 3+ points); draw shows the placed points, the path so far and a larger first point; custom shapes draw with `smooth` curves as legacy `shapePath` (L2277).

- [ ] **Step 1: Write the failing tests:** Finish is disabled with 2 points and enabled with 3; Finish adds one custom shape centred on the points' box and returns to select; Remove last point drops one point; Cancel clears points and goes back to the shape tool; drawing with 3 pen points records 3 point arcs and a path.
- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to see them pass.**
- [ ] **Step 5: Commit** `feat(web): draw my own shape`.

### Task 10: IndexedDB autosave

**Files:**
- Create: `apps/web/src/persist/idb.ts`, `apps/web/src/persist/autosave.ts`, `apps/web/src/components/SaveWarning.tsx`
- Modify: `apps/web/src/main.tsx` (restore before first render), `docs/ui-changes-from-legacy.md`
- Test: `apps/web/test/persist/autosave.test.ts`, `apps/web/test/components/SaveWarning.test.tsx`

**Interfaces:**
- Consumes: Tasks 1, 2.
- Produces:
  - `interface KV { get(key: string): Promise<string | undefined>; set(key: string, value: string): Promise<void> }`; `openKV(dbName = 'embroidery-maker', store = 'kv'): Promise<KV>`.
  - `startAutosave(kv: KV | null, opts?: { delayMs?: number; win?: Window }): { flush(): Promise<void>; stop(): void }`: subscribes to the store, saves `serializeDesign(doc)` under key `design.current` 700 ms after the last change (doc or name), flushes on `pagehide` and on `visibilitychange` to hidden, sets `saveFailed` true when a save throws or `kv` is null, and false after a save succeeds.
  - `restoreDesign(kv: KV | null): Promise<boolean>`: loads `design.current`; if it parses and has objects, `loadDoc` without history and toast `strings.welcomeBack` ("Welcome back! Your last design is open.") after 400 ms, as L5019.
  - `<SaveWarning />`: when `saveFailed`, a `.warnbar` (warn tokens) reading `strings.saveWarning` ("This browser isn't keeping your design. Use Save to keep a copy."). Log it in `ui-changes-from-legacy.md`: legacy failed silently into localStorage; now IndexedDB with a visible warning, because a lost design is the worst surprise.

- [ ] **Step 1: Write the failing tests** with `fake-indexeddb` and fake timers: an edit saves once after 700 ms, and three edits 200 ms apart save once; `restoreDesign` after a save loads the same doc and shows the welcome toast; an empty saved design restores nothing; a `kv` whose `set` rejects sets `saveFailed`, and the next successful save clears it; `kv = null` (IndexedDB unavailable) sets `saveFailed` on the first change; dispatching `pagehide` 100 ms after an edit saves immediately; corrupt stored text restores nothing and doesn't throw; `SaveWarning` renders only when `saveFailed`.
- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement.** `openKV` resolves `null` (via the caller) when `indexedDB` is missing or `open` errors.
- [ ] **Step 4: Run to see them pass.**
- [ ] **Step 5: Commit** `feat(web): IndexedDB autosave with a visible warning when saving fails`.

### Task 11: Playwright editor flows

**Files:**
- Create: `apps/web/src/e2eHooks.ts`, `apps/web/e2e/editor.spec.ts`
- Modify: `apps/web/vite.config.ts` (`define: { __E2E__: JSON.stringify(process.env.E2E === '1') }`), `apps/web/src/main.tsx`, `apps/web/src/vite-env.d.ts` (declare `__E2E__`), `apps/web/playwright.config.ts` (add a `mobile` project: WebKit, 390 × 844, `hasTouch`, `isMobile`)

**Interfaces:**
- Consumes: everything above.
- Produces: when `__E2E__`, `window.__em = { state(): EditorState; toScreen(x: number, y: number): [number, number]; handles(id: number): { scale: [number, number]; rotate: [number, number] }; flush(): Promise<void> }` in page coordinates. The production build drops it: `__E2E__` is `false` there, so the import is tree-shaken.

- [ ] **Step 1: Write the specs** (exit criteria): `add words`, `add shape` (shape tool → Heart), `move` (drag the heart 20 mm right; `x` grows by 20 ± 1), `rotate` (drag the rotate handle a quarter turn; `rot` is ±90), `undo` (Ctrl+Z restores the previous `x`), `reload keeps the design` (move, reload at once without waiting, both objects are back with the moved `x`), `phone layout` (mobile project: no horizontal scroll, `scrollWidth <= 390`, toolbar is a row, "Add words" by tap works, two-finger pinch on the canvas changes zoom).
- [ ] **Step 2: Typecheck and lint them locally** (`npm run typecheck`, `npm run lint`); they run in CI.
- [ ] **Step 3: Push the branch and read the `e2e` job.** `git -c push.negotiate=true push -u origin rebuild/stage-7-shell`, then `gh api repos/nate-griff/embroidery-maker/actions/runs?branch=rebuild/stage-7-shell` and the job log. Fix until green.
- [ ] **Step 4: Commit** `test(web): Playwright editor flows`.

### Task 12: Visual diff, parity checklist and docs

**Files:**
- Create: `apps/web/e2e/visual.spec.ts`, `scripts/gen-parity-checklist.mjs`, `docs/parity-checklist.md`
- Modify: `.github/workflows/ci.yml` (upload `apps/web/test-results/visual/**` as artifact `visual-diff` with `actions/upload-artifact@v4`, `if: always()`), `docs/ui-changes-from-legacy.md`, `AGENTS.md`, `README.md`

**Interfaces:**
- Consumes: Tasks 7–11.
- Produces:
  - `visual.spec.ts` (Chromium only; skip other projects): for viewports 1280 × 800 and 390 × 844, open legacy (`pathToFileURL(<repo>/legacy/Embroidery-Maker.html)`) and the new app, drive both to three screens: **empty** (fresh start), **words** (click "Add words"), **shapes** (click "Add shape"). Screenshot each, write `legacy.png`, `new.png` and a pixelmatch `diff.png` to `test-results/visual/<screen>-<w>x<h>/`, and append `{ screen, viewport, mismatch }` to `test-results/visual/summary.json`. Fail when the mismatch ratio exceeds 0.25 (a gross layout break); smaller differences are for Nathan's eye.
  - `gen-parity-checklist.mjs`: reads the legacy HTML and writes sections for every element `id`, every `data-tool`, every panel `<h3>` in `renderPanel`, and every template id, as `- [ ] <item>`; re-running keeps existing `[x]` ticks and notes. Tick what Stage 7 delivered.
  - `AGENTS.md`: repo map entry for `apps/web` (no longer a placeholder), the web architecture in a short section (store, canvas module, placeholder doc model and what Stage 6 replaces, strings rule, autosave key), and the commands `npm test -w @em/web` and `npm run e2e -w @em/web` (CI only in the cloud workspace). README: credit the original app.
- [ ] **Step 1: Write the visual spec and the generator;** run the generator and tick the checklist.
- [ ] **Step 2: Push and read CI.** Download the artifact with `gh api` (`actions/runs/<id>/artifacts`, then the archive URL) into the scratchpad, look at every `diff.png`, and fix real layout differences. Copy the before/after PNGs for each tidy-up into `docs/ui-changes/` and link them from `docs/ui-changes-from-legacy.md`.
- [ ] **Step 3: Commit** `test(web): visual diff against legacy, parity checklist and docs`.

---

## Finish

- [ ] Rebase on `origin/main`, rerun `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run check:bundle`.
- [ ] Final whole-branch review (superpowers:requesting-code-review). Fix important findings; file the minor ones as issues labelled `deferred-review`.
- [ ] Open the PR (`rebuild/stage-7-shell` → `main`), wait for the push run to be green on the rebased head, merge.
