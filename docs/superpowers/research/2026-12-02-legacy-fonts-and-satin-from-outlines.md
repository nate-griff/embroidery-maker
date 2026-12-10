# Legacy fonts and satin from outlines (algorithm 7): research for Stage 5b

Cited from the Stage 5b plan as **K§n**. This continues L§7 of `2026-12-01-inkstitch-lettering.md`, and where the two
differ this document replaces it (K§2.6 and K§3.2 say why). Upstream paths are under `.reference/inkstitch/` (v3.3.0).
Abbreviations:

- **LEG** `legacy/Embroidery-Maker.html`
- **F2S** `lib/extensions/fill_to_stroke.py`
- **FTS** `lib/extensions/fill_to_satin.py`
- **S2S** `lib/elements/utils/stroke_to_satin.py`
- **SPEC** `docs/superpowers/specs/2026-11-30-embroidery-maker-design.md`
- **PLAN** `docs/superpowers/plans/2026-11-30-embroidery-maker-rebuild.md`
- **5A** `docs/superpowers/plans/2026-12-01-stage-5a-lettering.md`
- **AG** `AGENTS.md`

Engine paths are under `packages/engine/src/`. The research docs are cited as L§n (lettering), R§n (satin) and F§n
(fill).

Every number marked *(measured)* comes from the scripts in K§7. They ran on the 76 WOFF2 files decoded byte for byte
from legacy `FONT_DATA`, in a scratch directory outside the repo. Those scripts are not committed. CDT and Voronoi
timings come from Node 22 / CPython 3.12 on the sandbox VM, so treat them as ratios rather than absolute browser times.

## K§0 Summary for the planner

- **the legacy app's set is 76 fonts in 6 categories** (LEG:1746-1910): Bold & block 13, Fun & rounded 17, Classic & elegant 10,
  Script 14, Handwritten 7, Holiday & themed 15. The data is base64 WOFF2 subsets, 1,787,240 bytes decoded (median
  19.5 KB a font). **67 are OFL-1.1 and 9 are Apache-2.0**, per google/fonts `METADATA.pb` (K§1.5). Legacy carries no
  licence text; 5b has to add it (AG never-break rule 5).
- **Legacy never stitches glyph outlines.** It rasterises canvas `fillText` and analyses runs of pixels (LEG:1135-1209).
  If the whole object's 80th-percentile stroke is ≤ satMax it uses satin, otherwise fill (LEG:1398). Its size check is
  the fabric's `minLetter` (letter height = 0.7 × size), plus a hard-coded `thin` flag on 8 fonts that prints "at least
  1 inch tall" (LEG:3116, 3138, 3319). That flag misses all six high-contrast didones (K§1.4).
- **Outlines: ship the legacy WOFF2 files unchanged and read them with `fontkit` at runtime** (core build + WOFF2,
  129 KB gzipped, lazy, in the worker). It parsed all 76 fonts in 16 ms *(measured)* and kerns correctly. **opentype.js
  2.0.0 is out:** `getPath` throws on 7 of 76 fonts, and kerning reads 0 on 7 fonts that do kern (K§2.3). The same
  WOFF2 file feeds the canvas `FontFace`, so there is one source of truth and no CDN (K§2).
- **Algorithm 7: use a chordal axis on a constrained Delaunay triangulation (CDT), with `delaunator` +
  `@kninnug/constrainautor`** (7.3 KB gzipped, ISC). It runs 0.2-1.9 ms a glyph against 11-260 ms for geos-wasm's CDT
  *(measured)*. Triangles become terminal, sleeve or junction triangles. Sleeve chains become **limbs**, and their chords
  are already rungs, so the existing satin port gets real rails and rungs with no new satin code (K§3).
- Two extras make it work on real fonts. An **ear-hug rule** treats an internal edge whose ends are ≤ 1.1 × its length
  apart along the outline as boundary; without it, curves grow false junctions. **Spur pruning** removes T-ended limbs
  shorter than 2 × their width (corners, short serifs). With both, anton `O` comes out as one loop limb and `I` as one
  stem *(measured)* (K§3.4).
- **Per piece:** satin when SATIN_FLOOR ≤ width ≤ fabric satMax; tatami fill for wider parts and messy junctions; a
  running-stitch centreline below the floor. Decide per glyph first (all satin / all fill), then per segment only for
  mixed glyphs, so letters don't look patchy (K§3.7). **Fail safe per connected part:** any throw, a satin diagnostic
  that means "not stitched", or stitched coverage below 0.9 IoU replaces that part with one tatami fill of the outline
  (K§3.8).
- **The safe minimum size is computed, not flagged.** At build time each font gets `thinEm`, the length-weighted 10th
  percentile of limb widths in em. Then `minSize(font, fabric) = max(minLetter / 0.7, minStroke(fabric) / thinEm)`,
  with `minStroke = minLetter / 5 mm` (woven 1.0, towel 1.6). The median font needs 12.8 mm size (8.9 mm letters) on
  woven; the range is 7-100 mm (K§4). A new `thin-strokes` safety warning sits beside `small-letters` in
  `safety/checks.ts`.
- **Hard fonts:** bungee-shade (hairlines 0.010 em, needs 100 mm), frijole (42.6 limbs a glyph, 32% of its area in
  junctions) and monoton (33.7 limbs a glyph, multi-line inlines). They fall back to fill or running stitch per part;
  the plan should let Nathan hide or flag them (K§6.1).
- **Testing:** automatic invariants on every font × a glyph corpus (valid plan, finite, rungs inside, coverage IoU, max
  stitch length, density bounds, determinism, budget). Plus a dev-only review page that shows outline, skeleton and
  stitches side by side, for Nathan's "judge it by eye" acceptance (SPEC §6.4, §6.5) (K§5).

## K§1 legacy fonts in legacy

### K§1.1 Data and loading

- `const FONT_DATA = {...}` (LEG:1746-1823) maps each font id to a base64 WOFF2 string. There are 76 entries, 1,787,240
  bytes decoded, 6-92 KB each (median 19.5 KB; graduate smallest, frijole largest) (K§1.7).
- `FONT_CATS` (LEG:1824-1831) has 6 ids with labels: `bold` "Bold & block", `fun` "Fun & rounded", `classic` "Classic &
  elegant", `script` "Script", `hand` "Handwritten", `theme` "Holiday & themed".
- `FONTS` (LEG:1832-1910) has `{label, fam: 'EM <id>', weight, cat, thin?}` for each font.
- Loading (LEG:1931-1938): `new FontFace(f.fam, 'url(data:font/woff2;base64,…)')` for every font at start-up. The code
  comment says "no internet needed". There is no lazy loading; everything is in the 2.7 MB HTML.
- The new app already ships one of them. `apps/web/public/fonts/fredoka.woff2` (15,900 B) is **byte-identical** to
  legacy's fredoka (same SHA-256 prefix `ee61b48acab42fcf` *(measured)*). It comes with `OFL-fredoka.txt` and is loaded
  by `apps/web/src/canvas/fonts.ts:26` (Stage 7 plan l.46: "extracted from legacy FONTS.fredoka"). 5b extends this
  pattern to all 76.
- `TextObject.font` holds these ids (design/types.ts:50-71: "Legacy files hold legacy font names (`fredoka`, ...); Stage
  6b maps them"). Old project files therefore already refer to fonts by these ids, and the ids must stay stable.

### K§1.2 How legacy stitches text

Legacy never sees an outline. The pipeline is:

1. **Rasterise** (`rasterizeDesign`, LEG:4422-4479) at `ppm = min(5, sqrt(1.4e6 / (hoopW × hoopH)))` pixels a mm. That
   is about 5 px/mm on a 100 mm hoop and about 3.3 px/mm on 200 × 200. Text is drawn with canvas `fillText`
   (LEG:2320-2342). To keep thin strokes, it is **grown** by `grow = clamp(0.05 + (12 − size × 0.7) × 0.012, 0.05,
   0.15)` mm (LEG:4465).
2. **Stroke analysis** (`strokeAnalysis`, LEG:1135-1209) measures pixel run lengths in 4 directions (0/45/90/135°) and
   takes the shortest at each pixel. `strokeMM` is the **80th percentile** of those widths (LEG:1158).
3. **Satin or fill for the whole object** (LEG:1398-1401): satin if `strokeMM ≤ fab.satMax && strokeMM ≥ 0.25`, else
   fill. Satin pull is `min(fab.pull + 0.05, max(0.12, 0.28 × strokeMM))` (LEG:1406-1407), the same formula as
   `satinParamsFor` today (design/fabric-map.ts:72).
4. **Rescue** of tiny parts (`rescue`, LEG:1354-1376) keeps parts that would otherwise vanish.

Two consequences matter for 5b:

- **One decision per object.** A bold display font at 40 mm is all fill even where some strokes are thin, and a script
  at 15 mm is all satin even where swashes are 3 × thicker. Algorithm 7 decides per glyph and per limb (K§3.7).
- **Raster resolution limits detail.** At 3.3-5 px/mm a 0.5 mm hairline is 2 px. The `grow` term deliberately thickens
  small text by up to 0.15 mm a side. SPEC §6.1 forbids this route for the new engine ("Shapes never go through pixels
  for stitching"), so the replacement has to work on vectors.

### K§1.3 Legacy minimum-size logic

- `FABRICS` (LEG:1009-1020; engine copy in design/fabrics.ts:23-68):

  | Fabric | satMax (mm) | minLetter (mm) |
  |---|---|---|
  | woven | 6.5 | 5 |
  | knit | 6 | 6 |
  | fleece | 6 | 7 |
  | towel | 5 | 8 |

  The source comment says: "satMax = widest part (mm) that gets satin in Auto, minLetter = smallest letter height (mm)
  that reads well." The tuning limits are `satMax [3, 9]` and `minLetter [3, 14]` (LEG:4738).
- **Size warning** (LEG:3138, 3319): `o.size * 0.7 < FABRICS[S.fabric].minLetter` shows "Letters this small may not
  stitch clearly on this fabric." The engine already has this as `findSmallText` → `{code: 'small-letters', letterMM,
  minLetterMM}` (safety/checks.ts:31, 137-149, ratio `LETTER_HEIGHT_RATIO = 0.7`).
- **Thin flag** (LEG:1832-1910): 8 fonts carry `thin: true`: great-vibes, allura, parisienne, alex-brush, amatic-sc,
  indie-flower, architects-daughter and monoton. Choosing one shows "This is a thin style. It stitches best with letters
  at least 1 inch tall." (LEG:3116), and the picker label gets " · best large" (LEG:3467).
- A related line for drawn strokes: "Lines thinner than about 2 mm may not stitch well." (LEG:3030).

So legacy has two rules: a per-fabric letter height, which is font-independent, and a static per-font flag with a fixed
25.4 mm threshold. K§4 replaces the flag with a measured, fabric-scaled number. For the 8 flagged fonts the computed
thresholds come out at 13-29 mm letter height on woven *(measured)*, close to legacy's 25.4 mm, so the legacy app's eye was about
right. The flag simply misses the didones (K§1.4).

### K§1.4 What the outlines actually look like *(measured)*

Method in K§7.2. Glyph outlines were unioned with the nonzero rule, triangulated, and split into limbs. Widths are in
**em** (1 em = the font size). "Size" below means the `TextObject.size` font size in mm, and letter height ≈ 0.7 × size.

- **Thin strokes (p10 of limb widths) range from 0.010 em (bungee-shade) to 0.214 em**, median ≈ 0.078 em. A 1.0 mm
  hairline therefore appears at sizes from 4.7 mm to 100 mm; the median is 12.8 mm (8.9 mm letters).
- **High-contrast didones are the hidden thin fonts.** abril-fatface, playfair-display, cinzel, cinzel-decorative,
  dm-serif-display and rozha-one have p10 of 0.021-0.029 em, so they need 35-48 mm size (24-34 mm letters) before their
  hairlines reach 1 mm. None of them has legacy's `thin` flag. uncial-antiqua (0.034) and fascinate (thick/thin ratio
  > 4) behave the same way.
- **The legacy thin fonts compute to 18-42 mm size:** great-vibes 39, allura 42, parisienne 39, alex-brush 40,
  amatic-sc 22, indie-flower 21, architects-daughter 18, monoton 29.
- **Bold fonts outgrow satin.** The p90 stroke exceeds woven satMax 6.5 mm above about 20-36 mm size: anton 36,
  titan-one 23, sigmar-one 20, fascinate 18. Above that, the wide parts need fill (or split satin, K§3.7).
- **Junction area** (the part of a glyph that is in junction triangles) is 2-32% of the glyph. Scripts are ~2-3%, bold
  sans 10-17%, frijole 32%, press-start-2p 26%, holtwood-one-sc 26%, sigmar-one 25%.
- **Busy fonts** (more than 15 real limbs a glyph after spur pruning): frijole 42.6, monoton 33.7, special-elite 20.8,
  mountains-of-christmas 19.2, press-start-2p 18.4, rye 16.9, new-rocker 15.3, graduate 15.1, pirata-one 15.1.
- **Overlapping contours.** 15 of 76 fonts have glyphs whose contours overlap, a leftover of variable-font instancing.
  A raw even-odd fill would punch holes in them. The worst are baloo-2 (40 glyphs), cinzel 49, quicksand 48, nunito 41,
  playfair-display 31, comfortaa 30, fredoka 24, caveat 9, knewave 5 and special-elite 3. dancing-script, frijole,
  merriweather, oswald and rye have 1 each. **A nonzero union is mandatory** (K§3.4 step 1).

### K§1.5 Licences

Source: each family's `METADATA.pb` in github.com/google/fonts (`license:` field), matched by family name; the mapping
is in K§7.1.

- **OFL-1.1: 67 fonts. Apache-2.0: 9 fonts:** cherry-cream-soda, chewy, luckiest (upstream dir
  `apache/luckiestguy`), mountains-of-christmas, permanent-marker, satisfy, special-elite, ultra and yellowtail.
- **Embedded name records are not reliable.** Name ID 13 (licence description) is empty in all 76 legacy subsets. Name
  ID 14 (licence URL) is the OFL or Apache URL, or empty for monoton and yellowtail. mountains-of-christmas embeds the
  OFL URL while google/fonts lists it as APACHE2. The licence catalog should therefore come from the google/fonts
  licence file, **not** from the font's name table.
- **Reserved Font Names.** These copyright strings declare a Reserved Font Name: abril-fatface, bree-serif,
  cinzel-decorative, cookie, courgette, creepster, frijole, graduate, henny-penny, lilita-one, passion-one,
  press-start-2p, russo-one, rye, titan-one. The legacy files are **subsets**, and some are **instances of variable
  fonts** ("Fredoka Light|Bold", "Nunito ExtraLight|Bold", "Quicksand Light|Bold", "Merriweather Light 18pt|Bold"). OFL
  §3 says a Modified Version may not use a Reserved Font Name; whether subsetting or instancing counts as modifying is
  an open question. The OFL FAQ is commonly read as allowing subsetting for web delivery, but this research did not
  fetch it. Legacy already ships these exact files, so 5b changes nothing about this. **Nathan's call** (K§8 R13).
- Apache-2.0 needs the LICENSE text and any NOTICE file kept. The build script that fetches the licence files should
  also fetch a NOTICE if the upstream dir has one (not checked in this research).

### K§1.6 File facts that drive the design *(measured with fontTools)*

- All 76 are **TrueType (`glyf`, quadratic) subsets** with 181-372 glyphs. Every one covers printable ASCII 95/95 and
  79-96 of the Latin-1 letters. There is no CFF, so cubic input never arises, but the engine `Segment` type has only
  `line` and `cubic` (geometry/svgPath.ts). **Quadratics must be raised to cubics** (exact: `c1 = p0 + 2/3 (q − p0)`,
  `c2 = p2 + 2/3 (q − p2)`).
- 12 upstream families are **variable** (baloo-2, caveat, cinzel, comfortaa, dancing-script, fredoka (2 axes), lora,
  merriweather (3), nunito, oswald, playfair-display, quicksand). The legacy files are static instances, which is good,
  because no runtime instancing is needed.
- **Kerning** lives in GPOS PairPos (format 1 and 2, some behind Extension lookups, type 9) and sometimes in the old
  `kern` table. Pair counts run from 0 to 25,543 (black-ops-one).
- Some fonts have **`ccmp`/`calt` chained-context lookups** (GSUB type 6). opentype.js fails on these (K§2.3).

### K§1.7 The 76 fonts

The columns are:

- **wt:** the legacy `weight`.
- **thin / med / thick:** limb-width p10 / p50 / p90 in em.
- **woven min size:** `max(5/0.7, 1.0/thin)` mm, with letter height in brackets.
- **towel min size:** `max(8/0.7, 1.6/thin)` mm.
- **all satin up to:** `6.5/thick`, the size above which woven needs fill or split satin for the widest parts.
- **flags:** `contrast` means thick/thin > 4; `busy` means more than 15 limbs a glyph; `overlap` means overlapping
  contours.

Licences come from google/fonts. WOFF2 bytes are the decoded legacy data.

| id | label | cat | legacy thin | wt | licence | WOFF2 B | thin p10 | med p50 | thick p90 | woven min size, em mm (letter mm) | towel min size, em mm | all satin up to em mm (woven) | junction area | limbs/glyph | flags |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| anton | Anton | bold |  | 400 | OFL | 18,612 | 0.150 | 0.171 | 0.178 | 7 (5) | 11 | 36 | 13% | 8.5 |  |
| bebas-neue | Bebas Neue | bold |  | 400 | OFL | 13,768 | 0.094 | 0.107 | 0.110 | 11 (7) | 17 | 59 | 11% | 8.4 |  |
| oswald | Oswald | bold |  | 700 | OFL | 12,672 | 0.128 | 0.160 | 0.179 | 8 (5) | 13 | 36 | 12% | 8.5 | overlap |
| archivo-black | Archivo Black | bold |  | 400 | OFL | 18,604 | 0.143 | 0.178 | 0.221 | 7 (5) | 11 | 29 | 16% | 8.5 |  |
| passion-one | Passion One | bold |  | 700 | OFL | 7,468 | 0.159 | 0.192 | 0.211 | 7 (5) | 11 | 31 | 20% | 8.5 |  |
| russo-one | Russo | bold |  | 400 | OFL | 7,344 | 0.138 | 0.162 | 0.180 | 7 (5) | 12 | 36 | 14% | 8.5 |  |
| titan-one | Titan | bold |  | 400 | OFL | 10,752 | 0.179 | 0.238 | 0.279 | 7 (5) | 11 | 23 | 21% | 8.1 |  |
| slab | Alfa Slab | bold |  | 400 | OFL | 19,052 | 0.164 | 0.213 | 0.266 | 7 (5) | 11 | 24 | 23% | 14.0 |  |
| bungee | Bungee | bold |  | 400 | OFL | 14,344 | 0.189 | 0.221 | 0.227 | 7 (5) | 11 | 29 | 18% | 8.6 |  |
| ultra | Ultra | bold |  | 400 | APACHE | 15,464 | 0.133 | 0.181 | 0.270 | 8 (5) | 12 | 24 | 24% | 14.0 |  |
| holtwood-one-sc | Holtwood | bold |  | 400 | OFL | 18,568 | 0.172 | 0.224 | 0.299 | 7 (5) | 11 | 22 | 26% | 13.7 |  |
| carter-one | Carter | bold |  | 400 | OFL | 28,140 | 0.146 | 0.176 | 0.196 | 7 (5) | 11 | 33 | 15% | 8.0 |  |
| black-ops-one | Stencil | bold |  | 400 | OFL | 31,408 | 0.127 | 0.170 | 0.216 | 8 (6) | 13 | 30 | 15% | 11.4 |  |
| fredoka | Fredoka | fun |  | 700 | OFL | 15,900 | 0.171 | 0.182 | 0.183 | 7 (5) | 11 | 35 | 17% | 7.7 | overlap |
| luckiest | Luckiest Guy | fun |  | 400 | APACHE | 17,360 | 0.179 | 0.211 | 0.234 | 7 (5) | 11 | 28 | 19% | 8.2 |  |
| chewy | Chewy | fun |  | 400 | APACHE | 19,920 | 0.136 | 0.153 | 0.172 | 7 (5) | 12 | 38 | 8% | 3.4 |  |
| baloo-2 | Baloo | fun |  | 700 | OFL | 19,436 | 0.120 | 0.140 | 0.151 | 8 (6) | 13 | 43 | 9% | 5.4 | overlap |
| sniglet | Sniglet | fun |  | 800 | OFL | 24,928 | 0.214 | 0.261 | 0.318 | 7 (5) | 11 | 20 | 11% | 2.9 |  |
| bubblegum-sans | Bubblegum | fun |  | 400 | OFL | 14,144 | 0.106 | 0.115 | 0.126 | 9 (7) | 15 | 52 | 13% | 9.1 |  |
| lilita-one | Lilita | fun |  | 400 | OFL | 10,672 | 0.156 | 0.180 | 0.205 | 7 (5) | 11 | 32 | 17% | 8.2 |  |
| boogaloo | Boogaloo | fun |  | 400 | OFL | 10,276 | 0.103 | 0.117 | 0.133 | 10 (7) | 16 | 49 | 12% | 8.5 |  |
| sigmar-one | Sigmar | fun |  | 400 | OFL | 44,184 | 0.143 | 0.217 | 0.321 | 7 (5) | 11 | 20 | 25% | 9.1 |  |
| bangers | Comic Book | fun |  | 400 | OFL | 23,528 | 0.126 | 0.146 | 0.161 | 8 (6) | 13 | 40 | 15% | 8.5 |  |
| righteous | Righteous | fun |  | 400 | OFL | 12,756 | 0.133 | 0.139 | 0.140 | 8 (5) | 12 | 46 | 11% | 7.6 |  |
| comfortaa | Comfortaa | fun |  | 700 | OFL | 13,416 | 0.090 | 0.097 | 0.104 | 11 (8) | 18 | 63 | 5% | 3.6 | overlap |
| quicksand | Quicksand | fun |  | 700 | OFL | 15,124 | 0.110 | 0.118 | 0.125 | 9 (6) | 15 | 52 | 6% | 3.8 | overlap |
| nunito | Nunito | fun |  | 700 | OFL | 16,228 | 0.099 | 0.113 | 0.127 | 10 (7) | 16 | 51 | 8% | 5.9 | overlap |
| knewave | Knewave | fun |  | 400 | OFL | 17,368 | 0.158 | 0.193 | 0.217 | 7 (5) | 11 | 30 | 13% | 5.6 | overlap |
| spicy-rice | Spicy Rice | fun |  | 400 | OFL | 22,712 | 0.151 | 0.179 | 0.201 | 7 (5) | 11 | 32 | 15% | 7.4 |  |
| cherry-cream-soda | Cream Soda | fun |  | 400 | APACHE | 24,236 | 0.096 | 0.116 | 0.140 | 10 (7) | 17 | 46 | 10% | 8.4 |  |
| abril-fatface | Abril | classic |  | 400 | OFL | 13,156 | 0.024 | 0.076 | 0.187 | 41 (29) | 65 | 35 | 10% | 14.1 | contrast |
| playfair-display | Playfair | classic |  | 700 | OFL | 23,224 | 0.024 | 0.072 | 0.159 | 42 (29) | 66 | 41 | 8% | 14.3 | contrast overlap |
| cinzel | Cinzel | classic |  | 700 | OFL | 15,184 | 0.028 | 0.076 | 0.149 | 36 (25) | 58 | 44 | 8% | 9.2 | contrast overlap |
| cinzel-decorative | Cinzel Fancy | classic |  | 700 | OFL | 15,488 | 0.029 | 0.079 | 0.150 | 35 (24) | 55 | 43 | 7% | 7.2 | contrast |
| dm-serif-display | DM Serif | classic |  | 400 | OFL | 24,744 | 0.024 | 0.068 | 0.143 | 42 (29) | 67 | 46 | 8% | 8.2 | contrast |
| bree-serif | Bree | classic |  | 400 | OFL | 10,348 | 0.089 | 0.107 | 0.119 | 11 (8) | 18 | 55 | 14% | 14.1 |  |
| rozha-one | Rozha | classic |  | 400 | OFL | 18,176 | 0.021 | 0.062 | 0.150 | 48 (34) | 77 | 43 | 9% | 13.9 | contrast |
| merriweather | Merriweather | classic |  | 700 | OFL | 48,660 | 0.069 | 0.101 | 0.144 | 14 (10) | 23 | 45 | 10% | 14.4 | overlap |
| lora | Lora | classic |  | 700 | OFL | 21,044 | 0.074 | 0.101 | 0.143 | 14 (9) | 22 | 45 | 12% | 13.7 |  |
| shrikhand | Shrikhand | classic |  | 400 | OFL | 15,940 | 0.099 | 0.148 | 0.242 | 10 (7) | 16 | 27 | 15% | 6.8 |  |
| lobster | Lobster | script |  | 400 | OFL | 33,844 | 0.061 | 0.100 | 0.141 | 17 (12) | 26 | 46 | 8% | 7.4 |  |
| pacifico | Pacifico | script |  | 400 | OFL | 32,280 | 0.095 | 0.115 | 0.136 | 11 (7) | 17 | 48 | 6% | 4.5 |  |
| dancing-script | Dancing Script | script |  | 700 | OFL | 25,444 | 0.042 | 0.065 | 0.080 | 24 (17) | 38 | 82 | 4% | 5.9 | overlap |
| satisfy | Satisfy | script |  | 400 | APACHE | 22,724 | 0.055 | 0.074 | 0.085 | 18 (13) | 29 | 76 | 5% | 5.6 |  |
| kaushan-script | Kaushan | script |  | 400 | OFL | 34,748 | 0.060 | 0.088 | 0.114 | 17 (12) | 27 | 57 | 7% | 7.1 |  |
| yellowtail | Yellowtail | script |  | 400 | APACHE | 18,308 | 0.068 | 0.079 | 0.093 | 15 (10) | 23 | 70 | 6% | 5.8 |  |
| cookie | Cookie | script |  | 400 | OFL | 14,456 | 0.031 | 0.054 | 0.073 | 32 (22) | 51 | 89 | 5% | 5.4 |  |
| courgette | Courgette | script |  | 400 | OFL | 24,964 | 0.076 | 0.093 | 0.101 | 13 (9) | 21 | 64 | 4% | 4.0 |  |
| grand-hotel | Grand Hotel | script |  | 400 | OFL | 19,188 | 0.067 | 0.076 | 0.078 | 15 (10) | 24 | 83 | 5% | 5.3 |  |
| damion | Damion | script |  | 400 | OFL | 27,964 | 0.070 | 0.084 | 0.099 | 14 (10) | 23 | 66 | 5% | 4.0 |  |
| great-vibes | Great Vibes | script | yes | 400 | OFL | 42,800 | 0.026 | 0.039 | 0.055 | 39 (27) | 62 | 118 | 2% | 4.9 |  |
| allura | Allura | script | yes | 400 | OFL | 26,488 | 0.024 | 0.034 | 0.043 | 42 (30) | 68 | 151 | 3% | 5.6 |  |
| parisienne | Parisienne | script | yes | 400 | OFL | 22,600 | 0.026 | 0.034 | 0.046 | 39 (27) | 62 | 142 | 2% | 9.4 |  |
| alex-brush | Alex Brush | script | yes | 400 | OFL | 33,288 | 0.025 | 0.035 | 0.048 | 40 (28) | 64 | 135 | 3% | 5.3 |  |
| permanent-marker | Marker | hand |  | 400 | APACHE | 29,564 | 0.127 | 0.154 | 0.177 | 8 (6) | 13 | 37 | 17% | 14.4 |  |
| caveat | Caveat | hand |  | 700 | OFL | 51,020 | 0.079 | 0.085 | 0.091 | 13 (9) | 20 | 72 | 6% | 5.9 | overlap |
| gloria-hallelujah | Gloria | hand |  | 400 | OFL | 18,596 | 0.078 | 0.085 | 0.097 | 13 (9) | 20 | 67 | 5% | 3.6 |  |
| patrick-hand | Patrick Hand | hand |  | 400 | OFL | 23,944 | 0.075 | 0.079 | 0.085 | 13 (9) | 21 | 77 | 5% | 4.0 |  |
| amatic-sc | Amatic | hand | yes | 700 | OFL | 27,220 | 0.045 | 0.051 | 0.056 | 22 (16) | 36 | 115 | 4% | 4.7 |  |
| indie-flower | Indie Flower | hand | yes | 400 | OFL | 19,508 | 0.049 | 0.055 | 0.062 | 21 (14) | 33 | 105 | 4% | 3.9 |  |
| architects-daughter | Architect | hand | yes | 400 | OFL | 13,156 | 0.057 | 0.067 | 0.080 | 18 (12) | 28 | 81 | 6% | 5.8 |  |
| mountains-of-christmas | Christmas | theme |  | 700 | APACHE | 55,672 | 0.041 | 0.070 | 0.104 | 24 (17) | 39 | 62 | 10% | 19.2 | busy |
| creepster | Spooky | theme |  | 400 | OFL | 28,120 | 0.122 | 0.149 | 0.169 | 8 (6) | 13 | 38 | 21% | 9.8 |  |
| rye | Western | theme |  | 400 | OFL | 41,416 | 0.046 | 0.068 | 0.104 | 22 (15) | 34 | 62 | 15% | 16.9 | busy overlap |
| graduate | Varsity | theme |  | 400 | OFL | 6,040 | 0.080 | 0.087 | 0.092 | 12 (9) | 20 | 71 | 11% | 15.1 | busy |
| unifrakturmaguntia | Old English | theme |  | 400 | OFL | 26,512 | 0.039 | 0.074 | 0.100 | 25 (18) | 41 | 65 | 7% | 8.1 |  |
| pirata-one | Gothic | theme |  | 400 | OFL | 8,868 | 0.050 | 0.120 | 0.121 | 20 (14) | 32 | 54 | 13% | 15.1 | busy |
| uncial-antiqua | Celtic | theme |  | 400 | OFL | 19,896 | 0.034 | 0.076 | 0.148 | 29 (20) | 47 | 44 | 7% | 12.4 | contrast |
| fascinate | Art Deco | theme |  | 400 | OFL | 15,160 | 0.068 | 0.103 | 0.360 | 15 (10) | 23 | 18 | 20% | 8.1 | contrast |
| henny-penny | Storybook | theme |  | 400 | OFL | 44,808 | 0.029 | 0.061 | 0.107 | 35 (24) | 55 | 61 | 8% | 7.0 |  |
| new-rocker | Rocker | theme |  | 400 | OFL | 29,264 | 0.058 | 0.125 | 0.142 | 17 (12) | 28 | 46 | 19% | 15.3 | busy |
| frijole | Rustic | theme |  | 400 | OFL | 92,364 | 0.017 | 0.044 | 0.176 | 58 (40) | 93 | 37 | 32% | 42.6 | busy contrast overlap |
| special-elite | Typewriter | theme |  | 400 | APACHE | 53,296 | 0.055 | 0.071 | 0.085 | 18 (13) | 29 | 76 | 15% | 20.8 | busy overlap |
| press-start-2p | Video Game | theme |  | 400 | OFL | 12,512 | 0.125 | 0.125 | 0.250 | 8 (6) | 13 | 26 | 26% | 18.4 | busy |
| bungee-shade | 3D Shadow | theme |  | 400 | OFL | 30,368 | 0.010 | 0.010 | 0.084 | 100 (70) | 160 | 78 | 9% | 11.6 | contrast |
| monoton | Neon | theme | yes | 400 | OFL | 16,492 | 0.035 | 0.035 | 0.035 | 29 (20) | 46 | 185 | 2% | 33.7 | busy |

How to read it:

- **15 fonts are limited by the fabric's minLetter, not by their strokes** (the woven min size is 7 mm: anton, fredoka,
  the bold sans), so the existing `small-letters` warning covers them.
- **11 fonts need letters ≥ 25 mm on woven**, and 20 on towel.
- The 8 legacy `thin` fonts sit among the 30 thinnest, but 6 classic fonts and bungee-shade are thinner than most of
  them.

## K§2 Getting glyph outlines in

### K§2.1 Requirements

1. Offline after the first visit, with no CDN at runtime (SPEC §3, AG never-break rule 2).
2. Outlines for every character the text box can type (the subsets have ASCII and Latin-1).
3. Kerning that matches what the canvas shows. Ideally preview and stitches come from the same outlines (K§2.8).
4. Main bundle ≤ ~1 MB gzipped, with fonts and geometry loaded lazily (AG rule 6, SPEC §3).
5. A licence file next to each font, plus a catalog with id, category and licence tag (AG rule 5).
6. Runs in the worker that already runs the engine, so the UI thread is never blocked.

### K§2.2 Library comparison *(measured; versions as of 2026-12-02)*

| Library | Licence | Reads WOFF2 | Kerning (GPOS 2 + ext) | Failures on 76 | Size, gzipped | Notes |
|---|---|---|---|---|---|---|
| **fontkit 3.0.0** (2026-11-11) | MIT | yes (brotli + glyf transform) | correct | 0 | full 156 KB; **`fontkit/core` + WOFF2Font 129 KB**; core + TTF only 68 KB | 16 ms to parse all 76; `layout()` gives positions and kerning; deps brotli, dfa, fflate, restructure, unicode-properties, unicode-trie |
| opentype.js 2.0.0 (2026-05-06) | MIT | **no** (README: WOFF2 would take it from ≈120 KB to ≈1400 KB; suggests wawoff2) | **wrong on 7 fonts** | `getPath` throws on 7 | 68 KB | see K§2.3 |
| harfbuzzjs 1.6.4 | MIT | no | correct (HarfBuzz) | not run | wasm 444 KB raw / 179 KB (subset build 275 KB) | gives shaping, not outlines; would still need an outline reader |
| typr.js 1.0.0 | MIT | WOFF2 via separate decoder | — | not run | small | last change 2023-01; no maintainer activity |

Notes on fontkit:

- fontkit 2.0.4 (2024-08-09) is the long-lived previous release; 3.0.0 is three weeks old. Pin the exact version.
  Prefer 2.0.4 if 3.0.0 shows any problem in the corpus run; the WOFF2 and GPOS code
  has been stable for years.
- The `fontkit/core` entry avoids the bundled WOFF (zlib) and DFont readers, but the brotli decoder (~89 KB minified)
  is the bulk of the WOFF2 cost.

### K§2.3 Why not opentype.js *(measured)*

1. **`font.getPath()` threw on 7 of 76 fonts**: bangers, black-ops-one, great-vibes, lora, merriweather, nunito and
   oswald. It threw even with `features: {liga: false, rlig: false}`. The errors were "substitutionType 62/61 lookupType
   6 … not yet supported", from GSUB chained-context lookups in `ccmp`/`calt`. Calling `charToGlyph` for each character
   avoids the throw but drops all shaping and kerning.
2. **`getKerningValue(A, V)` returned 0 on 7 fonts that do kern AV**. fontTools gives fredoka −150, lora −78, baloo-2
   −39, merriweather −168, black-ops-one −132, dm-serif-display −113 and playfair-display −74 (font units). baloo-2 and
   merriweather put their kerning behind Extension lookups (type 9), which opentype.js does not follow for kerning.
3. It does not read WOFF2. Adding wawoff2 (an emscripten build of Google's woff2) would cost about as much as fontkit.

L§7.4 already noted the WOFF2 gap. PLAN Stage 5 notes say "opentype.js outlines → algorithm 7". **That line should be
updated to fontkit.**

### K§2.4 Where the font files come from

| Option | Bytes for 76 fonts | Offline | Notes |
|---|---|---|---|
| **A. The legacy WOFF2, committed** (extracted from LEG `FONT_DATA` by a script) | **1,787,240** | yes | same bytes as legacy, so the look is identical; canvas `FontFace` can load the same file |
| B. TTF decoded at build time (L§8's plan) | 4,159,540 raw / 2,254,985 gzipped | yes | +26% gzipped, +133% raw; saves 61 KB of brotli once; a precache stores raw bytes |
| C. Pre-extracted outline JSON (as the 5a Ink/Stitch bundle) | 15.6 MB raw / 5.05 MB gzipped | yes | SVG `d` strings with composites decomposed, ASCII + Latin-1 + quotes and dashes, plus kern pairs; **2.8× WOFF2** |
| D. Google Fonts CDN at runtime | — | **no** | breaks offline; picks up upstream changes, so outlines drift from the legacy app's; CORS and privacy issues |
| E. Upstream google/fonts files, re-subset at build | ~like A | yes | not the legacy app's exact bytes; variable fonts would need instancing, which is risky and needs a Python toolchain in the build |

**Recommendation: A.** A build script reads `FONT_DATA` and `FONTS` from the legacy HTML and writes these files:

- `apps/web/public/fonts/legacy/<id>.woff2`, byte-identical;
- `apps/web/public/fonts/legacy/LICENSES/<OFL|Apache>-<id>.txt`, fetched once from google/fonts and committed;
- a catalog: `{id, label, cat, weight, licence, fam, thinEm, medEm, thickEm, satinMaxEm, flags}`, with the metrics from
  K§4.2 computed by the build.

The script runs once and its output is committed, so the build never needs the network. Move the existing
`fonts/fredoka.woff2` into the same folder (same bytes).

**Offline caching.** Workbox's glob (`apps/web/pwa.config.ts`, `**/*.{…,woff2,…}`) would **precache** all 76 files,
1.8 MB. That is the right call here: the font picker draws every font's sample, so all 76 load the first time it opens
anyway. The alternative is runtime caching, like the 33 MB Ink/Stitch bundle (`LETTERING_CACHE`), with only the default
font precached. That breaks offline sample rendering until each font has been seen once. The SPEC §3 wording "fonts …
load lazily and are cached by the service worker" allows either.

### K§2.5 Kerning and layout

- fontkit `font.layout(text, {features})` returns glyphs and positions with GPOS kerning applied. Turn `kern` on, and
  match canvas on ligatures: canvas applies `liga` by default, and some subsets keep fi/fl glyphs. Record the choice
  the review page confirms, and use the same one for preview and stitches (K§2.8).
- **Letter spacing** (`TextObject.spacing`) and **arch** (`arch`, `radius`) are layout steps applied after glyph
  positions. They should reuse the 5a lettering layout path (lettering/render.ts), which already does spacing and arc
  placement for Ink/Stitch glyphs. Only the glyph source differs.

### K§2.6 Converting a glyph to engine geometry

1. `glyph.path.commands` (M/L/Q/C/Z, font units, y up) → scale by `size / unitsPerEm`, flip y, and translate to the pen
   position.
2. Raise Q to C (K§1.6). TrueType implied on-curve points are already resolved by fontkit's path.
3. Contours become closed `Subpath`s (geometry/svgPath.ts `{start, segments, closed: true}`). Flatten at 0.05 mm, the
   SPEC §6.1 tolerance.
4. **Nonzero union** of the glyph's rings into a valid `MultiPolygon`. Overlap-free fonts get the same result as
   even-odd, and the 15 overlap fonts need it. GEOS's `makeValid` + `unaryUnion` on the rings gives even-odd semantics,
   which is not enough for overlaps. Do it this way instead: node all rings, polygonize, keep faces whose winding number
   (summed signed crossings of a ray from an interior point) is ≠ 0, and union. `Geom` does not yet wrap
   `GEOSNode`/`GEOSPolygonize`, so add them. geos-wasm 3.1.1 exports both (L§7).
5. Cache per `(fontId, glyphId)` in em units. Layout reuses the cached polygon with a transform; it is not rebuilt per
   keystroke.

### K§2.7 Why this replaces L§8's "decode WOFF2 to TTF at build time"

L§8 recommended build-time TTF to avoid a runtime WOFF2 decoder. The measurements reverse that:

- fontkit decodes the WOFF2 at runtime in ~0.2 ms a font;
- the decoder costs 61 KB gzipped once, and lazily;
- TTF files would be 26% larger gzipped and 133% larger raw, and a precache stores raw bytes;
- keeping the legacy app's exact bytes lets canvas and engine share one file.

### K§2.8 Preview must equal stitches

Today the canvas draws text with `fillText` and lays it out with `measureText` (apps/web/src/canvas/textLayout.ts:
"100px" = size mm, `textAlign center`, `textBaseline middle`). If the engine lays out with fontkit, the two can
disagree:

- **Kerning:** canvas kerns by default; fontkit does if asked.
- **Vertical anchor:** `middle` is the em-box middle in the browser, and fontkit gives ascender/descender.
- **Rounding.**

The spec's promise is that the preview is the stitch result ("designs stitch the way they look"). **Recommendation:**
for legacy fonts, Stage 8 draws text from the engine's outline (Path2D built from the same cached polygons), so the two
cannot disagree. `FontFace` stays for the picker's sample row only. If that's too big a change for 5b, the minimum is
one shared layout function, with a unit test that compares fontkit and canvas `measureText` advance widths within 0.5%
on a corpus string.

## K§3 Algorithm 7: rails and rungs from an outline

### K§3.1 What the satin port needs

- `stitchSatin(subpaths, params, color, ctx?)` (elements/satin.ts:357) takes the Ink/Stitch input: two rail subpaths
  plus rung subpaths. `classifySatin` (satin/rails.ts:133) picks the two rails (3+ subpaths). It flattens and checks each
  rung: a rung must hit each rail once.
  - A rung that misses a rail gives `dangling-rung`; one that hits more than once gives `too-many-intersections`
    (rails.ts:197-199).
  - Hits are de-duplicated by point (geometry/polyline.ts:630), so a rung through a rail vertex counts once.
- `flattenedSections` (satin/sections.ts:71) cuts the rails at the rung hits and pairs the sections.
- With exactly 2 subpaths and no rungs, rungs are synthesised from node points and scaled 1.1× about their bbox centre
  (rails.ts:120-128).
- Warnings exist for `closed-path` (any closed subpath, rails.ts:180), `two-rungs` and `no-rung`. A single subpath
  (Ink/Stitch's stroke-to-satin route) is **not ported** and gives `not-stitchable` (rails.ts:6, 34).
- The element shape for the planner is `{kind: 'satin', subpaths, params, color, startCommandPoint?,
  endCommandPoint?}` (elements/sequence.ts:20-30). Params come from `satinParamsFor(fabric, density, widthMM)`
  (design/fabric-map.ts:72). That includes underlay by width: ≤1.5 mm centre walk, ≤3.5 mm contour, wider contour +
  zigzag (`SATIN_UNDERLAY_WIDTHS_MM`, :28).

So algorithm 7 has to output **two open rails per piece and ≥3 rungs, each crossing both rails exactly once**, from a
glyph polygon. Everything after that is existing, oracle-tested code.

### K§3.2 Options

**A. Chordal axis on a CDT (Prasad's chordal axis transform), recommended.**

1. Densify the outline. Constrained-Delaunay triangulate it, keep the inside triangles, and class each one by its number
   of boundary edges: **J** junction (0), **S** sleeve (1), **T** terminal (2), **I** isolated (3).
2. Every S triangle has exactly one internal edge on each side. Its internal edges are **chords**: segments from one
   side of the stroke to the other, with both ends on the outline.
3. A chain of S triangles is a **limb**, and the ordered chords of a limb are rungs by construction.
4. The rails are the two outline arcs that the chord ends trace.
5. The local width is the chord length, or more robustly 2 × the distance from the chord midpoint to the boundary.

- *Rails/rungs:* direct. A chord touches the outline only at its ends, so it hits each rail once after the 1.1×
  extension. No search, offset or projection is needed.
- *Junctions:* a J triangle joins three limbs. Its chord edges are the "mouths" of the limbs, which gives clean cut
  lines.
- *Serifs and terminals:* T triangles end limbs. Short T-limbs are serifs or the corners of square ends (pruned, K§3.6).
- *Tight bends:* chords fan around the inside of a bend, and their order stays consistent because they come from the
  triangle chain.
- *Satin vs fill:* the width is known per chord, so the decision is local.
- *Failure:* a bad triangulation shows up as a J storm (many tiny junctions) or as limbs too short to satin. Both can
  be detected, and the part falls back to fill.
- *Cost:* 0.2-1.9 ms a glyph with delaunator + constrainautor *(measured, K§3.3)*. It is in L§7 already, so this
  confirms that recommendation and changes only the triangulator.

**B. Voronoi medial axis (Ink/Stitch's F2S).**

1. Densify the boundary to 1 px (F2S:111-120) and compute the Voronoi diagram of the points.
2. Keep the edges inside the polygon and `linemerge` them (F2S:148-159).
3. Prune dead ends under `threshold_mm`, default 10 (F2S:26, 174-194), and repair split ends (F2S:196-227).
4. Simplify at 0.1.

- *Output:* a **centreline only**, with no width and no rungs. Rungs would need a second pass: perpendiculars at
  intervals, intersected with the outline, which gives exactly the multiple hits `too-many-intersections` rejects at
  bends and junctions.
- *Junctions:* Voronoi makes spokes at every corner. These are pruned by length, which also removes real short limbs
  (serifs, the tail of `Q`).
- *Defect:* F2S:125 has a bug (`if polygon is polygon.geom_type == 'MultiPolygon'`), so it does not handle multipolygons
  as intended.
- *Cost:* native GEOS Voronoi is 4-7× slower than its CDT on the same glyphs, and geos-wasm Voronoi took 12-161 ms
  *(measured)*.
- *Verdict:* worse output for more work. Its pruning and `_repair_splitted_ends` are reference ideas only.

**C. Straight skeleton.**

- Not in GEOS or geos-wasm, and no maintained JS library was found on npm with robust predicates.
- On densified curves (all glyphs) it gives a spray of tiny bisector edges at every vertex, which needs the same pruning
  as Voronoi. Its offset-based widths are exact for polygons with straight edges, which glyphs are not.
- *Verdict:* no.

**D. Distance-field ridge (raster medial axis).**

- Rasterise, run a distance transform, and trace ridges. It is fast and robust, but it is **pixels**, which SPEC §6.1
  forbids for stitch geometry.
- Precision at 10 px/mm is ±0.05 mm, below the tolerance, but the ridge has to be turned back into vectors. Rails would
  then still come from the outline, which leaves the same pairing problem as B.
- *Verdict:* no. It is acceptable only as a QA tool for the coverage IoU check (K§5.1), not for geometry.

**E. Ink/Stitch Fill-to-Satin (FTS).**

- Needs **user-drawn rungs** (`convert_to_satin`, FTS:243). It splits the outline at the rungs into line sections, finds
  segments (`_get_segments`, FTS:407), bridges and single-rail fixes (`_fix_single_rail_issue`, FTS:350), and drops rungs
  within 1 px of the ends (FTS:326-331).
- *Verdict:* not automatic, so it doesn't answer the brief. Its **segment assembly is useful reference** for K§3.4
  step 9 (how to split one outline into rail pairs at given rungs).

**F. Ink/Stitch Stroke-to-Satin (S2S).**

- Builds **constant-width** rails by `offset_curve(±w/2)` from a centreline (S2S:84-111). It splits on
  self-intersection up to depth 20 (S2S:42-59). It places rungs at corner-score local minima (a corner score convolved
  with `[1,2,4,8,16,8,4,2,1]`), kept ≥2 mm apart and extended ±1.2 × w/2 (S2S:114-280).
- *Verdict:* wrong for glyphs, whose widths vary along the stroke. But it is a good later port for **one-path satins
  and borders**, which the deviations table lists as "not stitched". Its rung placement heuristic is worth borrowing
  for curves where chords are sparse.

| | A. CDT chordal | B. Voronoi (F2S) | C. Straight skeleton | D. Distance field | E. FTS | F. S2S |
|---|---|---|---|---|---|---|
| Rails and rungs | direct | centreline only | centreline only | centreline only | needs user rungs | constant width |
| Width per point | yes | via distance | via offset time | yes | n/a | fixed |
| Junctions | J triangles give mouths | noisy spokes | noisy | blurred | user | n/a |
| Serifs/terminals | T-limb pruning | length pruning | pruning | blurred | user | n/a |
| Vector-only (SPEC §6.1) | yes | yes | yes | **no** | yes | yes |
| Available | delaunator+constrainautor 7.3 KB; geos-wasm CDT | geos-wasm | none | trivial | port 725 lines | port 338 lines |
| Glyph time | 0.2-1.9 ms JS | 12-161 ms wasm | — | — | — | — |

### K§3.3 Triangulator benchmarks *(measured)*

Production-scale glyphs (20-30 mm size, densified at 0.15-0.2 mm, 250-2,587 boundary points):

| Method | Time a glyph | Notes |
|---|---|---|
| GEOS native CDT | 1.4-30 ms | CPython + shapely 2.x |
| GEOS native Voronoi | 8-84 ms | |
| **geos-wasm 3.1.1 CDT** | fredoka-a 11, anton-K 35, cinzel-E 51, frijole-R 50, great-vibes-K 116, monoton-M 260 ms | 6.8-10.4× native |
| geos-wasm Voronoi | 12-161 ms | |
| **delaunator 5.1.0 + constrainautor 4.1.0** | **0.2-1.9 ms** | triangulate + constrain; 7.3 KB gzipped bundle; ISC, depends on robust-predicates 3.0.3 (Unlicense) |

- Triangle counts nearly match GEOS (267 vs 248, 1,501 vs 1,467). The extras come from points that constrainautor keeps
  collinear, and they don't change the classification.
- **Keeping inside triangles:** a naive centroid-in-polygon test cost 3-310 ms. That cost was the bottleneck in the
  benchmark, not the CDT. Use a **half-edge flood fill** instead: start from a triangle known to be outside, cross only
  unconstrained edges, and flip inside/outside each time a constrained edge is crossed. That is O(triangles).
- geos-wasm CDT stays as a fallback triangulator. It is already loaded and gives the same topology, so it can retry a
  glyph if constrainautor throws (it throws on intersecting constraints, which a valid polygon should never have).

At 30 letters × 50 ms, geos-wasm's CDT would take 1.5 s per re-plan, too slow for typing. The JS CDT is the reason
the pipeline is interactive.

### K§3.4 Recommended pipeline

The module is `packages/engine/src/outline/` (proposed name; `autosatin` is also fine). It is general: the input is
any polygon in mm, not a glyph.

1. **Prepare.**
   - Nonzero union (K§2.6).
   - `setPrecision(0.001 mm)` to snap near-duplicates.
   - Drop holes and parts with area < `MIN_PART_AREA` (≈ (0.3 mm)²); report each drop as a diagnostic.
   - Split into connected parts. Each part is processed and can fail on its own.
2. **Densify** the boundary with step `d = clamp(medianWidth/6, 0.08, 0.25) mm`. A first estimate of median width
   comes from `2 × area / perimeter`.
   - Fine enough that a chord's end lies within d/2 of the true outline.
   - Coarse enough that a 25 mm bold glyph stays under ~3,000 points.
3. **Triangulate.** delaunator + constrainautor on the densified rings, half-edge flood fill for the inside, fallback
   to `GEOSConstrainedDelaunayTriangulation` on throw.
4. **Classify** each triangle J/S/T/I by boundary edges. **Ear-hug rule:** an internal edge whose two ends lie on the
   same ring with arc length between them ≤ `HUG_RATIO` (1.1) × the edge length counts as boundary.
   - Without it, gentle curves get triangles whose three edges are all internal-but-nearly-boundary. That gives false
     T+J pairs all along a bowl.
   - With it, anton `O` at 20 mm is one loop limb, and `I` is one stem plus 4 corner spurs *(measured)*.
   - An absolute arc limit (2.5 d) only half fixed it; the relative rule fixed it.
5. **Chain** S triangles into limbs, from J/T to J/T, or closed loops.
   - For each chord, store its two end points, its midpoint and its width `w = 2 × dist(mid, boundary)`.
   - Use a JS segment index (uniform grid over the boundary edges) for the distance queries, not GEOS calls. The Python
     survey spent most of its 26-191 ms a glyph in per-chord GEOS distance calls.
6. **Prune spurs.** A limb that ends in T with length < `max(SPUR_RATIO × wmax, SPUR_MIN)` (2 × its widest chord,
   0.8 mm) is a spur: the corners of a square end, a short serif or a ball terminal's nub. Mark it **cap** and merge its
   triangles into the neighbouring J. A J left with only two real limbs becomes part of a sleeve, so the stem continues
   through it.
7. **Resolve junctions.**
   - Junction clusters (J triangles linked by limbs shorter than ~1 × width, like the centre of `X` or `K`) merge into
     one node.
   - At each node, pair the limbs that continue each other: the turn angle between their end tangents < `PAIR_TURN`
     (45°), and the width ratio < `PAIR_WIDTH_RATIO` (1.5). Greedily take the best-scoring pair first.
   - A paired limb runs **through** the node as one satin. On the side where an unpaired limb attaches, its rail
     bridges the mouth with a straight segment.
   - Each unpaired limb **ends at the node**: its last rung is the mouth chord, pushed `JUNCTION_OVERLAP` (0.3 mm) into
     the node so the stitches tuck under the through-satin.
   - A node with no acceptable pair (Y forks, 4-way blobs, ink traps), or whose area > `JUNCTION_FILL_AREA` (≈ 1.5 ×
     w²), becomes a **fill polygon**: the J triangles buffered by 0.2 mm, clipped to the outline. All its limbs end at
     it with the same overlap.
8. **Split by width.** Walk each limb's chord widths and smooth them (median of 5). Classify:
   - **satin**: `SATIN_FLOOR ≤ w ≤ satMax(fabric)`;
   - **fill**: `w > satMax`;
   - **run**: `w < SATIN_FLOOR`.

   Hysteresis of ±10% and a minimum run of `max(1.5 × w, 1.5 mm)` stop flicker; short runs merge into their
   neighbours. Where satin meets fill, the satin's last rung overlaps the fill by `JUNCTION_OVERLAP`. Then apply the
   per-glyph rule (K§3.7).
9. **Emit pieces.**
   - **Satin piece.** Rails are the two boundary arcs between the first and last chord ends, as open polylines, with
     the bridging segments from step 7 spliced in.
     - Rungs are a subset of the chords: every chord where the direction changes by > 15° since the last kept rung,
       and otherwise one every `RUNG_SPACING` (1.5 mm, but at least every 3 chords). Always keep the first and last.
       Keep ≥3, or synthesise one at mid-length, which avoids the `two-rungs` warning.
     - Extend each rung `RUNG_EXTEND` (0.1 mm) past both ends. The satin port extends rungs 1.1× too, but an explicit
       extension stays robust when a chord end sits exactly on a rail vertex.
     - Emit `{kind: 'satin', subpaths: [rail0, rail1, ...rungs], params: satinParamsFor(fabric, density, wMedian),
       color}`.
     - **Loops** (bowls of O, D, a; any limb with no ends) are cut at their thinnest chord and emitted as open rails
       that overlap 0.3 mm past the cut. That avoids the `closed-path` warning and a seam gap.
   - **Fill piece.** `{kind: 'fill', rings, params: fillParamsFor(fabric, density, {angleDeg})}`, with `angleDeg`
     perpendicular to the piece's mean limb axis. Junction blobs take the angle of the through-limb.
   - **Run piece.** The chord-midpoint polyline, simplified at 0.05 mm, as `{kind: 'stroke', params: {...
     runningParamsFor(), stitchLengthMM: [1.5]}}`. That is shorter than the 2.5 mm default so it follows small curves.
   - **Caps** (step 6): the main limb's rails continue along the outline to the cap's corners. The end rung is the
     chord across the cap's base. A square end therefore stitches square, and a serif's footprint is covered by the
     flared end of the satin. If the serif reaches more than `SERIF_SATIN_LEN` (1.2 mm) past the stem, emit it instead
     as its own short satin, perpendicular to the stem, stitched before the stem so the stem covers its root.
10. **Order** within a glyph. Run greedy nearest-end over the pieces, in this order: underlying fills and junction blobs
    first, then satins (unpaired limbs before the through-limbs that cover their ends), then runs. Across glyphs,
    follow text order. Set `startCommandPoint`/`endCommandPoint` on satins to the nearest ends, so the existing
    sequencing (elements/sequence.ts) makes short travel. Travel and trims stay with the planner.
11. **Check and fall back** (K§3.8).
12. **Budget** (K§6.3).

### K§3.5 Parameters

| Name | Value | Basis |
|---|---|---|
| `d` (densify) | clamp(w̃/6, 0.08, 0.25) mm | chord ends within d/2; ≤ 3k points a glyph at 25 mm |
| `HUG_RATIO` | 1.1 | removes false T+J on curves *(measured)* |
| `SPUR_RATIO`, `SPUR_MIN` | 2.0, 0.8 mm | removes corner spurs; keeps `Q` tails and `t` crossbars |
| `PAIR_TURN` | 45° | through-strokes in `T`, `t`, `f`; rejects `Y` forks |
| `PAIR_WIDTH_RATIO` | 1.5 | avoids joining a hairline to a stem in didones |
| `JUNCTION_OVERLAP` | 0.3 mm | about one satin's pull compensation (0.12-0.3 mm, fabric-map) |
| `JUNCTION_FILL_AREA` | 1.5 × w² | junction bigger than a square of stroke width gets its own fill |
| `SATIN_FLOOR` | 0.6 mm | below this, satin zigzag ≈ thread width (0.4 mm for 40 wt). The tiniest Ink/Stitch fonts use 0.44-0.71 mm median with thin thread (K§4.1) |
| `satMax` | fabric (woven 6.5, knit 6, fleece 6, towel 5) | LEG FABRICS, SPEC §6.3 |
| `RUNG_SPACING` | 1.5 mm, and at > 15° turns | enough to steer the satin through curves; tune on the review page |
| `RUNG_EXTEND` | 0.1 mm | robust against vertex hits |
| `SERIF_SATIN_LEN` | 1.2 mm | below this a flared end covers it |
| `MIN_PART_AREA` | 0.09 mm² | dots smaller than this can't be stitched; i-dots at 5 mm letters are ~0.5 mm² |
| `COVERAGE_IOU_MIN` | 0.90 | K§3.8 |

All of these live in one `OUTLINE_DEFAULTS` constant, with a test per value, so the review page (K§5.3) can tune them.

### K§3.6 Junctions, serifs, terminals and tight bends in practice

- **T-junction (`T`, `t`, `E` arms):** the crossbar halves pair through the node, and the stem ends at the node's mouth.
  This is the classic hand-digitised layout.
- **X and K centres:** two J triangles joined by a short limb merge into one node. In `X` the two diagonals pair, one
  runs through and the other is split into two halves that end at the node. In `K` the arm and leg don't pair with the
  stem (turn > 45°), so the node is either a satin end (if small) or a fill blob.
- **Y forks and V/W bottoms:** no pair, so they become a fill blob or a pointed end.
  - `V`'s bottom point is a T triangle followed by a long sleeve on each arm, *not* a junction. The arms come out as one
    limb bending sharply, which satin handles with a dense rung fan at the bend.
  - For bends tighter than ~30°, split the limb at the bend into two satins that overlap by 0.3 mm. Otherwise the inner
    rail gets very short sections and stitches pile up on it.
- **Terminals (pointed ends of scripts):** the last T triangle ends the limb at its base chord. Its apex region is
  covered by extending both rails to the apex point, so they meet. Rails that share an end point are allowed: they
  touch, they don't cross. **Verify** with a unit test that `classifySatin` / `flattenedSections` handle zero-width ends
  without `too-many-intersections`. If not, stop the rails one chord short and accept the tiny gap.
- **Ball terminals (Fredoka, Baloo, didone balls):** a ball is a fat region at a limb end. Widths jump there, and a
  blob ≤ satMax stays satin with a wide end. If it's wider than satMax, the width split (step 8) turns it into a small
  fill.
- **Didone hairlines (playfair, abril, rozha):** at normal sizes, hairlines go below `SATIN_FLOOR` and become running
  stitch, while stems stay satin. That is the right outcome; the `thin-strokes` warning (K§4) tells the user that
  hairlines will look like single lines below their min size.
- **Inline and multi-line display fonts (monoton, bungee-shade, frijole):**
  - monoton is parallel lines 0.035 em wide; at 30 mm each line is ~1 mm, which is satin-able.
  - bungee-shade's shading lines are 0.010 em, so they become running stitch below 60 mm.
  - frijole's texture has holes, and it gives many tiny parts and fill fallbacks.

  The plan should expect these to look rough (K§6.1).

### K§3.7 Satin or fill

The user's switches (`TextObject.filled`, "Satin / Fill / Auto" in SPEC §6.3) win. In **Auto** (the default for the legacy app's
fonts):

1. **Per glyph first.** If the glyph's p90 limb width ≤ satMax, it is all satin (plus runs for hairlines). If the p10
   width > satMax, it is all fill. Otherwise go to step 2. Most text at normal sizes resolves here, and a letter
   doesn't come out as a patchwork of satin and fill.
2. **Per segment** for mixed glyphs: the step-8 width split. SPEC §6.3 asks for this ("satin below satMax, else fill,
   per segment"), and Stage 6b's Auto reuses the same function on drawn shapes.
3. **Fill means tatami** from `fillParamsFor` (design/fabric-map.ts:36). The alternative for wide parts is **split
   satin** (satin with `max_stitch_length_mm`), which the 6a Ink/Stitch SVG export already writes for widths over
   satMax (export/inkstitchSvg.ts:129, 233, 250). Split satin keeps the satin look on bold display text but needs the
   split-satin path in the satin port's top layer (satin/topLayer.ts:72 already handles `maxLen`). **Nathan's call**
   (K§8 R11): fill matches legacy and the spec; split satin may look better on the legacy app's bold fonts.

### K§3.8 Failing safe

Per connected part (a glyph's body, or its dot), in this order:

1. Algorithm 7 throws, constrainautor throws twice (JS and GEOS), or a part exceeds the point budget → **fill** the
   whole part.
2. A satin piece returns `not-stitchable`, `dangling-rung` or `too-many-intersections` → re-emit that piece as fill
   (if wide enough) or a run.
   - Warnings such as `two-rungs` and `closed-path` should not occur (step 9 avoids them). If they do, they're logged
     and kept.
3. **Coverage check.** Buffer every stitch segment of the part's pieces by half the thread width (0.2 mm), union them,
   and compare with the part's polygon. If IoU < `COVERAGE_IOU_MIN` (0.90), replace the part with one tatami fill.
   - This catches silent errors: a satin across a gap, a missing limb, a rung paired with the wrong rail.
   - It costs one GEOS buffer+union per part (a few ms); see K§6.3.
4. **Too small to fill** (a fill that `stitchFill` returns empty for, because the part is under the row spacing) → a
   running stitch around the outline, or along the centreline if the part is a sliver.
5. Each fallback adds a diagnostic `{code: 'outline-fallback', objectId, glyph, reason}`. The UI collects them into one
   plain sentence per object ("Some letters in this font are stitched as fill because their shapes are complex"). It
   doesn't list each glyph.

A fallback never makes the output worse than legacy's whole-object fill.

### K§3.9 Interface sketch

```ts
// packages/engine/src/outline/index.ts (proposed)
export interface OutlineToStitchOptions {
  fabric: FabricPreset;          // satMax, minLetter, pull…
  density: number;               // DENSITY_FACTOR scale
  color: Thread;
  mode: 'auto' | 'satin' | 'fill';
  fillAngleDeg?: number;         // fill pieces default: perpendicular to the limb axis
}
export interface OutlineResult {
  elements: EngineElement[];     // satin / fill / stroke, in stitch order
  diagnostics: OutlineDiagnostic[];
  stats: { parts: number; satin: number; fill: number; run: number; fallbacks: number; thinMM: number };
}
export function outlineToElements(rings: Pt[][], opts: OutlineToStitchOptions, geom: Geom): OutlineResult;
// the analysis is exported separately so 6b, Stage 9 and the review page can show it:
export function analyseOutline(rings: Pt[][], geom: Geom): Skeleton; // limbs, chords, nodes, widths
```

`lettering/` calls it once per glyph from cached em-space polygons scaled to size. Stage 6b Auto calls it per drawn
shape, and Stage 9 per traced region with only thin regions sent to satin. Nothing in it knows about fonts.

## K§4 The safe minimum size

### K§4.1 What it is based on

- **Thread.** 40 wt embroidery thread lies about 0.35-0.45 mm wide. A satin narrower than ~2 thread widths has no
  visible zigzag and reads as a heavy running stitch, and pull compensation (0.12-0.3 mm per side, fabric-map) is a
  large share of it.
- **Ink/Stitch's own fonts at their declared `min_scale`** *(measured with the 5a bundle)*: the regular fonts have a
  median satin width of about 0.9-3.3 mm (caffeine_KOR 1.91, tt_masters 2.05). Fonts built for tiny text go to
  0.44-0.71 mm (glacial_tiny 0.56, which **requires** thin thread; caffeine_tiny 0.60; pacificlo_tiny 0.54;
  magnolia_small 0.60). So professionally digitised text treats **~1 mm as the comfortable floor** for normal thread on
  stable fabric. Going lower needs special fonts, and these aren't.
- **Legacy:** "Lines thinner than about 2 mm may not stitch well" (LEG:3030) is a conservative hint for drawn lines.
  The thin-font threshold of 1 inch matches a 1.0 mm hairline floor on the flagged fonts (K§1.3).
- **Fabric.** The legacy app's `minLetter` grows from woven 5 to towel 8 mm because pile and stretch swallow fine detail. The
  minimum stroke should scale the same way.

### K§4.2 The font metric

At build time, for each font, over the glyphs `A-Z a-z 0-9` at a reference size of 50 mm with `d = 0.25 mm` (K§7.2):

1. Run K§3.4 steps 1-6.
2. For each real limb (spurs excluded), take its median chord width.
3. `thinEm` = the **length-weighted 10th percentile** of those medians, divided by the size. `medEm` and `thickEm` are
   p50 and p90.

Why limb medians: per-chord p10 was dragged down by the tapering ends of every stroke, which made all fonts look
hairline. Limb medians measure "how thin are the thin strokes", which is what a stitcher sees.

The metrics go in the catalog (K§2.4), so the app does no analysis to show the warning.

### K§4.3 The rule

```
minStrokeMM(fabric) = fabric.minLetter / 5          // woven 1.0, knit 1.2, fleece 1.4, towel 1.6
minSizeMM(font, fabric) = max(fabric.minLetter / LETTER_HEIGHT_RATIO,   // existing rule, in size units
                              minStrokeMM(fabric) / font.thinEm)
```

- Tying `minStroke` to `minLetter` means the legacy app's tuning (TUNE_LIMITS `minLetter [3, 14]`, LEG:4738) moves both rules
  together, with no new knob. On woven it gives exactly 1.0 mm, the K§4.1 floor.
- Results in K§1.7: on woven the median is 12.8 mm (8.9 mm letters), and 15 fonts are limited only by minLetter. On
  towel the median is 20.4 mm, and 20 fonts need letters ≥ 25 mm.
- **Warning code:** `{code: 'thin-strokes', objectId, sizeMM, minSizeMM, fontId}` in `safety/checks.ts`, next to
  `small-letters` (checks.ts:37). If both apply, show only the larger minimum. Wording, plain and positive, per SPEC
  §2: "This style has thin lines. Make the text at least 3.4 cm tall to stitch them cleanly (it is 2.0 cm now)." Use
  the units the app shows. **Letter height** = 0.7 × size, the number the user sees.
- **Picker:** keep legacy's " · best large" hint, shown for fonts whose woven min size > 25 mm (letters > 17.5 mm).
  That covers 17 fonts instead of legacy's 8.
- **Where it lives:**
  - `thinEm` in the font catalog (build);
  - `minSizeMM` in `design/` or `safety/`, next to `findSmallText`;
  - the warning in `checkPlanSafety`'s design-level pass (checks.ts:167).

  Algorithm 7 adds a per-object run count to `stats`. If more than 25% of a glyph's limb length became running stitch,
  the design check shows the same warning even when the font metric passes. This covers custom stretching and Stage
  6b drawn shapes.

## K§5 Testing

### K§5.1 Automatic invariants (vitest, engine package)

Run for every legacy font × a corpus string. The full set is `AaBbGgKkMmOoQqRrSsWwXxYy&@%0123456789`, plus `éñ` for
Latin-1. Run it at three sizes: the font's woven min size, 2× that, and 60 mm (so wide parts hit fill). Run all three
fabrics' satMax at the middle size.

1. **Valid plan:** the output elements feed `stitchElements` and the result passes the plan validator. No InvalidPlanError
   except from the budget test.
2. **Finite:** no NaN or Infinity in any rail, rung or stitch.
3. **Rungs inside:** every rung's end points lie within `d` of the outline, and every rung's midpoint is inside the
   polygon (prepared `contains`).
4. **Rails on the outline:** every rail vertex lies within `d` of the outline, except the bridging segments (step 7),
   which lie inside.
5. **Coverage:** stitched coverage IoU ≥ 0.90 per glyph. This is the same calculation as K§3.8, so a fallback always
   satisfies it; the test also logs how many glyphs needed a fallback, and that count must not grow.
6. **Max stitch length:** no stitch longer than the element's max (satin: the width at that point plus pull, ≤ satMax +
   2 × pull; fill: its max stitch length; run: 1.5 mm + tolerance).
7. **Density bounds:** stitches per mm² of glyph area within bounds (placeholder 1.5-12), so nothing is grossly thin
   or bulletproof. Thresholds come from the 5a Ink/Stitch font corpus at its min scale; record them there first.
8. **Deterministic:** two runs give byte-identical `EngineElement` JSON and stitch output. No `Map` iteration order on
   float keys, sort by index, no `Math.random`.
9. **Budget:** a synthetic 60,000-point polygon throws `InvalidPlanError("outline too complex: …")` (K§6.3).

**Synthetic shapes** with known answers, in mm:

| Shape | Expected |
|---|---|
| 2 × 20 bar | one satin, 2 rails, ≥3 rungs, all rung lengths 2 ± d |
| ring (r 10, w 2) | one loop satin cut and overlapped |
| `T` (two bars) | crossbar through, stem ends at the mouth with 0.3 mm overlap |
| `X` | one diagonal through, the other in two halves |
| `Y` | fill blob at the fork |
| S-curve w 1.5 | one satin, rung fan at the bends |
| taper 3 → 0.3 | satin then run, split at 0.6 mm |
| 10 × 10 square | fill (w > satMax on towel) |
| 0.2 mm sliver | run |
| polygon with hole | rails don't cross the hole |

**Golden snapshots** for ~6 fonts (one per category) × "Ken" at a mid size: element counts and stitch counts, with
±2% tolerance, so pipeline changes are visible in review.

### K§5.2 Unit tests for the font path

- fontkit loads all 76 files.
- Every corpus character maps to a non-`.notdef` glyph.
- `A V` kerning ≠ 0 for the 7 fonts where opentype.js failed, and equals fontTools' values from K§2.3.
- The nonzero union makes the overlap glyphs (e.g. quicksand `A`) a single polygon with no hole where contours overlap.
- Quadratic-to-cubic conversion matches fontkit's own flattening within 0.01 mm.

### K§5.3 The review page

SPEC §6.4 and §6.5 make Nathan the judge ("Definition of done: Nathan reviews … side by side"). PLAN Stage 9 already
names `apps/web/review.html` as a dev-only page. 5b should create it, since pictures reuse it later:

- **Left:** the glyph outline, filled grey. **Middle:** the skeleton overlay: limbs coloured by satin/fill/run, nodes,
  and rungs as short lines. **Right:** the stitch simulation (the existing renderer).
- **Controls:** font, text, size (with the min-size line marked), fabric, Auto/Satin/Fill, and the K§3.5 parameters as
  sliders. It shows the stats per glyph: pieces, fallbacks with reason, IoU, stitch count and time.
- **Batch mode:** "all fonts × 'Ken 123'" as a scrollable grid, so the whole set can be scanned in one sitting.
- **CLI twin:** `npm run review:fonts -w @em/engine` writes the same grid as SVG files plus a CSV of stats to `tmp/`.
  CI can diff the CSV, and Nathan can open the SVGs without running the app.
- The page isn't linked from the app, and the build excludes it from the PWA precache.

**Acceptance for 5b** (proposed):

- Nathan marks each font **good / OK / hide** on the review grid.
- Fonts marked hide stay loadable for old project files but leave the picker.
- The result is recorded in the font catalog as `review: 'good'|'ok'|'hidden'`.

## K§6 Risks, fallbacks and performance

### K§6.1 Fonts likely to look poor

| Risk | Fonts | What happens | Mitigation |
|---|---|---|---|
| Hairlines far below 1 mm at usual sizes | bungee-shade (0.010 em), frijole (0.017), rozha-one, abril-fatface, playfair-display, dm-serif-display, cinzel(-decorative), alex-brush, allura, great-vibes, parisienne | hairlines become running stitch; letters look broken at small sizes | min-size warning (K§4); picker hint; Nathan may hide bungee-shade |
| Busy textured/inline shapes | frijole, monoton, special-elite, mountains-of-christmas, press-start-2p, rye | many tiny parts → many fallbacks, trims and long plans | per-part fill fallback; consider `hide` after review |
| Pixel fonts | press-start-2p | square cells: the chordal axis gives a junction at every cell corner | the whole glyph likely becomes fill (p10 > satMax at large sizes); good enough, since it *should* look blocky |
| Junction quality | all bold sans (10-17% junction area) | blobs at joins can look like fill patches inside satin letters | per-glyph rule (K§3.7) keeps bold letters all-fill at large sizes; through-pairing keeps them all-satin at small sizes |
| Very bold at large size | anton > 36 mm, titan-one > 23, sigmar-one > 20 | fill instead of satin | expected (legacy did the same, LEG:1398); split-satin option (R11) |
| Script joins | great-vibes, dancing-script, pacifico, satisfy | letters in scripts overlap their neighbours, and per-glyph processing leaves double stitching where they overlap | union the whole word's glyphs per connected part before analysis, for the `script` category only; the cost is a bigger part a run |

### K§6.2 What the fill fallback looks like

A fallback part is a tatami fill of the glyph outline (`fillParamsFor`, underlay by fabric), with the angle at the
fabric default.

- **Above about 5 mm stroke**, this is how most commercial software stitches bold text, and it looks fine.
- **At small sizes**, fill rows on a 1-2 mm stroke look ragged (stair-stepped edges) and are heavier than satin. That
  is the visible cost of a fallback.
- That's why the fallback is per part, not per object or per font.
- Legacy did whole-object fill in this situation, so the fallback is never worse than today.

### K§6.3 Performance budget

- **Target:** re-planning a 20-letter text object in the worker in ≤ 300 ms (median font) and ≤ 1.5 s (monoton-class),
  on a mid-range phone. That's typing-speed responsive after the existing debounce.
- **Estimated breakdown per glyph** (JS, before caching):

  | Step | Time |
  |---|---|
  | CDT | 0.2-2 ms |
  | Classify, chain, prune and pair | ~1-3 ms (linear in triangles) |
  | Widths with a grid index | ~1 ms |
  | Satin/fill stitch generation | existing cost |
  | Coverage check | ~2-10 ms (one GEOS buffer+union) |

  So ≈ 5-15 ms a glyph plus stitching. The Python survey's 26-191 ms is an upper bound inflated by per-chord GEOS
  calls; the browser number has to be measured in 5b.
- **Caches:**
  1. em-space glyph polygons per font;
  2. the **skeleton** (`analyseOutline`) per `(font, glyph, size bucket)`. Chords scale with size, but `d` and the
     spur rule depend on mm, so bucket the size at 10% steps;
  3. the element list per `(font, glyph, size, fabric, density, mode)`.

  Typing then re-runs only new glyphs and layout.
- **Work budget** (AG engine error contract): `MAX_OUTLINE_POINTS_PER_PART = 20,000` after densify, and
  `MAX_OUTLINE_TRIANGLES_PER_DESIGN = 2,000,000`. Over either, throw `InvalidPlanError('outline too complex: …')`. This
  mirrors `MAX_SATIN_STITCHES` (satin/budget.ts:33) and the fill budgets (fill/tatami.ts:45, 60). A 200 mm word in a
  normal font is ~100k triangles, so the budget only trips on pathological input (a huge traced picture in Stage 9).
- **Font loading:** fontkit/core + WOFF2 (129 KB gzipped) loads lazily the first time a legacy font is planned. Each font
  is 13-46 KB and parses in ~0.2 ms.

### K§6.4 Dependency risks

- **fontkit 3.0.0 is 3 weeks old.** Its WOFF2/glyf code is unchanged in substance from 2.x, but pin it exactly, and keep
  the corpus test (K§5.2) as the guard. If 3.0.0 fails anything, use 2.0.4.
- **constrainautor** throws on intersecting constraints. Inputs are made valid in step 1, and the GEOS CDT is the
  fallback. Both are small, permissively licensed and auditable (one file each).
- New runtime dependencies need Nathan's OK (K§8 R12): fontkit (+6 transitive: brotli, dfa, fflate, restructure,
  unicode-properties, unicode-trie), delaunator, @kninnug/constrainautor and robust-predicates. All are MIT, ISC or
  Unlicense, so they are compatible with the app and need attribution in the third-party notices.

## K§7 Method and reproduction

The scratch scripts live outside the repo and are not committed; this section is enough to redo them.

### K§7.1 Inventory and licences

- Decode: parse LEG:1746-1823 `FONT_DATA` (`'<id>': '<base64>'`), then base64-decode to `<id>.woff2`. Total 1,787,240
  B.
- fontTools 4.x (`TTFont`, `flavor=woff2`, which needs brotli) read the tables, glyph counts, cmap coverage, name IDs 0,
  13 and 14, GPOS/kern pair counts and `fvar`-derived instance names. TTF sizes came from saving each with
  `flavor=None`.
- Licences: `https://raw.githubusercontent.com/google/fonts/main/{ofl,apache}/<dir>/METADATA.pb`, with the `license:`
  field and axes. Dir names map from family names, e.g. luckiest → `apache/luckiestguy`.
- Overlaps: for each glyph, union the contours with the nonzero rule and compare the area with the sum of each
  contour's signed area. A difference > 0.1% marks an overlap glyph.

### K§7.2 Survey

- shapely 2.x (GEOS 3.12) in CPython. Glyphs `A-Z a-z 0-9` at 50 mm size, densified at 0.25 mm,
  `shapely.constrained_delaunay_triangles`, centroid-inside filter.
- J/S/T/I classification with the ear-hug rule (arc ≤ 1.1 × edge on the same ring). S chains form limbs. Widths are
  2 × the chord-midpoint distance to the boundary. Spurs are T-ended limbs with length < 2 × wmax.
- Per font: length-weighted p10/p50/p90 of limb median widths, junction-area share, limbs and spurs per glyph, and ms
  per glyph. The output is the K§1.7 table.

### K§7.3 Library tests

- Node 22 in its own scratch package: opentype.js 2.0.0, fontkit 3.0.0, harfbuzzjs 1.6.4, delaunator 5.1.0,
  @kninnug/constrainautor 4.1.0, geos-wasm 3.1.1.
  - opentype.js: `getPath(text)` for "Zoë fi AV Kenneth", and `getKerningValue(A, V)`, on all 76 (it was fed TTF,
    since it cannot read WOFF2).
  - fontkit: `create(buffer)` on the WOFF2 and `layout(text)`, all 76.
  - Kerning was compared with fontTools' GPOS PairPos.
- Bundle sizes: esbuild `--bundle --minify --format=esm` of a one-line import, then `gzip -9`.

  | Bundle | Size, gzipped |
  |---|---|
  | fontkit | 156,181 B |
  | fontkit/core + WOFF2 | 129,433 B |
  | fontkit/core + TTF | 68,109 B |
  | opentype.js | 67,725 B |
  | delaunator + constrainautor | 7,284 B |

- CDT benchmark: glyph polygons exported as WKT from the survey at production scale. 20 iterations each through
  delaunator + constrainautor (triangulate + constrain), geos-wasm `GEOSConstrainedDelaunayTriangulation` and
  `GEOSVoronoiDiagram`, against shapely's native timings.

### K§7.4 Ink/Stitch widths at min scale

The 5a bundle `glyphs.json` was walked for each font. For every satin, the rail-to-rail distance was sampled along it at
the font's `min_scale`, and the median per font recorded.

## K§8 Recommendations

Each item is a decision for the 5b plan. Each gives a one-line rationale and the cost if the decision proves wrong.

1. **Ship the legacy app's 76 WOFF2 files byte-identical** in `apps/web/public/fonts/legacy/`, extracted from LEG `FONT_DATA` by a
   one-off script whose output is committed, plus a catalog with id/label/cat/weight/licence/metrics.
   *Why:* same look as legacy; smallest form (1.8 MB); one file serves canvas and engine.
   *If wrong:* switching to TTF or JSON later is a build-script change, with no data loss.
2. **Read outlines and kerning with fontkit (pinned, `fontkit/core` + WOFF2), lazily in the worker, behind a small
   `GlyphSource` interface.** Replace "opentype.js" in PLAN Stage 5 notes.
   *Why:* 0 failures, correct kerning, reads WOFF2; opentype.js throws on 7 fonts and mis-kerns 7 (K§2.3).
   *If wrong:* +129 KB lazy; swapping libraries touches only the adapter.
3. **Take licences from google/fonts licence files (67 OFL, 9 Apache-2.0), not from the font name table**, and commit
   each text beside its font.
   *Why:* name ID 13 is empty everywhere and mountains-of-christmas's embedded URL is wrong.
   *If wrong:* a wrong licence tag violates AG never-break rule 5.
4. **Union glyph contours with the nonzero rule** (add `node`/`polygonize` to `Geom`).
   *Why:* 15 fonts have overlapping contours that even-odd would hollow out.
   *If wrong:* holes in letters of fredoka, quicksand, nunito and others.
5. **Algorithm 7 = CDT chordal axis with delaunator + constrainautor**, ear-hug (1.1), spur pruning (2 × w, 0.8 mm),
   junction pairing (45°, 1.5×), in a general `src/outline/` module with `analyseOutline` and `outlineToElements`.
   *Why:* chords are rungs by construction, and it is 10-100× faster than geos-wasm's CDT.
   *If wrong:* the satin output is the only thing to redo; the satin port and planners stay unchanged.
6. **Keep geos-wasm CDT as the fallback triangulator**, used only when constrainautor throws.
   *Why:* already loaded, same topology.
   *If wrong:* without it, a constrainautor bug means a whole-part fill fallback instead.
7. **Auto decides per glyph first, then per segment** (satin from 0.6 mm to satMax, fill above, running stitch below).
   *Why:* follows SPEC §6.3 without patchwork letters.
   *If wrong:* letters that mix satin and fill visibly; a parameter change.
8. **Fail safe per connected part to one tatami fill** on any throw, a non-stitched satin diagnostic, or coverage IoU
   < 0.90, and report `outline-fallback`.
   *Why:* never worse than legacy's whole-object fill; errors stay contained.
   *If wrong:* an IoU threshold set too high hides good satins behind fills; tune it on the review page.
9. **Computed min size:** `thinEm` per font in the catalog;
   `minSize = max(minLetter/0.7, (minLetter/5)/thinEm)`; a new `thin-strokes` warning in `safety/checks.ts`; the
   picker hint for fonts whose woven min size is over 25 mm. This replaces legacy's static `thin` flag.
   *Why:* catches the 6 didones legacy misses and scales with the legacy app's fabric tuning.
   *If wrong:* too many or too few warnings; one constant (the `/5`) to tune.
10. **Build the review page (`apps/web/review.html`) and a CLI twin in 5b**, plus the K§5.1 invariants and synthetic
    shapes in vitest, and an `outline too complex:` work budget.
    *Why:* Nathan's acceptance is visual (SPEC §6.4), and Stage 9 reuses the page.
    *If wrong:* without it, font quality is judged in the main app one font at a time.
11. **Wide parts use tatami fill (as legacy) in 5b;** evaluate split satin on the review page as a follow-up.
    *Why:* fill is spec-conformant and already robust; split satin needs extra satin-port work.
    *If wrong:* bold fonts at large sizes look less like satin than they could.
12. **Add fontkit, delaunator, @kninnug/constrainautor (+robust-predicates) as engine dependencies, pinned.**
    *Why:* each one is smaller and faster than any in-repo alternative (K§2.2, K§3.3).
    *If wrong:* about 136 KB gzipped of lazy code, plus third-party notices.
13. **Treat the OFL Reserved-Font-Name question as Nathan's** (15 RFN fonts shipped as subsets or instances). Default:
    keep legacy's files and names unchanged, as legacy did.
    *Why:* this is a legal judgement, not an engineering one.
    *If wrong:* rename or drop up to 15 fonts later.
14. **Stage 8 draws the legacy app's text from the engine's outlines** (Path2D from the cached polygons), keeping `FontFace` for
    picker samples only.
    *Why:* the preview then equals the stitches.
    *If wrong:* without it, canvas and stitches can differ in kerning and vertical placement (K§2.8).
15. **Precache all 76 WOFF2 files (1.8 MB)** in the PWA.
    *Why:* the picker shows every font anyway, and legacy worked fully offline.
    *If wrong:* +1.8 MB on first visit; runtime caching is a config change.
16. **Union whole words for the `script` category before analysis.**
    *Why:* script letters overlap their neighbours, and per-glyph processing double-stitches the joins.
    *If wrong:* visible lumps at script joins.

### Decisions for Nathan

- **R13** OFL Reserved Font Names on subsets: keep as legacy (recommended) or rename or drop the 15 fonts.
- **R12** The new dependencies: fontkit, delaunator, @kninnug/constrainautor.
- **R9** The thin-stroke floor: 1.0 mm on woven, scaling with minLetter (recommended), or a different floor.
- **R11** Fill (recommended for 5b) or split satin for parts wider than satMax.
- **R14** Whether Stage 8 draws the legacy app's text from engine outlines.
- **K§5.3** Which fonts to hide after the review. Likely candidates: bungee-shade, frijole, monoton.
