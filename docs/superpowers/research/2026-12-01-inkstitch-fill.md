# Ink/Stitch v3.3.0 auto-fill (tatami): port reference

Cited from the Stage 4 plan as **F§n**. Upstream paths are under `.reference/inkstitch/`. Line numbers are v3.3.0.
Abbreviations: **TF** `lib/stitches/tatami_fill.py`, **FL** `lib/stitches/fill.py`, **FS** `lib/elements/fill_stitch.py`,
**GEO** `lib/utils/geometry.py`, **SM** `lib/utils/smoothing.py`, **CP** `lib/utils/clamp_path.py`, **NX** networkx 3.6.1
(`python3 -c "import networkx,os;print(os.path.dirname(networkx.__file__))"`).

Versions Ink/Stitch v3.3.0 bundles (read from the PyInstaller bundle, not from requirements.txt): **shapely 2.1.2 with GEOS
3.13.1, networkx 3.6.1, numpy 2.2.6.** geos-wasm 3.1.1 gives us GEOS 3.13.

## F§0 Frames and units

Everything inside the tatami code runs in **px in Ink/Stitch's document frame**, because many results depend on absolute
scale or position:

- routing weights mix `3 × length` (boundary) with `length / (distance + 0.1)` (interior travel), TF:473-523
- `shape.area < 10000` picks a denser travel grid, TF:567
- `ensure_multi_polygon(…, 3)` drops islands under 3 px², FS:950
- `add_boundary_travel_nodes` adds a node every whole px, TF:312-333 (`int(length)`)
- `segmentize(…, 10)`, `snap(…, 0.005)`, `simplify(0.5 * PIXELS_PER_MM)`, `set_precision(…, 1e-6)` and `set_precision(…, 1e-10)`
- `smooth_path` constants (`smoothness * 5`, `smoothness * 2`)
- the grating row phase and the stagger phase are measured from the frame origin (FL:40-50, FL:150-153)

So the port converts once at the element boundary: **px = (mm − originMM) × pxPerMM**, and back with
**mm = px / pxPerMM + originMM**.

- Default frame: `originMM = {0, 0}`, `pxPerMM = 96 / 25.4`.
- Corpus frame: `originMM = {-50, -50}` (the loader centres the 100 mm page), `pxPerMM = 3.779528`.
  Ink/Stitch's `get_viewbox_transform` (`lib/svg/units.py:132`) formats the viewBox scale with `"scale(%f, %f)"`, so a
  `width="100mm" viewBox="0 0 100 100"` page maps 1 mm to exactly **3.779528 px**, not 96/25.4. With the wrong factor a row
  that lies on a shape edge appears or vanishes (checked on a 40 × 30 mm rectangle).
- **Params** (row spacing, stitch lengths, pull compensation, inset, expand) convert with `PIXELS_PER_MM = 96 / 25.4`
  exactly (`get_float_param` on `*_mm` names), never with the frame's pxPerMM.

## F§1 Element: shape, params, islands (FS)

**Shape** (FS:924-956):
1. `paths`: each flattened subpath; one with fewer than 3 points becomes the triangle `[p, p+(1,0), p+(0,1)]` (px).
2. `original_shape`: sort subpaths by `Polygon(ring).area` descending (stable); `MultiPolygon([(paths[0], paths[1:])])`:
   the largest ring is the shell, every other ring a hole, whatever their real nesting.
3. `shape`: if valid, `ensure_multi_polygon(set_precision(shape, 1e-10), 3)`; else
   `ensure_multi_polygon(set_precision(make_valid(shape), 1e-11), 3)` (note the different grid). Disjoint islands drawn
   as one path arrive here as "holes outside the shell" and come out of `make_valid` as separate polygons.
4. Clip paths (FS:958) are not ported.

**Params** (FS:150-800). `*_mm` values are converted to px by `get_float_param`; floors apply in px.

| attribute | default | rule |
|---|---|---|
| `fill` | true | false → no groups |
| `fill_method` | `tatami_fill` | only tatami is ported; anything else falls through to tatami (FS:1109 `else`) |
| `angle` | 0 | degrees → radians |
| `row_spacing_mm` | 0.25 | `max(v, 0.1 * PIXELS_PER_MM)` |
| `end_row_spacing_mm` | none | `max(v, 0) if v else None` (0 means none) |
| `max_stitch_length_mm` | 4.0 | `max(v, 0.1 * PIXELS_PER_MM)` |
| `staggers` | 4 | `get_float_param` (a float); 0 is replaced by 1 inside `adjust_stagger` |
| `skip_last` | false | |
| `underpath` | true | |
| `running_stitch_length_mm` | 2.5 | `max(v, 0.01)` (px) |
| `running_stitch_tolerance_mm` | **0.2** (code fallback; the UI says 0.1) | `max(v, 0.01)` (px) |
| `gap_fill_rows` | 0 | int; rounded up to even (TF:128) |
| `pull_compensation_mm` | 0 0 | split param, `np.maximum(…, 0)` |
| `pull_compensation_percent` | 0 0 | split param, `np.maximum(…, 0)`; tatami gets `/100` |
| `expand_mm` | 0 | buffer amount |
| `fill_underlay` | true | |
| `fill_underlay_angle` | `[angle + π/2]` | space-separated degrees, trailing commas stripped; any parse error → the default |
| `fill_underlay_row_spacing_mm` | `row_spacing × 3` | `or`: 0 also means default |
| `fill_underlay_max_stitch_length_mm` | `max_stitch_length` | `or` |
| `fill_underlay_inset_mm` | 0 | |
| `fill_underlay_skip_last` | false | |
| `underlay_underpath` | true | |
| locks, `force_lock_stitches`, `min_jump_stitch_length_mm` | as for strokes and satins (element.py) | |

Not ported (record in AGENTS.md): every `random_*` param and `enable_random_stitch_length`, `stitch_position_method`,
`flip`/`reverse` (legacy fill only), `clip`, `stop_at_ending_point`, gradients, the other fill methods, and the
`starting_point`/`ending_point` commands.

**to_stitch_groups** (FS:1050-1133), tatami path only:
- `start` = last stitch of the previous element's last group, else none. `final_end` = `next_stitch(next_element)`
  (element.py:784): when the next element uses the previous stitch (a fill, or a satin with start-at-nearest) it is
  `nearest_points(next.shape, self.shape)[1]`; otherwise `nearest_points(next.first_stitch, self.shape)[1]` (a stroke's
  first stitch is its first polyline's first point).
- Islands: `list(shape.geoms)`, sorted (stable) by distance to `start` if there is one, else by `bounds[0]` (min x).
- Per island `i`: `start` is recomputed from `previous_stitch_group`, which is reassigned to the last group produced so
  far (so island 2 starts from island 1's last stitch). `end` = `nearest_points(island, islands[i+1])[0]`, or
  `final_end` on the last island.
- Underlay (when `fill_underlay`): for each polygon of `ensure_multi_polygon(island.buffer(-inset))` (an empty result
  keeps the island, FS:996-1006), one tatami group per underlay angle (FS:1159-1189) with `ending_point` none, the
  underlay row spacing, max stitch length, skip-last and `underlay_underpath`, no gap fill, no pull compensation; each
  group's last stitch becomes the next start.
- Top: for each polygon of `ensure_multi_polygon(island.buffer(expand))` (empty → the island), one tatami group with
  `start`, `end`, all top params (FS:1191-1218). `start` is **not** updated between the polygons of one expanded island.
- Groups: underlay groups carry `lock_stitches` only; the top group also carries `force_lock_stitches`.

## F§2 Grating (FL)

`intersect_region_with_grating(shape, angle, row_spacing, end_row_spacing=None, flip=False)` (FL:111-189):
- `direction = Point(-1, 0).rotate(-angle)`, `normal = direction.rotate(-π/2)`; `Point.rotate` is
  `(x cos a − y sin a, y cos a + x sin a)` (GEO:334).
- `half_length` = half the bbox diagonal; `center` = bbox centre.
- `start, end` = miny, maxy of `shapely.affinity.rotate(shape, angle, origin='center', use_radians=True).bounds`, minus
  `center.y`. shapely's rotate zeroes `cos`/`sin` whose magnitude is under `2.5e-16`. Bounds of a rotated polygon are the
  bounds of its rotated vertices.
- `height == 0` → `[]`.
- `start -= (start + normal · center) % row_spacing` with **Python floor-mod** (result has the divisor's sign).
- Loop `while current_row_y < end`: the line `center + normal·y ± direction·half_length`, intersected with the shape.
  MultiLineString/GeometryCollection → its LineString parts; Point/MultiPoint/empty → no runs; LineString → one run.
  Runs sorted by distance of their first coordinate from `(minx, miny)`. Rows with no runs are dropped.
- Step: `row_spacing + (end_row_spacing − row_spacing) × ((y − start) / height)` when `end_row_spacing`, else `row_spacing`.
- A run is a coordinate list; callers use `run[0]` and `run[-1]`.

`stitch_row` (FL:55-108) with `enable_random_stitch_length=False`: append `beg`; if `end == beg` stop there. Else
append `beg` **a second time** (FL:92, upstream quirk: every row starts with a duplicate stitch), then
`first = adjust_stagger(beg)`; if `(first − beg) · dir < 0` add `dir × max_stitch_length`; walk `offset` from
`|first − beg|` while `< segment_length`, appending `beg + offset·dir`. Finally append `end` when
`|end − last| > 0.1 × PIXELS_PER_MM and not skip_last`. (Duplicates are expected; the stitch plan filters them.)
`adjust_stagger` (FL:44-52): `row_num = round((p · north) / row_spacing)` (Python `round`: half to even),
`phase = (row_num / staggers) % 1`, `offset = ((p · east) − phase·max) % max` (floor-mod), return `p − offset·east`.
`east = Point(1, 0).rotate(-angle)`, `north = east.rotate(π/2)`. `Point.length` is `(x² + y²) ** 0.5` (not hypot).

## F§3 Tatami (TF)

Entry `tatami_fill` (TF:74-125): pull compensation reshapes the shape first (when either pair is non-zero), with
`spacing = min(row_spacing, end_row_spacing or row_spacing)`. Then: grating rows → none: `fallback`; segments
→ `build_fill_stitch_graph(shape, segments, start, end)` → empty graph: `fallback`; `graph_make_valid`;
`build_travel_graph` → falsy (no nodes): `fallback`; `find_stitch_path`; `fill_gaps(path, round_to_multiple_of_2(n))`;
`path_to_stitches`.

- **Pull compensation** (TF:136-167): grating rows at `spacing`, each segment's endpoints pushed out with
  `offset_points(start, end, px, percent)` (GEO:225, the satin `offsetPoints` with the 0.0001 px coincidence threshold),
  each line buffered by `spacing/2 + 0.01`, `ensure_polygon(unary_union(...))` (largest part),
  exterior `smooth_path(coords, 0.2)`, interiors `smooth_path(coords)` (smoothness 1) kept only if area > `spacing²`,
  `ensure_polygon(make_valid(Polygon(exterior, interiors)))`.
- **which_outline / project** (TF:170-202): outlines are `ensure_multi_line_string(shape.boundary).geoms` (exterior
  first, then holes); the outline nearest the point (first minimum); `project` is the distance along that outline.
- **build_fill_stitch_graph** (TF:206-263): `MultiGraph`; each segment `add_edge(seg[0], seg[-1], key="segment",
  underpath_edges=[], geometry=LineString(seg))`; tag every node with `outline` and `projection`;
  `add_edges_between_outline_nodes(graph, duplicate_every_other=True)`; `insert_node` for start, then end.
- **insert_node** (TF:266-299): project onto the nearest outline; candidate edges are `key == "outline"` edges on that
  outline (in `graph.edges(keys=True, data=True)` order); pick the first minimum of `LineString(edge).distance(point)`;
  remove it (`key="outline"`) and add `(u, node)` and `(node, v)` with its data. With no candidate on that outline: take the
  nearest `outline` edge of any outline and add two `segment` edges `(edge[0], node)` and `(node, edge[1])` with geometry
  `LineString([edge[0], node])` (segmentized at 10 px when longer than 10) and its reverse. Then tag the node.
- **add_edges_between_outline_nodes** (TF:336-362): nodes sorted (stable) by `(outline, projection)`, grouped by outline;
  for consecutive pairs including last→first: `add_edge(n1, n2, key="outline", outline=k, index=i)` and, when
  `i` is even, `key="extra"` too. **Upstream quirk: `duplicate_every_other` is never read** (TF:355-360), so the
  `extra` edges are added on every call, the travel graph's included. An outline with one node gets a self-loop.
- **graph_make_valid** (TF:365-384): if not `is_eulerian`, `eulerize` (F§4) and, for every edge of the result with an
  integer key, add to the original graph `segment-{k}` / `outline-{k}` / `extra-{k}` / `initial-{k}` copying the data of
  the first of `segment`, `outline`, `extra`, `initial` present between those nodes.
- **fallback** (TF:387-399): `even_running_stitch(outline 0 coords, [running_stitch_length], tolerance)`.
- **build_travel_graph** (TF:403-453): new MultiGraph with all fill-graph nodes and their data. Underpath: try
  `build_travel_edges`; NoGratingsError → no grating. With a grating, tag its endpoints; otherwise
  `add_boundary_travel_nodes`. Then `add_edges_between_outline_nodes(graph)` (which still adds the `extra` edges, see above) over every node that has an
  `outline` tag (all of them here), then `process_travel_edges` when underpathing with a grating.
- **build_travel_edges** (TF:533-592): scale 0.5 if `area < 10000` else 1; gratings at `angle + π/4` and `angle − π/4`
  (spacing `scale × 2 × PIXELS_PER_MM`) and `angle − π/2` (spacing `scale × √2 × PIXELS_PER_MM`), each a MultiLineString
  of grating segments. Endpoints: every coordinate of every line of the three, in order. Either diagonal empty →
  NoGratingsError. Edges: `ensure_multi_line_string(g1.symmetric_difference(g2))` parts, then
  `ensure_multi_line_string(snap(g3.difference(g1), diagonal_edges, 0.005))` parts.
- **process_travel_edges** (TF:473-523): every edge already in the travel graph (the outline edges) gets
  `weight = 3 × length`; segments of the fill graph (`key.startswith('segment')`) go in an STRtree; `outline =
  set_precision(shape.boundary.simplify(0.5 × PIXELS_PER_MM, preserve_topology=False), 1e-6)`. For each travel line:
  `edge = (first, last, 'travel')`; every fill segment that **crosses** the line gets `edge` appended to its
  `underpath_edges` (order is irrelevant: they are only removed later); `weight = |last − first| / (line.distance(outline)
  + 0.1)`; `add_edge(first, last, key='travel', weight=w)` (a repeated pair overwrites the earlier data).
- **find_stitch_path** (TF:603-705): copy the fill graph; `starting_point` defaults to the first node; `starting_node` =
  `nearest_node` (first minimum by distance over nodes in insertion order); `ending_node` likewise or the start. Hierholzer
  with `vertex_stack = [(ending_node, None)]`, `pick_edge` over `graph.edges(v, keys=True)` (first edge whose key is
  exactly `"segment"`, else the first edge). `outline_start/end` read the `outline` key's data of the first neighbour in
  the **travel** graph. Then: if `underpath or outline_start == outline_end`, prepend `PathEdge((start, end), "initial")`
  when they differ; else prepend the `shortest_path(composed, start, end, weight='weight')` edges as `segment-start{i}` /
  `outline-start{i}`. Prepend `PathEdge((nearest_node(travel_graph, starting_point), starting_node), "outline")` and append
  `PathEdge((ending_node, nearest outline node of the travel graph to ending_point), "outline")`.
- **PathEdge** (TF:38-70): `is_outline` = key starts with `outline`, `extra` or `initial`; `is_segment` = starts with
  `segment`; equality ignores node order.
- **fill_gaps / remove_loops / fill_gap** (TF:720-837): literal port. `fill_gap` uses `rotate_left` = `(-y, x)`.
- **collapse_sequential_outline_edges** (TF:840-883): runs of non-segment edges collapse to one edge, `"outline"` when the
  fill graph has any edge between the run's ends, else `"collapsed"`; an open run at the end closes with `"collapsed"`
  unless it ends where it started. `edge` after the loop is the last edge of the path.
- **travel** (TF:886-926): `shortest_path(travel_graph, start, end, weight='weight')` (no path → `[start, end]`).
  `path != (start, end)` compares a list with a tuple, so it is always true: **upstream quirk, smoothing always runs when
  underpathing**: `smooth_path(path, 2)`; else the plain points. Clamp with `clamp_path_to_polygon(path, shape)` when
  `len > 1`; empty → `[]`. `even_running_stitch(path, [running_stitch_length], tolerance)`. Return all stitches when
  `skip_last and not edge.is_outline()`, else drop the first.
- **path_to_stitches** (TF:930-953): collapse; if the first edge is not a segment, emit its first node; segments →
  `stitch_row`, then remove that segment's `underpath_edges` from the travel graph (missing edges are ignored); other
  edges → `travel`.

Smoothing (SM:24-64): `stitch_curve_evenly(points, [smoothness × 5], smoothness × 2)`, then 5 rounds of Chaikin-style
`0.75/0.25` corner cutting exactly as written (keeps the first and last point of each round), then prepend `path[0]` and
append `path[-1]`. Clamp (CP:94-186): literal port, using `difference(polygon.boundary)`, a 1e-9 buffer and prepared
`contains`.

## F§4 networkx semantics to emulate (NX)

- **Graph storage**: nodes and adjacency are insertion-ordered dicts. `MultiGraph._adj[u][v]` is a dict of `key → data`,
  shared by `u→v` and `v→u`. `add_edge(u, v, key=None)` picks `len(keys)` and increments until unused. Re-adding an
  existing `(u, v, key)` updates its data in place.
- `edges(nbunch, keys, data)`: for each node `n` in node order (or nbunch order), for each neighbour in `_adj[n]` order,
  for each key; an undirected edge is reported once, from the first node visited.
- `degree(n)`: sum of key counts over neighbours, a self-loop counting 2.
- `remove_edge(u, v, key)`: delete the key; if that pair has no keys left, delete `_adj[u][v]` and `_adj[v][u]`.
  `remove_edges_from` ignores missing edges.
- `copy()` and `MultiGraph(G)` preserve every order. `compose(G, H)`: nodes of G then new nodes of H (data merged, H
  wins); edges of G then H, keys preserved.
- Node identity: Python tuples of floats compare with `==`, so `(0.0, y)` and `(-0.0, y)` are the same node.
- `is_connected`: one BFS reaches every node (raises on an empty graph).
- `is_eulerian` (undirected): every degree even and connected.
- `eulerize(G)` (`algorithms/euler.py`): empty → error; not connected → error; odd nodes in node order; `G =
  MultiGraph(G)`; for each pair `(m, n)` of `combinations(odd, 2)`, `P = shortest_path(G, m, n)` (unweighted →
  `bidirectional_shortest_path`); `Gp = Graph()`, edges added as **`Gp.add_edge(n, m, weight=len(G)+1-len(P), path=P)`**
  (the second node of the pair first, which sets Gp's node order); `max_weight_matching(Gp)` (maxcardinality False);
  for each matched pair add the path's consecutive edges to G with automatic integer keys. The matching is a set, but
  the edges it adds do not depend on its order.
- `shortest_path(G, s, t, weight='weight')` → `bidirectional_dijkstra`; the multigraph weight of a pair is the **minimum**
  over parallel edges of `data.get('weight', 1)`. Unweighted → `bidirectional_shortest_path` (`_bidirectional_pred_succ`
  expands the smaller fringe, forward on ties).
- `max_weight_matching` (`algorithms/matching.py:321`): Edmonds' blossom algorithm (Van Rantwijk). Port it literally; the
  weights here are integers.

## F§5 Quirks to port literally (`// upstream quirk:`)

1. `travel` always smooths when underpathing (`path != (start, end)` is always true), TF:897.
2. `running_stitch_tolerance` defaults to 0.2 in code though the UI says 0.1, FS:533.
3. Underlay and top fills get different precision grids for invalid shapes (1e-10 valid, 1e-11 after `make_valid`), FS:950-955.
4. The largest ring is the shell and every other ring a hole, regardless of nesting, FS:937-941.
5. Each island restarts from the last group produced, not from the previous island's planned end, FS:1078.
6. `start` is not advanced between the polygons of one expanded island, FS:1093-1111.
7. `process_travel_edges` overwrites a repeated `(u, v, 'travel')` edge, TF:519.
8. A single-node outline gets a self-loop in `add_edges_between_outline_nodes`, TF:354.
9. `add_edges_between_outline_nodes` ignores `duplicate_every_other` and always adds the `extra` edges, so the travel
   graph gets them too (each `extra` edge then weighted `3 × length` like its `outline` twin), TF:355-360.
10. `stitch_row` appends the row's first stitch twice (FL:63 and FL:92).

## F§6 Deviations this port allows

- An underlay pass that produces no stitches is skipped and the start point carried on (upstream would raise on
  `stitches[-1]`, FS:1188).
- A satin followed by a fill passes a single approximate point (`firstStitchApprox`-style) instead of the fill's shape,
  consistent with the Stage 3 nearest-point deviation.
- JS `Math.cos`/`Math.sin` can differ from glibc by an ulp; only exact ties are affected.
