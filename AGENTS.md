# AGENTS.md

Guide for anyone (human or agent) working in this repo.

## What this is

Embroidery Maker: a browser app where you add words, shapes or a picture to a hoop and save a file for a home embroidery machine. This repo rebuilds it as a React + TypeScript PWA with a vector stitch engine ported from Ink/Stitch (GPL-3) and pyembroidery (MIT).

The original app was made by **Ken**, who is credited as the original author (README and the About screen). His single-file MVP lives in `legacy/Embroidery-Maker.html` and stays the reference for look, voice and behavior.

- Spec: `docs/superpowers/specs/2026-11-30-embroidery-maker-design.md` (read sections 1, 3, 7 and 8 first)
- Plan: `docs/superpowers/plans/2026-11-30-embroidery-maker-rebuild.md` (Global Constraints, Roadmap, per-stage tasks)

## Repo map

| Path                                               | What it is                                                                                                                        |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `packages/engine` (`@em/engine`)                   | Pure TypeScript, no DOM. Plan types and stats, geometry, stitch algorithms, file formats. Runs in a Web Worker and in Node tests. |
| `apps/web` (`@em/web`)                             | React 19 + Vite UI. All user-facing strings live in `apps/web/src/strings.ts`.                                                    |
| `legacy/`                                          | Ken's original single-file app. Reference only; don't modify.                                                                     |
| `docs/superpowers/specs`, `docs/superpowers/plans` | Spec and plans.                                                                                                                   |
| `docs/review/`                                     | Review artifacts, including the legacy sample plan used as a test fixture.                                                        |
| `docs/ui-changes-for-ken.md`                       | Log of every UI tidy-up versus the legacy app.                                                                                    |
| `tools/oracle/`, `tools/inkstitch/`, `scripts/`    | Oracle tooling (see below).                                                                                                       |
| `.reference/`                                      | Gitignored upstream sources (pyembroidery, Ink/Stitch), fetched by `scripts/fetch-references.sh`.                                 |

## Commands

```sh
npm install
npm run dev                          # web app dev server
npm test                             # vitest in every workspace
npm test -w @em/engine -- <pattern>  # focused engine tests
npm run typecheck                    # tsc -b
npm run lint                         # eslint + prettier --check
npm run build                        # production build of the web app
```

CI runs test, typecheck and lint on every push and pull request. Keep all three green.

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

- Run the oracle tests (`ORACLE_PYTHON=... npm test -w @em/engine`) whenever you touch a file writer or reader, the encoder, or anything that changes written bytes.
- Compare against Ink/Stitch whenever you port or change a stitch algorithm.

Golden and reference files:

- Regenerate goldens only with the provided script (`npm run goldens -w @em/engine -- --yes`), then inspect the diff summary and read each file back with `tools/oracle/read_pattern.py` before committing.
- Regenerate Ink/Stitch reference outputs only with `tools/inkstitch/run.sh`.
- **Never edit golden or reference files by hand.** If one is wrong, fix the code or the generator and regenerate.

Gotcha: running Ink/Stitch's CLI on an SVG that lacks its svg version metadata pops a blocking GUI dialog on desktops. Always start from `tools/inkstitch/template.svg` or include the metadata. The required element (from `lib/update.py` and `lib/metadata.py` in the v3.3.0 source) is `<metadata><inkstitch:inkstitch_svg_version>4</inkstitch:inkstitch_svg_version></metadata>`, with `xmlns:inkstitch="http://inkstitch.org/namespace"`. `tools/inkstitch/run.sh` refuses to run on an SVG without it. Run it headless: `env -u DISPLAY -u WAYLAND_DISPLAY tools/inkstitch/run.sh in.svg dst out.dst`. An SVG with no stitchable objects exits 0 with empty output. Ink/Stitch is not available in CI, so nothing in CI may call `run.sh`.

## Never-break rules

1. **Valid files for all 6 formats** (EXP, PES, JEF, VP3, XXX, DST). Every writer's output must be readable by our reader and by pyembroidery, including for empty designs, single stitches, long jumps, off-center designs and odd design names.
2. **No server.** Everything runs client-side and works offline after the first visit. No accounts, no Python or Pyodide in the browser. Python and Ink/Stitch are test oracles only.
3. **UI voice.** Plain words, no embroidery jargon in the main flow, in Ken's friendly tone. Every user-facing string goes in `apps/web/src/strings.ts`, never inline in components.
4. **UI changes log.** Every UI tidy-up versus the legacy app is recorded in `docs/ui-changes-for-ken.md` with before/after screenshots and the reason.
5. **Font license tags.** Every bundled font keeps its LICENSE file and attribution. Non-commercial (NC) fonts are tagged "Personal use only" in the picker. No-derivatives (ND) fonts ship unmodified.
6. **License and size.** The project is GPL-3.0-or-later. The main app bundle stays at about 1 MB gzipped or less, excluding the geometry WebAssembly module and fonts, which load lazily.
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
