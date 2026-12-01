# Stage 6a: design model, fabrics, safety checks and Ink/Stitch SVG export

Date: 2026-12-01. Branch `rebuild/stage-6a-design-model`.

The parts of Stage 6 (roadmap row 6) that don't depend on lettering. Stage 5 (lettering) is being built
in parallel; `planDesign()`, text planning and export, legacy font mapping, Auto stitch choice,
appliqué and bitmap tracing stay for Stage 6b on top of this.

## Scope

1. Document schema with versioned migrations and the legacy v1 import (RLE bitmaps), `src/design/`.
2. Fabric presets (`fabrics.ts`), tuning (`tuning.ts`) and the parameter mapping (`fabric-map.ts`).
3. Safety checks on a finished `StitchPlan` (`src/safety/`): tiny-stitch cleanup, dense spots,
   outside the hoop, minimum letter size per fabric.
4. "Save for Ink/Stitch (.svg)" for shapes, strokes and fills (`src/export/`). No text, no bitmaps.
5. The web app's placeholder types in `apps/web/src/doc/model.ts` become the engine types.
6. Unit tests for every piece; round-trip tests for migrations and legacy import, using the legacy
   sample (`docs/review/2026-11-30/app_plan.json`) as a legacy `stitches` object. The guard
   `E2E=1 npm run build && REQUIRE_GEOS=1 npm run check:bundle` stays green.

## Decisions

- **The document is plain JSON.** `DesignDoc` holds only JSON values, so it can go to IndexedDB,
  undo snapshots, `structuredClone` and a worker as is. Bitmap labels stay run-length encoded in the
  document exactly as in the file (`[value, count, ...]`); `decodeLabels` / `encodeLabels` convert.
- **Schema version 2.** Legacy files are version 1 (`v: 1`, or no `v`). Version 2 is the legacy shape,
  validated and normalized (unique positive ids, every field the engine reads present, colours as
  integer RGB, RLE that adds up to `w × h`), with `v: 2`. The legacy app and the current web Open both
  read only `app`, so they still open a v2 file. `migrateDesign` runs a chain of steps keyed by the
  version they upgrade from; Stage 6b adds the next step (for example legacy font names to font ids).
- **Unknown fields are kept** (forward compatibility and legacy extras such as `clearUnder`, `traced`);
  keys starting `_` are runtime-only and dropped on save, as legacy does. An object of unknown `type`
  is dropped by the import and named in its report.
- **Fabric labels and stabilizer advice stay in `apps/web/src/strings.ts`** (strings rule); the engine
  presets hold only numbers.
- **Mapping** (documented as a table in AGENTS.md): legacy row spacing `4 × DENS × dens` (0.1 mm)
  becomes satin `zigzag_spacing_mm = 0.4 × DENS × dens` (Ink/Stitch's default is 0.4) and fill
  `row_spacing_mm = 0.25 × DENS × dens` (Ink/Stitch's default 0.25 as the normal-woven base, legacy's
  ratios on top); `pull` → fill `pull_compensation_mm`, satin `min(pull + 0.05, max(0.12, 0.28 × width))`
  as legacy; `ul` → `fill_underlay_row_spacing_mm`; `satUl` → `zigzag_underlay_spacing_mm = 2 × satUl / 10` (Ink/Stitch measures it peak to peak); fill `max_stitch_length_mm` 3.5, underlay stitch 3 mm and inset 0.4 mm (legacy fillRegion); satin
  underlay by width (center walk ≤ 1.5 mm, contour ≤ 3.5 mm, contour + zigzag above).
- **Safety checks** port legacy `safetyPass` onto 0.1 mm plans: a stitch under 0.3 mm from the last
  needle position is removed, except the stitches of a tie-in or tie-off (the first and last few of
  each run between jumps, trims and colour changes), which the spec's tie rule needs; a 1 mm cell with
  more than 45 needle holes is a dense spot; any stitch or jump outside the hoop's ellipse-free
  rectangle (legacy hoops are rectangles) is outside; text whose letter height (`size × 0.7`, legacy)
  is under the fabric's `minLetter` gets a warning.
- **SVG export takes the shape outline from the caller** for library kinds (the library lives in
  `apps/web/src/canvas/shapes.ts`); the engine draws `custom` (pen and traced) shapes, `band`, and the
  basic code shapes itself. A shape whose outline is unknown, text, bitmaps and imported stitches are
  skipped and listed in the result. Borders become single-path satin columns (Ink/Stitch converts them
  by stroke width), with split stitches when wider than `satMax`.

## Tasks

Each task: failing tests first, then code, then `npm test -w @em/engine`, typecheck, lint, a review,
fixes, commit.

1. `src/design/{types,hoops,rle,validate,migrate,legacy,file}.ts` with tests: RLE round-trip
   (legacy `rle`/`unrle` semantics), legacy import (defaults, ids, RLE length repair, unknown types,
   the legacy sample as a `stitches` object), migrations (v1 → v2, a file already at v2, a newer
   version rejected), file round-trip (`writeDesignFile(readDesignFile(x))` stable); oversized or out-of-palette bitmaps, custom shapes without points, short thread lists and huge ids.
2. `src/design/{fabrics,tuning,fabric-map}.ts` with tests: presets equal legacy `FABRICS` numbers,
   tuning clamps and drops defaults, mapping values per fabric and density, and the mapped params
   accepted by `stitchFill` / `stitchSatin` validation.
3. `src/safety/checks.ts` with tests on hand-made plans and on the legacy sample.
4. `src/export/{svgShapes,inkstitchSvg}.ts` with tests: version metadata, colour groups in order,
   params, the SVG read back by the corpus loader (`test/corpus/loadFixture.ts`) and stitched; and an
   Ink/Stitch reopen test through `tools/inkstitch/run.sh`, skipped when Ink/Stitch is not installed.
5. `apps/web/src/doc/model.ts` re-exports the engine types; web tests unchanged and green.
6. AGENTS.md lines (repo map, mapping table, commands), `src/index.ts` exports.

## Not in this stage

`planDesign()`, text planning and SVG text, legacy font → font id mapping, the full-design quality
corpus, Auto stitch choice, appliqué, bitmap tracing, any UI change, deferred-review fixes. The web
app's Save and Open keep writing and reading the legacy v1 shape until Stage 8 switches them to
`writeDesignFile` / `readDesignFile` (its tests pin `v: 1`).
