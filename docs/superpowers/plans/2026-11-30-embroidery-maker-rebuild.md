# Embroidery Maker Rebuild Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the single-file Embroidery Maker as a React + TypeScript PWA with a vector stitch engine ported from Ink/Stitch and pyembroidery, keeping the original UI, voice and features.

**Architecture:**
- npm workspaces: `packages/engine` is pure TypeScript with no DOM (geometry, stitch algorithms, file formats) and runs in a Web Worker and in Node tests. `apps/web` is the React UI.
- Correctness is checked against oracles: pyembroidery for file formats, and the Ink/Stitch 3.3 CLI for stitch output.
- One launch at legacy-feature parity, deployed to GitHub Pages.

**Tech Stack:** TypeScript 5, React 19, Vite, Zustand, Vitest, Playwright, GEOS-wasm (JSTS fallback), fontkit, a potrace-style tracer, vite-plugin-pwa. Python 3 + pyembroidery 1.5.1 and Ink/Stitch v3.3.0 for test oracles only.

**Spec:** `docs/superpowers/specs/2026-11-30-embroidery-maker-design.md`. Read it before any task. The legacy reference is `legacy/Embroidery-Maker.html`.

## How this plan is organized

The spec covers six subsystems, so this is a **staged roadmap**. Each stage ends in working, tested software.
- **Stages 0–1** are written out in full below as bite-sized tasks.
- **Each later stage gets its own detailed plan file** (`docs/superpowers/plans/YYYY-MM-DD-stage-N-<name>.md`), written with superpowers:writing-plans when the previous stage is done. Its first step is reading the Ink/Stitch source it ports from `.reference/inkstitch`.
- The roadmap fixes each later stage's scope, interfaces and exit criteria so those plans can't drift.

## Global Constraints

- License: GPL-3.0-or-later. Keep pyembroidery (MIT) and Ink/Stitch (GPL-3) attribution in ported files' headers: "Ported from <project> <version> <path>".
- Client-side only. No server, no accounts. Hosted on GitHub Pages and fully offline after the first visit.
- Main app bundle ≤ ~1 MB gzipped, excluding the geometry WebAssembly module and fonts. Those are lazy-loaded and cached by the service worker. No Python or Pyodide in the browser.
- Device priority: computer, then iPhone Safari, then other phones, then tablets. Every flow usable at 375 px wide on touch.
- Units inside the engine: 0.1 mm, y pointing down, origin at the hoop center (the legacy app's convention).
- UI voice: plain words, no embroidery jargon in the main flow. All user-facing strings in `apps/web/src/strings.ts`.
- Every UI tidy-up vs legacy is logged in `docs/ui-changes-from-legacy.md` (before/after screenshots and reason).
- Default machine: Bernina (EXP). Primary formats: EXP and PES (full PES v6). Secondary: JEF, VP3, XXX, DST.
- Fonts: bundle Ink/Stitch lettering fonts with their LICENSE files. Tag NC fonts "Personal use only". ND fonts ship unmodified.
- Oracles are pinned: pyembroidery==1.5.1 and Ink/Stitch v3.3.0.
- Engine boundary: every engine entry point (formats, geometry, stitches, satin, fill, lettering, the design planner) takes and produces finite coordinates (and finite thread colors). Bad input throws `InvalidPlanError` (`src/errors.ts`, added in the Stage 1 fix wave); it never yields NaN stitches or hangs. Each stage plan restates this for its own inputs (see `AGENTS.md`, "Engine error contract").
- Family sew-outs are final confirmation only, never a gate. Automated tests are the gate.

## Review Focus

These are inputs the spec implies but no feature test naturally covers. Each has a pinned test in the owning task.

1. **The same thread color twice in a row, and more colors than a brand palette has.** Expect a valid file that keeps the color order. PES/JEF palette indices stay valid, and consecutive identical threads don't collapse into one block. Tested in Task 7 and Task 8.
2. **Long moves and lopsided designs.** Moves over 12.1–12.7 mm (format max), all-negative coordinates, a design far off-center. Expect moves split into legal steps, and header bounds and extents that match the stitches. Tested in Task 4 and Task 11.
3. **Empty designs and single stitches.** Zero stitches, one stitch, or one color with only a jump. Expect every writer to produce a file its reader and pyembroidery can open, with no exception. Tested in Task 11.
4. **Design names users actually type.** "José's towel 💖", 60-character names, empty names. Expect header labels sanitized to printable ASCII, truncated to the format's field width, with fixed-width headers. Tested in Task 5 and Task 7.
5. **Command order edge cases.** A trim or color change as the first command, two trims in a row, a color change right after a trim, and END without a final trim. Expect the encoder to normalize these without emitting stray jumps or zero-length color blocks. Tested in Task 4.

---

## Roadmap

| Stage | Name | Delivers | Exit criteria |
|---|---|---|---|
| 0 | Foundation | Workspaces, CI, oracle tooling, core plan types, AGENTS.md | `npm test`, `npm run typecheck`, `npm run lint` green in CI; the oracle scripts run locally |
| 1 | File formats | Encoder plus read/write for EXP, PES v6, JEF, VP3, XXX, DST | Every format round-trips through our reader and pyembroidery for all fixtures; golden files committed |
| 2 | Geometry + basic stitches | GEOS-wasm loader, path flattening, running/bean stitch, lock stitches, plan assembly (color blocks, travel vs trim) | Running-stitch corpus within tolerance of Ink/Stitch; the GEOS module loads in Node and in Chromium/WebKit via Playwright |
| 3 | Satin columns | Port of Ink/Stitch satin (rails/rungs, underlays, pull comp, split stitches, short stitches) | Satin corpus (ring, S-curve, glyphs from 3 Ink/Stitch fonts) within tolerance; angle-continuity metric passes |
| 4 | Auto-fill | Port of Ink/Stitch auto-fill with graph routing, underlay, holes | Fill corpus (heart, concave, holes, multi-island) within tolerance. Trims ≤ Ink/Stitch + 1 per object |
| 5 | Lettering | Ink/Stitch font loader and layout, curated font bundle with license tags, legacy fonts via fontkit plus outline-to-satin (algorithm 7, best effort) | Text corpus in "Sews best" fonts within tolerance; legacy fonts produce valid plans with size warnings |
| 6 | Design model + engine API | Document schema, legacy v1 import, `planDesign()` in a worker, Auto stitch choice, fabric presets, tuning mapping, safety checks, appliqué, Ink/Stitch SVG export | A legacy design JSON imports and plans. Full-design corpus passes the quality checks (spec §8.3). The SVG export reopens in Ink/Stitch without the version popup |
| 7 | UI shell + editor | Design tokens from legacy CSS, layout, canvas editor module, top bar, toolbar, right panel, text and shape tools, undo/redo, IndexedDB autosave | Playwright: add words, add shape, move/rotate, undo, reload keeps the design. Visual diff vs legacy on 3 key screens |
| 8 | UI features | Font picker ("Sews best" + the legacy app's categories), templates (with font swaps logged), machine picker and hoop data, export screen (Watch it sew, stats, thread list, printables, all formats, Ink/Stitch SVG), Dial-in tuning | Playwright: monogram template → export EXP and PES on desktop and iPhone viewport |
| 9 | Pictures | Port of the wizard's raster pipeline, per-bitmap vector tracing cache, picture → engine, Trace-letters mode, Brush/Eraser/bucket, review page for Nathan | Nathan approves the picture corpus side-by-sides (spec §6.5) |
| 10 | PWA + launch | Service worker, manifest, update prompt, Pages deploy workflow, e2e and offline tests, feature-parity checklist, ui-changes doc, sew-out kit | Parity checklist 100%. Offline Playwright test passes. Nathan flips the repo public and Pages goes live. Sew-out files handed to testers |

Ordering rule from the spec: lettering quality (Stages 3 and 5) comes before picture quality (Stage 9). Stages 2–6 are engine-only and can be checked without any UI.

### Interfaces fixed now for later stages

```ts
// packages/engine/src/plan/types.ts (Stage 0)
export type Command = 'stitch' | 'jump' | 'trim' | 'color' | 'stop' | 'end';
export interface StitchRecord { x: number; y: number; cmd: Command }   // 0.1 mm, y down, hoop-centered
export type RGB = [number, number, number];
export interface Thread { rgb: RGB; name: string; brand?: string; catalog?: string }
export interface StitchPlan { records: StitchRecord[]; threads: Thread[]; name?: string }
// 'color' records sit between blocks; threads.length === number of blocks.

// packages/engine/src/formats/index.ts (Stage 1)
export type FormatId = 'exp' | 'pes' | 'jef' | 'vp3' | 'xxx' | 'dst';
export function writeEmbroidery(fmt: FormatId, plan: StitchPlan): Uint8Array;
export function readEmbroidery(fileName: string, bytes: Uint8Array): StitchPlan;

// packages/engine/src/index.ts (Stage 6)
export function planDesign(doc: DesignDoc, opts: PlanOptions): Promise<PlanResult>;
// PlanResult = { plan: StitchPlan; stats: PlanStats; warnings: PlanWarning[] }
export function toInkstitchSvg(doc: DesignDoc, opts: PlanOptions): string;
```

`DesignDoc`, `PlanOptions`, `PlanStats` and `PlanWarning` are defined in the Stage 6 plan. They must carry everything the legacy `planEmbroidery` result exposes (count, trims, threads with length and count, bounds, safety) so the export screen can show the same stats.

---

## Stage 0: Foundation

Execution order: Task 1, Task 3, then Task 2. Task 2's oracle helper consumes `StitchPlan` from Task 3, and Task 2 adds the oracle section to the AGENTS.md that Task 3 creates.

**File structure**

```
package.json                 workspaces, root scripts
tsconfig.base.json
eslint.config.js, .prettierrc
LICENSE                      GPL-3.0 text
AGENTS.md
.gitignore                   node_modules, dist, .reference, tools/oracle/.venv
.github/workflows/ci.yml
scripts/fetch-references.sh  clones Ink/Stitch v3.3.0 + pyembroidery 1.5.1 into .reference/
tools/oracle/requirements.txt
tools/oracle/read_pattern.py   pyembroidery → JSON
tools/oracle/write_pattern.py  JSON plan → any format via pyembroidery
tools/inkstitch/run.sh         Ink/Stitch CLI wrapper (SVG → DST/JSON)
tools/inkstitch/template.svg   SVG skeleton with Ink/Stitch version metadata
packages/engine/package.json, tsconfig.json, vitest.config.ts
packages/engine/src/plan/types.ts
packages/engine/src/plan/stats.ts
packages/engine/test/plan/stats.test.ts
packages/engine/test/oracle.ts   helper that shells out to tools/oracle
apps/web/                    Vite React TS skeleton (one placeholder page)
```

### Task 1: Workspace scaffold and CI

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `eslint.config.js`, `.prettierrc`, `.gitignore`, `LICENSE`, `.github/workflows/ci.yml`, `packages/engine/{package.json,tsconfig.json,vitest.config.ts,src/index.ts}`, `packages/engine/test/smoke.test.ts`, `apps/web/` (via `npm create vite@latest apps/web -- --template react-ts`, then trimmed)
- Modify: `README.md` (add dev commands)

**Interfaces:**
- Produces:
  - Root scripts `npm test` (vitest in all workspaces), `npm run typecheck` (`tsc -b`), `npm run lint`, `npm run dev` (web).
  - Package names `@em/engine` and `@em/web`.

- [ ] **Step 1: Write the smoke test** `packages/engine/test/smoke.test.ts`: `expect(ENGINE_VERSION).toBe('0.0.0')`, importing `ENGINE_VERSION` from `../src/index`.
- [ ] **Step 2: Run** `npm test -w @em/engine`. Expected: FAIL (module or export missing).
- [ ] **Step 3: Create the scaffold.**
  - Use TypeScript `strict`, `noUncheckedIndexedAccess`, ES2022 target, `moduleResolution: bundler`.
  - Export `export const ENGINE_VERSION = '0.0.0'` from `packages/engine/src/index.ts`.
  - The web app imports `ENGINE_VERSION` and renders it, which proves the workspace link.
  - LICENSE is the verbatim GPL-3.0 text.
- [ ] **Step 4: Run** `npm install && npm test && npm run typecheck && npm run lint && npm run build -w @em/web`. Expected: all pass.
- [ ] **Step 5: CI.** `.github/workflows/ci.yml` runs on push and PR:
  - Node 24.
  - `npm ci`, then lint, typecheck, test, and web build.
  - A second job with Python 3.12 that runs `pip install -r tools/oracle/requirements.txt` and exports `ORACLE_PYTHON=python` before `npm test`, so the oracle tests run in CI. The Task 2 file doesn't exist yet, so the pip and oracle-test **steps** are skipped until it does: `if: hashFiles('tools/oracle/requirements.txt') != ''` on each step. `hashFiles` isn't available in a job-level `if`.
- [ ] **Step 6: Commit** `chore: scaffold workspaces, CI and GPL-3 license` and push. Check the Actions run is green with `gh run watch`.

### Task 2: Oracle tooling (pyembroidery and Ink/Stitch)

**Files:**
- Create:
  - `scripts/fetch-references.sh`
  - `tools/oracle/requirements.txt` (`pyembroidery==1.5.1`)
  - `tools/oracle/read_pattern.py`
  - `tools/oracle/write_pattern.py`
  - `tools/inkstitch/run.sh`
  - `tools/inkstitch/template.svg`
  - `packages/engine/test/oracle.ts`
  - `packages/engine/test/oracle.test.ts`

**Interfaces:**
- Produces:
  - `read_pattern.py <file>` prints JSON `{ "records": [[x, y, cmd], ...], "threads": ["#rrggbb", ...], "counts": {stitch, jump, trim, color, end}, "bounds": [x0, y0, x1, y1] }`. Values are in 0.1 mm with pyembroidery's y-down convention. `cmd` is one of `stitch|jump|trim|color|stop|end`.
  - `write_pattern.py <plan.json> <out.ext>` writes a `StitchPlan` JSON with pyembroidery's writer for that extension, so we get oracle bytes for comparison.
  - `packages/engine/test/oracle.ts`:
    - `oracleAvailable(): boolean` checks that `process.env.ORACLE_PYTHON` is set.
    - `oracleRead(bytes: Uint8Array, ext: string): OracleResult`
    - `oracleWrite(plan: StitchPlan, ext: string): Uint8Array`
    - `describeOracle` is `describe.skipIf(!oracleAvailable())`.
  - `tools/inkstitch/run.sh <in.svg> <format> <out>` runs `${INKSTITCH:-/opt/inkstitch/bin/inkstitch} --extension=output --format=<format> <in.svg> > <out>`.

- [ ] **Step 1: Write the failing test** `oracle.test.ts`, inside `describeOracle('pyembroidery oracle')`:
  - Build a plan of 3 stitches and an end.
  - `oracleWrite(plan, 'dst')`, then `oracleRead(..., 'dst')`.
  - `expect(r.counts.stitch).toBe(3)` and `expect(r.bounds).toEqual([0, 0, 20, 10])`.
- [ ] **Step 2: Run** `ORACLE_PYTHON=tools/oracle/.venv/bin/python npm test -w @em/engine -- oracle`. Expected: FAIL (scripts missing).
- [ ] **Step 3: Implement the scripts.**
  - Run Python with `-I`.
  - Map pyembroidery command constants (`STITCH, JUMP, TRIM, COLOR_CHANGE, STOP, END`) to the string names.
  - `fetch-references.sh` runs:
    - `git clone --depth 1 --branch v3.3.0 https://github.com/inkstitch/inkstitch .reference/inkstitch`
    - `git clone --depth 1 --branch 1.5.1 https://github.com/EmbroidePy/pyembroidery .reference/pyembroidery`
  - Check the actual tag names with `git ls-remote --tags` and fix them if they differ.
- [ ] **Step 4: Find the SVG version metadata** in `.reference/inkstitch` (`grep -rn "inkstitch_svg_version" lib/`). Write `template.svg`: an mm-sized SVG with `xmlns:inkstitch="http://inkstitch.org/namespace"`, that metadata element at the current version, and one layer group `<g id="design" inkscape:groupmode="layer">`. Record the element and value in AGENTS.md. Never run Ink/Stitch on an SVG without this metadata: on a machine with a display it opens a blocking "unversioned SVG" dialog.
- [ ] **Step 5: Run** the test from Step 2. Expected: PASS. Also run `tools/inkstitch/run.sh tools/inkstitch/template.svg dst /tmp/t.dst`. Expected: exit 0 with no dialog.
- [ ] **Step 6: Commit** `test: add pyembroidery and Ink/Stitch oracle tooling`.

### Task 3: Core plan types, stats and AGENTS.md

**Files:**
- Create: `packages/engine/src/plan/types.ts` (exactly the interface block in the Roadmap), `packages/engine/src/plan/stats.ts`, `packages/engine/test/plan/stats.test.ts`, `AGENTS.md`
- Modify: `packages/engine/src/index.ts` (re-export the plan types and stats)

**Interfaces:**
- Produces, in `stats.ts`:
  - `countCommands(plan: StitchPlan): Record<Command, number>`
  - `planBounds(plan: StitchPlan): [number, number, number, number] | null` (stitch and jump records only; null if none)
  - `maxStitchLength(plan: StitchPlan): number`
  - `blockCount(plan: StitchPlan): number` (1 + color records, or 0 for no stitches)
  - `threadLengthsMM(plan: StitchPlan): number[]` (stitch distances per block, in mm)

- [ ] **Step 1: Write failing tests** in `stats.test.ts`:
  - `countCommands` on the fixture `[stitch(0,0), stitch(30,40), trim, color, jump(100,0), stitch(100,10), end]` gives `{stitch: 3, jump: 1, trim: 1, color: 1, stop: 0, end: 1}`.
  - `planBounds` gives `[0, 0, 100, 40]`.
  - `maxStitchLength` gives `50`: the 0,0 → 30,40 stitch. A stitch's length is the distance from the previous positioned record (stitch or jump), and color/trim records don't move the needle. Jumps themselves never count. Only the very first positioned record has no length.
  - `threadLengthsMM` gives `[5, 1]`.
  - `blockCount` gives `2`.
  - `planBounds({records: [], threads: []})` gives `null`.
- [ ] **Step 2: Run** `npm test -w @em/engine -- stats`. Expected: FAIL.
- [ ] **Step 3: Implement** `stats.ts`.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Write `AGENTS.md`** with these sections:
  - What this is (link the spec), with the legacy app credited
  - Repo map
  - Commands
  - Units and coordinate convention
  - The oracle contract: when to run the oracles, how to regenerate golden and reference files, never edit goldens by hand
  - Never-break rules: valid files for all 6 formats, no server, UI voice and strings module, the ui-changes log, font license tags
  - Porting rules: port faithfully, cite the source path, keep upstream names where practical
  - How to add a stage plan
- [ ] **Step 6: Commit** `feat(engine): core stitch plan types and stats; add AGENTS.md`.

---

## Stage 1: File formats

Port from `.reference/pyembroidery` (MIT). Read `EmbEncoder.py` and each writer/reader in full before its task. Every ported file starts with `// Ported from pyembroidery 1.5.1 <File>.py (MIT)`.

**File structure**

```
packages/engine/src/formats/
  encoder.ts          normalize + split moves per format limits (EmbEncoder subset)
  bytes.ts            little helpers: ByteWriter (u8/i16le/i32le/ascii/pad), ByteReader
  threads/pec.ts, threads/jef.ts, threads/hus.ts   brand palettes + nearestThread()
  exp.ts  dst.ts  pes.ts  pec.ts  jef.ts  vp3.ts  xxx.ts   write*/read* per format
  index.ts            FORMATS registry, writeEmbroidery, readEmbroidery, sanitizeLabel
packages/engine/test/formats/
  fixtures.ts         buildFixture(name) → StitchPlan (named fixtures below)
  <fmt>.test.ts       per-format unit tests
  roundtrip.test.ts   oracle round-trip matrix
  golden/<fixture>.<ext>   committed golden outputs
```

**Fixtures** (`fixtures.ts`, `buildFixture(name: FixtureName): StitchPlan`):
- `square`: one color, a 20 mm square in 2 mm stitches.
- `two-color-trim`: square, trim, color, square offset by +300,+0.
- `long-jump`: stitch at -500,-500, jump to +500,+500, stitch.
- `negative-offcenter`: all coordinates in [-900, -600].
- `same-color-twice`: two blocks with identical `rgb`.
- `many-colors`: 20 blocks with distinct colors.
- `empty`: `{records: [{x: 0, y: 0, cmd: 'end'}], threads: []}`.
- `single-stitch`: one stitch and end.
- `edge-commands`: trim first, color first, trim+trim, color right after trim, no final trim before end.
- `legacy-sample`: the legacy app's plan for heart + ring + "Sos" text (3 colors, ~4,900 stitches), loaded from `docs/review/2026-11-30/app_plan.json`. It's an array of `{x, y, t}` legacy records with `t` in stitch/jump/trim/color. Convert `t` to `cmd`, append `end`, and use threads `[blue [40,90,200], red [200,30,40], black [30,30,30]]`.

### Task 4: Encoder

**Files:** Create `packages/engine/src/formats/{encoder.ts,bytes.ts}`, `packages/engine/test/formats/{fixtures.ts,encoder.test.ts}`

**Interfaces:**
- Produces:
  - `interface EncodeOptions { maxStitch: number; maxJump: number; trimMode: 'command' | 'jumps' | 'none'; jumpsPerTrim?: number; colorMode: 'command' | 'stop' }`
  - `encode(plan: StitchPlan, opts: EncodeOptions): StitchRecord[]`
  - `ByteWriter` with `u8`, `u16le`, `i16le`, `u32le`, `i32le`, `ascii(s, len, pad=' ')`, `bytes()`.
  - `ByteReader` mirrors it.

- [ ] **Step 1: Write failing tests:**
  - `long-jump` with `maxJump: 121` produces only moves with `|dx|,|dy| ≤ 121`, and the final position is unchanged at 500,500.
  - A stitch of 300 units with `maxStitch: 121` is split into 3 equal stitches.
  - `edge-commands` normalizes: no leading trim, no leading color, consecutive trims collapse to one, color-after-trim keeps exactly one trim then the color, and a trim is inserted before end.
  - `trimMode: 'jumps', jumpsPerTrim: 3` turns each trim into 3 zero-sum jumps, matching pyembroidery's DST trim encoding (confirm the exact pattern from `EmbEncoder.py`).
  - Total stitch distance is preserved within 1 unit.
- [ ] **Step 2: Run** `npm test -w @em/engine -- encoder`. Expected: FAIL.
- [ ] **Step 3: Implement** `encode` (the subset of `EmbEncoder.transcode` covering these behaviors; the rest of EmbEncoder stays unported) and `bytes.ts`.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): stitch encoder with move splitting and command normalization`.

### Task 5: EXP and DST

**Files:** Create `formats/exp.ts`, `formats/dst.ts`, `formats/label.ts` (`sanitizeLabel`, so format files never import `index.ts` and there are no import cycles), `formats/index.ts` (start of the registry, re-exporting `sanitizeLabel`), and tests `exp.test.ts` and `dst.test.ts`

**Interfaces:**
- Consumes: `encode`, `ByteWriter`/`ByteReader` (Task 4).
- Produces:
  - `writeEXP(plan): Uint8Array`, `readEXP(bytes): StitchPlan`
  - `writeDST(plan): Uint8Array`, `readDST(bytes): StitchPlan`
  - `sanitizeLabel(name: string | undefined, max: number): string`: NFKD, strip non-printable-ASCII, trim, fallback "Untitled", truncate to `max`.

- [ ] **Step 1: Write failing tests:**
  - For `square` and `two-color-trim`, `readX(writeX(f))` has the same stitch positions (exact, integer units) and the same `countCommands` for stitch, trim and color.
  - The DST header is exactly 512 bytes, starting with `LA:`, with `ST:`/`CO:`/`+X:`/`-X:`/`+Y:`/`-Y:` matching the stats.
  - `sanitizeLabel("José's towel 💖", 16)` gives `"Jose's towel"`: the apostrophe is printable ASCII, so it stays. `sanitizeLabel("", 16)` gives `"Untitled"`. A 60-character name is truncated to 16.
  - The DST header label field is 16 characters, space-padded.
- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement**, ported from `ExpWriter.py`/`ExpReader.py` and `DstWriter.py`/`DstReader.py`, using pyembroidery's per-format encoder settings (max stitch/jump, trim handling) through `encode`.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): EXP and DST read/write`.

### Task 6: Thread palettes

**Files:** Create `formats/threads/{pec.ts,jef.ts,hus.ts,nearest.ts}` and `test/formats/threads.test.ts`

**Interfaces:**
- Produces:
  - `PEC_THREADS`, `JEF_THREADS`, `HUS_THREADS: ReadonlyArray<{rgb: RGB; name: string; catalog: string} | null>`, ported from `EmbThreadPec.py`, `EmbThreadJef.py` and `EmbThreadHus.py`. Keep the index positions, since files store indices.
  - `nearestThreadIndex(rgb: RGB, table, exclude?: Set<number>): number`, using the same distance function pyembroidery uses (`EmbThread.find_nearest_color_index`).

- [ ] **Step 1: Write failing tests:**
  - Pure red `[255, 0, 0]` maps to the same PEC and JEF indices that pyembroidery picks. Compute the expected values once with the oracle and hard-code them in the test.
  - `exclude` skips indices.
  - No table entry is undefined except the deliberate `null` slots.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** by copying the palettes from the pyembroidery source with a script. Don't hand-type them.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): brand thread palettes and nearest-color matching`.

### Task 7: PES v6 (with PEC)

**Files:** Create `formats/pec.ts`, `formats/pes.ts`, `test/formats/pes.test.ts`

**Interfaces:**
- Consumes: Tasks 4–6.
- Produces:
  - `writePES(plan): Uint8Array` (PES version 6 with a PEC block, as pyembroidery's `PesWriter` does with version 6)
  - `readPES(bytes): StitchPlan`
  - `writePEC` and `readPEC` (internal, exported for tests)

- [ ] **Step 1: Write failing tests:**
  - `readPES(writePES(two-color-trim))` keeps stitch positions and command counts.
  - The file starts with `#PES0060`.
  - The PEC label is `"LA:" + sanitizeLabel(name, 16)`.
  - `same-color-twice` produces 2 blocks, with 2 color entries in the PES thread list and the PEC color index list.
  - `many-colors` produces 20 blocks with valid PEC indices (1..64).
  - Thread RGBs read back from the PES section equal the input RGBs. PES v6 stores RGB, unlike PEC-only files.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement**, ported from `PesWriter.py` (v6 path), `PecWriter.py` (including `PecGraphics` thumbnails) and the matching readers.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): PES v6 and PEC read/write`.

### Task 8: JEF

**Files:** Create `formats/jef.ts`, `test/formats/jef.test.ts`

**Interfaces:**
- Produces: `writeJEF(plan): Uint8Array`, `readJEF(bytes): StitchPlan`

- [ ] **Step 1: Write failing tests:**
  - Round-trip `two-color-trim`, and the trim count read back by the oracle equals 1. The legacy writer dropped trims; pin that it no longer does.
  - The hoop code in the header is chosen from the design extents the same way pyembroidery chooses it.
  - `same-color-twice` keeps 2 blocks.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** from `JefWriter.py`/`JefReader.py`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): JEF read/write with trims`.

### Task 9: VP3 and XXX

**Files:** Create `formats/vp3.ts`, `formats/xxx.ts`, and tests `vp3.test.ts`, `xxx.test.ts`

**Interfaces:**
- Produces: `writeVP3`/`readVP3`, `writeXXX`/`readXXX`, all `(plan) => Uint8Array` / `(bytes) => StitchPlan`.

- [ ] **Step 1: Write failing tests:** round-trip `square` and `two-color-trim` for both formats, comparing positions and counts. VP3 thread RGBs survive the round-trip.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** from `Vp3Writer.py`/`Vp3Reader.py` and `XxxWriter.py`/`XxxReader.py`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): VP3 and XXX read/write`.

### Task 10: Format registry

**Files:** Modify `formats/index.ts`. Create `test/formats/registry.test.ts`

**Interfaces:**
- Produces:
  - `FORMATS: Record<FormatId, { ext: string; label: string; write(plan: StitchPlan): Uint8Array; read(bytes: Uint8Array): StitchPlan; storesColors: boolean }>`
  - `writeEmbroidery(fmt, plan)`, `readEmbroidery(fileName, bytes)`: the extension is matched case-insensitively. An unknown extension throws `UnsupportedFormatError` with the extension in its message.

Labels:

| Format | Label |
|---|---|
| exp | Bernina (.EXP) |
| pes | Brother / Baby Lock (.PES) |
| jef | Janome / Elna (.JEF) |
| vp3 | Husqvarna Viking / Pfaff (.VP3) |
| xxx | Singer (.XXX) |
| dst | Most machines (.DST) |

`storesColors` is false for exp and dst, true for the rest.

- [ ] **Step 1: Write failing tests:**
  - `readEmbroidery('A.PES', writeEmbroidery('pes', f))` works.
  - `readEmbroidery('a.foo', ...)` throws `UnsupportedFormatError`.
  - All 6 ids are present with the labels above.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the registry, re-exported from `packages/engine/src/index.ts`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): embroidery format registry`.

### Task 11: Oracle round-trip matrix and golden files

**Files:** Create `test/formats/roundtrip.test.ts`, `test/formats/golden.test.ts`, `test/formats/golden/*`, and `scripts/update-goldens.ts` (run with `npm run goldens -w @em/engine`)

**Interfaces:**
- Consumes: `FORMATS`, `buildFixture`, `oracleRead`, `oracleWrite`.

- [ ] **Step 1: Write the matrix test** (`describeOracle`). For every fixture × every format:
  - `oracleRead(writeEmbroidery(fmt, f), ext)` matches the fixture: stitch positions within 1 unit after the same normalization, stitch count exact, trims and colors exact (DST/EXP compare trims as pyembroidery decodes them), bounds within 1 unit.
  - `empty` and `single-stitch` must not throw anywhere: our writer, our reader, or pyembroidery.
  - `negative-offcenter` and `long-jump` bounds match.
  - Also, for each format, `readEmbroidery(oracleWrite(f, ext))` (pyembroidery's bytes, read by our reader) matches the fixture the same way. That proves our readers handle files written by real software.
- [ ] **Step 2: Run** `ORACLE_PYTHON=... npm test -w @em/engine -- roundtrip`. Expected: PASS, or failures that point at real writer bugs. Fix those in the owning format file and rerun until green.
- [ ] **Step 3: Write `golden.test.ts`.** Byte-for-byte comparison of `writeEmbroidery` output against `golden/<fixture>.<ext>` for `square`, `two-color-trim` and `legacy-sample`. Exclude the JEF date field and any other timestamp bytes. Note in the test which offsets are masked and why.
- [ ] **Step 4: Generate goldens** with `npm run goldens -w @em/engine`. Inspect each with `tools/oracle/read_pattern.py` (counts and bounds look right), then commit them. `update-goldens.ts` refuses to run unless `--yes` is passed, and prints a diff summary.
- [ ] **Step 5: Run** the full `npm test` with and without `ORACLE_PYTHON`. Expected: PASS. Oracle tests are skipped when it isn't set.
- [ ] **Step 6: Commit** `test(engine): format round-trip matrix against pyembroidery and golden files`. Push and confirm the CI oracle job is green.

**Stage 1 exit:** all of Tasks 4–11 green in CI. Then write `docs/superpowers/plans/<date>-stage-2-geometry-basic-stitches.md` with superpowers:writing-plans, starting from `.reference/inkstitch/lib/stitches/running_stitch.py`, `lib/stitches/utils/` and `lib/elements/stroke.py`.

---

## Later stage notes (scope for the stage plans)

These pin the decisions later stage plans must respect. They aren't tasks yet.

**Stage 2:**
- GEOS loader `loadGeometry(): Promise<Geom>`, with the JSTS fallback behind the same interface. Choose by Playwright WebKit memory test.
- Path flattening tolerance 0.05 mm.
- Running/bean stitch and lock stitches ported from Ink/Stitch's `lib/stitches/` and `lib/stitch_plan/`.
- The comparison harness `compareToInkstitch(svgFixture)` produces a metrics diff (stitches ±10%, trims ≤ Ink/Stitch + tolerance, max stitch length, coverage) and a side-by-side PNG under `test-artifacts/`.
- Reference outputs are generated with `tools/inkstitch/run.sh` and committed under `packages/engine/test/corpus/<case>/inkstitch.json`.

**Stage 3:**
- Port `lib/elements/satin_column.py` and `lib/stitches/` satin helpers.
- Add an angle-continuity metric: the max angle change between consecutive zigzags on a smooth curve. The legacy 45° steps must fail it.

**Stage 4:**
- Port `lib/stitches/auto_fill.py` (graph routing) and `fill.py`.
- Pin the review finding: a single heart has 0 trims, and no trim comes from pull compensation moving endpoints.

**Stage 5:**
- Font bundle script `scripts/build-fonts.ts`: reads `.reference/inkstitch/fonts/src/*` (or `/opt/inkstitch/fonts/src`), decompresses `.xz`, and emits `fonts/<id>/{font.json,glyphs.json,LICENSE}` plus a catalog with `license` and `commercialUse: boolean`.
- The NC tag string is "Personal use only".
- Default "Add words" font: the closest "Sews best" match to Fredoka. Each template font swap is logged.
- Legacy fonts: fontkit outlines → algorithm 7. Below the font's min size, show the warning.

**Stage 6:**
- `DesignDoc` mirrors legacy object types (`text`, `shape`, `bitmap`, pen shapes, `stitches`) with a `version` field.
- `importLegacyV1(json)` handles RLE bitmaps.
- Fabric presets are copied from legacy `FABRICS` and mapped to ported parameters in `fabric-map.ts`, with the mapping table documented in AGENTS.md.
- `toInkstitchSvg` must reopen in Ink/Stitch (round-trip test through `run.sh`).

**Stage 7–8:**
- Feature checklist `docs/parity-checklist.md` generated from legacy (every element id, panel and template), ticked as UI lands.
- Visual diffs via Playwright screenshots of legacy vs new at 1280×800 and 390×844.
- Machine/hoop data in `apps/web/src/data/machines.ts` with source URLs per hoop.

**Stage 9:**
- Port the legacy raster helpers (`kmeans`, `mergeSmall`, `kuwahara`, `detectBackground`, and so on) into `packages/engine/src/picture/` with unit tests.
- Tracing cache keyed by `bitmap.id + bitmap.version`.
- Review page `apps/web/review.html` (dev only), showing the corpus next to Nathan's Ink/Stitch versions.
- Corpus images copied from `/mnt/smb/Etsy` only with Nathan's OK.

**Stage 10:**
- vite-plugin-pwa with precached shell and runtime caching for fonts and wasm.
- Update prompt string: "A new version is ready. Tap to refresh."
- Pages workflow (`actions/deploy-pages`).
- Launch checklist: parity 100%, all CI green, offline e2e, repo public, Pages URL live, sew-out kit (name, monogram, picture in EXP and PES with printed thread lists) delivered.
