# AGENTS.md

Guide for anyone (human or agent) working in this repo.

## What this is

Embroidery Maker: a browser app where you add words, shapes or a picture to a hoop and save a file for a home embroidery machine. This repo rebuilds it as a React + TypeScript PWA with a vector stitch engine ported from Ink/Stitch (GPL-3) and pyembroidery (MIT).

The original app was made by **Ken**, who is credited as the original author (README and the About screen). His single-file MVP lives in `legacy/Embroidery-Maker.html` and stays the reference for look, voice and behavior.

- Spec: `docs/superpowers/specs/2026-11-30-embroidery-maker-design.md` (read sections 1, 3, 7 and 8 first)
- Plan: `docs/superpowers/plans/2026-11-30-embroidery-maker-rebuild.md` (Global Constraints, Roadmap, per-stage tasks)

## Repo map

| Path                                                          | What it is                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/engine` (`@em/engine`)                              | Pure TypeScript, no DOM, no Node APIs in `src`. Today: plan types and stats, and the six file formats (`src/formats`). Geometry and stitch algorithms arrive in Stages 2–5. Runs in a Web Worker and in Node tests.                                                                                                                                                                       |
| `packages/engine/src/{geometry,stitches,stitchPlan,elements}` | Stitch engine (Stage 2), ported from Ink/Stitch v3.3.0: SVG path parsing, transforms and flattening (`geometry`), running and bean stitch (`stitches`), lock stitches and `assemblePlan` (`stitchPlan`: groups to a `StitchPlan` with ties, jumps, trims, stops and colour changes), and the stroke element (`elements`). Units are mm until `assemblePlan`, which writes 0.1 mm records. |
| `apps/web` (`@em/web`)                                        | React 19 + Vite UI (a placeholder until Stage 7). All user-facing strings will live in `apps/web/src/strings.ts` (created in Stage 7).                                                                                                                                                                                                                                                    |
| `legacy/`                                                     | Ken's original single-file app. Reference only; don't modify.                                                                                                                                                                                                                                                                                                                             |
| `docs/superpowers/specs`, `docs/superpowers/plans`            | Spec and plans.                                                                                                                                                                                                                                                                                                                                                                           |
| `docs/review/`                                                | Review artifacts, including the legacy sample plan used as a test fixture.                                                                                                                                                                                                                                                                                                                |
| `docs/ui-changes-for-ken.md`                                  | Log of every UI tidy-up versus the legacy app (created in Stage 7, with the first UI change).                                                                                                                                                                                                                                                                                             |
| `LICENSES/`                                                   | Third-party license notices that must ship with the app (`pyembroidery-MIT.txt`).                                                                                                                                                                                                                                                                                                         |
| `tools/oracle/`, `tools/inkstitch/`, `scripts/`               | Oracle tooling (see below).                                                                                                                                                                                                                                                                                                                                                               |
| `.reference/`                                                 | Gitignored upstream sources (pyembroidery, Ink/Stitch), fetched by `scripts/fetch-references.sh`.                                                                                                                                                                                                                                                                                         |

## Commands

```sh
npm install
npm run dev                          # web app dev server
npm test                             # vitest in every workspace
npm test -w @em/engine -- <pattern>  # focused engine tests
npm run typecheck                    # tsc -b
npm run lint                         # eslint + prettier --check
npm run build                        # production build of the web app
npm run goldens -w @em/engine -- --yes  # regenerate golden files (see below; only for intended byte changes)
```

CI (`.github/workflows/ci.yml`) runs on every push and on pull requests from forks (a same-repo pull request is covered by its push run), in two jobs; a newer push cancels the superseded run. `check`: `npm run lint` (ESLint and Prettier), `npm run typecheck`, `npm test` and `npm run build`. `oracle`: installs pyembroidery 1.5.1 from `tools/oracle/requirements.txt` and runs `npm test -w @em/engine` with `ORACLE_PYTHON` set, so every oracle test runs. Keep both green.

## Units and coordinate convention

The engine works in **0.1 mm** units, **y pointing down**, with the **origin at the hoop center** (the legacy app's convention). A `StitchRecord` is `{ x, y, cmd }`.

- `stitch` and `jump` records carry a real position.
- `trim`, `color`, `stop` and `end` records carry the current needle position but have no position meaning of their own; bounds and length stats ignore them.
- `color` records sit between blocks, so `threads.length` equals the number of blocks.
- Convert to mm or machine units only at the edges (stats output, file writers/readers, UI).

## The oracle contract

No one on the team has an embroidery machine, so correctness comes from comparing against pinned oracles: **pyembroidery 1.5.1** (file formats) and **Ink/Stitch v3.3.0** (stitch output). Ink/Stitch v3.3.0 is installed locally at `/opt/inkstitch`.

- `tools/oracle/read_pattern.py`: reads any embroidery file with pyembroidery and prints JSON (commands, stitches, bounds, threads).
- `tools/oracle/write_pattern.py`: writes a `StitchPlan` JSON to any format with pyembroidery, giving oracle bytes to compare against.
- `tools/inkstitch/run.sh <in.svg> <format> <out>`: runs the Ink/Stitch CLI on an SVG (override the binary with `INKSTITCH`).
- `scripts/fetch-references.sh`: clones the pinned upstream sources (Ink/Stitch v3.3.0, pyembroidery 1.5.1) into `.reference/` (gitignored).
- Setup: `python3 -m venv tools/oracle/.venv && tools/oracle/.venv/bin/pip install -r tools/oracle/requirements.txt`. Run Python scripts with `-I`.
- `ORACLE_PYTHON`: path to the Python that has pyembroidery installed (for example `tools/oracle/.venv/bin/python`). Oracle tests are skipped when it is unset, and run in CI.

When to run them:

- Run the oracle tests (`ORACLE_PYTHON=... npm test -w @em/engine`) whenever you touch a file writer or reader, the encoder, or anything that changes written bytes. Without Python, `test/formats/matrix.test.ts` still runs every fixture × format through our own writer and reader.
- Compare against Ink/Stitch whenever you port or change a stitch algorithm.

Golden and reference files:

- Goldens (`packages/engine/test/formats/golden/`) pin the exact bytes each writer produces for a few fixtures. A change that is not meant to change written bytes (validation, refactors, reader fixes) must leave them untouched: if `golden.test.ts` fails, fix the code, don't regenerate.
- Regenerate goldens only when a byte change is intended, and only with the provided script (`npm run goldens -w @em/engine -- --yes`). Then inspect the diff summary, read each changed file back with `tools/oracle/read_pattern.py`, run the oracle tests, and say in the commit message why the bytes changed.
- Regenerate Ink/Stitch reference outputs only with `tools/inkstitch/run.sh`.
- The Ink/Stitch running-stitch corpus lives in `packages/engine/test/corpus/<case>/` (`input.svg` plus `inkstitch.json`, records in 0.1 mm centred on the design's bounding-box centre). Regenerate it locally with `npm run inkstitch-refs -w @em/engine -- --yes [case...]` (runs Ink/Stitch headless through `run.sh`; refuses without `--yes`; never in CI or `npm test`). `test/corpus/loadFixture.ts` reads the SVGs into engine inputs. Add a case by creating `<case>/input.svg` from `tools/inkstitch/template.svg`, then regenerate it.
- `test/corpus/compare.ts` is the Ink/Stitch comparison harness (the Stage 2 exit gate). `corpus.test.ts` runs every case through `stitchStroke` + `assemblePlan` (default options) and compares the plan with `inkstitch.json` using the metrics and tolerances below. Each run writes `packages/engine/test-artifacts/<case>.svg` (gitignored): ours on the left, Ink/Stitch on the right, both re-centred on their stitch bounding-box centre and drawn at the same scale; stitches are thread-coloured polylines with a dot per stitch, jumps are dashed grey lines (trims are not drawn), and the metrics, Hausdorff distance and any failures are printed underneath. Open one in a browser when a case fails or after changing a stitch algorithm.
- **Never edit golden or reference files by hand.** If one is wrong, fix the code or the generator and regenerate.

### Ink/Stitch comparison tolerances

Metrics: **stitches** = `stitch` records; **breaks** = same-colour transitions with a jump or trim between two stitches (a block's leading jump doesn't count); **colors** = blocks; **maxStitchMM** = longest move between consecutive stitches, not across a jump or trim; **boundsMM** = stitch bounding box after re-centring each plan on its own stitch bounding-box centre (Ink/Stitch writes bbox-centred files, so absolute position is not compared); **hausdorffMM** = symmetric Hausdorff distance between the stitch polylines (split at jumps and trims) per colour block, sampled every 0.1 mm, max over blocks. Change a tolerance only with a row here saying why.

| Metric      | Tolerance                                                         | Notes                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| stitches    | within ±10% of Ink/Stitch                                         | We are typically 1–3% low: Ink/Stitch works in px through Inkscape's document scale and its coordinates carry ~1e-7 relative noise (e.g. -400.0000467 for -400), so on a segment whose length is an exact multiple of the stitch length `ceil(d / L)` in `stitch_curve_evenly` rounds up one extra stitch (80 mm at 2.5 mm: 33 stitches of 2.42 mm, ours 32 of 2.5 mm). Not a porting bug. |
| breaks      | ≤ Ink/Stitch                                                      | Our trim before a tied-off same-colour jump (deviation table) sits in the same gap as Ink/Stitch's jump, so it does not add a break.                                                                                                                                                                                                                                                       |
| colors      | equal                                                             |                                                                                                                                                                                                                                                                                                                                                                                            |
| maxStitchMM | ≤ max(Ink/Stitch's max, the largest running stitch length) + 0.05 | Our max is the configured length where Ink/Stitch's is a hair shorter for the reason in the stitches row.                                                                                                                                                                                                                                                                                  |
| boundsMM    | each bound within 0.5 mm                                          |                                                                                                                                                                                                                                                                                                                                                                                            |
| hausdorffMM | ≤ 0.4                                                             | Measures path shape only: it is blind to stitch spacing along a straight run, which the stitches and maxStitch checks cover.                                                                                                                                                                                                                                                               |

No tolerance has been tuned from the starting values, and no case needs a per-case expectation.

Gotcha: running Ink/Stitch's CLI on an SVG that lacks its svg version metadata pops a blocking GUI dialog on desktops. Always start from `tools/inkstitch/template.svg` or include the metadata. The required element (from `lib/update.py` and `lib/metadata.py` in the v3.3.0 source) is `<metadata><inkstitch:inkstitch_svg_version>4</inkstitch:inkstitch_svg_version></metadata>`, with `xmlns:inkstitch="http://inkstitch.org/namespace"`. `tools/inkstitch/run.sh` refuses to run on an SVG without it. Run it headless: `env -u DISPLAY -u WAYLAND_DISPLAY tools/inkstitch/run.sh in.svg dst out.dst`. An SVG with no stitchable objects exits 0 with empty output. Ink/Stitch is not available in CI, so nothing in CI may call `run.sh`.

## Engine error contract

All error classes are exported from `@em/engine` (`packages/engine/src/errors.ts`, `UnsupportedFormatError` in `src/formats/index.ts`).

- `InvalidPlanError`: thrown by `writeEmbroidery` and every `write*` function (through `encodePlan`, `src/plan/validate.ts`) when a plan cannot be written: a non-finite `x`/`y` on any record, an unknown command, or a non-finite thread color component. Finite colors outside 0..255 or with fractions are not errors: they are rounded half to even and clamped to 0..255.
- `TooManyColorsError` (a subclass of `InvalidPlanError`, with `count` and `limit`): PES/PEC can list at most 255 threads.
- `CorruptFileError`: `readEmbroidery` wraps every reader failure in it, with the reader's own error as `cause`. Readers also throw it directly for wrong magic bytes (`%vsm%` for VP3, `#PES`/`#PEC` and the PEC block's `LA:` for PES/PEC) and for an odd-length EXP file. Called directly, readers may still throw a plain `RangeError` for truncated input.
- `UnsupportedFormatError`: `readEmbroidery` got a file name with no or an unknown extension (never wrapped).

Never let a writer loop or emit a corrupt file for bad input: validate at the boundary and throw.

## Deliberate deviations from pyembroidery and Ink/Stitch

The porting rule says "port faithfully first", but the formats differ from pyembroidery 1.5.1, and the stitch engine differs from Ink/Stitch v3.3.0, on purpose in the places below. **Do not "fix" these back**: each one was ruled on in review, and the oracle matrix (`packages/engine/test/formats/roundtrip.test.ts`) encodes them as named normalizations N1–N11, so undoing one breaks the matrix. To change one, get a ruling, update the matrix normalization and this list together.

| Deviation                                                                                                                                                                                                                                                                                                                     | Where                                                                                                          | Matrix |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------ |
| The encoder always adds a trim before END; EXP and DST keep it (DST as its three-jump trim).                                                                                                                                                                                                                                  | `encodePlan` in `src/formats/encoder.ts`                                                                       | N1, N5 |
| JEF, VP3 and XXX drop that implicit final trim (pyembroidery adds none). JEF also drops an explicit final trim, because its end code `80 10` implies one. VP3 writes END as a trim, as pyembroidery does.                                                                                                                     | `withoutImplicitEndTrim` in `src/formats/util.ts` (`dropExplicit` for JEF), `writeJEF`, `writeVP3`, `writeXXX` | N1     |
| Long stitches are split into stitches, not jumps (pyembroidery's default).                                                                                                                                                                                                                                                    | `encodePlan`                                                                                                   | —      |
| Stops are dropped when nothing is sewn before them, when no stitch follows before the next color change or END, or right after another stop/color change, so no empty block is left (pyembroidery always emits STOP).                                                                                                         | `encodePlan`                                                                                                   | —      |
| Empty color blocks are dropped together with their thread (pyembroidery keeps a placeholder and shifts the rest).                                                                                                                                                                                                             | `encodePlan`                                                                                                   | N3     |
| PES color code is each block's own thread index; same-color neighbouring blocks are not merged into one PE-Design color.                                                                                                                                                                                                      | `segmentBlocks` in `src/formats/pes.ts`                                                                        | N4     |
| `readPES` keeps duplicate colors as color changes (pyembroidery turns them into stops), and a PEC color byte of `0xFF` means no colors.                                                                                                                                                                                       | `readPecSection` in `src/formats/pec.ts`                                                                       | N4, N9 |
| `readVP3` drops END's trailing trim, so a design doesn't gain a trim on every write/read.                                                                                                                                                                                                                                     | `readVP3` in `src/formats/vp3.ts`                                                                              | N2     |
| VP3 block start positions are relative to the truncated (stored) center; pyembroidery uses the unrounded center and drifts half a unit.                                                                                                                                                                                       | `writeVP3`                                                                                                     | N10    |
| XXX writes a stitch in the 2-byte short form up to 124 units and never uses the `7D` long form for stitches (pyembroidery's own reader reads that as a jump).                                                                                                                                                                 | `writeXXX` in `src/formats/xxx.ts`                                                                             | —      |
| JEF always writes trims (as 3 zero jumps); pyembroidery's default has trims off.                                                                                                                                                                                                                                              | `writeJEF` in `src/formats/jef.ts`                                                                             | N8     |
| Missing threads become deterministic gray placeholders (`Color N`, `#808080`); pyembroidery picks random colors.                                                                                                                                                                                                              | `filler`/`paddedThreads` in `src/formats/util.ts`                                                              | N9     |
| JEF's header date defaults to the fixed `20000101000000` (pyembroidery uses the current time), so output is reproducible.                                                                                                                                                                                                     | `DEFAULT_DATE` in `src/formats/jef.ts`                                                                         | —      |
| The PEC label is 16 characters (pyembroidery truncates to 8). Labels and header text are transliterated (ø→o, ß→ss...) and reduced to printable ASCII.                                                                                                                                                                        | `writePecHeader` in `src/formats/pec.ts`, `src/formats/label.ts`                                               | —      |
| PEC palette assignment emulates CPython's `set` iteration order (hashes treated as unsigned), so palette indices match pyembroidery byte for byte.                                                                                                                                                                            | `pythonSetOrder` in `src/formats/pecPalette.ts`                                                                | —      |
| Thread colors are rounded half to even and clamped to 0..255; non-finite input throws `InvalidPlanError` (pyembroidery would wrap or crash).                                                                                                                                                                                  | `validatePlan` in `src/plan/validate.ts`                                                                       | —      |
| Trim recovery (`interpolate_trims`) is a single pass instead of pyembroidery's splice-in-a-loop; it gives the same records (checked against a direct port in `interpolateTrims.test.ts`).                                                                                                                                     | `interpolateTrims` in `src/formats/util.ts`                                                                    | —      |
| Stroke polylines with fewer than 2 distinct points (after dropping consecutive duplicates closer than 1e-9 mm) produce no stitch group (upstream invents a 1-px line); non-finite coordinates throw `InvalidPlanError`.                                                                                                       | `stitchStroke` in `src/elements/stroke.ts`                                                                     | —      |
| Plan assembly emits a `trim` before the jump whenever a same-colour gap needs a tie-off (gap over the collapse length, `minJumpLengthMM` or `forceLock`), unless `trimLongJumps` is false. Upstream only ties off and jumps (spec §6.2.6, the legacy app's trim-instead-of-jump behaviour). Colour changes get no extra trim. | `assemblePlan` in `src/stitchPlan/assemble.ts`                                                                 | —      |

## Never-break rules

1. **Valid files for all 6 formats** (EXP, PES, JEF, VP3, XXX, DST). Every writer's output must be readable by our reader and by pyembroidery, including for empty designs, single stitches, long jumps, off-center designs and odd design names.
2. **No server.** Everything runs client-side and works offline after the first visit. No accounts, no Python or Pyodide in the browser. Python and Ink/Stitch are test oracles only.
3. **UI voice.** Plain words, no embroidery jargon in the main flow, in Ken's friendly tone. Every user-facing string goes in `apps/web/src/strings.ts` (create it with the first real UI string, Stage 7), never inline in components.
4. **UI changes log.** Every UI tidy-up versus the legacy app is recorded in `docs/ui-changes-for-ken.md` (create it with the first tidy-up) with before/after screenshots and the reason.
5. **Font license tags.** Every bundled font keeps its LICENSE file and attribution. Non-commercial (NC) fonts are tagged "Personal use only" in the picker. No-derivatives (ND) fonts ship unmodified.
6. **License and size.** The project is GPL-3.0-or-later. Code ported from pyembroidery is MIT: its notice (`LICENSES/pyembroidery-MIT.txt`) must ship with the app and be shown or linked from the About screen when it is built (Stage 7/8), next to the Ink/Stitch (GPL-3) credit. The main app bundle stays at about 1 MB gzipped or less, excluding the geometry WebAssembly module and fonts, which load lazily.
7. **Automated tests are the gate.** Family sew-outs are final confirmation only.

## Porting rules

- Port faithfully first; improve later, with a test that shows why.
- Every ported file starts with a header naming its source, for example `// Ported from pyembroidery 1.5.1 EmbEncoder.py (MIT)` or `// Ported from Ink/Stitch v3.3.0 <path> (GPL-3)`. Cite the exact upstream path.
- Read the upstream source in full (from `.reference/`) before porting it.
- Keep upstream function and variable names where practical, so diffs against upstream stay readable.
- Keep the engine DOM-free.

## How to add a stage plan

Stages 0 and 1 are written in full in the main plan. Each later stage gets its own file, `docs/superpowers/plans/YYYY-MM-DD-stage-N-<name>.md`, written with the writing-plans skill once the previous stage is done.

1. Re-read the spec and the roadmap row for the stage; its scope, interfaces and exit criteria are fixed there.
2. Read the Ink/Stitch (or pyembroidery) source the stage ports from, in `.reference/`.
3. Break the work into bite-sized tasks: failing test, run to see it fail, implement, run to see it pass, commit.
4. Name exact files, interfaces and commit messages for each task, and state how the oracles are used.
5. Commit the plan before starting the stage.
