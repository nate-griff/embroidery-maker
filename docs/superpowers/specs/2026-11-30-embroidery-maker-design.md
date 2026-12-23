# Embroidery Maker: product rebuild design

Date: 2026-11-30
Status: awaiting Nathan's approval

## 1. Intent

Embroidery Maker was built by a non-programmer with Claude as a single HTML file: add words, shapes or a picture to a hoop, press "Make embroidery file", and save a file for a home embroidery machine. Its UI and plain-language voice are the best thing about it. Its stitches are not yet good enough to trust.

This project turns that MVP into a dependable product **without losing the legacy app's vision**. People who know nothing about embroidery should be able to make a name, monogram or simple picture, save it for their machine, and get a clean sew-out on the first try.

**Who uses it:**
- Family and friends. Mostly names and monograms on towels and shirts, plus some pictures.
- Nathan, for his Etsy shop. He uses the app as a fast starting point for picture designs, then finishes them in Ink/Stitch.

**Why now:** a review on 2026-11-30 compared the MVP against Ink/Stitch 3.3. All four of its file formats are valid, but stitch quality falls short:
- Satin direction snaps to 4 angles, so curves turn in visible steps.
- It trims about 10 to 30 times more than Ink/Stitch on the same shapes (a single heart: 18 trims vs 0).
- Satin coverage is light.
- The whole design is turned into pixels at 0.2 mm before stitching, so true vector shapes are lost.

## 2. Goals, non-goals, anti-goals

**Goals**
1. Lettering (names, monograms) sews at a quality comparable to Ink/Stitch's hand-digitized fonts.
2. Shapes and pictures (logos, clip art, kids' drawings, simple pet photos) come out clean and cartoon-like: smooth edges, sensible fill and satin choices, few trims.
3. The UI looks and feels like the legacy app (Section 5), and works well on a computer and on an iPhone. Other phones and tablets are supported.
4. Runs entirely in the browser: hosted on GitHub Pages, no server, works offline, installable as a PWA.
5. A machine picker sets the file format and the real hoop sizes.
6. An agent-friendly codebase. The repo will be handed to Claude agents for future fixes, so it needs strong automated tests and a thorough `AGENTS.md`.
7. A "Save for Ink/Stitch (.svg)" export with editable shapes and stitch settings, for Nathan's Etsy workflow.

**Non-goals**
- Photo-realistic embroidery (gradients, thread blending, shading). Users take those into Ink/Stitch.
- Accounts, cloud sync, sharing between users, or any backend.
- Full manual digitizing tools (editing satin rails and rungs, node editing). That's what Ink/Stitch is for.
- Commercial machine features (multi-head machines, sequins, chenille).
- Languages other than English, for now. Keep strings centralized so this can be added later.

**Anti-goals** (failure even if it technically works)
- It starts feeling like Ink/Stitch: jargon in the main UI, parameter panels, the need to understand underlay.
- The legacy app's look, wording or features get lost or watered down in the rewrite.
- Something needs a server, an account, or a large download (for example, a Python runtime in the browser was explicitly rejected).
- Family members get files that sew badly. When unsure, the app should warn in plain words rather than export something risky silently.

## 3. Constraints

- **Hosting:** GitHub Pages, static files only. The repo is `nate-griff/embroidery-maker`, currently private. It must become public to use free Pages.
- **Client-side only:** everything works in the browser, and offline after the first visit.
- **Download budget:** the main app should be about 1 MB gzipped or less, excluding the geometry WebAssembly module and fonts. Fonts and the geometry module load lazily and are cached by the service worker. No multi-tens-of-MB runtimes.
- **Device priority:** computer, then iPhone (Safari), then other phones, then tablets. Every flow must be usable on a 375 px-wide touch screen.
- **License:** GPL-3.0-or-later. Ink/Stitch is GPL-3, and porting its algorithms makes this a derivative work. pyembroidery (MIT) can be ported freely, with attribution.
- **Fonts:** every bundled font keeps its license file. Ink/Stitch's fonts use a mix of licenses (Section 6.4).
- **Nobody on the team has an embroidery machine.** Correctness comes from automated comparison against Ink/Stitch (Section 8). Family sew-outs happen at the end as final confirmation, not as gates.
- **Credit:** The original MVP stays in `legacy/Embroidery-Maker.html` as the reference for look and behavior, and the README credits its original authors.

## 4. Approaches considered

| | Approach | Trade-off | Decision |
|---|---|---|---|
| A | Keep the legacy app's HTML/CSS shell almost verbatim, split its JS into TypeScript modules, replace only the stitch engine | Identical look by construction and least risk of losing details; less structured UI code | Not chosen |
| **B** | **Full rewrite: React + TypeScript + Vite UI, rebuilt to match the legacy app's look, on a new vector stitch engine ported from Ink/Stitch** | **Cleanest long-term structure and best for future agents; more UI work and a risk of drift, handled by a feature inventory and visual comparison against `legacy/`** | **Chosen by Nathan, for long-term maintainability** |
| C | Patch the existing raster engine | Cheapest, but the quality ceiling comes from rasterizing, so it can't reach the goals | Rejected |

Engine runtime options:
- Run Ink/Stitch's own Python through Pyodide: about 30–50 MB download. **Rejected** by Nathan.
- **Port Ink/Stitch's algorithms to TypeScript: chosen.**

React is the agent's call: coding agents know it best. Using GEOS compiled to WebAssembly for geometry is also the agent's call (Section 6.1).

## 5. The UI: what "keep the original vision" means

The legacy app (`legacy/Embroidery-Maker.html`) is the reference. The rebuild keeps:

**Layout**
- Top bar: design name, Undo/Redo, New, Open, Save, and the primary "Make embroidery file" button.
- Left toolbar: Select, Add picture, Trace, Add words, Add shape, Brush, Eraser, and the rest of its tools.
- The hoop canvas in the middle, with grid, zoom and fit controls, and the live estimate under it ("About N min · stitches · colors · thread").
- The right panel: hoop, fabric, and the selected object's properties.
- On narrow screens, its responsive arrangement.

**Look**
- Its colors (the warm off-white background and pink/raspberry accent), typography, rounded cards and button styles.
- Pull exact values from the legacy CSS (lines 7–234) into design tokens.

**Voice**
- Plain words, second person, with no embroidery jargon in the main flow ("Save for my Bernina", "Working out stitches…", the stabilizer advice, "Watch it sew").
- All user-facing text lives in one strings module.

**Features to carry over.** Build a checklist from the legacy file before rebuilding the UI. It includes at least:
- **Editor:** text, shape library (basic, holiday, nature, frames and badges, symbols), pen-drawn shapes, brush and eraser, bucket fill, knockout of things underneath, layer order, flip and rotate, multi-select, pinch-zoom, larger touch handles on coarse pointers.
- **Picture wizard:** load, crop/cut, background removal, reduce colors, palette editing, simplify, undo/restore. Also "Trace" mode, which recognizes letters in a picture and turns them into editable text.
- **Templates:** test sew-outs per fabric, monograms, names, badges and patches, family and gifts, holidays, work and school.
- **Fabric presets:** woven, knit, fleece and towel, with stabilizer advice.
- **"Dial in" tuning:** per-fabric adjustments from a test sew-out or a "what went wrong" list, a change log, undo/reset, and a shareable tuning code.
- **Export screen:**
  - "Watch it sew" playback with a speed setting and a realistic view
  - stats, the thread list with yardage, safety warnings
  - format choice with plain-language steps
  - printables: placement template, thread list, coloring page
  - PNG export
- **Files:** open and import embroidery files (EXP, DST, PES, JEF, plus whatever pyembroidery can read that we choose to support). Save and open the design file, with autosave.

**Tidy-ups are allowed** where testing shows something is confusing (unclear labels, crowded panels on phones). Every tidy-up is logged in `docs/ui-changes-from-legacy.md` with before/after screenshots and the reason, so the changes can be reviewed.

**New UI, fitted into existing places rather than new screens:**
- **Machine picker:** chosen on first run in a small friendly dialog, changeable from the hoop section and the export screen.
- **Font picker:** a "Sews best" group with Ink/Stitch fonts at the top of the legacy app's existing picker, with its categories kept.
- **"Save for Ink/Stitch (.svg)":** an advanced option on the export screen, collapsed by default.

## 6. The stitch engine

A standalone package (for example `packages/engine`) with no DOM dependencies. It runs in a Web Worker and can be tested in Node.

**Input:** a design document of vector objects, each with a stitch type, settings and color.
**Output:** a stitch plan: commands (stitch, jump, trim, color change, stop, end) in 0.1 mm units, plus thread metadata and stats.

### 6.1 Geometry

- Use GEOS compiled to WebAssembly (for example the `geos-wasm` package or an equivalent). Ink/Stitch relies on Shapely, which wraps GEOS, so ported code behaves the same way. Budget: a few MB, lazy-loaded and cached.
- The builder may substitute JSTS (a pure JavaScript port of the same geometry model) if GEOS-wasm proves impractical on iOS Safari. Record the reason.
- Curves are flattened to a configurable tolerance (default about 0.05 mm). Shapes never go through pixels for stitching.

### 6.2 Algorithms to port from Ink/Stitch (v3.3 source)

1. **Satin column from rails and rungs:** continuous stitch angle, zigzag spacing, pull compensation (absolute and percent), short-stitch handling on tight curves, max stitch length with split stitches, and reverse/swap rails. Underlays: center walk, contour and zigzag. Ink/Stitch lettering fonts are already made of satin columns, so this powers the "Sews best" fonts directly.
2. **Auto-fill (tatami)** with Ink/Stitch's graph-based routing:
   - Travel along the shape's edges and inside the shape instead of jumping.
   - Fill underlay.
   - Staggered rows, row spacing, max stitch length, angle, pull compensation, expand.
   - Handling of holes and of shapes split by holes.
3. **Running and bean (triple) stitch,** with repeats.
4. **Auto-run:** route running stitches through connected strokes with minimal jumps.
5. **Lock stitches:** Ink/Stitch's tie-in/tie-off types (half stitch, arrow and so on), scaled.
6. **Travel and trim decisions across objects:** trim only when travel would be too long or would show. Color blocks sorted, and same-color objects joined where routing allows.
7. **Satin from outlines** (needed for the legacy app's TrueType fonts and for thin regions in pictures; Ink/Stitch does this only semi-manually):
   - Generate a centerline/medial axis, place rails and rungs automatically, then reuse (1).
   - Wide or blobby parts fall back to fill.
   - This is the riskiest algorithm in the project (Section 10).
8. **Appliqué:** placement line, stop, tack-down, stop, satin edge. This is the sequence the legacy app already uses.

### 6.3 the legacy app's "Auto" stitch choice

- Keep the legacy app's per-object stitch types (auto, satin, fill, outline, appliqué) and densities (light, normal, dense).
- "Auto" chooses satin for strokes narrower than the fabric's `satMax` (its presets) and fill otherwise, decided per stroke segment. A letter can mix both.
- Keep its fabric presets and tuning system as the source of default settings. Map each preset onto the ported parameters (pull compensation, spacing, underlay choice).
- Keep its safety checks: tiny-stitch cleanup, the dense-spot warning, the outside-hoop warning, the minimum letter size per fabric.

### 6.4 Lettering

- **"Sews best" fonts:** bundle a curated subset of Ink/Stitch's 140 lettering fonts (`fonts/src/*`, each with `font.json`, `ltr.svg` and `LICENSE`).
  - **License handling** (Nathan's decision): include non-commercial (CC-BY-NC / NC-SA) fonts. In the font picker, mark each one plainly, for example a "Personal use only" tag plus a one-line explanation, so Nathan and others selling designs know not to use them commercially. Agent's call: also include no-derivatives (ND) fonts. We bundle their glyph files unmodified, and stitching text with a font is use, not a modified font. Show each font's license in its details. Keep every font's LICENSE file and attribution in the build.
  - Prioritize monogram fonts (circular 3-letter, floral and initials monograms), plus a spread of block, serif, script and small-size fonts.
  - Respect each font's `min_scale`/`max_scale`, kerning, letter case and special glyph behaviors (for example the monogram frame characters).
  - Load glyph data lazily per font.
- **legacy fonts:** keep its roughly 70 OFL/Apache Google Fonts and their categories. Use real glyph outlines (for example via opentype.js) and stitch them with algorithm 7. Show a plain-language warning below each font's safe minimum size.
- **Defaults and templates** (Nathan's decision): the default "Add words" font and every monogram, name and badge template switch from legacy fonts to the closest-looking "Sews best" font. Log each swap in `docs/ui-changes-from-legacy.md` with before/after images.
- **Quality bar:** Goal 1 applies to the "Sews best" fonts. Legacy fonts are best-effort (algorithm 7 plus size warnings) and don't block launch.
- **Text features to keep:** arch/curved text, outline, shadow and fill options, fit-to-width, and the templates' monogram layouts.

### 6.5 Pictures

**Document model (agent's call):**
- Pictures and brush drawings stay paintable pixel maps: a color-label map plus a palette, exactly like the legacy app's `bitmap` objects. That way Brush, Eraser, bucket fill/erase, "click to remove" and knockout work as they did in the legacy app.
- The engine traces each pixel-map object into vector shapes when it plans stitches, and caches the result per object version. Editing one picture re-traces only that picture, so live estimates stay responsive.
- The wizard's separate "Trace into shapes & text" step still makes true vector shapes and text, as before.
- The Ink/Stitch SVG export uses the traced vectors.

Keep the legacy app's wizard flow. Replace what happens after colors are chosen:
- Trace each color region into smooth vector shapes (potrace-style tracing).
- Merge specks below a minimum area into their neighbors.
- Hand the result to the engine. Thin regions get satin via algorithm 7, large regions get fill, and dark details and outlines go on top.
- Order colors to limit color changes, and respect layering.

Target: clean cartoon-style results from logos, clip art, kids' drawings and simple pet photos.

**Definition of done for pictures and for legacy fonts.** Ink/Stitch can't auto-digitize these, so there's no automatic comparison.
- **Judge:** Nathan.
- **Test images:**
  - Nathan's Etsy source art in `/mnt/smb/Etsy` (the PNGs behind designs he has already traced by hand in Ink/Stitch; copy a curated set into the repo's test corpus with his OK)
  - a few family photos, a kid's drawing and some clip art he picks
- Where a hand-made Ink/Stitch version exists, show our result next to it, with stats (stitches, trims, colors, density hot spots).
- Build a review page or script that produces these side-by-sides for Nathan to approve.

### 6.6 File formats

Port the writers (and the readers needed for "Open"/import) from pyembroidery, Ink/Stitch's file library:

| Format | Machines | Priority |
|---|---|---|
| EXP | Bernina (default machine) | Primary |
| PES | Brother / Baby Lock (full PES v6, not PEC-only) | Primary |
| JEF | Janome / Elna (with proper trims) | Secondary |
| VP3 | Husqvarna Viking / Pfaff | Secondary |
| XXX | Singer | Secondary |
| DST | "Other / not sure" | Secondary |

Thread colors map to each brand's palette where the format stores colors.

**"Save for Ink/Stitch (.svg)":**
- Writes an SVG with Ink/Stitch's version metadata, so Ink/Stitch doesn't show its "unversioned SVG" popup.
- Each object becomes a path carrying `inkstitch:*` attributes that match the settings the engine used: satin columns as rails and rungs, fills with angle, spacing and underlay.
- Grouped by color, in stitch order.
- Text becomes path groups, since Ink/Stitch can't re-letter our text.

### 6.7 Machine profiles

| Profile | Format | Hoops |
|---|---|---|
| Bernina (default) | EXP | Common home hoops: small, medium, large oval, maxi, jumbo |
| Brother / Baby Lock | PES | 4×4 (100×100), 5×7 (130×180), 6×10 (160×260), 8×12 (200×300) |
| Janome / Elna | JEF | Common SQ/RE hoops |
| Husqvarna Viking / Pfaff | VP3 | Common hoops |
| Singer | XXX | Common hoops |
| Other / not sure | DST | Custom width × height |

- Exact hoop dimensions are for the builder to research and record, with sources, in a data file.
- The machine models for the final sew-out (the legacy app's Bernina, a family member's Brother) aren't known yet. Support common current Bernina and Brother models, and check the specific models once Nathan provides them. Guard known older-machine limits where cheap (for example a warning on stitch count or color count).
- Picking a machine sets the default export format and the hoop list. The user can still choose any format on the export screen.
- Stored in local storage.

## 7. Architecture

- **Stack:**
  - React + TypeScript + Vite, with npm workspaces for app, engine and fonts.
  - The canvas editor is an imperative module (drawing, hit testing, gestures) wrapped by a React component.
  - App state in a small store (for example Zustand) with undo/redo snapshots, like the legacy app's.
- **Engine in a Web Worker:** live estimates and the export plan never block the UI. The worker is cancellable when the design changes.
- **Persistence:**
  - Autosave to IndexedDB, with a visible warning if saving fails. The legacy app fails silently once localStorage fills.
  - Save and Open of a `.json` design file, versioned with migrations. Can import the legacy v1 design JSON.
- **PWA:** web app manifest, icons, and a service worker that precaches the app shell and caches fonts and the geometry module after first use. Fully offline after the first visit. An "update available, tap to refresh" prompt.
- **Deploy:** a GitHub Actions workflow builds and deploys to GitHub Pages on push to `main`. Pull requests run the tests.
- **Launch** (Nathan's decision): one launch, a single switch-over once the new app matches the legacy feature checklist and passes the tests. Until then the family keeps using the legacy app, and the repo can stay private. During development, preview builds are checked locally (or via a private preview). The repo goes public and Pages goes live at launch.
- **Migration (agent's call):**
  - The new site lives at a new web address, so old localStorage autosaves can't carry over automatically. Opening a legacy design `.json` file works (v1 import, including its RLE bitmaps).
  - Legacy tuning values and EMT1 tuning codes aren't imported, because they were set against the old engine. Everyone starts from the fabric presets, and the "Dial in" screen says so once.
- **Repo docs:**
  - `AGENTS.md`: architecture, how to run things, the testing contract, "never break" rules (file format correctness, the UI voice, no server), and how to update reference outputs.
  - `README.md`.
  - `docs/ui-changes-from-legacy.md`
  - `LICENSE` (GPL-3.0-or-later), plus the font licenses.

## 8. How we know it works

There's no machine in the loop, so the tests are the safety net.

1. **Format tests:**
   - Every writer's output is read back by our readers and by pyembroidery (Python, in CI) with the same commands and bounds, apart from the deviations ruled in review. Those are listed in `AGENTS.md` under "Deliberate deviations", and the oracle matrix compares through a named normalization for each. Examples: the final trim before END, JEF dropping that final trim, PES color codes per block, and VP3 block positions, where pyembroidery's writer drifts half a unit.
   - Round-trips through Ink/Stitch's own import where practical.
   - Golden files for regression.
2. **Engine comparison against Ink/Stitch.** A test corpus of SVGs with Ink/Stitch attributes, run through the real Ink/Stitch CLI (in CI, or reference outputs generated locally and checked in). Covers satin rings, S-curves, letters from several fonts, fills with holes and concave shapes, and multi-object, multi-color layouts.
   - Compare stitch count (within ±10%), trim and jump counts (ours ≤ Ink/Stitch + small tolerance), coverage and density maps, max stitch length, and the satin angle continuity metric.
   - Render side-by-side PNGs as review artifacts.
3. **Quality checks independent of Ink/Stitch:**
   - no stitch over max length, no stitch under about 0.3 mm
   - density hot spots below the threshold
   - all stitches inside the hoop
   - every color block starts with a tie-in and ends with a tie-off
4. **UI tests:**
   - Playwright flows on desktop and iPhone-sized viewports: add a name, apply a monogram template, run the picture wizard, export each format, use the app offline.
   - Visual comparison against the legacy app for key screens.
5. **Final confirmation:** Testers on two machines (Bernina and Brother) sew a name, a monogram and a picture before launch. Not a gate for earlier stages.

## 9. Left to the builder

- Exact package choices (store library, the GEOS-wasm package, the tracing library, test runner) and folder structure.
- Exact hoop dimensions per machine (researched and cited).
- Which Ink/Stitch fonts make the curated list, within the license rule and the priorities above.
- Mapping the legacy app's fabric presets onto ported parameters, and the comparison tolerances. Tune them against the corpus and document them.
- Order of the stages in the development plan, as long as lettering quality comes before picture quality. It is a single launch, so the stages are internal milestones.

## 10. Risks

- **Automatic satin from outlines** (algorithm 7) is research-grade. Fallback: fill for anything the medial-axis method can't handle cleanly, plus steering users toward "Sews best" fonts.
- **Porting effort:** Ink/Stitch's satin and fill modules are large. Port them faithfully module by module with comparison tests, rather than re-inventing them.
- **iOS Safari limits:** WebAssembly memory, Web Worker quirks, and storage eviction for PWAs that aren't installed. Test on a real iPhone early.
- **UI drift in the rewrite:** handled by the legacy feature checklist, visual comparisons and the UI change log.
