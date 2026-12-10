# Ink/Stitch v3.3.0 lettering: port reference for Stage 5

Cited from the Stage 5 plan as **L§n**. Upstream paths are under `.reference/inkstitch/` (v3.3.0 source); line numbers are
v3.3.0. The real font folders are in the installed Ink/Stitch at `/opt/inkstitch/fonts/src/<id>/` (the source tree has no
`fonts/`). Abbreviations: **FO** `lib/lettering/font.py`, **FV** `lib/lettering/font_variant.py`, **GL**
`lib/lettering/glyph.py`, **FI** `lib/lettering/font_info.py`, **LU** `lib/lettering/utils.py`, **LP**
`lib/lettering/paths.py`, **CAT** `lib/lettering/categories.py`, **BL** `lib/extensions/batch_lettering.py`, **MP**
`lib/gui/lettering/main_panel.py`, **GJ** `lib/extensions/lettering_generate_json.py`, **AS** `lib/stitches/auto_satin.py`,
**ND** `lib/elements/utils/nodes.py`, **UP** `lib/update.py`, **SC** `lib/elements/satin_column.py`, **EL**
`lib/elements/element.py`, **CMD** `lib/commands.py`, **TAP** `lib/extensions/lettering_along_path.py`, **F2S**
`lib/extensions/fill_to_stroke.py`, **FTS** `lib/extensions/fill_to_satin.py`, **S2S** `lib/elements/utils/stroke_to_satin.py`,
**LEG** `legacy/Embroidery-Maker.html`. Satin and fill research docs are cited as R§n and F§n.

Everything marked *(oracle)* was checked by running upstream's own Python on real fonts (L§6). Catalog counts come from
scripts in L§6 run against all 140 installed fonts (Ink/Stitch 3.3.0, `/opt/inkstitch/VERSION`).

## L§0 Summary for the planner

- A lettering render is **pure layout plus glyph copying**. It has no stitch algorithm of its own. Each glyph is a group of
  ordinary Ink/Stitch elements (satin columns, running-stitch strokes, fills) in stitch order. The output feeds the Stage
  2-4 elements unchanged, in document order, through the normal plan assembly.
- **138 of 140 fonts are pre-routed** (`auto_satin: false`). The font author already ordered the satins and the connecting
  running stitches. Only `medium_font` and `small_font` ask for render-time Auto-Satin (FO:343-344, AS:320-409). That
  needs satin `split`/`reverse` and a networkx routing pass we have not ported (L§4.4).
- Scaling is a plain `scale(s)` transform on the text group (BL:232, MP:336-337). Geometry scales; **`*_mm` stitch params
  do not**, because they are absolute mm in each glyph path.
- The glyph SVGs are old Ink/Stitch documents (svg version 1-3 in 172 of 176 variant files) and are **migrated on load**
  (FV:82 → UP:21-61). The migration changes stitch params: satins get `start/end_at_nearest_point=False`, and fills
  without a max stitch length get 3 mm. The font bundle must apply the same migration (L§1.6).
- An in-process oracle renders a string with upstream's `Font.render_text` and stitches it. On the same SVG it matched
  Ink/Stitch's CLI **bit for bit**: 1974 of 1974 records, max diff 1e-14 mm (L§6).
- **83 of 140 fonts use only element types we already port** (satin incl. e/s/zigzag methods, running and manual stroke,
  tatami fill, trim_after/stop_after, markers). Adding satin and fill **start/end point commands** and the **trim
  command** would add 11 more Latin fonts, plus Greek ellenika (L§5.2).
- Default "Add words" font: **`caffeine_KOR`** (OFL, rounded friendly sans, 13-32 mm, reversible). Runner-up
  `barstitch_bold` (Barlow Bold, OFL) (L§5.4).
- Algorithm 7 recommendation: a **chordal axis from a constrained Delaunay triangulation**
  (`GEOSConstrainedDelaunayTriangulation`, present in geos-wasm 3.1.1). It yields strokes and their cross-sections as
  rungs. Use satin where the width is in range and tatami for junctions and wide parts (L§7).

## L§1 Font folder format

### L§1.1 Files

A font is a directory. `get_font_paths` searches, in order: bundled `fonts/src`, `~/.inkstitch/fonts`, the user font dir
and a custom dir (LP:26-33). `get_font_list` takes every subdirectory that has a font.json (LU:12-27). Lookup is by
directory name (`get_font_by_id`, LU:30-41) or by `name` (LU:44-55).

| File | Notes | Cite |
|---|---|---|
| `font.json` or `font.json.xz` | Metadata. A plain `font.json` wins over `.xz`. Read as `utf-8-sig`. | FO:95-142 |
| `LICENSE` (or `LICENSE.xz`) | Free text, shown in the GUI. | FO:144-149 |
| `ltr.svg`, `rtl.svg`, `ttb.svg`, `btt.svg` (each optionally `.xz`) | One SVG per variant. | FV:37-43, 96-111 |
| Legacy names `→.svg ←.svg ↓.svg ↑.svg` | Same variants, arrow names. | FV:37-43 |
| A **directory** named after the variant | Every `*.svg` inside is loaded and merged. Used by `ags_garamond_latin_grec`, `honoka`, `mai_en_fleur`, `roman_ags_bicolor`, `sunset`. | FV:96-111 |
| `preview.png` | GUI thumbnail only. | MP |

All 140 bundled fonts store font.json and the SVGs xz-compressed. Python's `lzma` reads them (FV:69-94). The build script
needs an xz decoder (Node: `lzma-native`, or shell out to `xz -dc` at build time; nothing is needed at runtime).

### L§1.2 font.json keys and defaults (FO:160-202)

| Key | Default if absent | Present in | Values seen |
|---|---|---|---|
| `name`, `description`, `keywords` | `''` | 140 | keywords are CAT ids, comma separated |
| `font_license` | `'SIL Open Font License v1.1'` | 140 | see L§5.3; contains typos |
| `original_font`, `original_font_url` | `''` | 140 | |
| `text_direction` | `'ltr'` | 139 | `rtl` in 7 |
| `default_variant` | `'ltr'`, then any existing variant (FO:208-215) | 139 | |
| `letter_case` | `''` | 140 | `upper` 34, `lower` 1 (braille) |
| `default_glyph` | `"�"` | 140 | `' '` 42, `'�'` 42, `'?'` 40, `'.notdef'` 9, `'_'` 3, Arabic `'؟'` 3, `'o'` 1 |
| `leading` | 100 | 140 | px, line pitch |
| `kerning_pairs` | `{}` | 140 | dict, key `"A V"` (or legacy `"AV"`) → px |
| `horiz_adv_x` | `{}` | 140 | per glyph-name advance, px |
| `horiz_adv_x_default` | `None` | 140 | `None` means glyph right edge (L§2.3) |
| `horiz_adv_x_space` | 20 | 140 | word spacing px (`word_spacing` property) |
| `auto_satin` | True | 140 | **true in only 2** (`medium_font`, `small_font`) |
| `reversible` | True | 139 | true in 16. Missing in `magnolia_KOR`, whose key is misspelt `"rev,ersible"`, so it defaults to True (it has only `ltr`, so harmless) |
| `sortable` | False | 139 | true in 36 |
| `combine_at_sort_indices` | `[]` | 139 | `[0]` in 3, `[1]` in 1 |
| `min_scale`, `max_scale` | 1.0, 1.0 | 140 | GUI and batch clamp (L§2.6) |
| `size` | 0 | 140 | nominal capital height in mm at scale 1 (GUI filter only, MP:127-156) |
| `scale_cross_stitch_pattern` | False | 26 | cross-stitch fonts only |
| `glyphs` | `[]` | 140 | list of names (informational, `available_glyphs`) |
| `units_per_em` | — | 140 | written by GJ, not read by FO |

`lettering_generate_json` writes these keys (GJ:96-121). `leading` is set to `units_per_em`, and min/max scale are rounded
to 1 decimal. It writes `combine_at_sort_indices` as strings (GJ:92-93) but FO compares ints (FO:672, 735). The four
fonts that use it store ints. The port should coerce to int.

**Kerning dictionaries are huge**: alchemy 196 633 pairs, ags_garamond 184 904, califragilistic 158 248, venezia
103 003, apex_simple 97 090. Only pairs whose glyphs both exist are reachable. The build should drop the rest and pairs
equal to 0 (FO:481-493 defaults to 0).

### L§1.3 Glyph layers

Each glyph is a top-level `svg:g` with `inkscape:label="GlyphLayer-<name>"`, found by xpath (FV:86). The label prefix is
stripped and the name NFC-normalised (FV:89-90). `Glyph.name` keeps everything after 11 characters (GL:40-42). Names may
be several characters long:

- ligatures: `Th`, `ll`, `th`, `tt`, `yp` (montecarlo);
- positional forms `X.init`, `X.medi`, `X.fina`, `X.isol` (Arabic fonts, and Latin monograms `circular_3letters_monogram`
  and `invercelia`);
- alternates `a.alt1`…`.alt4` (monicha), typed literally;
- `.sc`, `.notdef`.

The glyph-name lookup is longest match first (FV:160-162, 231-254); see L§2.2.

### L§1.4 Per-glyph geometry processing (load time)

In order:

1. `load_svg` (lzma if `.xz`), then **`update_inkstitch_document(svg)`** migrates old params (FV:82; L§1.6).
2. `_apply_transforms` bakes every element's `composed_transform()` into path `d` (made absolute first). It updates
   `use` x/y and clip children, then deletes all group transforms (FV:123-158).
3. Each GlyphLayer becomes a `Glyph` (GL). `_process_group` deep-copies and applies `-correction_transform(node, True)`,
   which adds the root **viewBox scale** (GL:58-87; `svg/path.py` get_node_transform:37-55 includes the viewBox;
   `svg/units.py` get_viewbox_transform:132-156). A missing viewBox gives scale 1 (`units.py`:98-102).
4. `_process_baseline`: the guide labelled `baseline`, else 0 (GL:89-96). The guide y is `page_height − pos.y`
   converted to the document unit (`svg/guides.py`:18-35). It was present in 126 of 130 ltr files. It came out consistent
   with path coordinates even for the mm-unit fonts: glyph bottoms land at y≈0 after step 6 *(oracle: dejavufont,
   invercelia, caffeine_KOR, califragilistic, infinipicto)*.
5. `_process_bbox`: bbox over all path `d` except command connectors (those with `inkscape:connection-end`) gives `width`
   and `min_x` (GL:98-102).
6. `_move_to_origin`: `translate(-min_x, -baseline)` on every path, `use` and clip (GL:123-148). **`min_x` keeps its
   pre-move value**, and layout uses it (L§2.3).
7. `_process_commands`: maps element id → [connector id, symbol id] for `use` elements with `xlink:href="#inkstitch_*"`
   (GL:104-121).

viewBox scale ≠ 1 occurs in bluenesia_satin and dinomouse72 (3.779527), califragilistic (2.5), cooper_marif (1.4167),
dejavufont (3.779528, all 4 variants), infinipicto (4.0) and invercelia (3.779528). Fonts with no viewBox use scale 1.

**Port literally.** The safest plan is to do steps 1-7 **at build time in Node** and ship the result. Verify it against
a Python glyph dump of `FontVariant(...).glyphs[name]` (path `d`, `width`, `min_x`, `baseline`, attributes) for every
bundled font (L§6.3). Runtime then never sees transforms, viewBoxes or migrations.

### L§1.5 Glyph content

A glyph group contains, in stitch order: `svg:path` elements with `inkstitch:*` params, nested groups, and possibly
`use` command symbols with their connector paths. Some also have marker paths (`marker-start:url(#inkstitch-*-marker)`,
i.e. pattern or guide lines), clip-paths and `inkstitch:color_sort_index` attributes. Counts per font are in L§5.2.

### L§1.6 Migration on load (UP)

`update_inkstitch_document` reads `svg/metadata/inkstitch_svg_version` (UP:21-61) and runs each step up to 4. Font SVG
versions across the 176 variant files: v1 43, v2 36, v3 93, v4 4. Steps that touch font content:

- `_update_to_one` (UP:145-216): legacy params renamed. Ported by the Stage 3/4 loader only if needed; the font bundle
  must apply it.
- `_update_to_two` (UP:140-143): `fill_underlay` defaults.
- `_update_to_three` (UP:117-138):
  - zigzag stroke `pull_compensation_mm` is halved into `stroke_pull_compensation_mm`;
  - **satins get `start_at_nearest_point=False` and `end_at_nearest_point=False`**;
  - legacy commands are converted.
- `_update_to_four` (UP:99-115): fills without `max_stitch_length_mm` get `3`. `auto_fill="false"` becomes
  `legacy_fill`; any other auto_fill becomes `tatami_fill`.

The satin change matters. Without it our satin port would use the default nearest-point start/end and give different
stitch counts from Ink/Stitch on 172 files. **Apply UP at build time**, writing svg version 4 values into the shipped
attributes. AGENTS.md already requires v4 metadata for oracle inputs.

## L§2 Layout algorithm (`Font.render_text`, FO:265-357)

### L§2.1 Inputs

`render_text(text, destination_group, variant=None, back_and_forth=True, trim_option=0, use_trim_symbols=False,
color_sort=0, text_align=0, letter_spacing=0, word_spacing=0, line_height=0, scale=100)` (FO:265-267). letter_spacing,
word_spacing and line_height are in mm and multiplied by PIXELS_PER_MM (FO:300, 426, 487). `scale` is used only for
cross-stitch patterns (FO:544-557). The geometric scale is applied by the caller as a transform (L§2.6).

### L§2.2 Lines, words, glyph lookup

1. NFC-normalise the text (FO:273).
2. Glyph sets: `[variant, reversed(variant)]` if `back_and_forth and reversible`, else `[variant, variant]`
   (FO:278-281). `reversed_variant` maps ltr↔rtl and ttb↔btt (FV:45-56). `get_variant` falls back to the default
   variant if the reversed file is missing (FO:372-373).
3. `text.splitlines()`; each line is `strip()`ped (FO:287). Line *i* uses `glyph_sets[i % 2]`. rtl fonts reverse the
   line string (FO:289-290).
4. `_render_line` (FO:375-427): split on `" "` (each space separates words; runs of spaces give empty words that still
   add word spacing). `last_character = None` at each word start, so **kerning never crosses a space**.
5. `_get_word_glyphs` (FO:429-457):
   - apply `letter_case` (upper/lower);
   - repeatedly call `get_next_glyph(word, i, previous_is_binding)` (FV:231-254). It tries glyph names starting with
     `word[i]`, sorted by (length of the part before `.`, total length) descending (FV:160-162). Positional names
     (`X.init/medi/fina/isol`) match only if the shape computed by `get_next_glyph_shape` (FV:194-229) equals the
     suffix. Any other name matches if `word[i:]` starts with it, so a ligature `Th` beats `T`, and typing `a.alt1`
     literally selects that alternate;
   - with no match it returns the glyph named `default_glyph` (or None) with length 1 (FV:254);
   - if the result is None and `default_glyph == " "`, it appends `None`, which advances by `word_spacing` with no glyph
     (FO:416-419, 449-450). Otherwise it uses `glyph_set[default_glyph]` (FO:453-457; FV:256-260 `__getitem__`).
6. After rendering, line *i* reverses its words and each word's glyphs when (ltr variant and back_and_forth and
   reversible and *i* odd), or (rtl variant and not that) (FO:293-297). This reverses **document order**, and so stitch
   order, but not positions.

Note the effect of back-and-forth: odd lines use the *other drawn variant* (the rtl file of an ltr font). That file has
glyphs drawn to be stitched right to left, with a different element order and sometimes different glyph widths or
min_x. Example: `medium_font` 'O' is 57.37 px wide in ltr and 53.90 px in rtl *(oracle)*, and the rtl file has 89
glyphs against ltr's 100. Missing glyphs fall back to the default glyph of that set.

### L§2.3 Pen and advance (`_render_glyph`, FO:459-516)

Per glyph, with `x` the pen (px) and `g` the Glyph:

```
if last_character is not None:                       # not the first glyph of a word
    k = kerning_pairs.get(f"{last} {char}") ?? kerning_pairs.get(last + char, 0)   # rtl: (char, last)  FO:481-493
    x += g.min_x - k + letter_spacing_mm * PPM
place glyph at translate(x, y)                       # FO:495
adv_default = horiz_adv_x_default ?? (g.width + g.min_x)
x += horiz_adv_x.get(char, adv_default) - g.min_x    # FO:498-502
```

`char`/`last` are **glyph names** (`glyph.name`, FO:421, 424), so ligature names key kerning. The first glyph of each word
is placed at the pen without adding min_x, because the glyph was moved so its left edge is at 0. After each word:
`x += word_spacing + word_spacing_mm * PPM` (FO:426), including after the last word.

`horiz_adv_x_default: 0` with empty `horiz_adv_x` (`circular_3letters_monogram`, `invercelia`) makes every advance
`-min_x`. The net effect is that each glyph keeps its original drawn x position relative to the first glyph. **This is
how the monogram letters and frames overlay** (L§4.1). `horiz_adv_x_default: null` (medium_font, small_font, bluenesia,
dinomouse72, eloquent(_small), fold_inkstitch, handkerchief, magic_crosses, priscilla) uses the glyph's right edge.

### L§2.4 Lines and alignment

- `y += leading + line_height_mm * PPM` after each line (FO:300).
- Each line group is appended, and empty lines (no bbox) are deleted (FO:305-314).
- `text_align` (FO:316-341):
  - 0 left;
  - 1 center: `translate(-w/2, 0)` on the line group;
  - 2 right: `translate(-w, 0)`;
  - 3 block: for lines with more than one word, spread `max_line_width − w` over the gaps between words;
  - 4 block-letterspacing: the same, but a one-word line spreads over glyphs.

  `w` is the line's visual bbox width. Its left edge is x=0 because the first glyph starts there.

### L§2.5 Post-processing order (FO:343-357)

1. `auto_satin` fonts only: `_apply_auto_satin` (FO:627-638) calls `auto_satin(elements, preserve_order=True,
   trim=False)` on the whole text group.
2. `_set_style` (FO:359-370): every path with `fill:none` gets `stroke-width:1px`. A dashed one gets
   `stroke-dasharray:3, 1`, and 0.5px if auto_satin or its id starts with `autosatinrun`. **Consequence:** a single-subpath
   path marked `satin_column` falls below `satin_threshold` (1 mm, EL:247-249) and becomes a running-stitch Stroke
   (ND:29-63). This hits 4 paths in allegria55 and 1 each in cats and gingo200. The bundle must apply `_set_style`
   before classifying (L§3).
3. `_add_trims(trim_option)` (FO:559-594):
   - 0 none, 1 per line, 2 per word, 3 per letter;
   - it walks glyph groups (id starting with `glyph`) and **indexes them against the text characters**, skipping spaces
     and newlines. Odd lines are reversed when back_and_forth;
   - `_process_trim` sets `trim_after` on the **last embroiderable path in the glyph** that is not a marker or command
     connector (FO:596-616). With color sort, it sets one per sort index;
   - `_add_trim_to_element` uses the attribute, or a trim command if `use_trim_symbols` (FO:618-625);
   - **upstream bug:** a ligature, a `.altN` name typed literally, or a missing glyph with `default_glyph == ' '` breaks
     the glyph-to-character alignment, so trims land on the wrong glyphs. *Deviate*: index by our own glyph list.
4. `ensure_command_symbols`, `ensure_marker_symbols`.
5. `color_sort` (1 whole text, 2 per line, 3 per word) only if `sortable` (FO:354-355, 640-754). Elements are grouped by
   `inkstitch:color_sort_index`; no index means 404, so it sorts last. Within a group, document order is kept. For
   `combine_at_sort_indices`, paths of one index are merged into one path `d`. Tartan and linear-gradient fills get
   `stop_at_ending_point` (FO:658-694). The composed transforms are baked (FO:696-754).

### L§2.6 Scale and the caller

The caller wraps the output in a group with `scale(s)`:

- GUI: MP:336-337, scale from a spinner whose range is `min_scale*100`…`max_scale*100` (MP:234);
- batch: BL:232, after `setup_scale` clamps to `[min_scale, max_scale]` (BL:123-128).

The lettering group also carries a correction transform so it is unaffected by layer transforms (`extensions/lettering.py`
create_group:58-64; BL:214) and an `inkstitch:lettering` JSON attribute with the settings (BL:212). `*_mm` params on the
glyph paths are **not scaled**: density, underlay and pull compensation stay physical. Our engine applies the same rule:
scale geometry only.

### L§2.7 Defaults that differ between entry points

| Setting | GUI (MP:75-102) | Batch (BL:36-52, 199) | `render_text` default |
|---|---|---|---|
| back_and_forth | **False** (MP:81) | **True** (BL:199) | True (FO:265) |
| trim_option | `global_settings['lettering_trim_option']` = 0 (settings.py:42) | option | 0 |
| text_align | global setting 0 (settings.py:41) | option | 0 |
| use_trim_symbols | global False (settings.py:43) | option | False |
| color_sort | 0 (MP:86) | option | 0 |
| scale | 100 | clamped | n/a |

The GUI disables back_and_forth for non-reversible fonts (MP:258-264) and color_sort for non-sortable fonts (MP:266-270).

### L§2.8 Text along a path (arch text)

`lettering_along_path` (TAP) post-processes a rendered lettering group:

- `transform_glyphs` (TAP:142-207) walks the glyphs of a line along the path's length. Each glyph gets a rigid
  `rotate(angle, first.x, first.y) translate(...)`, where angle is from the path points at the glyph's left and right bbox
  distances. Glyphs are **not warped**, so satin quality is preserved.
- Spacing follows the original bbox gaps. `stretch` mode spreads the slack over glyph and space gaps.
- **Upstream bug** at TAP:144: `backwards = back_and_forth and iterator % 1 == 1` is always False. Reversed lines of a
  back-and-forth text keep their reversed document order but are walked forwards, which upstream gets right by accident
  because positions were never reversed.
- `_get_baseline` (TAP:209-218), `_set_transform_info` (TAP:220-235), `get_start_position` (TAP:237-243).

Arch in our app = a circular-arc path plus this per-glyph rotation. *Port literally*, minus the dead `backwards`
branch.

## L§3 Glyph content → our elements

### L§3.1 Classification

`nodes_to_elements(iterate_nodes(group))` (ND:29-63, 83-138) walks in post-order and skips commands, connectors and
marker paths (ND:130). Per node:

- a fill colour with `fill-opacity` ≠ 0 → `FillStitch`;
- `satin_column` and (more than one subpath or stroke-width > `satin_threshold` = 1 mm, EL:247-249) → `SatinColumn`;
- otherwise a stroke → `Stroke` (running, ripple, zigzag or manual, `stroke.py`:76-130);
- for a node with both fill and stroke, the order follows `stroke_first`.

Our test loader `test/corpus/loadFixture.ts` already routes this way. The lettering bundle should **pre-classify at
build time** (after migration and `_set_style`) and ship a typed element list per glyph, not SVG.

### L§3.2 Coverage across all 140 fonts (default variant, upstream classifier, L§6.4)

| Upstream element / feature | Our port | Fonts using it |
|---|---|---|
| SatinColumn `satin_column` | Stage 3 `stitchSatin` | ~100 |
| SatinColumn `e_stitch`, `s_stitch`, `zigzag` | Stage 3 (SATIN_METHODS) | apex_simple(_small) 1, colorful 241, emilio_20_tartan 551, invercelia 1 |
| Stroke `running_stitch` | Stage 2 `stitchStroke` | ~120 |
| Stroke `manual_stitch` | Stage 2 | dejavufont 7, learning_curve 16, paquerette 1568 |
| FillStitch `tatami_fill` (incl. migrated auto_fill) | Stage 4 | alchemy 685, cooper_marif 183, infinipicto 100, western_light 242, pixel10 244, circular_3letters_monogram 6, … |
| `trim_after` / `stop_after` attribute | assemble.ts:150-155 | chicken_scratch, colorful, gingo200, nick_ainley, western_light; milli_marif_bold (1 stop) |
| marker paths (pattern or guide, not stitched) | skip | initials_medium 4, initials_XL 96, barstitch_cloudy, ondulamarif |
| **satin `ending_point` / `starting_point` command** | **not ported** | allegria55 143, apesplit 66, barstitch_regular 81, cyrillic 228, ellenika 64+40, geneva_simple 60, sunset 538, venezia(_small) 82, circular_3letters_monogram 1, animaux 1 |
| fill `starting_point` / `ending_point` command | not ported (F§) | jacquard_12, jersey_15, nautical (all cross-stitch) |
| `trim` command | not ported | chicken_scratch 14, nick_ainley 14 |
| FillStitch `cross_stitch` | no | 24 crossstitch fonts |
| FillStitch `guided_fill`, `meander_fill`, `tartan_fill` | no | barstitch_cloudy; barstitch_textured; colorful, emilio_20_tartan, kum_tsoan_tartan, perspective_tricolore_KOR |
| Stroke `ripple_stitch` | no | ondulamarif_S/Medium/XL |
| clip-path | no | barstitch_cloudy, montecarlo 7, neon 10 |
| `inkstitch:color_sort_index` | only for color sort | 36 sortable fonts |

### L§3.3 Command points (needed for 12 fonts)

`parse_command` (CMD:123-150) resolves a `use` symbol through its connector. `target_point` is the `use` x,y under
`get_node_transform` (CMD:147-150). In the shipped glyph that is just the stored x,y after L§1.4 steps 2, 3 and 6, then
the glyph's translate and the text scale. Satin behaviour:

- `start_point`: the command point, else the nearest point on the offset centre line to the previous stitch if
  `start_at_nearest_point` (SC:1946-1957);
- `end_point`: the command point, else nearest to the next stitch if `end_at_nearest_point`. It is **dropped if within
  5 px of the centre line's end** (SC:1959-1967);
- `uses_previous_stitch` / `uses_next_element` are false when a command exists (SC:1969-1979);
- `_get_command_point` (SC:1981-1985). When an end point is set, the stitch groups are reordered by `_sort_stitch_groups`
  (SC:1987+).

Fill commands: `fill_stitch.py`:1017-1047 (only cross-stitch fonts use them, so they are irrelevant once cross-stitch is
excluded). Trim command: EL:770-773 treats it like `trim_after`.

Our `SatinContext` has `previousStitch` and `nextStitchApprox` but no command points. Adding `startPoint?` / `endPoint?`
overrides is a small change, and the corpus can check it via the satin oracle.

### L§3.4 Order and plan

Glyph groups are in text order, elements within a glyph in document order. The plan is the standard Stage 2-4 assembly,
with each element given the previous group and the next element (`base.py`:81-93, `elements_to_stitch_groups`). Satins
end-to-start chain via `previousStitch`. Pre-routed fonts interleave plain running-stitch paths (underpaths and travel)
between satins so that consecutive elements touch and no jump is needed. Moves between glyphs are ordinary jumps handled by the existing plan assembly (collapse_len 3 mm,
settings.py:10-11); trims come only from `trim_after`, trim commands or colour changes.

## L§4 Special glyph behaviours

### L§4.1 Monogram fonts

- **circular_3letters_monogram** (CC-BY-SA, 80 mm, scale 0.5-1.5, upper):
  - three letters take `.init`, `.medi` and `.fina` forms through the Arabic shaping code (FV:194-229). Latin letters
    are "binding" (FV:164-170), so word positions 1/2/3 get init/medi/fina;
  - frame characters `( ) { } [ ] , ; . < >` are ordinary glyphs typed in the string, e.g. `"{ABC"`;
  - zero advance (L§2.3) overlays them;
  - 6 tatami fills and colour-sort indices;
  - one satin `ending_point` command (glyph `[`).

  *(oracle)* "ABC" gives 3394 stitches and 3 colours; "(ABC" gives 3515 stitches and 4 colours.
- **invercelia** (CC-BY-SA, 80 mm, 0.8-3.0, upper): `.init` / `.fina` for 2 letters. `)` adds a circle frame, `(` an
  appliqué and `!` a knockdown. *(oracle)* "AC)" gives 5366 stitches.
- **initials_medium / initials_XL** (OFL, 70 / 137 mm, upper): frame glyphs `(){}[],;.:` typed after the letter. The
  description says "Some manual arranging … may be required". *(oracle)* initials_medium "NK" gives 4678 stitches.
- emilio_20 family, kum_tsoan_AGS (appliqué, sortable), decadent_flowers_monogram: plain letters.

Our "Monogram" tool can drive these with a fixed template: 3 letters plus a chosen frame character, letters forced
upper, no free text.

### L§4.2 Ligatures and alternates

Longest-match lookup gives ligatures automatically (montecarlo `Th ll th tt yp`). Alternates are selected only by typing
`a.alt1`. Expose them as a per-letter picker that inserts the glyph name, or ignore them.

### L§4.3 Missing glyphs

These fall back to `default_glyph` (L§2.2). With `' '` the result is an invisible advance. `'.notdef'` / `'�'` / `'?'`
give a visible placeholder. In our UI, warn and list the missing characters instead of silently substituting.

### L§4.4 Auto-satin fonts (`medium_font`, `small_font`)

`auto_satin` (AS:320-409) builds a graph of satin segments and running-stitch connectors, 1 mm pieces, DiGraph because
`preserve_order` (AS:445-479). It routes with `utils.autoroute`, then rebuilds satins with `SatinColumn.split`, `reverse`
and `find_cut_points` (AS:34-200, SC:938-1170; split, reverse and flip were deferred in R§). It also creates new
running-stitch Strokes for travel. *(oracle)* medium_font "Hi" and a three-letter word: 16 source paths become 29 elements, 1089 stitches.
Porting needs SC split/reverse, AS, and the networkx-style routing. These two are Lex Neva's original demo fonts; many
other fonts cover their looks.

### L§4.5 rtl, Arabic, Hebrew, vertical

`text_direction: rtl` reverses the line and the kerning key order (FO:289-290, 482-492). Positional shaping is
implemented only for Arabic's non-binding list (FV:164-170). Fonts: computer, computer_small, hebrew_*, malika (rtl);
arabic 3, hebrew 4, japanese 1 (honoka, 5711 satins). dejavufont also has `ttb` / `btt` variants.

### L§4.6 Multicolour and colour sort

Multicolour fonts carry several stroke colours. Without colour sort, colours change per glyph and multiply colour
changes. `sortable` fonts can group by `color_sort_index` (L§2.5 step 5). For a v1 that exposes no colour sort, prefer
single-colour fonts in "Sews best"; multicolour ones still render correctly, just with more colour changes.

## L§5 Font catalog and curation

### L§5.1 Categories

FONT_CATEGORIES (CAT:18-39) has 20 ids matched against `keywords`: applique, crossstitch, display, handwriting, italic,
monogram, multicolor, ripple, running_stitch, sans_serif, satin, serif, tartan, tiny, arabic, cyrillic, greek, hebrew,
japanese, latin. Counts:

| Keyword | Fonts | Keyword | Fonts |
|---|---|---|---|
| latin | 128 | tiny | 21 |
| satin | 85 | running_stitch | 11 |
| display | 48 | italic | 8 |
| sans_serif | 42 | greek, tartan, applique, hebrew | 4 each |
| handwriting | 38 | arabic, cyrillic, ripple | 3 each |
| monogram | 38 | japanese | 1 |
| multicolor | 32 | | |
| serif | 25 | | |
| crossstitch | 24 | | |

The GUI filter (MP:127-156) keeps fonts that have every glyph of the text, match the category, and contain the
requested size in `[size*min_scale, size*max_scale]`.

### L§5.2 Support classes (all 140 fonts, L§6.4)

- **A: renders with Stages 2-4 as they are (83).** Elements are only satin (any method we port), running or manual
  stroke and tatami fill. Optional extras are trim_after/stop_after, markers and sort indices. No commands, clips or
  unported methods; Latin; not NC.
  - ags_garamond_latin_grec, alchemy, allegria20, ambigue, amitaclo(_small), apex_lake, apex_simple_AGS,
    apex_simple_small_AGS
  - auberge_marif, auberge_small, aventurina, barstitch_bold, barstitch_mandala, bathaus_FI(_Small), bluenesia_satin,
    caesarus_SC_FI, caffeine_KOR, caffeine_tiny
  - califragilistic, cats, cherryforinkstitch, cherryforkaalleen, chicken_little(_small), chopin, cogs_KOR, cooper_marif,
    decadent_flowers_monogram, dejavufont, digory_doodles_bean, dinomouse72
  - emilio_20, emilio_20_applique, emilio_20_bold, emilio_20_simple(_small), emilio_20_tricolore, excalibur_KOR,
    excalibur_small, fold_inkstitch, geneva_rounded, gingo200, glacial_tiny
  - infinipicto, initials_XL, initials_medium, invercelia, kum_tsoan_AGS, kum_tsoan_relief, learning_curve, magnolia_KOR,
    magnolia_bicolor, magnolia_small, magnolia_tamed, mai_en_fleur, mam_script
  - manga_impact, marifenda, **medium_font, small_font** (A by elements but they need auto_satin, L§4.4),
    milli_marif_bold, mimosa_large, mimosa_medium, monicha, neon_blinking, pacificlo, pacificlo_tiny, paquerette
  - pisankris, pixel10, precious, roaring_twenties_KOR(_small), roman_ags, roman_ags_bicolor, sacramarif, stebor_AGS,
    tt_directors, tt_masters, violin_serif, western_light
- **B: A plus satin start/end-point and trim commands (12):** allegria55, apesplit, barstitch_regular, chicken_scratch,
  circular_3letters_monogram, cyrillic (Latin+Cyrillic), geneva_simple, nick_ainley, sunset, venezia, venezia_small (11
  Latin), and ellenika (Greek). animaux also has one ending_point but is cross-stitch, so it stays in C.
- **C: needs unported stitch types or scripts (45):**
  - cross-stitch (24, 8 of them NC);
  - guided, meander or tartan fill (6);
  - ripple (3);
  - clip (montecarlo, neon);
  - rtl / Hebrew / Arabic / Japanese / braille;
  - inkstitch_masego (an unknown stroke method `1` in one path).

### L§5.3 Licences

Read from the `font_license` field:

| font_license value | Fonts |
|---|---|
| SIL Open Font License v1.1 | 100 |
| SIL Open Font License 1.1 (ellenika) | 1 |
| "SCC-BY-SA 4.0" (typo for CC BY-SA 4.0) | 25 |
| CC BY-NC-SA 4.0 (flowery_crosses, flowery_multicolor, handkerchief, ladies_present, magic_crosses, nautical, priscilla, very_crossy; **all cross-stitch**) | 8 |
| Public Domain (excalibur_KOR, paquerette) | 2 |
| "Mublic Domain" (typo; excalibur_small) | 1 |
| SCC-BY-SA 2.5 (geneva_rounded, geneva_simple) | 2 |
| SCC-BY-ND 4.0 (infinipicto) | 1 |

The field is unreliable. The satin research found `precious` has an OFL field but a GPL LICENSE file, and the typos above
need normalising. The `LICENSE` files are free text ("This font has been adapted for Ink/Stitch by … and is licensed
…"). Build-time rule:

1. normalise known typos (`SCC-`→`CC-`, `Mublic`→`Public`, `1.1`→`v1.1`);
2. scan LICENSE for `NC`, `NonCommercial`, `ND`, `NoDerivatives` and `GPL`, and fail the build on disagreement with the
   field until a manual override table resolves it;
3. set `commercialUse = !/NC|NonCommercial/`.

The NC fonts are all cross-stitch (class C), so v1 ships **no NC fonts**, and the "Personal use only" tag is plumbing
only. The ND font (infinipicto) may ship unmodified (spec §6.4). Our build transforms only representation, not the
design. Shipping CC-BY-SA fonts requires attribution: show the LICENSE text and the original author in the font info
panel.

### L§5.4 "Sews best" curated set (all class A or B, Latin, not NC)

Sizes are cap height in mm at scale 1, then the scale range and its mm range. "rev" = reversible.

| Group | Font | Licence | Size, range | Notes |
|---|---|---|---|---|
| Default | **caffeine_KOR** | OFL | 16.2, 0.8-2.0 (13-32) | Espresso Dolce; rounded friendly sans; rev ltr+rtl; zigzag underlay; AZ az 09, 118 glyphs; 457 satin + 370 run |
| Bold/sans | barstitch_bold | OFL | 23, 0.5-1.3 (11.5-30) | Barlow Bold, slightly rounded grotesk; 157 glyphs; 22 829 kern pairs |
| | tt_masters | OFL | 18.5, 0.5-1.5 | upper only, AZ 09; satin corpus font (R§6) |
| | tt_directors | OFL | 18.5, 0.5-1.4 | upper only |
| | manga_impact | OFL | 21.4, 0.4-2.0 | heavy display |
| | milli_marif_bold | OFL | 21.2, 0.75-1.4 | glyph `2` has `stop_after` (author bug); strip it at build |
| | excalibur_KOR | Public Domain | 18, 0.5-1.4 | |
| | dinomouse72 | CC BY-SA 4.0 | 18, 0.5-3.0 | rounded, playful |
| | bluenesia_satin | CC BY-SA 4.0 | 24, 0.285-2.0 | |
| | geneva_rounded | CC BY-SA 2.5 | 10.5, 1.0-2.0 | rev; Hershey-style single stroke |
| Serif | violin_serif | OFL | 28, 0.8-1.2 | rev |
| | roman_ags | OFL | 25, 0.8-1.3 | rev ltr+rtl |
| | apex_simple_AGS | OFL | 33.6, 0.75-1.3 | |
| | chicken_little | OFL | 26, 0.5-2.0 | |
| | dejavufont | CC BY-SA 4.0 | 16, 0.8-1.5 | rev; 4 variants |
| Script | magnolia_KOR | OFL | 20, 0.8-1.2 | |
| | pacificlo | OFL | 17, 0.8-1.4 | |
| | mam_script | OFL | 24.5, 0.8-2.0 | legacy kerning keys |
| | stebor_AGS | OFL | 19.8, 0.8-1.5 | |
| | auberge_marif | OFL | 34, 0.6-1.4 | |
| | amitaclo | OFL | 23, 0.8-1.6 | |
| | chopin | CC BY-SA 4.0 | 38.3, 0.8-1.2 | rev |
| | sacramarif | OFL | 16.4, 0.8-1.5 | |
| Monogram | initials_medium | OFL | 70, 0.7-2.0 | frames; satin corpus font |
| | initials_XL | OFL | 137, 0.75-2.0 | |
| | invercelia | CC BY-SA 4.0 | 80, 0.8-3.0 | 2 letters, frames |
| | circular_3letters_monogram | CC BY-SA 4.0 | 80, 0.5-1.5 | **needs satin ending_point (1 glyph)**; 3 colours |
| | emilio_20 | CC BY-SA 4.0 | 48.5, 0.7-1.4 | upper |
| | kum_tsoan_AGS | OFL | 82, 0.5-1.5 | appliqué, sortable |
| Small (< 10 mm) | glacial_tiny | OFL | 5.6, 0.5-1.5 | rev |
| | caffeine_tiny | OFL | 16.2, 0.25-0.55 (4-9) | same look as default |
| | magnolia_small, pacificlo_tiny, excalibur_small, chicken_little_small, apex_simple_small_AGS, bathaus_FI_Small, emilio_20_simple_small | | 0.15-0.55 | small companions |

Avoid for size and load time even though they are class A:

| Font | File size |
|---|---|
| pixel10 | 14 MB |
| califragilistic | 13 MB |
| barstitch_mandala | 7 MB |
| mimosa_* | ~6.5 MB |
| alchemy | 6 MB |
| montecarlo | 5 MB (also clip) |

`honoka` has 11 507 elements. Lazy loading per spec §6.4 means one JSON per font, fetched on selection.

**Fredoka match.** Fredoka is a rounded, heavy, friendly display sans. Judged from the `preview.png` sheets of all Latin
satin fonts: `caffeine_KOR` (Espresso Dolce, rounded terminals, even weight) is closest. `barstitch_bold` is next (Barlow
Bold: rounded corners but grotesk proportions). dinomouse72 and geneva_rounded are rounder but thinner or more playful.
inkstitch_masego is blocky, not rounded. Log the swap
"Fredoka 700 → Caffeine (caffeine_KOR)" in docs/ui-changes-from-legacy.md per spec.

## L§6 Oracle

### L§6.1 Environment

System python 3.13 with inkex 1.4.1, shapely 2.1.2, networkx 3.6.1 and pystitch, set up as in AGENTS.md (Fill trace
oracle). `lib.lettering` imports `lib.update`, which imports the wx GUI. The simple wx stub in
`tools/inkstitch/trace/inkstitch_env` fails with `TypeError: __mro_entries__`, because GUI modules subclass wx classes.
The fix is a stub whose attributes are **classes** made by a metaclass. It covers modules wx, wx.adv, wx.lib.*,
wx.html, wx.grid, wx.stc, wx.dataview and wx.propgrid, and sets `wx.lib.newevent.NewEvent = lambda: (cls, cls)`. Then
import `inkstitch_env` for sys.path. About 30 lines; the scratch copy is `/tmp/lettering/wxstub.py`. fontTools is not
installed; only FI (font_info) needs it.

### L§6.2 Render oracle (`render.py`, ~50 lines)

`python3 -I render.py <font_id> "<text, \n for newline>" <outprefix> [scale%] [back_and_forth 0|1] [trim_option]`:

1. `inkex.load_svg(tools/inkstitch/template.svg)`. Append a group with `inkstitch:lettering` JSON and
   `get_correction_transform(group, child=True)` (as BL:212-214). Append the destination group.
2. `Font(path).render_text(text, dest, back_and_forth, trim_option)`. Set `dest.transform = scale(s)` with `s` clamped as
   BL:123-128. Write `<out>.svg` (a v4 document, usable with `tools/inkstitch/run.sh`).
3. Patch `lib.elements.element.is_cache_disabled = lambda: True` (EL:35 imports it; the stitch-group cache EL:639 would
   otherwise read `~/.inkstitch` state).
4. Run the base.py:81-93 loop: `for el, nxt in zip(els, els[1:]+[None]): groups += el.embroider(groups[-1] if groups else
   None, nxt)`. Then `stitch_groups_to_stitch_plan(groups, collapse_len=3, min_stitch_len=0.1)` (settings.py:10-11).
5. Write `<out>.json`: blocks of `[x_mm, y_mm, jump, trim, stop]`, plus counts.

**Cross-check:** `caffeine_KOR "Hello"` plus a three-letter word in process gave 1974 records. `env -u DISPLAY -u WAYLAND_DISPLAY
tools/inkstitch/run.sh out.svg csv` on the same SVG gave 1966 stitches + 8 jumps = 1974. Max coordinate difference after
centring was 1.1e-13 (0.1 mm units). tt_masters "AS" gave 657 records = DST. **The oracle is exact.** Promote it to
`tools/inkstitch/lettering/` in Stage 5. It needs the template, the wx stub and the font directory; no Inkscape is
involved.

Runs (scale 100% unless noted; the counts were measured with an earlier sample word, since replaced by "Hen" in the cases):

| Font | Text | Options | Elements | Stitches | Trims | Jumps | Colours |
|---|---|---|---|---|---|---|---|
| caffeine_KOR | Hello\nHen | | 40 | 1974 | 0 | 8 | 1 |
| tt_masters | AS | | 14 | 657 | 0 | 2 | 1 |
| medium_font | Hi Hen | | 29 | 1089 | 0 | 6 | 1 |
| medium_font | AB CD\nEF | trim 2 | 32 | 1578 | 2 | 6 | 1 |
| medium_font | AB CD\nEF | trim 3 | 32 | 1582 | 6 | 6 | 1 |
| small_font | Hen | 300% | 17 | 786 | 0 | 3 | 1 |
| circular_3letters_monogram | ABC | | 22 | 3394 | 0 | 3 | 3 |
| circular_3letters_monogram | (ABC | | 23 | 3515 | 0 | 4 | 4 |
| invercelia | AC) | | 13 | 5366 | 0 | 3 | 1 |
| initials_medium | NK | | 39 | 4678 | 0 | 2 | 1 |
| chicken_scratch | ab | | 9 | 517 | 0 | 2 | 1 |

(back_and_forth defaulted to 1 in these runs; the "AB CD\nEF" trim runs show 4 extra trims for per-letter versus
per-word.)

### L§6.3 Glyph-dump oracle (for the bundle builder)

`FontVariant(dir, variant)` loads glyphs exactly as at runtime (FV:69-94). Dump per glyph: `name`, `width`, `min_x`,
`baseline`, and for each embroiderable node (post-order, ND rules) the element type, method, all `inkstitch:*`
attributes after migration and `_set_style`, stroke width, and path `d`. Also dump command `use` x,y and symbol type.
The TS builder's output must match within 1e-9 px for every bundled font. This catches migration, viewBox and baseline
bugs before any stitching.

### L§6.4 Catalog scripts

- `catalog.py`: font.json key and value distributions.
- `support.py`: for each font, every glyph of the default variant is deep-copied into the template document (glyphs
  with commands need a document root, otherwise `FragmentError`), then classified with `nodes_to_elements(iterate_nodes)`.
  It counts type:method, markers, clips, commands, trim_after/stop_after and sort indices.

The full run takes ~7 min with `xargs -P 4`. pixel10 alone takes 68 s.

### L§6.5 Proposed Stage 5 corpus

Fonts in "Sews best" class A:

- caffeine_KOR "Hello\nHen";
- tt_masters "AS" and "HEN";
- barstitch_bold "Quilt";
- magnolia_KOR "Hen";
- initials_medium "NK";
- glacial_tiny "abc 123";
- invercelia "AC)".

Add one each for align 1, letter_spacing, line_height and trim_option 2, all with back_and_forth 0 (our default, L§8).
After class-B support lands: circular_3letters_monogram "(ABC" and apesplit "ABE". Tolerance per spec §8: stitches
±10% and trims ≤ Ink/Stitch + tolerance. Exact geometry is expected where our satin and fill ports are already exact (R§,
F§).

## L§7 legacy fonts and algorithm 7 (outline → satin)

### L§7.1 What the legacy app has

- `FONT_DATA` (LEG:1746): 76 fonts as base64 WOFF2 (`wOF2` magic), 1745 KiB in total.
- `FONT_CATS` (LEG:1824): bold 13, fun 17, classic 10, script 14, hand 7, theme 15.
- `FONTS` (LEG:1832-1910): `{label, fam, weight, cat, thin?}` entries. 8 are `thin`; the UI warns "This is a thin style.
  It stitches best with letters at least 1 inch tall" (~LEG:3113).
- Loaded with the FontFace API (LEG:1931-1938). Default `fredoka` weight 700, cat `fun` (LEG:1846; addObject LEG:2638).
- Text is stitched from a **raster**. `strokeAnalysis` (~LEG:1135-1200) takes the minimum run length per pixel over 4
  directions (0/45/90/135). The 80th percentile is the stroke width in mm (LEG:1158).
- Satin is chosen if 0.25 ≤ strokeMM ≤ `fab.satMax` (LEG:1401). Fabric presets carry `satMax` and `minLetter`
  (LEG:1011-1019, e.g. satMax 6.5, minLetter 5).

### L§7.2 What Ink/Stitch has

There is **no automatic outline-to-satin**:

- `fill_to_stroke` (F2S) computes a centreline:
  - densify the boundary to 1 px (F2S:111-120);
  - GEOS Voronoi edges covered by the polygon, then linemerge (F2S:148-159);
  - prune dead ends shorter than `threshold_mm` (default 10, F2S:25, 174-194);
  - rejoin split ends (F2S:196-227);
  - simplify 0.1.

  The output is a running-stitch centreline, not a satin.
- `fill_to_satin` (FTS:35-75, 227+) needs **user-drawn rungs**.
- `stroke_to_satin` (S2S:25-111) turns a centreline into **constant-width** rails with `offset_curve(±w/2)`. It splits
  recursively at sharp turns (S2S:42-69), fixes loops (S2S:72-81), scores and generates rungs (S2S:114, 180).

Pieces worth reusing: the F2S pruning idea, and the S2S rail-from-centreline plus rung generation for strokes of nearly
constant width.

### L§7.3 Options

| Approach | Gives | Cost / risk |
|---|---|---|
| Raster stroke width (LEG today) | one width per text; satin vs fill per text | no rails, so it cannot make real satins; legacy-only |
| Voronoi medial axis (F2S) plus radius | centreline with distance-to-boundary | noisy at corners; needs dense sampling; rungs must be reconstructed |
| Straight skeleton | clean skeleton for polygons | no GEOS support; complex to write |
| **Chordal axis transform** (Prasad) on a constrained Delaunay triangulation | triangles classed as terminal (2 boundary edges), sleeve (1) or junction (0). **Sleeve internal edges are cross-sections = rungs**, and their length is the local width | needs boundary densified (~0.3-0.5 mm) so triangles are well shaped; junction handling |

geos-wasm 3.1.1 exports `GEOSConstrainedDelaunayTriangulation`, `GEOSVoronoiDiagram`, `GEOSLineMerge`,
`GEOSOffsetCurve` and `GEOSMaximumInscribedCircle`. Our `Geom` interface wraps none of the first three yet.

**Recommended algorithm 7 (best effort, CDT chordal axis):**

1. **Glyph outlines** come from opentype.js `font.getPath(text, x, y, size)` or per glyph `glyph.getPath`. Use
   `unitsPerEm`, `ascender`/`descender` and `advanceWidth`; kerning via `getKerningValue` (kern table and GPOS pair
   adjustment). GSUB ligature support is limited. TrueType outlines are quadratic and CFF cubic, so flatten both to
   ~0.05 mm. Apply the nonzero fill rule and **union** each glyph's contours: variable or static fonts often have
   overlapping contours, e.g. the crossbar overlapping the stem.
2. Densify the boundary, run CDT (holes respected), and classify the triangles.
3. Chain sleeve triangles into strokes. Each internal edge is a rung, and its midpoints form the centreline. Rails are the
   boundary edges on each side.
4. Per stroke: satin if `minSatin ≤ width ≤ satMax` (fabric presets, LEG:1011-1019, for example 1 mm-6.5 mm, along the
   whole chain, splitting where it leaves range). Wide or junction regions become tatami fill (Stage 4). Strokes thinner
   than `minSatin` become running stitch along the centreline.
5. Junction triangles: extend the adjoining satins to the triangle centroid (overlap) or fill them. Terminal triangles
   cap the satin.
6. Order: per glyph, a greedy nearest-end walk over strokes, with running-stitch travel inside the glyph (the shape the
   pre-routed fonts already have) and trims between glyphs.
7. **Minimum safe size** = the scale at which the thinnest stroke's width reaches `minSatin`. Compute it from the CDT
   width distribution at size 1 (10th percentile) and warn below it, replacing LEG's "thin style, ≥1 inch" heuristic
   with a computed one.

Effort is research-grade (spec §10). Plan it last in Stage 5, behind a feature flag, judged visually and by "valid
plan + warning" rather than against an oracle (none exists).

### L§7.4 Font file format

opentype.js reads TTF/OTF/WOFF but **not WOFF2**, and all 76 legacy fonts are WOFF2. Two options:

- decode at build time to TTF with a woff2 decoder (`wawoff2` wasm or Google's `woff2_decompress`), shipping TTF/WOFF.
  This is ~1.5-2× the size, but lazy per font;
- ship a wasm WOFF2 decoder (~100 KiB) and decode at runtime.

Build-time decoding is simpler. Licences of the 76 Google-style families need the same LICENSE capture as L§5.3.

## L§8 Decisions

- **Decision needed:** What to do about the auto-satin fonts (`medium_font`, `small_font`). **Recommended:** exclude
  them from v1 and defer Auto-Satin (AS plus satin split and reverse) to a later stage. Other fonts cover their looks
  (L§4.4). Do not render them without auto-satin; that would not be Ink/Stitch's output.
- **Decision needed:** Font bundle format and where the processing happens. **Recommended:** `scripts/build-fonts.ts`
  does everything in L§1.4 and L§1.6 at build time:
  - xz decode;
  - UP migrations;
  - transforms, viewBox, baseline and min_x;
  - `_set_style`;
  - element pre-classification;
  - kerning pruned to existing glyph pairs.

  It emits `fonts/<id>/{font.json, glyphs.json, LICENSE}` and the catalog, verified against the Python glyph-dump
  oracle (L§6.3) for every bundled font.
- **Decision needed:** Algorithm 7 approach. **Recommended:** CDT chordal axis through geos-wasm (add
  `constrainedDelaunay`, `voronoi` and `lineMerge` to `Geom`). Satin in width range, tatami for wide and junction regions,
  a running centreline for hairlines, and a computed minimum-size warning. WOFF2 is decoded to TTF at build time
  (L§7.3-7.4).
- **Decision needed:** Port satin `starting_point` / `ending_point` commands and the trim command. **Recommended:** yes,
  in Stage 5. Add command points to `SatinContext` and resolve them at build time. It is a small change that unlocks 11 Latin
  fonts, including `circular_3letters_monogram` (L§3.3, L§5.2).
- **Decision needed:** back_and_forth default. **Recommended:** off, matching the GUI (MP:81), and expose it only for
  reversible fonts. Corpus cases use 0 explicitly. Batch uses True (BL:199), so do not copy its default.
- **Decision needed:** trim_option default. **Recommended:** 0, matching Ink/Stitch (settings.py:42). Index trims by our
  glyph list, not by text characters, which fixes the upstream ligature and missing-glyph misalignment (L§2.5).
- **Decision needed:** Licence source of truth. **Recommended:** the LICENSE file plus a typo-normalised field. Fail the
  build on any NC, ND or GPL disagreement until a manual override resolves it. `commercialUse=false` and the "Personal use
  only" tag for NC. v1 curated set has no NC fonts (L§5.3).
- **Decision needed:** Fonts with unported content (cross-stitch, guided, meander or tartan fill, ripple, clip).
  **Recommended:** exclude them from the curated set rather than render a fallback. A tatami substitute would misrepresent
  the font.
- **Decision needed:** rtl, Arabic, Hebrew, Japanese and vertical variants. **Recommended:** exclude from v1. Keep the
  rtl and shaping code paths ported literally only if they cost nothing, so they can be added later.
- **Decision needed:** Out-of-range scale. **Recommended:** allow it but warn, both below min_scale (density and
  underlay become too heavy for the size) and above max_scale (satins exceed the satin width). Ink/Stitch's batch mode
  clamps silently (BL:123-128), which is surprising in a free-resize canvas.
- **Decision needed:** Arch / text on path. **Recommended:** port TAP `transform_glyphs` per-glyph rigid rotation along
  an arc. Drop the dead `backwards` branch (TAP:144). Fit-to-width = the `stretch` mode spacing.
- **Decision needed:** Colour sort for multicolour fonts. **Recommended:** v1 off. The curated set prefers
  single-colour fonts. Port `do_color_sort` later for monogram multicolour fonts.
- **Decision needed:** Default font. **Recommended:** `caffeine_KOR`, logged in docs/ui-changes-from-legacy.md as the swap
  for Fredoka 700 (L§5.4).
- **Decision needed:** Strip author bugs at build. **Recommended:** yes, with a per-font override table. The first entry
  is milli_marif_bold's `stop_after` on glyph `2`. Each override is listed in the deviations table in AGENTS.md.
