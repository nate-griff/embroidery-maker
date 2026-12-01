# Stage 2: Geometry and Basic Stitches Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn SVG stroke paths into a finished, tied-off stitch plan that matches Ink/Stitch v3.3.0's running and bean stitch output. Also prove that the GEOS geometry module loads in Node, Chromium and WebKit.

**Architecture:** Everything lives in `packages/engine` (pure TS, no DOM or Node in `src`).
- Geometry: an SVG path parser with transforms, flattening to polylines in millimetres, and a lazy GEOS-wasm wrapper for the satin and fill stages.
- Stitches: ports of Ink/Stitch's `running_stitch.py` (even running stitch, bean stitch, repeats), `lock_stitch.py` (tie-ins and tie-offs), the stroke element's stitch-group logic, and `stitch_plan.py` (color blocks, ties, jumps). The output is the existing `StitchPlan` in 0.1 mm.
- Checking: a committed Ink/Stitch reference corpus and a comparison harness that runs in plain `npm test`.

**Tech Stack:** TypeScript 6, Vitest 5, geos-wasm 3.1.1 (GEOS 3.13, LGPL-3.0-or-later, dynamic import only), fast-xml-parser (engine devDependency, test fixtures only), @playwright/test (web devDependency). Ink/Stitch v3.3.0 runs locally only, to generate references.

**Spec:** `docs/superpowers/specs/2026-11-30-embroidery-maker-design.md`, §6.1 and §6.2 items 3, 5 and 6, and §8.2 and §8.3. The roadmap's Stage 2 scope and notes are in `docs/superpowers/plans/2026-11-30-embroidery-maker-rebuild.md` ("Roadmap" and "Later stage notes"). Read `AGENTS.md` first. Its "Deliberate deviations" table and error contract bind this stage.

## Global Constraints

- License: GPL-3.0-or-later. Every ported file starts with `// Ported from Ink/Stitch v3.3.0 <exact upstream path> (GPL-3)`. Upstream source is in `.reference/inkstitch/`.
- Engine `src` stays Node-free and DOM-free. It runs in a Web Worker. The existing ESLint bans and `types: []` tsconfig enforce this.
- Units: geometry and stitch code work in **millimetres** (floats), y down, with the origin at the hoop centre. Only `assemblePlan` converts to the `StitchPlan`'s **0.1 mm** units (×10, no rounding; the encoder rounds).
- Path flattening tolerance defaults to **0.05 mm** (spec §6.1).
- Ink/Stitch defaults to port verbatim:
  - running stitch length `[2.5]` mm, tolerance `0.2` mm (minimum 0.01), repeats `1` (minimum 1), bean repeats `[0]`
  - corner split at a turn of more than 45° with `min_len = 2 × tolerance`
  - lock stitch `half_stitch` at both start and end, with absolute scale `0.7` mm and percent scale `100`
  - collapse length `3.0` mm, minimum stitch length `0.1` mm
- Geometry inputs must be finite. Non-finite input throws `InvalidPlanError` (existing, `src/errors.ts`). Malformed SVG path data throws the new `InvalidPathError`. Neither may hang.
- GEOS is loaded only through `loadGeometry()`, which dynamic-imports `geos-wasm`. Nothing imports `geos-wasm` statically. The main web bundle stays at or under about 1 MB gzipped, excluding the GEOS chunk.
- Ink/Stitch never runs in CI. References are generated locally with `tools/inkstitch/run.sh` (headless; it refuses SVGs without the version-4 metadata) and committed.
- All new tests run in plain `npm test`. Oracle-gated (`describeOracle`) tests are only for pyembroidery cross-checks.

## Review Focus

These are inputs the spec implies but no feature test naturally covers. Each has a pinned test in the task that owns it.

1. **Degenerate strokes:** an empty `d`, a single `M`, zero-length segments and repeated identical points. Expect no exception and no stitch group for that subpath (we deliberately do not copy Ink/Stitch's invented 1-px line). Tested in Task 7.
2. **Messy real-world path data:** `M10-5`, `1e-3`, `.5.5`, implicit repeated commands, compact arc flags (`a1 1 0 01 10 10`), zero-radius arcs, lowercase relative commands after `Z`, and garbage such as `M 10 L`. Expect a correct parse, or `InvalidPathError`, and never a hang. Tested in Task 1.
3. **Sharp corners and micro-zigzags:** expect a stitch on each corner sharper than 45°, no stitch longer than `max(stitchLength) + 0.001` mm, and no non-lock stitch of 0.1 mm or less after assembly. Stitch count must not blow up on a 0.05 mm zigzag. Tested in Tasks 5 and 8.
4. **Closed paths and gaps:** a closed `Z` path ends on its start point with no duplicate stitch. A same-colour gap at or under 3 mm is sewn straight across with no tie. A gap over 3 mm gets a tie-off, trim, jump and tie-in. Tested in Task 8.
5. **Large inputs:** a 5,000-segment polyline stitches in under 200 ms and a 200-path design assembles in under 500 ms in Node. A UI worker must stay responsive. Tested in Tasks 5 and 8.

---

## File structure

```
packages/engine/src/
  errors.ts                      (modify: add InvalidPathError)
  geometry/
    point.ts                     Pt type and vector helpers
    transform.ts                 SVG transform parsing, matrix maths
    svgPath.ts                   SVG path data → subpaths (lines and cubics)
    flatten.ts                   subpaths → polylines (mm) at a tolerance
    geos.ts                      loadGeometry(): Promise<Geom> (lazy geos-wasm)
  stitches/
    runningStitch.ts             port of lib/stitches/running_stitch.py (even, bean)
  stitchPlan/
    types.ts                     Stitch, StitchGroup, LockSpec, LockType
    lockStitch.ts                port of lib/stitch_plan/lock_stitch.py
    assemble.ts                  port of lib/stitch_plan/stitch_plan.py (+ trim policy)
  elements/
    stroke.ts                    port of lib/elements/stroke.py (running and manual)
  index.ts                       (modify: export the public API below)
packages/engine/test/
  geometry/{transform,svgPath,flatten,geos}.test.ts
  stitches/runningStitch.test.ts
  stitchPlan/{lockStitch,assemble}.test.ts
  elements/stroke.test.ts
  corpus/
    <case>/input.svg, <case>/inkstitch.json
    loadFixture.ts, compare.ts, corpus.test.ts
packages/engine/scripts/update-inkstitch-refs.ts
apps/web/e2e/{geos.html, geos-smoke.ts, geos.spec.ts}, apps/web/playwright.config.ts
scripts/check-bundle.mjs
```

---

### Task 1: SVG path parsing and transforms

**Files:**
- Create: `packages/engine/src/geometry/point.ts`, `src/geometry/transform.ts`, `src/geometry/svgPath.ts`
- Modify: `packages/engine/src/errors.ts` (add `InvalidPathError`, exported from `src/index.ts`)
- Test: `packages/engine/test/geometry/transform.test.ts`, `test/geometry/svgPath.test.ts`

**Interfaces:**
- Produces:
  - `type Pt = { x: number; y: number }`, plus helpers `add`, `sub`, `scale`, `dot`, `cross`, `len`, `dist`, `unit`, `angle` (`(p: Pt) => number`, radians, `atan2(y, x)`) and `lerp`
  - `type Matrix = [a, b, c, d, e, f]` (SVG order)
  - `parseTransform(s: string): Matrix`, covering `matrix`, `translate`, `scale`, `rotate` (with an optional centre), `skewX`, `skewY` and lists
  - `multiply(m1, m2): Matrix`
  - `applyMatrix(m: Matrix, p: Pt): Pt`
  - `type Segment = { kind: 'line'; to: Pt } | { kind: 'cubic'; c1: Pt; c2: Pt; to: Pt }`
  - `interface Subpath { start: Pt; segments: Segment[]; closed: boolean }`
  - `parsePath(d: string): Subpath[]`
  - `transformSubpaths(sp: Subpath[], m: Matrix): Subpath[]`
  - `class InvalidPathError extends Error`, with `name = 'InvalidPathError'`

- [ ] **Step 1: Write failing tests.**
  - `parsePath('M10-5L20,0')` gives one subpath starting at `{x:10,y:-5}` with one line to `{x:20,y:0}`.
  - `'m1 1 2 0 0 2z'` gives an implicit relative lineto pair, with `closed: true`.
  - A relative command after `z` starts from the closed subpath's start point.
  - `'M0 0 H10 V10 h-10 z'` gives 3 lines plus closing.
  - Both `'M0 0 Q 5 10 10 0 T 20 0'` and `'S'` after `C` reflect control points correctly. Assert the exact cubic control points (a quadratic converts to a cubic with control points at 2/3).
  - `'M0 0 a5 5 0 01 10 0'` (compact flags) gives cubics whose endpoint is `{10,0}`, and every flattened point (via `flattenSubpaths` in Task 2, or by sampling the cubic) lies within 0.01 of the circle of radius 5 centred at `(5,0)`.
  - A zero-radius arc becomes a line.
  - `.5.5`, `1e-3` and `-1E+2` tokenize correctly.
  - `parsePath('')` returns `[]`.
  - `parsePath('M 10 L')`, `'L 1 1'` (no initial M) and `'M 1 x'` throw `InvalidPathError`.
  - A 200 KB random garbage string throws or returns within 50 ms.
  - `parseTransform`:
    - `'translate(10) scale(2)'` applied to `(1,1)` gives `(12,2)`
    - `'rotate(90 10 10)'` applied to `(20,10)` gives `(10,20)`, within 1e-9
    - `'matrix(1,0,0,1,5,6)'`
    - an empty string gives the identity
    - `'skewX(45)'`
  - `transformSubpaths` maps every point, including cubic control points.
- [ ] **Step 2: Run** `npm test -w @em/engine -- geometry`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement.** Write a hand-rolled tokenizer following the SVG 1.1 path grammar. Arcs convert to cubics using the standard endpoint-to-centre conversion, with segments of at most 90° each. Non-finite numbers throw `InvalidPathError`.
- [ ] **Step 4: Run** the tests. Expected: PASS. Also run lint and typecheck.
- [ ] **Step 5: Commit** `feat(engine): SVG path parsing and transforms`.

### Task 2: Flattening

**Files:**
- Create: `packages/engine/src/geometry/flatten.ts`
- Test: `packages/engine/test/geometry/flatten.test.ts`

**Interfaces:**
- Consumes: `Subpath`, `Segment` and `Pt` (Task 1).
- Produces:
  - `flattenSubpath(sp: Subpath, toleranceMM = 0.05): Pt[]`, which includes the start point and repeats the start point at the end when `closed`
  - `flattenSubpaths(sps: Subpath[], toleranceMM = 0.05): Pt[][]`

- [ ] **Step 1: Write failing tests.**
  - A line subpath returns exactly its vertices.
  - For an S-curve cubic, the max distance from any point on the true curve (sampled at 1,000 t values) to the polyline is ≤ 0.05.
  - A closed square returns 5 points, with the last equal to the first.
  - Tolerance 0.01 gives more points than 0.05.
  - A degenerate cubic (all control points equal) returns 2 points without infinite recursion.
  - Non-finite tolerance or a tolerance ≤ 0 throws `RangeError`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** adaptive de Casteljau subdivision. Stop when both control points are within the tolerance of the chord. Cap recursion depth at 16.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): flatten paths to polylines`.

### Task 3: GEOS loader (Node)

**Files:**
- Create: `packages/engine/src/geometry/geos.ts`
- Modify: `packages/engine/package.json` (dependency `geos-wasm@3.1.1`, pinned exactly) and `src/index.ts`
- Test: `packages/engine/test/geometry/geos.test.ts`

**Interfaces:**
- Produces:
  - `loadGeometry(): Promise<Geom>`. It is memoized: concurrent and repeated calls resolve to the same instance.
  - `interface Geom` with these members. `GeomHandle` is an opaque branded number, valid until disposed:
    - `polygon(shell: Pt[], holes?: Pt[][]): GeomHandle`
    - `lineString(pts: Pt[]): GeomHandle`
    - `area(h): number` and `length(h): number`
    - `buffer(h, distance: number): GeomHandle`
    - `union`, `difference` and `intersection`, each `(a, b): GeomHandle`
    - `isValid(h): boolean` and `makeValid(h): GeomHandle`
    - `interpolate(h, distance: number): Pt` and `project(h, p: Pt): number`
    - `rings(h): Pt[][]`. For a polygon this is the exterior then the holes; for a line it is one ring of coordinates. A multi geometry is flattened in order.
    - `dispose(...hs): void`
    - `version: string`
- Ruling: JSTS is not implemented now. The spec allows it only if GEOS proves impractical on iOS Safari, and Task 4 decides that. If Task 4 fails on WebKit, the implementer stops and reports.

- [ ] **Step 1: Write failing tests.**
  - `version` starts with `'3.13'`.
  - A unit square has area 1.
  - `buffer(lineString([(0,0),(10,0)]), 1)` has an area within 1% of `20 + π`.
  - The union of two overlapping squares has area 7 (2×2 squares overlapping by 1×1).
  - `interpolate` at 5 on a 10-long line gives `(5,0)`, and `project` returns 5.
  - A bowtie polygon gives `isValid` false, and `makeValid` then gives a valid geometry with an area of 2 × 0.25 for the unit bowtie.
  - Two concurrent `loadGeometry()` calls return the same object.
  - 10,000 create/buffer/dispose cycles finish under 5 s, and `rings` returns finite numbers. This is the leak/perf guard.
  - Non-finite coordinates passed to `polygon` or `lineString` throw `InvalidPlanError`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** on geos-wasm's C API (`GEOSGeom_createLinearRing`, `GEOSBuffer`, and so on), with coordinate sequences built through the module heap. Free every temporary pointer. `import('geos-wasm')` sits inside `loadGeometry` only. Add a header line noting geos-wasm is LGPL-3.0-or-later and dynamically loaded.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): lazy GEOS geometry loader`.

### Task 4: GEOS in real browsers, plus the bundle guard

**Files:**
- Create: `apps/web/e2e/geos.html`, `apps/web/e2e/geos-smoke.ts` (a module Worker that imports `loadGeometry` and runs the stress test), `apps/web/e2e/geos.spec.ts` and `apps/web/playwright.config.ts`
- Create: `scripts/check-bundle.mjs`
- Modify:
  - `apps/web/package.json`: devDependency `@playwright/test`, script `"e2e": "playwright test"`
  - `apps/web/vite.config.ts`: add `e2e/geos.html` as an extra build input only when `process.env.E2E` is set, so the production build is unchanged
  - root `package.json`: script `"check:bundle": "node scripts/check-bundle.mjs"`
  - `.github/workflows/ci.yml`:
    - a new `e2e` job that runs `npx playwright install --with-deps chromium webkit` and `npm run e2e -w @em/web`
    - in `check`, `npm run check:bundle` after the build
  - `.gitignore`: add `test-results/`, `playwright-report/` and `test-artifacts/`

**Interfaces:**
- Consumes: `loadGeometry` (Task 3).
- Produces: the page posts `{ ok: boolean; version: string; ops: number; ms: number; error?: string }` from the worker to `window.__geos`.

- [ ] **Step 1: Write the failing Playwright spec.** It runs in both Chromium and WebKit projects. It serves the page via Vite with `E2E=1`, through the `webServer` config. Within 60 s it waits for `window.__geos` and asserts:
  - `ok === true`
  - `version` starts with `'3.13'`
  - `ops === 2000`. The stress test is 2,000 iterations of: build a 100-vertex circle polygon, buffer it by 0.5, union it with the previous result, dispose.
  - A second page load in the same context also succeeds.
- [ ] **Step 2: Run** `E2E=1 npm run e2e -w @em/web`. Expected: FAIL (page missing). WebKit may need `npx playwright install webkit` locally. If it can't be installed locally (system deps need sudo), run Chromium locally and rely on the CI `e2e` job for WebKit. Say which in the report.
- [ ] **Step 3: Implement** the page, the worker and the config.
- [ ] **Step 4: Write `scripts/check-bundle.mjs`.**
  - After `npm run build`, it gzips each JS asset in `apps/web/dist/assets`.
  - It fails if any chunk other than the one containing GEOS (identify it by the string `GEOSversion` in its contents) is over 1,048,576 bytes gzipped.
  - It fails if the GEOS chunk is referenced from `index.html` directly, since that would mean it isn't lazy.
- [ ] **Step 5: Run** `npm run build && npm run check:bundle` and the e2e spec. Expected: PASS. Push and confirm all three CI jobs (`check`, `oracle`, `e2e`) are green, both Playwright projects included. **If WebKit fails** on memory or loading: stop, report the failure output, and don't start a JSTS fallback without a controller ruling.
- [ ] **Step 6: Commit** `test(web): GEOS loads in Chromium and WebKit workers; bundle-size guard`.

### Task 5: Running stitch and bean stitch

**Files:**
- Create: `packages/engine/src/stitches/runningStitch.ts`
- Test: `packages/engine/test/stitches/runningStitch.test.ts`

**Interfaces:**
- Consumes: `Pt` and its helpers (Task 1).
- Produces. These are ported from `lib/stitches/running_stitch.py`, keeping upstream names in camelCase:
  - `class AngleInterval`, with `allAngles`, `fromBall`, `fromSegment`, `containsAngle`, `containsPoint`, `intersect` and `cutSegment`
  - `cutSegmentWithAngle`, `cutSegmentWithCircle`
  - `takeStitch(start, points, idx, stitchLength, tolerance): [Pt | null, number | null]`
  - `stitchCurveEvenly(points, stitchLength: number[], tolerance, pos = 0): [Pt[], number]`
  - `pathToCurves(points: Pt[], minLen: number): Pt[][]`
  - `evenRunningStitch(points: Pt[], stitchLength: number[], tolerance: number): Pt[]`. This is the `adapt_to_length=True` path.
  - `beanStitch(stitches: Pt[], repeats: number[]): Pt[]`
  - `repeatPasses(stitches: Pt[], repeats: number): Pt[]`. Every other pass is reversed, as in `Stroke.running_stitch`.
- Not ported now (YAGNI, revisit in Stage 4): `stitch_curve_evenly_strict`, `random_running_stitch`, `split_segment_*`, `zigzag_stitch`.

- [ ] **Step 1: Write failing tests.**
  - A straight 10 mm line with length `[2.5]` and tolerance 0.2 gives 5 points, evenly spaced at 2.5 within 1e-6.
  - A 10.5 mm line gives `ceil(10.5/2.5) = 5` stitches of 2.1 mm. That is the even adaptation.
  - An L-shaped polyline with a 90° corner has a stitch exactly on the corner. `pathToCurves` splits it into 2 curves.
  - A 0.05 mm-amplitude zigzag polyline (200 vertices over 20 mm) gives ≤ 10 stitches with tolerance 0.2.
  - Each stitch along a sampled S-curve polyline lies within the tolerance (0.2) of the polyline, and every consecutive stitch distance is ≤ 2.5 + 0.001.
  - Pattern `[2, 3]` alternates the stitch lengths.
  - `beanStitch([a,b,c], [1])` returns `[a,b,a,b,c,b,c]`. `beanStitch` with `[0,1]` repeats only every second stitch. With `[0]` it returns the input unchanged.
  - `repeatPasses(s, 2)` returns `s` followed by reversed `s`, and `repeatPasses(s, 3)` has 3 passes.
  - The upstream test vectors: transcribe 2 or 3 cases by running the Python functions from `.reference/inkstitch` once, in a scratch venv, or by hand from the algorithm. Assert our points within 1e-6.
  - **Performance:** a 5,000-segment random-walk polyline stitches in under 200 ms.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** a faithful port. Keep upstream comments where they explain non-obvious maths (the Zhao–Saalfeld sleeve, and the `+ 0.000001` rounding correction).
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): running and bean stitch (port of Ink/Stitch running_stitch.py)`.

### Task 6: Lock stitches

**Files:**
- Create: `packages/engine/src/stitchPlan/types.ts`, `src/stitchPlan/lockStitch.ts`
- Test: `packages/engine/test/stitchPlan/lockStitch.test.ts`

**Interfaces:**
- Consumes: `Pt` (Task 1), and `parsePath` plus `flattenSubpaths` (Tasks 1–2), for the SVG lock shapes.
- Produces:
  - `type Stitch = Pt & { lock?: true }`. This replaces Ink/Stitch's `'lock_stitch'` tag.
  - `type LockType = 'half_stitch' | 'arrow' | 'back_forth' | 'bowtie' | 'cross' | 'star' | 'simple' | 'triangle' | 'zigzag'`
  - `interface LockSpec { type: LockType; scalePercent: number; scaleMM: number }`
  - `const DEFAULT_LOCK: LockSpec = { type: 'half_stitch', scalePercent: 100, scaleMM: 0.7 }`
  - `lockStitches(stitches: Pt[], pos: 'start' | 'end', lock: LockSpec): Stitch[]`
  - `interface StitchGroup { color: Thread; stitches: Stitch[]; lockStart: LockSpec | null; lockEnd: LockSpec | null; trimAfter?: boolean; stopAfter?: boolean; forceLock?: boolean; minJumpLengthMM?: number }`. `Thread` comes from `plan/types.ts`.
- Port notes:
  - Copy the lock definitions verbatim from `lib/stitch_plan/lock_stitch.py`. `half_stitch` is a RelativeLock `"0 0.5 1 0.5 0"`, `back_forth` is an AbsoluteLock `"1 1 -1 -1"`, and the rest are SVGLocks with their path strings.
  - SVG lock paths are in millimetres, scaled by `scalePercent/100`. Upstream scales by PIXELS_PER_MM and our units are already mm.
  - RelativeLock:
    - its length is clamped to [0.5, 1.5] mm
    - it skips stitches ≤ 0.5 mm, with up to 15 tries
    - the fallback direction is (1, 0) with length `0.5 × 25.4 / 96` mm, upstream's 0.5 px converted
    - the end lock drops its first path point
  - `custom` is not ported, because it has no UI.

- [ ] **Step 1: Write failing tests.**
  - `half_stitch` at the start of `[(0,0),(2,0),(4,0)]` gives `[(0,0),(0.75,0),(1.5,0),(0.75,0),(0,0)]`: the direction length 2 is clamped to 1.5, then scaled by the pattern `0 0.5 1 0.5 0`. Every point is flagged `lock: true`.
  - The end `half_stitch` mirrors that from the last stitch, without repeating it.
  - The first stitch ≤ 0.5 mm away gets skipped for direction.
  - A single-stitch input uses the fallback direction.
  - `back_forth` with `scaleMM` 0.7 produces offsets at ±0.7 and ±1.4 along the path.
  - Each SVG lock (`arrow` … `zigzag`), at the start of a path heading in +x and then +y, is rotated so its direction segment aligns with the first stitch. Its stitch count matches upstream's path point count minus 2. Every point is within 3 × scale of the first stitch.
  - `scalePercent: 200` doubles the extents.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): lock stitches (port of Ink/Stitch lock_stitch.py)`.

### Task 7: Stroke element

**Files:**
- Create: `packages/engine/src/elements/stroke.ts`
- Test: `packages/engine/test/elements/stroke.test.ts`

**Interfaces:**
- Consumes: `evenRunningStitch`, `beanStitch` and `repeatPasses` (Task 5); `StitchGroup`, `LockSpec` and `DEFAULT_LOCK` (Task 6); `flattenSubpaths` (Task 2).
- Produces:
  - `interface StrokeParams { method: 'running' | 'manual'; stitchLengthMM: number[]; toleranceMM: number; repeats: number; beanRepeats: number[]; lockStart: LockSpec | null; lockEnd: LockSpec | null; forceLock: boolean; minJumpLengthMM?: number }`
  - `const DEFAULT_STROKE: StrokeParams = { method: 'running', stitchLengthMM: [2.5], toleranceMM: 0.2, repeats: 1, beanRepeats: [0], lockStart: DEFAULT_LOCK, lockEnd: DEFAULT_LOCK, forceLock: false }`
  - `stitchStroke(polylines: Pt[][], params: StrokeParams, color: Thread): StitchGroup[]`. Each polyline becomes one group, as in upstream's `for path in self.paths`.
- Behaviour, from `Stroke.to_stitch_groups` and `running_stitch`:
  - Clamp stitch lengths to ≥ 0.01 and tolerance to ≥ 0.01. Repeats is `max(1, repeats)`.
  - Running stitch, then `repeatPasses`, then `beanStitch` if any bean repeat is greater than 0.
  - Manual stitch: the stitches are the polyline points. Locks are `null` unless `forceLock`. Bean repeats still apply.
  - Validate params: non-finite or empty `stitchLengthMM` throws `InvalidPlanError`.
  - **Deliberate deviation:** a polyline with fewer than 2 distinct points produces no group. Upstream invents a 1-px line. Add this row to the AGENTS.md deviations table in this task.

- [ ] **Step 1: Write failing tests.**
  - A 10 mm line with defaults gives one group of 5 stitches with `lockStart` and `lockEnd` equal to `DEFAULT_LOCK`.
  - `repeats: 3` gives 3 passes, with stitch count 3 × 5.
  - `beanRepeats: [1]` gives the tripled pattern.
  - Manual mode gives the stitches equal to the input points and null locks. Manual with `forceLock` keeps the locks.
  - Two polylines give 2 groups.
  - Review Focus 1: polylines `[]`, `[[p]]`, `[[p,p,p]]` and `[[p, p+1e-12]]` each give `[]` with no throw. A mixed input keeps only the valid group.
  - `stitchLengthMM: [NaN]` throws `InvalidPlanError`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Add the AGENTS.md deviation row.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): stroke element to stitch groups`.

### Task 8: Plan assembly

**Files:**
- Create: `packages/engine/src/stitchPlan/assemble.ts`
- Modify: `packages/engine/src/index.ts` (export `assemblePlan`, `stitchStroke`, `DEFAULT_STROKE`, `DEFAULT_LOCK`, `parsePath`, `parseTransform`, `transformSubpaths`, `flattenSubpaths`, `loadGeometry` and the types), and `AGENTS.md`
- Test: `packages/engine/test/stitchPlan/assemble.test.ts`

**Interfaces:**
- Consumes: `StitchGroup` and `lockStitches` (Task 6), and `StitchPlan` and `Thread` (`plan/types.ts`).
- Produces:
  - `interface AssembleOptions { collapseLenMM?: number /* 3.0 */; minStitchLenMM?: number /* 0.1 */; disableTies?: boolean; trimLongJumps?: boolean /* true */ }`
  - `assemblePlan(groups: StitchGroup[], opts?: AssembleOptions): StitchPlan`. Records are in 0.1 mm, there is one thread per block, and `'color'` records sit between blocks.
- Port of `stitch_groups_to_stitch_plan` plus `ColorBlock.filter_duplicate_stitches`, with these choices:
  - Empty groups are skipped.
  - A tie-in starts with a `'jump'` record to its first point, as upstream does.
  - **Trim policy (spec §6.2.6, a deliberate deviation):** when a same-colour gap exceeds the collapse length (or the group's `minJumpLengthMM`, or `forceLock` applies), upstream ties off and jumps. We also emit a `'trim'` record before the jump when `trimLongJumps` is true. That matches the legacy app's "trim instead of a visible jump" behaviour. A colour change gets no extra trim (machines trim at colour changes, and the encoder handles that).
  - `trimAfter` gives tie-off then `'trim'`. `stopAfter` gives tie-off then `'stop'`. Both force a tie-in for the next group.
  - The duplicate filter drops a non-lock stitch within `minStitchLenMM` of the previous kept stitch, skipping records after a jump, trim, stop or colour change, as upstream does.
  - A trailing empty colour block is removed.
  - No groups at all returns `{ records: [], threads: [] }`. We don't exit like upstream.
  - Add the trim-policy row to the AGENTS.md deviations table.

- [ ] **Step 1: Write failing tests.**
  - One group of a 10 mm line, red:
    - records are jump, the 5 lock-in stitches, the stitches, then the lock-out stitches
    - exactly one thread
    - no `trim` and no `color`
    - coordinates are ×10 (a stitch at 2.5 mm reads 25)
  - Two red groups 2 mm apart: no tie between them. The second group's first stitch follows directly, with no jump.
  - Two red groups 5 mm apart: tie-off, `trim`, `jump`, tie-in. With `trimLongJumps: false`, the same sequence has no `trim`.
  - Red then blue: tie-off, `color`, jump, tie-in, and 2 threads.
  - `trimAfter` and `stopAfter` sequences.
  - `disableTies` gives no lock stitches.
  - Review Focus 3: after assembly, no non-lock consecutive stitch pair is within 0.1 mm or less.
  - Review Focus 4:
    - A closed square path (from `stitchStroke`) ends on its start point with no duplicate consecutive record.
    - The 2 mm and 5 mm gap cases above cover the gap rule.
  - `[]` returns an empty plan.
  - The plan passes `validatePlan` and `writeEmbroidery('exp', plan)` without throwing.
  - **Performance:** 200 groups of 50 stitches assemble in under 500 ms.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Export the public API, and update AGENTS.md (the deviations rows, plus a short "Stitch engine (Stage 2)" section in the repo map).
- [ ] **Step 4: Run** the full engine suite, lint and typecheck. Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): stitch plan assembly with ties, jumps and trims`.

### Task 9: Ink/Stitch reference corpus

**Files:**
- Create: `packages/engine/test/corpus/<case>/input.svg` for each case below, `packages/engine/test/corpus/<case>/inkstitch.json`, `packages/engine/test/corpus/loadFixture.ts`, and `packages/engine/scripts/update-inkstitch-refs.ts`
- Modify:
  - `packages/engine/package.json`: devDependency `fast-xml-parser`, script `"inkstitch-refs": "node scripts/update-inkstitch-refs.ts"`
  - `AGENTS.md`: how to regenerate references

**Interfaces:**
- Consumes: `parsePath`, `parseTransform`, `transformSubpaths` and `flattenSubpaths` (Tasks 1–2), and `StrokeParams` and `DEFAULT_STROKE` (Task 7).
- Produces:
  - `loadFixture(caseName: string): { strokes: { polylines: Pt[][]; params: StrokeParams; color: Thread }[] }`. Paths come in document order, with group transforms composed.
  - Inkstitch attributes are mapped to `StrokeParams`:
    - `inkstitch:running_stitch_length_mm` (space-separated)
    - `inkstitch:running_stitch_tolerance_mm`
    - `inkstitch:repeats`
    - `inkstitch:bean_stitch_repeats`
    - `inkstitch:stroke_method` (`running_stitch` or `manual_stitch`)
    - `inkstitch:lock_start`, `inkstitch:lock_end`
    - `inkstitch:lock_start_scale_mm`, `inkstitch:lock_end_scale_mm`, `inkstitch:lock_start_scale_percent`, `inkstitch:lock_end_scale_percent`
    - `inkstitch:force_lock_stitches`
    - `inkstitch:ties` (0 means both, 1 before, 2 after, 3 neither)
  - The colour comes from `style` `stroke:` as hex. It asserts the fixture is 100 mm × 100 mm with `viewBox="0 0 100 100"`, so 1 user unit is 1 mm. It translates by (−50, −50) to hoop-centre coordinates.
  - `inkstitch.json` holds `{ "records": [[x, y, cmd], ...], "threads": ["#rrggbb", ...], "generator": "Ink/Stitch v3.3.0 csv" }`. Units are 0.1 mm, centred on the bounding-box centre as Ink/Stitch writes them.
- Cases. Each starts from `tools/inkstitch/template.svg`, all strokes are `stroke-width:0.3`, and each `input.svg` has a one-line comment saying what it tests:
  1. `line`: one straight 80 mm line.
  2. `s-curve`: a cubic S-curve.
  3. `circle`: a closed circle made of 4 arcs.
  4. `corners`: a sharp zigzag polyline with 30°–120° turns.
  5. `gap-short`: two same-colour subpaths 2 mm apart.
  6. `gap-long`: two same-colour subpaths 20 mm apart.
  7. `two-colors`: red then blue paths.
  8. `bean`: an S-curve with `bean_stitch_repeats="1"`, plus a line with `"0 1 2"`.
  9. `repeats`: a line with `repeats="3"`.
  10. `stitch-length`: a curve with length `"1.5"` and tolerance `"0.1"`, plus a line with `"2 3"`.
  11. `locks`: three lines with lock types `arrow`/`zigzag` (percent 150), `back_forth` (1.0 mm) and `ties="3"`.
  12. `manual`: a `manual_stitch` polyline.
  13. `transforms`: a path inside `<g transform="translate(10,5) rotate(30)">`.
- Script: `update-inkstitch-refs.ts [--yes] [case...]` refuses to run without `--yes`. For each case it runs `tools/inkstitch/run.sh <input.svg> csv <tmp>`, parses the CSV rows (`"*",idx,TYPE,x,y`, with types STITCH, JUMP, TRIM, COLOR_CHANGE, STOP and END, mapped to our command names), and writes `inkstitch.json`. It prints a summary of the counts per case. It exits with a clear message when `/opt/inkstitch` is missing.

- [ ] **Step 1: Write failing tests** in `corpus.test.ts` (the loader part): every case directory has both files; `loadFixture` returns finite polylines and the expected stroke count per case; attributes map correctly for `bean`, `repeats`, `locks` and `manual`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Write the fixtures, loader and script.** Generate references with `npm run inkstitch-refs -w @em/engine -- --yes`. This runs Ink/Stitch headless, locally only. Read through every JSON summary: no case may be empty, and `two-colors` must have 2 threads.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `test(engine): Ink/Stitch running-stitch reference corpus`.

### Task 10: Comparison harness (the Stage 2 exit gate)

**Files:**
- Create: `packages/engine/test/corpus/compare.ts`
- Modify: `packages/engine/test/corpus/corpus.test.ts`, `AGENTS.md` (the tolerance table and how to read artifacts)

**Interfaces:**
- Consumes: `loadFixture` (Task 9), `stitchStroke` (Task 7) and `assemblePlan` (Task 8).
- Produces:
  - `compareToInkstitch(caseName: string): ComparisonResult`
  - `interface ComparisonResult { case: string; ours: Metrics; ink: Metrics; hausdorffMM: number; pass: boolean; failures: string[] }`
  - `interface Metrics { stitches: number; breaks: number; colors: number; maxStitchMM: number; boundsMM: [number, number, number, number] }`
- Metric definitions:
  - **stitches**: the number of `stitch` records.
  - **breaks**: same-colour transitions where one or more jump or trim records sit between two stitch records. The leading jump of a block doesn't count.
  - **colors**: the number of blocks.
  - **maxStitchMM**: the longest move between consecutive stitch records, not counting moves across a jump or trim.
  - **boundsMM**: computed after both plans are re-centred on their own stitch bounding-box centre. Ink/Stitch writes bounding-box-centred files.
  - **hausdorffMM**: the symmetric Hausdorff distance between the two stitch polylines per colour block, sampled every 0.1 mm, taking the max over blocks.
- Tolerances (starting values; record any tuning, with its reason, in AGENTS.md):
  - stitches within ±10% of Ink/Stitch
  - breaks ≤ Ink/Stitch's breaks
  - colors equal
  - maxStitchMM ≤ max(Ink/Stitch's max, max stitch length param) + 0.05
  - each bound within 0.5 mm
  - hausdorffMM ≤ 0.4
- Artifact: for every case, write `packages/engine/test-artifacts/<case>.svg` (gitignored). It shows ours on the left and Ink/Stitch on the right, with stitches as polylines in thread colours, jumps dashed grey, and the metrics as text. **Deviation from the roadmap note:** it is SVG, not PNG, which avoids a native canvas dependency, and browsers show it directly.

- [ ] **Step 1: Write the failing test.** `corpus.test.ts` runs `it.each` over all 13 cases and asserts `result.pass`. On failure it prints `failures`. A unit test of `compare.ts` checks that a plan compared with itself passes with Hausdorff 0. A copy with every other stitch dropped fails the stitch-count check.
- [ ] **Step 2: Run** `npm test -w @em/engine -- corpus`. Expected: FAIL first. Then fix real porting bugs in the owning `src` file (with a focused regression test there) until it passes. Never loosen a tolerance to make a case pass without a recorded reason. If a case is off because of a deliberate deviation in the AGENTS.md table, encode it as a commented per-case expectation in `corpus.test.ts`.
- [ ] **Step 3: Run** the full engine suite, lint, typecheck and build. Expected: PASS, with pristine output. Open 2 or 3 artifacts and look at them.
- [ ] **Step 4: Commit** `test(engine): Ink/Stitch comparison harness; running-stitch corpus passes`. Push, and confirm the `check`, `oracle` and `e2e` CI jobs are all green.

**Stage 2 exit:** all 13 corpus cases pass in CI. GEOS loads in Node (Task 3) and in Chromium and WebKit (Task 4). The bundle guard is green. Then write the Stage 3 plan (satin columns) with superpowers:writing-plans, starting from `.reference/inkstitch/lib/elements/satin_column.py`.
