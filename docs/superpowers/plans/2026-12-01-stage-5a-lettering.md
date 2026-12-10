# Stage 5a: Lettering ("Sews best" fonts) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn text into stitch plans with a curated bundle of Ink/Stitch v3.3.0 lettering fonts, laid out as `Font.render_text` does (kerning, spacing, alignment, back-and-forth, trims, positional monogram glyphs, text along a path), within the existing Ink/Stitch tolerances on a text corpus.

**Architecture:** (1) A local-only builder in `packages/engine/scripts/` replays Ink/Stitch's font loading (xz, svg-version migration, transform baking with inkex's 6-digit rounding, viewBox correction, baseline, min_x, `_set_style`, classification, kerning pruning, licence checks), verifies every glyph against a Python dump from upstream's `FontVariant`, and writes a pre-classified JSON bundle to `apps/web/public/fonts/inkstitch/`. (2) Pure TS in `packages/engine/src/lettering/`: `loadFont`, `layoutText`, and `renderText`, which returns ordinary engine elements in mm for `stitchElements` (promoted from the test harness) and `assemblePlan`. Lettering adds no stitch algorithm (L§0).

**Tech Stack:** TypeScript 6, Vitest 5, geos-wasm 3.1.1. Local only: `xz`, Python 3 with inkex 1.4.1 and `tools/inkstitch/trace/requirements.txt`, Ink/Stitch v3.3.0 at `/opt/inkstitch` (fonts in `fonts/src`, source in `.reference/inkstitch`).

**Spec:** `docs/superpowers/specs/2026-11-30-embroidery-maker-design.md` §6.2, §6.4, §8, §10; the roadmap Stage 5 row and notes. **Port reference: `docs/superpowers/research/2026-12-01-inkstitch-lettering.md`, cited L§n** (its top defines FO, FV, GL, UP, ND, TAP…). Read `AGENTS.md` first. Every L§8 recommendation is accepted; 5b is deferred (end of plan).

## Global Constraints

- GPL-3.0-or-later. Ported files start `// Ported from Ink/Stitch v3.3.0 <exact upstream path> (GPL-3)`; the inkex emulation starts `// Ported from inkex 1.4.1 <path> (GPL-2.0-or-later)`.
- Engine `src` stays DOM-free and Node-free; public API in float **mm**, y down. Glyph data is **px** until `renderText` applies `mm = originMM + scale × PX × px` (`PX = 25.4 / 96`). Spacing options are mm, converted with `PIXELS_PER_MM` before scaling (FO:300, 426, 487). Glyph `*_mm` params are never scaled (L§2.6).
- The builder lives in `packages/engine/scripts/` (not the roadmap's root `scripts/`) to reuse `parsePath`, `fast-xml-parser`, Vitest and the typecheck (`tsconfig.test.json` includes `scripts`). Builder tests: `test/fontBuild/`; runtime tests: `test/lettering/`.
- Bundle: `apps/web/public/fonts/inkstitch/<id>/{font.json,glyphs.json,LICENSE}` plus `catalog.json`. Vite serves `public/` as is; Stage 8 fetches fonts lazily. **Touch no other `apps/web` file** (`vite.config.ts`, `index.html`, manifest, service worker: Stage 10 is on another branch; Stage 8 owns the UI). Stage 10's runtime cache for `fonts/` covers the bundle; vite-plugin-pwa's default precache globs (`**/*.{js,wasm,css,html}`) do not. Test-only fonts, pruned to their cases' glyphs, live in `packages/engine/test/corpus/text-fonts/<id>/`.
- NC tag: exactly `Personal use only` (`PERSONAL_USE_TAG`). Default font `caffeine_KOR`. Defaults: `backAndForth` false, `trimOption` 0, `align` 'left', spacings 0, `scale` 1. Colour sort not ported.
- Not bundled: `medium_font`, `small_font`, rtl/vertical/non-Latin fonts, fonts with unported content. The builder fails loudly; it never skips silently.
- Errors: non-finite input → `InvalidPlanError`; malformed bundle → new `InvalidFontError`; GEOS → `Error("GEOS <op> failed")`; nothing hangs.
- Python, `xz` and Ink/Stitch never run in CI or `npm test`; outputs are committed and in `.prettierignore`; generators refuse to write without `--yes`.
- Upstream quirks that change output are ported with `// upstream quirk:`; every deviation gets an AGENTS.md deviations row. Every task is TDD and commits to `main`.

## Review Focus

1. **Characters the font lacks** (accents, emoji, CJK, lowercase that an upper-only font can't map): the default glyph as Ink/Stitch renders it (an advance only when it is `' '`), each missing character once in a `missing-glyphs` warning, no throw. Tasks 8 and 10.
2. **Pasted text:** CRLF, lone `\r`, U+2028, tabs, leading/trailing/doubled spaces, empty lines, empty or all-space text. Python `splitlines`/`strip`/`split(" ")` semantics; empty text gives no elements and no warning. Tasks 8 and 9.
3. **Bad numbers:** scale 0, negative, NaN, 100; NaN spacing; negative letter spacing. Non-finite or ≤ 0 scale and non-finite spacing throw `InvalidPlanError`; out-of-range scale stitches with a warning; overlapping glyphs stitch. Task 10.
4. **Positional glyphs on odd words:** `"()"` in a font with `.init`/`.fina` glyphs, one letter, four letters in a three-letter monogram. Upstream walks to negative indices and raises; expect a result. Task 8.
5. **Bad paths for arched text:** shorter than the text, zero length, one glyph with `stretch` (upstream divides by zero), several lines without GEOS. Clamping plus `path-too-short`, no NaN; `InvalidPlanError` only for under 2 points, a non-finite point, or several lines without `geom`. Task 11.

---

### Task 1: inkex path and transform emulation

Ink/Stitch serialises glyph paths and correction transforms through inkex's `"{:.6g}"` (inkex `paths/interfaces.py:143`, `transforms.py:605-617`), rounding glyph geometry up to three times on load (FV `_apply_transforms`, GL `_process_group`, GL `_move_to_origin`); `get_correction_transform` round-trips a string (`lib/svg/path.py:58-87`).

**Files:** Create `packages/engine/scripts/fonts/inkex.ts`. Test `packages/engine/test/fontBuild/inkex.test.ts`.

**Interfaces:**
- Produces:
  - `pyFormatG6(x: number): string`: Python `'{:.6g}'`, ties half to even on the exact binary value (JS `toPrecision` rounds ties up).
  - `type InkMatrix = [number, number, number, number, number, number]`; `parseInkTransform(s)` (`''` → identity), `composeInk(a, b)`, `invertInk(m)`, `formatInkTransform(m)` (inkex `__str__`: `''`, `translate`, `scale`, `rotate` or `matrix`, `.6g`), `correctionTransform(t) = invertInk(parseInkTransform(formatInkTransform(invertInk(t))))` (GL:73).
  - `class InkPath`: `static parse(d)`, `toAbsolute()`, `transform(m)` (H/V → L; arcs stay arcs), `toString()`, `toSuperpath(): Superpath`, `boundingBox(): [minX, minY, maxX, maxY]`.
  - `type Superpath = [Pt2, Pt2, Pt2][][]` (`[handleIn, point, handleOut]`); `superpathToD(sp)`: absolute M/L/C/Z, shortest round-trip numbers, handle-free segments as `L`, a closing node equal to the start as `Z`.

- [ ] **Step 1: Write failing tests** (values from Python inkex 1.4.1):
  - `pyFormatG6`: `10.03125 → '10.0312'`, `10.09375 → '10.0938'`, `1.2345678e-05 → '1.23457e-05'`, `-0 → '-0'`, `1234567 → '1.23457e+06'`, `123456.5 → '123456'`, `100 → '100'`, `0.1 → '0.1'`, `2.5e-05 → '2.5e-05'`.
  - `formatInkTransform(invertInk(parseInkTransform('scale(3.779528)')))` is `'scale(0.264583, 0.264583)'`; `correctionTransform` of that scale has `[0]` = `3.77953232067064` (±1e-12); `translate(10.03125, 0)` prints `'translate(10.0312, 0)'`.
  - `'m 1 1 l 2 0 h 3 v 4 z'` absolute is `'M 1 1 L 3 1 H 6 V 5 Z'`; `'M 1 1 H 6 V 5'` under `translate(1,1)` is `'M 2 2 L 7 2 L 7 6'`.
  - `'M 0 0 A 5 5 0 0 1 10 0'` under `scale(2,1)` is `'M 0 0 A 10 5 0 0 1 20 0'`; under `rotate(30)`, `'M 0 0 A 5 5 0 0 1 8.66025 5'`.
  - Superpath of `'M 0 0 L 10 0 A 5 5 0 0 1 20 0'`: 5 nodes; node 1 `[[10,0],[10,0],[10,-1.7863279495408175]]`; node 2 point `[12.499999999999998, -4.330127018922192]`; node 4 point `[20, -1.2246467991473533e-15]` (±1e-12).
  - Superpath of `'M 0 0 L 10 0 L 10 10 Z'`: 4 nodes, last `[[0,0],[0,0],[0,0]]`; `superpathToD` returns the input.
  - Superpath of `'M 1 1 Q 3 5 5 1 T 9 1'` in `.6g`: `M 1 1 C 2.33333 3.66667 3.66667 3.66667 5 1 C 6.33333 -1.66667 7.66667 -1.66667 9 1`.
  - `'M 0 0 C 0 10 10 10 10 0'` bounding box `[0, 0, 10, 7.5]`.
- [ ] **Step 2: Run** `npm test -w @em/engine -- fontBuild/inkex`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** after reading inkex `paths/*.py` and `transforms.py` in full; the tie test uses the double's exact decimal expansion (BigInt).
- [ ] **Step 4: Run.** Expected: PASS. Lint and typecheck.
- [ ] **Step 5: Commit** `feat(fonts): inkex path and transform emulation for the font builder`.

### Task 2: Font SVG to raw glyphs; glyph-dump oracle

**Files:** Create `packages/engine/scripts/fonts/svgFont.ts`, `tools/inkstitch/lettering/wxstub.py`, `tools/inkstitch/lettering/dump_glyphs.py`. Test `test/fontBuild/svgFont.test.ts`.

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `interface RawNode { tag: string; attrs: Record<string, string>; children: RawNode[] }` (names as written, e.g. `inkstitch:satin_column`).
  - `readFontSvg(xml): { svgVersion: number /* 0 if absent */; root: RawNode; viewBoxTransform: InkMatrix }` (viewBox written `"scale(%f, %f)"` and parsed back, `svg/units.py`:132-156).
  - `interface RawCommand { symbol: string; target: string /* element id */; x: number; y: number }`; `interface RawGlyph { name; width; minX; baseline; bbox: [number, number, number, number]; group: RawNode; commands: RawCommand[] }`.
  - `extractGlyphs(svg): RawGlyph[]`, document order, L§1.4 steps 2-7 exactly, every serialisation through Task 1. `name` follows `GlyphLayer-`, NFC. `bbox` (after the move) and `width` exclude connectors.
  - `dump_glyphs.py --yes <font_dir> <variant> <out.json>`: imports `wxstub` (L§6.1) and `tools/inkstitch/trace/inkstitch_env`, loads `FontVariant`; per glyph `{name, width, min_x, baseline, bbox, elements, commands}`, with each glyph copied into `tools/inkstitch/template.svg`, `Font._set_style` applied, and per element of `nodes_to_elements(iterate_nodes(glyph))` its `type`, `node_id`, `superpath`, `inkstitch:*` attributes, `color` and command target points (L§6.3).

- [ ] **Step 1: Write failing tests** on inline SVG:
  - `height="100"`, no viewBox, `baseline` guide at `position="0,80"`, `GlyphLayer-A` with `transform="translate(10.03125,0)"` holding `M 0 0 L 5 0 L 5 -10`: `minX` 10.0312, `width` 5 (±1e-12), `baseline` 20, path `M 0 -20 L 5 -20 L 5 -30`.
  - `width="100mm" height="100mm" viewBox="0 0 100 100"`, `M 1 0 L 2 0`: `minX` and `width` 3.77953 (±1e-12); moved path starts at x 0.
  - A `use` of `#inkstitch_ending_point` at (12, 3) with connector `connection-start="#u1"`, `connection-end="#p1"`: one command `{symbol: 'ending_point', target: 'p1'}` at the moved position; the connector is not in `width`.
  - `GlyphLayer-Th` → `Th`; decomposed `é` → NFC; layers keep order. No metadata → `svgVersion` 0; `<inkstitch:inkstitch_svg_version>3` → 3.
- [ ] **Step 2: Run** `npm test -w @em/engine -- fontBuild/svgFont`. Expected: FAIL.
- [ ] **Step 3: Implement**, write the Python files, and check locally with a scratch script that `extractGlyphs` + `toSuperpath` matches `dump_glyphs.py` (`width`, `min_x`, `baseline`, every superpath point, within 1e-9 px) for `caffeine_KOR`, `dejavufont` (viewBox), `initials_XL` (93 arcs) and `circular_3letters_monogram` (commands).
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(fonts): font SVG glyph extraction and the glyph-dump oracle`.

### Task 3: Migration, style, classification; bundle types

**Files:** Create `packages/engine/src/lettering/bundle.ts`, `packages/engine/scripts/fonts/migrate.ts`, `classify.ts`. Test `test/fontBuild/classify.test.ts`.

**Interfaces:**
- Consumes: Task 2; `satinParamsFromAttributes`, `fillParamsFromAttributes`, `isTruthyParam`.
- Produces in `src/lettering/bundle.ts` (types and constants only):
  ```ts
  export const FONT_BUNDLE_VERSION = 1;
  export const PERSONAL_USE_TAG = 'Personal use only';
  export type BundleVariant = 'ltr' | 'rtl';
  export type FontGroup = 'bold-sans' | 'serif' | 'script' | 'monogram' | 'small';
  interface ElementBase { d: string /* M/L/C/Z, glyph px */; color: string /* #rrggbb */; attrs: Record<string, string>; trimAfter?: true; stopAfter?: true }
  export type BundleElement =
    | (ElementBase & { kind: 'stroke' | 'fill' })
    | (ElementBase & { kind: 'satin'; startingPoint?: [number, number]; endingPoint?: [number, number] });
  export interface BundleGlyph { name: string; width: number; minX: number; baseline: number; bbox: [number, number, number, number]; elements: BundleElement[] }
  // Arrays: glyph order matters (FV:160-162) and JS reorders integer-like keys.
  export interface GlyphsFile { bundleVersion: 1; fontId: string; variants: { ltr: BundleGlyph[]; rtl?: BundleGlyph[] } }
  export interface FontMeta { bundleVersion: 1; id: string; name: string; description: string; keywords: string[]; license: string; commercialUse: boolean; noDerivatives: boolean; originalFont: string; originalFontUrl: string; reversible: boolean; letterCase: '' | 'upper' | 'lower'; defaultGlyph: string; leadingPx: number; wordSpacingPx: number; horizAdvX: Record<string, number>; horizAdvXDefault: number | null; kerning: Record<string, number> /* "<left> <right>" → px */; minScale: number; maxScale: number; sizeMM: number }
  export interface CatalogEntry { id: string; name: string; group: FontGroup; license: string; commercialUse: boolean; tag: typeof PERSONAL_USE_TAG | null; sizeMM: number; minScale: number; maxScale: number; letterCase: '' | 'upper' | 'lower'; reversible: boolean; glyphCount: number; bytes: number }
  export interface Catalog { bundleVersion: 1; inkstitchVersion: '3.3.0'; defaultFont: string; fonts: CatalogEntry[] }
  ```
- `migrateElementAttrs(node, fromVersion, isFill, isSatin): void`: UP `_update_to_one`…`_update_to_four` above `fromVersion` (L§1.6).
- `class FontBuildError extends Error` (message names font, variant, glyph, node id).
- `classifyGlyph(glyph, svgVersion): BundleElement[]`: inherited computed style, migration, `_set_style` (FO:359-370), `iterate_nodes` + `node_to_elements` (L§2.5, L§3.1); `d = superpathToD(InkPath.parse(d).toSuperpath())`; `trim`/`stop` commands or `trim_after`/`stop_after` set the flags (EL:770-773); satin `starting_point`/`ending_point` set the points (L§3.3). Throws `FontBuildError` for a clip-path, `fill_method` ≠ `tatami_fill`, `stroke_method` ∉ {`running_stitch`, `manual_stitch`}, `satin_method` ∉ {`satin_column`, `e_stitch`, `s_stitch`, `zigzag`}, a start/end command on a non-satin, an unknown command, a non-path shape, or a colour not `#rgb`/`#rrggbb`/`black white red green blue`.

- [ ] **Step 1: Write failing tests** (inline glyphs; params read through the engine's readers):
  - Version 1, two-subpath `satin_column="true"` → one `satin` with `startAtNearestPoint` and `endAtNearestPoint` false; version 4 keeps both true.
  - Version-3 fill without `max_stitch_length_mm` → `maxStitchLengthMM === 3`; `fill_method="auto_fill"` → `'tatami_fill'`; `auto_fill="false"` throws `FontBuildError`.
  - One-subpath satin with `stroke-width:3mm` → `stroke` (L§2.5).
  - `fill:#ff0000;stroke:none` → `fill` `'#ff0000'`; fill plus satin with `stroke_first="true"` → `['satin', 'fill']`; no style → `fill` `'#000000'`.
  - Pattern-marker and `display:none` paths yield nothing; nested groups come out post-order.
  - `trim_after="true"` and a trim command each give `trimAfter`; a satin `starting_point` gives `startingPoint` at the moved command position.
  - Each unported case throws a `FontBuildError` naming the glyph.
  - Locally: `caffeine_KOR`, `circular_3letters_monogram`, `allegria55` match the dump's type, attributes, colour and command points.
- [ ] **Step 2: Run** `npm test -w @em/engine -- fontBuild/classify`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(fonts): migrate and classify glyph elements into bundle types`.

### Task 4: Metadata, kerning, licences, overrides, curated list

**Files:** Create `packages/engine/scripts/fonts/{meta,license,overrides,curated}.ts`. Test `test/fontBuild/meta.test.ts`, `license.test.ts`.

**Interfaces:**
- Consumes: Task 3 types.
- Produces:
  - `readFontJson(text): RawFontJson`: BOM stripped; FO:160-202 defaults (L§1.2).
  - `pruneKerning(pairs, glyphNames)`: for each ordered pair (a, b), `pairs['a b'] ?? pairs[a + b] ?? 0` (FO:481-493), kept as `'a b'` when non-zero.
  - `normaliseLicense(field)`: `SIL Open Font License v1.1`/`… 1.1` → `SIL Open Font License v1.1`; `SCC-BY-SA 4.0` → `CC BY-SA 4.0`; `SCC-BY-SA 2.5` → `CC BY-SA 2.5`; `SCC-BY-ND 4.0` → `CC BY-ND 4.0`; `CC BY-NC-SA 4.0` kept; `Public Domain`/`Mublic Domain` → `Public Domain`; else `FontBuildError`.
  - `scanLicenseText(text): { nc; nd; gpl }` (`NonCommercial|BY-NC|\bNC\b`, `NoDerivatives|BY-ND|\bND\b`, `GPL`); `resolveLicense(id, field, text): { license; commercialUse; noDerivatives }`: `LICENSE_OVERRIDES[id]` wins, else the normalised field decides and any scan disagreement throws.
  - `overrides.ts`: `LICENSE_OVERRIDES = {}`; `AUTHOR_BUG_OVERRIDES = [{ font: 'milli_marif_bold', variant: 'ltr', glyph: '2', strip: 'stop_after', reason: 'author bug: a stop inside a digit (L§5.4)' }]`; `applyAuthorBugOverrides(font, variant, glyphs)` strips attribute and flag, throws when an entry matches nothing.
  - `curated.ts`: `DEFAULT_FONT_ID = 'caffeine_KOR'`; `CURATED: { id; group: FontGroup }[]` (L§5.4, 38): bold-sans `caffeine_KOR barstitch_bold tt_masters tt_directors manga_impact milli_marif_bold excalibur_KOR dinomouse72 bluenesia_satin geneva_rounded`; serif `violin_serif roman_ags apex_simple_AGS chicken_little dejavufont`; script `magnolia_KOR pacificlo mam_script stebor_AGS auberge_marif amitaclo chopin sacramarif`; monogram `initials_medium initials_XL invercelia circular_3letters_monogram emilio_20 kum_tsoan_AGS`; small `glacial_tiny caffeine_tiny magnolia_small pacificlo_tiny excalibur_small chicken_little_small apex_simple_small_AGS bathaus_FI_Small emilio_20_simple_small`. `TEST_FONTS = [{ id: 'apesplit', glyphs: 'ABE' }, { id: 'chicken_scratch', glyphs: 'ab' }]`.

- [ ] **Step 1: Write failing tests:**
  - `readFontJson('﻿{}')`: `leading` 100, `horiz_adv_x_space` 20, `default_glyph` `'�'`, `min_scale` 1.
  - `pruneKerning({'A V': -5, 'AV': -9, 'V A': 0, 'Th e': 2, 'XY': 3}, ['A', 'V', 'Th', 'e'])` → `{'A V': -5, 'Th e': 2}`; `{'AV': -9}` → `{'A V': -9}`.
  - Every normalisation row; `'MIT'` throws.
  - `resolveLicense('x', 'SIL Open Font License v1.1', 'CC BY-NC-SA 4.0')` throws; `('x', 'CC BY-NC-SA 4.0', 'Attribution-NonCommercial-ShareAlike')` → `commercialUse: false`; `'SCC-BY-ND 4.0'` → `noDerivatives: true`, `commercialUse: true`.
  - `CURATED`: 38 unique ids, includes `DEFAULT_FONT_ID`, excludes `medium_font`, `small_font`.
  - The override strips `stopAfter` and `inkstitch:stop_after` from glyph `2`; without glyph `2` it throws.
- [ ] **Step 2: Run** `npm test -w @em/engine -- fontBuild/meta fontBuild/license`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(fonts): font metadata, kerning pruning, licences and the curated list`.

### Task 5: Build CLI, verification, committed bundle

**Files:** Create `packages/engine/scripts/fonts/buildFont.ts`, `packages/engine/scripts/build-fonts.ts`, generated `apps/web/public/fonts/inkstitch/**` and `packages/engine/test/corpus/text-fonts/**`. Modify `packages/engine/package.json` (`"build-fonts": "node scripts/build-fonts.ts"`), `.prettierignore`, AGENTS.md (repo map; "Lettering font bundle" section: rebuild command, Python setup, what verification checks, never hand-edit). Test `test/fontBuild/buildFont.test.ts`, `test/lettering/bundle.test.ts`.

**Interfaces:**
- Consumes: Tasks 1-4.
- Produces:
  - `buildFont(dir, id, opts?: { onlyGlyphs?: string }): { meta: FontMeta; glyphs: GlyphsFile; licenseText: string }`: reads `font.json`, `LICENSE`, `ltr.svg`, and `rtl.svg` when reversible and present (plain or `.xz` via `xz -dc`). Throws `FontBuildError` for `auto_satin`, a non-`ltr` `text_direction` or `default_variant`, or a failing glyph. `onlyGlyphs` keeps glyphs spelled only with those characters, plus the default glyph.
  - `build-fonts.ts --yes [--font <id>...]`: builds `CURATED` and `TEST_FONTS`, **verifies each shipped variant against `dump_glyphs.py`** (names and order, `width`, `minX`, `baseline`, `bbox`, and per element kind, colour, attributes, command points and superpath points within 1e-9 px), writes nothing if any font fails, then writes `font.json`, minified `glyphs.json`, `LICENSE` and `catalog.json` (`tag` = `PERSONAL_USE_TAG` iff not `commercialUse`; `bytes` = glyphs.json size) and prints a size table.

- [ ] **Step 1: Write failing tests.**
  - `buildFont` on a temporary uncompressed dir: reversible ships both variants; non-reversible ships `ltr` only; `auto_satin: true` and `text_direction: 'rtl'` throw.
  - `bundle.test.ts` (CI): catalog ids equal `CURATED`, `defaultFont` `'caffeine_KOR'`; every font has three files, `bundleVersion` 1, a normalised licence, non-empty LICENSE; `tag === PERSONAL_USE_TAG` iff `commercialUse === false`; `milli_marif_bold` glyph `2` has no `stopAfter`.
- [ ] **Step 2: Run** `npm test -w @em/engine -- fontBuild/buildFont lettering/bundle`. Expected: FAIL.
- [ ] **Step 3: Implement, then run** `npm run build-fonts -w @em/engine -- --yes`. Every font must verify; a curated font with unported content is reported, never dropped. Report the size table.
- [ ] **Step 4: Run** tests, lint, typecheck. Expected: PASS.
- [ ] **Step 5: Commit** `feat(fonts): build and verify the Sews best font bundle`.

### Task 6: Satin starting and ending point commands

**Files:** Modify `packages/engine/src/elements/satin.ts`, `src/satin/endpoints.ts`, AGENTS.md (the "starting_point/ending_point not read" deviation row: the bundle now supplies them via `SatinContext`; the corpus loader still ignores them). Test `test/elements/satin.test.ts`.

**Interfaces:**
- Produces: `SatinContext` gains `startCommandPoint?: Pt`, `endCommandPoint?: Pt` (mm). Per SC:1946-1967 a command point replaces the nearest-point start or end whatever `startAtNearestPoint`/`endAtNearestPoint` say; either end is dropped within 5 px of the centre line's end. `endPoint(geo, candidate: Pt): Pt | null`. The work budget counts command points as ends. Non-finite points throw `InvalidPlanError`.

- [ ] **Step 1: Write failing tests** on a 20 × 4 mm satin (rails y = ±2, x 0 → 20, nearest-point flags false): `startCommandPoint (10, 0)` → first stitch (10, 0) ±1e-9; `endCommandPoint (5, 2)` → last stitch (5, 2) ±1e-9; `endCommandPoint (19.5, 0)` → stitches equal the no-context result; `startCommandPoint (NaN, 0)` throws `InvalidPlanError`.
- [ ] **Step 2: Run** `npm test -w @em/engine -- elements/satin`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test -w @em/engine -- satin corpus`. Expected: PASS, corpus unchanged.
- [ ] **Step 5: Commit** `feat(engine): satin starting and ending point commands`.

### Task 7: Engine elements and `stitchElements`

`elementGroups` (`test/corpus/compare.ts`) and `strokeParams` (`test/corpus/loadFixture.ts`) move into `src`.

**Files:** Create `packages/engine/src/elements/sequence.ts`. Modify `src/elements/stroke.ts`, `src/index.ts`, `test/corpus/compare.ts`, `test/corpus/loadFixture.ts`. Test `test/elements/sequence.test.ts`, `test/elements/stroke.test.ts`.

**Interfaces:**
- Consumes: `stitchStroke`, `stitchSatin`, `stitchFill`, `firstStitchApprox`, Task 6.
- Produces:
  - `strokeParamsFromAttributes(attrs): StrokeParams` in `stroke.ts`: the loader's rules, unchanged.
  - ```ts
    export type EngineElement =
      | { kind: 'stroke'; polylines: Pt[][]; params: StrokeParams; color: Thread; trimAfter?: boolean; stopAfter?: boolean }
      | { kind: 'satin'; subpaths: Subpath[]; params: SatinParams; color: Thread; startCommandPoint?: Pt; endCommandPoint?: Pt; trimAfter?: boolean; stopAfter?: boolean }
      | { kind: 'fill'; rings: Pt[][]; params: FillParams; color: Thread; trimAfter?: boolean; stopAfter?: boolean };
    export function stitchElements(elements: readonly EngineElement[], geom: Geom, frame: FillFrame): StitchGroup[][];
    ```
    Same contexts as `elementGroups`, plus satin command points, plus EL:770-773 (an element's last group gets `trimAfter ||= el.trimAfter`, `stopAfter ||= el.stopAfter`). `elementGroups` becomes `stitchElements(els, geom, CORPUS_FRAME)`. Both exported.

- [ ] **Step 1: Write failing tests.**
  - `strokeParamsFromAttributes({})` equals `DEFAULT_STROKE`; `ties="3"` → both locks null; `"2"` → `lockStart` null; `"1"` + `force_lock_stitches="true"` → both locks; `running_stitch_length_mm="2 3"` → `[2, 3]`; `repeats="2.7"` → 2, `"0"` → 1; `stroke_method="ripple_stitch"` throws `InvalidPlanError`.
  - `stitchElements` deep-equals `elementGroups` on every Stage 2-4 corpus case.
  - First of two strokes with `trimAfter` → a `trim` between them after `assemblePlan`; a satin with `stopAfter` → `stop`; an element with no groups sets nothing.
- [ ] **Step 2: Run** `npm test -w @em/engine -- sequence stroke`. Expected: FAIL.
- [ ] **Step 3: Implement**, make `elementGroups` delegate, switch the loader, drop the temporary equality test.
- [ ] **Step 4: Run** the engine suite. Expected: PASS, corpus unchanged.
- [ ] **Step 5: Commit** `refactor(engine): stitchElements and stroke params move into src`.

### Task 8: Font loader, text normalisation, glyph lookup

**Files:** Create `packages/engine/src/lettering/{font,pyText,glyphLookup}.ts`, `test/lettering/helpers.ts` (`bundledFont(id)`: reads the bundle or `test/corpus/text-fonts/<id>` with `node:fs`, calls `loadFont`; `syntheticFont(spec)`: builds a minimal bundle). Modify `src/errors.ts` (`InvalidFontError`), AGENTS.md error contract. Test `test/lettering/font.test.ts`, `glyphLookup.test.ts`.

**Interfaces:**
- Consumes: Task 3 types, `parsePath`.
- Produces:
  ```ts
  export interface LoadedGlyph extends BundleGlyph { subpaths: Subpath[][] /* per element, px */ }
  export interface LoadedVariant { name: BundleVariant; glyphs: Map<string, LoadedGlyph>; order: string[] }
  export interface LoadedFont { meta: FontMeta; ltr: LoadedVariant; rtl: LoadedVariant /* = ltr when absent (FO:372-373) */ }
  export function loadFont(meta: unknown, glyphs: unknown): LoadedFont;
  ```
  `InvalidFontError` for a wrong `bundleVersion`, `fontId` ≠ `meta.id`, a missing or mistyped field, a non-finite number, an unknown kind, a non-`#rrggbb` colour, duplicate names, or bad `d` (`cause`: the `InvalidPathError`).
  - `pyText.ts` (code-point indexing): `splitLinesPy`, `stripPy` (Python `str.splitlines`, `str.strip()`), `isLetter` (`\p{L}`), `isMark` (`\p{M}`).
  - `glyphLookup.ts`: `glyphsStartWith(v, ch): string[]` (FV:160-162); `getNextGlyphShape(word: string[], start, end, previousIsBinding): 'isol' | 'init' | 'medi' | 'fina'` (FV:194-229; deviation: a letterless word → `'isol'`); `getNextGlyph(v, word, i, previousIsBinding, defaultGlyph): { glyph: LoadedGlyph | null; length: number; binding: boolean }` (FV:164-170, 231-254); `wordGlyphs(font, v, word): { glyphs: (LoadedGlyph | null)[]; missing: string[] }` (FO:429-457, L§4.3; `null` = advance-only slot when the default glyph is `' '`).

- [ ] **Step 1: Write failing tests.**
  - `caffeine_KOR`: reversible, `rtl !== ltr`, glyph `H` has `subpaths.length === elements.length`, `ltr.order` equals bundle order (digits included). `tt_masters`: `rtl === ltr`, `letterCase` `'upper'`.
  - `bundleVersion: 2`, NaN width, `kind: 'ripple'`, `d: 'M 0 0 L x'`, `loadFont(null, null)` each throw `InvalidFontError`.
  - `splitLinesPy('a\r\nb\n')` → `['a', 'b']`; `'a\n\nb'` → `['a', '', 'b']`; `'a b'` → `['a', 'b']`; `''` → `[]`. `stripPy(' a　')` → `'a'`; `stripPy('﻿a')` unchanged.
  - Synthetic glyphs `['T', 'Th', 'h', 'a.alt1', 'a', '1', '10']`: `glyphsStartWith 'T'` → `['Th', 'T']`, `'a'` → `['a.alt1', 'a']`; `wordGlyphs` `'Tha'` → `['Th', 'a']`, `'a.alt1'` → `['a.alt1']`, `'10'` → `['10']`.
  - `invercelia` `'AC'` → `['A.init', 'C.fina']`; `circular_3letters_monogram` `'ABC'` → `['A.init', 'B.medi', 'C.fina']`, `'(ABC'` → `['(', 'A.init', 'B.medi', 'C.fina']`; Review Focus 4: `'()'` gives two glyphs, `'ABCD'` four, no throw.
  - Review Focus 1: `tt_masters` `'legacy'` → `['H', 'E', 'N']`, none missing; synthetic default `' '`: `'A€'` → `[A, null]`, `missing ['€']`; default `'?'` → the `?` glyph, `missing ['€']`.
- [ ] **Step 2: Run** `npm test -w @em/engine -- lettering/font lettering/glyphLookup`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): lettering font loader and glyph lookup`.

### Task 9: Layout

**Files:** Create `packages/engine/src/lettering/layout.ts`. Test `test/lettering/layout.test.ts`.

**Interfaces:**
- Consumes: Task 8; `PIXELS_PER_MM` (PPM).
- Produces:
  ```ts
  export type TextAlign = 'left' | 'center' | 'right' | 'block' | 'block-letters';  // text_align 0..4
  export interface LayoutOptions { backAndForth?: boolean; align?: TextAlign; letterSpacingMM?: number; wordSpacingMM?: number; lineHeightMM?: number }
  export interface PlacedGlyph { glyph: LoadedGlyph; variant: BundleVariant; line: number; word: number; x: number; y: number /* px, aligned */ }
  export interface TextLayout { glyphs: PlacedGlyph[] /* stitch order */; lines: { glyphs: PlacedGlyph[]; bbox: [number, number, number, number] }[]; missing: string[] }
  export function layoutText(font: LoadedFont, text: string, opts?: LayoutOptions): TextLayout;
  ```
  FO:265-341, L§2.2-2.4: NFC, `splitLinesPy`, `stripPy`; odd lines use `rtl` when `backAndForth` and reversible; words split on U+0020; pen and kerning as L§2.3; word spacing after every word; `leadingPx + lineHeightMM × PPM` per line, empty lines included; bbox-less lines dropped from `lines`; alignment as L§2.4 on glyph `bbox`es. Reversed lines reverse stitch order only. Deviation: block alignment on a reversed line spreads in reading order.

- [ ] **Step 1: Write failing tests.**
  - Synthetic: `A` (width 10, minX 2), `V` (width 10, minX 1), `leadingPx` 100, `wordSpacingPx` 20, kerning `{'A V': 3}`, `horizAdvXDefault` null. `'AV'`: A at 0, V at 8. `'A V'`: V at 30. `'A\nV'`: V at y 100. `letterSpacingMM: 1`: V at `8 + PPM`. `lineHeightMM: 2`: V at y `100 + 2 × PPM`. With `horizAdvXDefault: 0`, `'AV'` puts V at −4.
  - `'center'` on `'AV\nA'`: line bboxes centred on 0; `'right'`: right edges at 0; `'block'` on `'A A\nAVAV'`: equal widths.
  - `caffeine_KOR` `'AB\nCD'`, `backAndForth`: line 1 from `rtl`, stitch order `D, C`, positions as forward; `tt_masters` keeps `ltr` and forward order.
  - Review Focus 2: `'  Hi  Hen \r\n\r\n x'` → glyphs on y 0 and y `2 × leading`, the doubled space adds word spacing twice; `''` and `'   '` → no glyphs, no lines.
- [ ] **Step 2: Run** `npm test -w @em/engine -- lettering/layout`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): lettering layout`.

### Task 10: `renderText`

**Files:** Create `packages/engine/src/lettering/render.ts`. Modify `src/index.ts` (export the lettering API, its types, `PERSONAL_USE_TAG`, `FONT_BUNDLE_VERSION`, `InvalidFontError`). Test `test/lettering/render.test.ts`.

**Interfaces:**
- Consumes: Tasks 7-9; `transformSubpaths`, `flattenSubpaths`, the `*ParamsFromAttributes` readers.
- Produces:
  ```ts
  export interface TextPathOptions { points: Pt[] /* mm */; position?: 'left' | 'center' | 'right' | 'stretch'; vertical?: 'above' | 'below' | 'baseline' }
  export interface RenderOptions extends LayoutOptions { scale?: number; trimOption?: 0 | 1 | 2 | 3; originMM?: Pt; path?: TextPathOptions }
  export type TextWarning =
    | { code: 'missing-glyphs'; chars: string[] }
    | { code: 'scale-below-min'; scale: number; minScale: number }
    | { code: 'scale-above-max'; scale: number; maxScale: number }
    | { code: 'path-too-short'; textMM: number; pathMM: number };
  export interface RenderedText {
    elements: EngineElement[];   // mm, stitch order
    glyphs: { name: string; line: number; word: number; firstElement: number; endElement: number }[];
    boundsMM: [number, number, number, number] | null;
    fillFrame: FillFrame;        // { originMM, pxPerMM: 96 / 25.4 } (L§2.6)
    warnings: TextWarning[];
  }
  export function renderText(font: LoadedFont, text: string, opts?: RenderOptions, geom?: Geom): RenderedText;
  ```
  Matrix `translate(originMM) · scale(scale × PX) · translate(x, y)` (then Task 11's). Satins keep `Subpath[]`; strokes and fills flatten at `0.1 × PX` mm (manual strokes take vertices); command points share the matrix. Trims follow our glyph list in stitch order (3: every glyph; 2: last glyph of each word but the text's last; 1: last glyph of each line but the last) on the glyph's last element. Out-of-range scale (1e-9 slack) and missing glyphs warn. Non-finite or ≤ 0 scale, non-finite spacing or origin throw `InvalidPlanError`.

- [ ] **Step 1: Write failing tests.**
  - `caffeine_KOR` `'H'`: `boundsMM` width = `H.width × PX` (±1e-9); at scale 2, origin (10, 5) every point is `(10 + 2x₁, 5 + 2y₁)` (±1e-9) and params are identical.
  - `'Hi Hen\nAB'`: trim 3 → 7 `trimAfter`; 2 → 2 (`i`, `n`); 1 → 1 (`n`); 0 → 0. Synthetic ligature `Th`, `'The cat'`, trim 2 → one trim, on `e`.
  - `circular_3letters_monogram` `'[AB'`: the `[` satin's `endCommandPoint` is transformed like its geometry.
  - `stitchElements(r.elements, geom, r.fillFrame)` + `assemblePlan` is valid for `caffeine_KOR` `'Hen'` and for `'(ABC'` in `circular_3letters_monogram` (4 colour blocks, L§6.2).
  - Review Focus 3: scale 0, −1, NaN throw; 0.5 on `caffeine_KOR` warns `scale-below-min` and renders; 2.5 warns `scale-above-max`; `letterSpacingMM` NaN throws, −5 renders.
  - `'H€'` → one `missing-glyphs` `['€']`; `''` → no elements, `boundsMM` null, no warnings.
- [ ] **Step 2: Run** `npm test -w @em/engine -- lettering/render`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): renderText turns text into engine elements`.

### Task 11: Text along a path (arch and fit to width)

**Files:** Create `packages/engine/src/lettering/alongPath.ts`. Modify `src/geometry/geos.ts`, `src/lettering/render.ts`. Test `test/lettering/alongPath.test.ts`, `test/geometry/geos.test.ts`.

**Interfaces:**
- Consumes: Task 10; `cumulativeLengths`, `interpolate`.
- Produces:
  - `Geom.offsetCurve(h, distance): GeomHandle` (shapely defaults: quad_segs 8, round join, mitre limit 5).
  - `alongPathTransforms(lines: { words: { bbox: [number, number, number, number] }[][] }[], path: Pt[], opts: { position; vertical; linePitchMM: number }, geom?: Geom): { matrices: Matrix[][][]; overflowMM: number }`: TAP:142-243 (L§2.8) in mm, glyphs walked in reading order, the dead `backwards` branch (TAP:144) dropped. Baseline `'above'` = line bbox bottom, `'below'` = top, `'baseline'` = `linePitchMM × i`. Line *i* > 0 follows `geom.offsetCurve(path, i × linePitchMM)`; `linePitchMM = (leadingPx + lineHeightMM) × scale × PX` (`// upstream quirk:` mm added to px). Deviation: one-glyph `stretch` spaces by 0.
  - `renderText` applies these when `opts.path` is set (defaults `'left'`, `'above'`); `overflowMM > 0` → `path-too-short`.

- [ ] **Step 1: Write failing tests.**
  - Path (0,0)→(100,0), bboxes `[0,−10,10,0]` and `[12,−10,20,0]`: `'left'` puts glyph 2's left at 12 unrotated; `'stretch'` at 92; `'center'` puts glyph 1's left at 40.
  - Quarter circle r 50 at 1°: each rotation equals its first-to-last chord angle and each baseline-left corner lies on the arc (±1e-9).
  - Review Focus 5: 10 mm path, 20 mm text → `overflowMM` 10 and `path-too-short`; one-glyph `stretch` and a zero-length path give finite matrices; one point throws; two lines without `geom` throw; with `geom`, line 1's baseline is `linePitchMM` from line 0's.
  - `offsetCurve` of (0,0)→(10,0) by 2 is the line at y 2.
- [ ] **Step 2: Run** `npm test -w @em/engine -- alongPath geos`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS. Lint and typecheck.
- [ ] **Step 5: Commit** `feat(engine): text along a path and fit to width`.

### Task 12: Lettering oracle, text corpus, comparison gate; Stage 5a exit

**Files:** Create `tools/inkstitch/lettering/render.py`, `template-px.svg`, `packages/engine/test/corpus/text-<case>/{case.json,inkstitch.json}`, `test/corpus/textCase.ts`, `test/corpus/text.test.ts`. Modify `scripts/update-inkstitch-refs.ts`; AGENTS.md (repo map for `src/lettering` and the bundle; oracle section for `render.py`, the px template, text cases; tolerance notes; deviations); `docs/ui-changes-from-legacy.md` (entry "Default 'Add words' font: Fredoka 700 → Caffeine (caffeine_KOR)", reason L§5.4; screenshots in Stage 8).

**Interfaces:**
- Consumes: Task 5 bundle, Tasks 7-11; `comparePlans`, `TOLERANCES`, `ANGLE_TOLERANCES`, `maxZigzagAngleChange`, `alignToRaw`, `underlaysOff`, `artifactSVG`.
- Produces:
  - `case.json`: `{ font: string; text: string; options?: RenderOptions; topLayerOnly?: true }`; every case sets `backAndForth`.
  - `render.py --yes <case.json> <out.svg>`: L§6.2 steps 1-2 in `template-px.svg` (`width="1000px" height="1000px" viewBox="0 0 1000 1000"`, v4 metadata: px user units, no correction rounding). `Font.render_text` with the case options; group `scale(s)` unclamped; path cases add the path (mm × 96/25.4) and run `TextAlongPath` with `get_font_by_id` patched (`'above'` → `'left'`, `'below'` → `'bottom'`). `topLayerOnly` keeps the first satin, underlays off, `ties="3"`. `update-inkstitch-refs.ts` sends `text-*` through `render.py`, then `run.sh`.
  - `ourTextPlan(name)`: `renderText(…, geom)` at origin (0, 0), `stitchElements(…, r.fillFrame)`, `assemblePlan`; `compareTextCase(name)`: `comparePlans` with `TOLERANCES`, coverage when a fill is present, artifact `test-artifacts/<case>.svg`; `compareTextAngle('text-angle-o')`: our first satin via `stitchSatin` with `underlaysOff`, gate ≤ Ink/Stitch + 3° and ≤ 15°.
  - Cases (`backAndForth` false unless stated; counts from L§6.2): `caffeine-hello` caffeine_KOR `"Hello\nHen"`; `tt-as` tt_masters `"AS"` (657 records); `tt-word` `"HEN"`; `barstitch-quilt` `"Quilt"`; `magnolia-word` `"Hen"`; `initials-nk` initials_medium `"NK"` (4678); `glacial-abc` glacial_tiny `"abc 123"`; `invercelia-ac` `"AC)"` (5366); `align-center` caffeine `"Hi\nHen"`; `letter-spacing` caffeine `"Hen"` 1.5 mm; `line-height` caffeine `"A\nB"` 5 mm; `trim-words` caffeine `"Hi Hen\nAB"` trim 2; `back-forth` caffeine `"Hello\nHen"` true (1974 records, 8 jumps); `scale` caffeine `"Hen"` 1.5; `monogram` circular_3letters_monogram `"(ABC"` (3515 stitches, 4 colours); `apesplit` `"ABE"`; `chicken-scratch` `"ab"` (517); `arc` caffeine `"Hen"` on a 60 mm-radius 120° arc at 1°, center; `stretch` caffeine `"Hen"` on an 80 mm line; `angle-o` caffeine `"O"` `topLayerOnly`.
  - Deviation rows: trims indexed by our glyph list; out-of-range scale warns; colour sort, auto-satin, rtl/vertical, `use_trim_symbols` not ported; each author-bug override; bboxes from embroiderable paths only (upstream includes command symbols); arched text in reading order without TAP:144; one-glyph `stretch`; letterless positional words; block alignment on reversed lines.

- [ ] **Step 1: Write failing tests.** Per case: `case.json` and font load, `ourTextPlan` has stitches, `inkstitch.json` has records and threads; `it.each` asserting `compareTextCase(...).result.pass`; `trim-words` and `chicken-scratch` trims equal Ink/Stitch's; `monogram` has 4 colours; `angle-o` passes the angle gate; Stage 2-4 cases still pass.
- [ ] **Step 2: Run** `npm test -w @em/engine -- corpus`. Expected: FAIL (no references).
- [ ] **Step 3: Write the oracle and cases; run** `npm run inkstitch-refs -w @em/engine -- --yes text-…`; confirm two cases in process (L§6.2 steps 3-5) and report stitch, trim, jump and colour counts beside L§6.2. Fix real porting bugs in the owning file with a regression test there. Loosen no tolerance without a reason in AGENTS.md; documented deviations get commented per-case expectations.
- [ ] **Step 4: Run** the engine suite, `npm run lint`, `npm run typecheck`, `npm run build`, `npm run check:bundle`. Expected: PASS. Open the `caffeine-hello`, `monogram` and `arc` artifacts and describe them.
- [ ] **Step 5: Commit** `test(engine): lettering oracle and text gate; Stage 5a passes`. Push; confirm CI is green.

**Stage 5a exit:** every text case and every Stage 2-4 case passes in CI; the bundle holds the 38 curated fonts, each verified against the glyph dump with its LICENSE and catalog licence; `renderText` → `stitchElements` → `assemblePlan` is the API Stage 8 calls.

## Deferred to 5b

The legacy app's ~76 fonts (legacy `FONT_DATA`, WOFF2) via opentype.js: WOFF2 decoded at build time, outlines flattened and unioned, then algorithm 7 (L§7.3): a chordal axis from GEOS's constrained Delaunay triangulation (new `Geom` operations), satin where the stroke width allows, tatami for wide strokes and junctions, a running centre line for hairlines, and a computed minimum safe size. Research-grade, judged by a valid plan plus warnings, not an oracle. 5b gets its own plan after 5a exits; 5a depends on none of it.
