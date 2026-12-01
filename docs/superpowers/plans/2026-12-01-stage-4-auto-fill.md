# Stage 4: Auto-fill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn filled SVG shapes into tatami fill stitch groups that match Ink/Stitch v3.3.0's auto-fill, including its graph-based routing, underpathing, underlay, holes, multiple islands and pull compensation, proven on a fill corpus where a single heart sews with 0 trims.

**Architecture:** A pure-TS port inside `packages/engine`. GEOS (geos-wasm, already a dependency) does the polygon work through an extended `Geom` wrapper. A small networkx emulation in `src/graph/` reproduces networkx 3.6.1's ordering and algorithms exactly, because Ink/Stitch's routing depends on them. The tatami algorithm lives in `src/fill/`, one file per concern, and runs in Ink/Stitch's px frame (F§0); `stitchFill()` in `src/elements/fill.ts` converts at the boundary and returns stitch groups for the existing `assemblePlan`. Two local-only Python tools give step-by-step oracles: one dumps networkx results, one runs Ink/Stitch's own `tatami_fill` from source and dumps its intermediates. Their JSON output is committed, so `npm test` needs no Python.

**Tech Stack:** TypeScript 6, Vitest 5, geos-wasm 3.1.1 (GEOS 3.13). Local only: Ink/Stitch v3.3.0 CLI via `tools/inkstitch/run.sh`, and Python 3 with shapely 2.1.2, networkx 3.6.1 and the packages listed in Task 4.

**Spec:** `docs/superpowers/specs/2026-11-30-embroidery-maker-design.md`, §6.2 item 2 (auto-fill) and §8 (comparison). The roadmap Stage 4 row and notes in `docs/superpowers/plans/2026-11-30-embroidery-maker-rebuild.md`. **The port reference is `docs/superpowers/research/2026-12-01-inkstitch-fill.md`**, cited as **F§n**: upstream line numbers, the px frame, every param default, the networkx semantics and the quirk list. Read `AGENTS.md` first.

## Global Constraints

- GPL-3.0-or-later. Every ported file starts with `// Ported from Ink/Stitch v3.3.0 <exact upstream path> (GPL-3)`; the networkx ports start with `// Ported from networkx 3.6.1 <path> (BSD-3-Clause)` and keep networkx's copyright line.
- Engine `src` stays Node-free and DOM-free. The public API works in float **mm**, y down. Only `assemblePlan` converts to 0.1 mm.
- **Inside `src/fill/` everything is px in the frame of F§0**: `px = (mm − originMM) × pxPerMM`, `mm = px / pxPerMM + originMM`. Upstream px constants are written as upstream writes them (in px), each citing its line. Params convert mm → px with `1 / PX` (`PX = 25.4 / 96`), never with `pxPerMM`.
- Exact upstream arithmetic where it changes output: Python floor-mod (`pyMod`), Python `round` (half to even), `Point.length = (x² + y²) ** 0.5`, shapely's rotate zeroing below 2.5e-16. Put these helpers in `src/fill/pymath.ts` (Task 4).
- Error contract (AGENTS.md):
  - Non-finite input or params throw `InvalidPlanError`. Malformed path data throws `InvalidPathError`.
  - A GEOS failure is a plain `Error("GEOS <op> failed")`.
  - A shape with nothing to stitch returns `{ groups: [], diagnostics: [{ code: 'not-stitchable', … }] }`. It never throws.
  - **No input may hang.** Work budgets throw `InvalidPlanError` (Task 9).
- Every GEOS handle is disposed; tests assert no handle leak through a counting wrapper (Task 1).
- Upstream quirks that change output are ported literally with `// upstream quirk:` (F§5). Allowed deviations are F§6 plus the not-ported list in F§1; record each in the AGENTS.md deviations table.
- Ink/Stitch and Python never run in CI or `npm test`. Their outputs are committed.

## Review Focus

1. **Shape edges or vertices exactly on a grating row.** The intersection is then a Point, a MultiPoint, a GeometryCollection or a zero-length run. Expect those rows handled as F§2 says, no crash, output equal to the trace oracle. Tested in Task 4 (a grid-aligned rectangle) and Task 9 (traces).
2. **Malformed fill paths:** a bow-tie, a "hole" outside its shell, duplicate rings, a subpath under 3 points, zero area. Expect `make_valid` repair and stitches, or `not-stitchable`, never a throw. Tested in Task 10.
3. **Tiny shapes and slivers:** thinner than the row spacing, under 3 px², an underlay inset or negative expand that empties the shape. Expect the fallback outline run, the original shape kept, or `not-stitchable`. Tested in Tasks 9 and 10.
4. **Huge or dense inputs:** a 300 mm square at 0.1 mm spacing, a square with 400 holes. Expect a budget `InvalidPlanError` or completion in seconds, never a hang. Tested in Task 9.
5. **Coordinate identity of graph nodes:** `-0` versus `0`, a start point that projects exactly onto an existing node, two segments sharing an endpoint. Expect one node, consistent degrees, a valid Euler path. Tested in Tasks 2 and 6.

---

## File structure

```
packages/engine/src/
  geometry/geos.ts          + multipolygon/point constructors, boundary, distance, nearestPoints, symDifference,
                              unaryUnion, snap, simplify, setPrecision, densify, crosses, prepared contains,
                              bounds, typed parts                                                   (Task 1)
  geometry/shapes.ts        ensureMultiPolygon, ensurePolygon, ensureMultiLineString (GEO:112-206)  (Task 1)
  graph/multigraph.ts       MultiGraph with networkx ordering, nodeKey                              (Task 2)
  graph/paths.ts            isConnected, bidirectionalShortestPath, bidirectionalDijkstra, shortestPath (Task 2)
  graph/matching.ts         maxWeightMatching                                                       (Task 3)
  graph/euler.ts            isEulerian, eulerize                                                    (Task 3)
  fill/types.ts             FillParams, DEFAULT_FILL, FillFrame, FillDiagnostic, PathEdge           (Task 4)
  fill/pymath.ts            pyMod, pyRound, len, rotate, shapelyRotate                              (Task 4)
  fill/grating.ts           intersectRegionWithGrating                                              (Task 4)
  fill/row.ts               stitchRow, adjustStagger                                                (Task 4)
  fill/smooth.ts            smoothPath                                                              (Task 5)
  fill/clamp.ts             clampPathToPolygon                                                      (Task 5)
  fill/pullComp.ts          adjustShapeForPullCompensation                                          (Task 5)
  fill/stitchGraph.ts       buildFillStitchGraph, insertNode, outline edges, graphMakeValid, fallback (Task 6)
  fill/travelGraph.ts       buildTravelGraph, buildTravelEdges, processTravelEdges                  (Task 7)
  fill/path.ts              findStitchPath, pickEdge, fillGaps, removeLoops, fillGap, collapse…     (Task 8)
  fill/tatami.ts            travel, pathToStitches, tatamiFill, budgets                             (Task 9)
  elements/fill.ts          fillParamsFromAttributes, buildFillShape, stitchFill                    (Task 10)
tools/inkstitch/trace/      requirements.txt, inkstitch_env.py, gen_graph_cases.py, trace_fill.py   (Tasks 2, 4)
packages/engine/test/
  graph/*.test.ts, graph/fixtures/*.json      fill/*.test.ts, fill/fixtures/*.json
  elements/fill.test.ts      corpus/fill-*/{input.svg, inkstitch.json}                             (Task 11)
```

---

### Task 1: GEOS wrapper extension and shape helpers

**Files:** Modify `packages/engine/src/geometry/geos.ts`. Create `src/geometry/shapes.ts`. Test `test/geometry/geos.test.ts` (extend) and `test/geometry/shapes.test.ts`.

**Interfaces:**
- Consumes: the existing `Geom`, `makeGeom(api, errors)`, `loadGeometry()`.
- Produces, added to `Geom` (handles stay opaque; every method that returns a handle allocates one the caller disposes):
  - `multiPolygon(polys: { shell: Pt[]; holes: Pt[][] }[]): GeomHandle`, `multiLineString(lines: Pt[][]): GeomHandle`, `point(p: Pt): GeomHandle`, `emptyCollection(): GeomHandle`
  - `typeOf(h): 'Point'|'LineString'|'LinearRing'|'Polygon'|'MultiPoint'|'MultiLineString'|'MultiPolygon'|'GeometryCollection'`, `isEmpty(h)`, `numParts(h)`, `part(h, i): GeomHandle` (a clone), `coords(h): Pt[]` (Point, LineString or ring)
  - `polygonRings(h): { shell: Pt[]; holes: Pt[][] }[]` for a Polygon or MultiPolygon
  - `boundary(h)`, `bounds(h): [minx, miny, maxx, maxy]`, `distance(a, b)`, `nearestPoints(a, b): [Pt, Pt]`
  - `symDifference(a, b)`, `unaryUnion(h)`, `snap(a, b, tol)`, `simplify(h, tol)` (not topology-preserving), `setPrecision(h, grid)` (GEOS default flags, as shapely), `densify(h, maxSegLen)` (shapely `segmentize`)
  - `crosses(a, b): boolean`, `prepare(h): PreparedHandle`, `preparedContains(p, h): boolean`, `disposePrepared(p)`
  - `buffer(h, d)` keeps quadsegs 16
- `shapes.ts` (GEO:112-206), each returning a new handle: `ensureMultiPolygon(geom, h, minSize = 0)`, `ensurePolygon(geom, h)` (largest polygon, first on ties after a stable sort), `ensureMultiLineString(geom, h, minSize = 0)`.

- [ ] **Step 1: Write failing tests.**
  - Each new method on simple fixtures: a 10 × 10 square with a 2 × 2 hole (`boundary` gives 2 rings, exterior first; `bounds`; `distance` to an outside point; `nearestPoints` square ↔ point returns `[on square, point]`).
  - `symDifference` of two crossing lines splits at the crossing; `snap` moves a point within tolerance onto the target; `simplify(…, 1)` of a 0.1-zigzag line returns its endpoints; `setPrecision(…, 1e-6)` rounds `0.1234567`; `densify` of a 25-long line at 10 gives 4 points.
  - `crosses`: a line through a polygon's segment crosses it; touching at an endpoint does not.
  - `ensureMultiPolygon` of a GeometryCollection keeps only polygons; `minSize` drops a 2-unit-area square at 3; `ensurePolygon` of two squares returns the larger.
  - A counting wrapper around `GeosApi` (`GEOSGeom_destroy` calls vs creations) shows zero net handles after each test body.
- [ ] **Step 2: Run** `npm test -w @em/engine -- geos shapes`. Expected: FAIL.
- [ ] **Step 3: Implement** with the GEOS C API functions already exported by geos-wasm (`GEOSBoundary`, `GEOSDistance`, `GEOSNearestPoints`, `GEOSSymDifference`, `GEOSUnaryUnion`, `GEOSSnap`, `GEOSSimplify`, `GEOSGeom_setPrecision`, `GEOSDensify`, `GEOSCrosses`, `GEOSPrepare`, `GEOSPreparedContains`, `GEOSGeom_createCollection`, `GEOSGeom_clone`, `GEOSisEmpty`). Null results throw `Error("GEOS <op> failed")`.
- [ ] **Step 4: Run.** Expected: PASS. Lint and typecheck.
- [ ] **Step 5: Commit** `feat(engine): extend GEOS wrapper for fill geometry`.

### Task 2: MultiGraph with networkx ordering, and shortest paths

**Files:** Create `src/graph/multigraph.ts`, `src/graph/paths.ts`, `tools/inkstitch/trace/requirements.txt`, `tools/inkstitch/trace/gen_graph_cases.py`, `test/graph/fixtures/paths.json`. Test `test/graph/multigraph.test.ts`, `test/graph/paths.test.ts`.

**Interfaces:**
- Produces (F§4 is the behaviour spec):
  - `type Node = readonly [number, number]` for fill use; the graph is generic over a node type with a key function: `class MultiGraph<N, E extends object>` constructed with `keyOf: (n: N) => string`.
  - `nodeKey([x, y]): string` — `-0` normalised to `0`, numbers in JS shortest round-trip form.
  - Methods: `addNode(n, data?)` (merges data), `hasNode`, `nodeData(n)`, `nodes(): N[]` (insertion order), `addEdge(u, v, key?: string | number, data?): string | number` (auto key = networkx `new_edge_key`), `removeEdge(u, v, key)`, `removeEdgesFrom(triples)` (ignores missing), `hasEdge(u, v, key?)`, `edgeData(u, v, key)`, `keys(u, v): (string|number)[]`, `neighbors(n): N[]`, `edges(nbunch?: N[]): [N, N, string|number, E][]` (networkx order, each undirected edge once), `degree(n)` (self-loop counts 2), `numberOfNodes()`, `numberOfEdges()`, `isEmpty()` (no edges, as `networkx.is_empty`), `copy()`, `static compose(g, h)`.
  - `paths.ts`: `isConnected(g): boolean` (throws on an empty graph, as networkx), `bidirectionalShortestPath(g, s, t): N[]`, `bidirectionalDijkstra(g, s, t, weight = 'weight'): [number, N[]]`, `shortestPath(g, s, t, weight?: string): N[]` dispatching as networkx does. Both throw `NoPathError` (exported) when unreachable. The multigraph weight is the minimum over parallel edges of `data[weight] ?? 1`.
- `gen_graph_cases.py --yes` writes `paths.json`: about 30 seeded random multigraphs (sizes 5-60, parallel edges, self-loops, float-tuple nodes including `-0.0`, some weighted) with, per case, the node list, the edge list in insertion order, `list(G.edges(keys=True))`, `dict(G.degree())`, `is_connected`, and `shortest_path` results for 10 seeded pairs, weighted and unweighted (or `"NoPath"`). It refuses to run without `--yes`.
- `requirements.txt` pins `networkx==3.6.1` and `shapely==2.1.2` (Task 4 adds the rest).

- [ ] **Step 1: Write failing tests.**
  - Edge-order cases written by hand: add `(a,b,'x')`, `(b,c)`, `(a,b)` → `edges()` is `[(a,b,'x'),(a,b,0),(b,c,0)]`; removing the last key of a pair drops the neighbour and re-adding appends it at the end of both adjacency maps.
  - `nodeKey([-0, 1]) === nodeKey([0, 1])`.
  - For every case in `paths.json`: our `edges()`, degrees, `isConnected` and every `shortestPath` result equal networkx's exactly.
- [ ] **Step 2: Run** `npm test -w @em/engine -- graph`. Expected: FAIL.
- [ ] **Step 3: Write the generator, run it, implement.** `bidirectionalDijkstra` uses a binary heap ordered by `(distance, insertion counter)` exactly as networkx's `heapq` entries.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): networkx-ordered multigraph and shortest paths`.

### Task 3: Max-weight matching and eulerize

**Files:** Create `src/graph/matching.ts`, `src/graph/euler.ts`, `test/graph/fixtures/matching.json`, `test/graph/fixtures/eulerize.json`. Modify `tools/inkstitch/trace/gen_graph_cases.py`. Test `test/graph/matching.test.ts`, `test/graph/euler.test.ts`.

**Interfaces:**
- Consumes: `MultiGraph`, `isConnected`, `bidirectionalShortestPath` (Task 2).
- Produces:
  - `maxWeightMatching<N>(g: SimpleWeightedGraph<N>, maxCardinality = false): [N, N][]`, a literal port of `algorithms/matching.py:321` over a minimal insertion-ordered simple graph (`class SimpleWeightedGraph<N>` in the same file: `addEdge(u, v, data)`, nodes and neighbours in insertion order).
  - `isEulerian(g: MultiGraph): boolean`, `eulerize<N, E>(g: MultiGraph<N, E>): MultiGraph<N, E>` (F§4, including `Gp.addEdge(second, first, …)` node order). Throws `Error` for an empty or disconnected graph, as networkx.
- The generator gains `--matching` cases (about 40 seeded graphs, integer weights 1-20, ties included; output the matching as a sorted list of sorted pairs) and `--eulerize` cases (about 20 seeded connected multigraphs with odd nodes, plus 3 graphs built like a fill graph; output `list(eulerize(G).edges(keys=True))`).

- [ ] **Step 1: Write failing tests.**
  - Small hand cases: a path of 4 nodes with weights 1, 3, 1 matches the middle edge only; a triangle plus pendant picks the heavier legal pair.
  - Every `matching.json` case equals networkx's matching as a set of unordered pairs.
  - Every `eulerize.json` case: our `eulerize(g).edges()` equals networkx's list exactly (order and keys), and the result is Eulerian.
  - `eulerize` of a disconnected graph throws.
- [ ] **Step 2: Run** `npm test -w @em/engine -- matching euler`. Expected: FAIL.
- [ ] **Step 3: Generate the fixtures and implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): max-weight matching and eulerize`.

### Task 4: Fill types, Python math, grating and rows; the tatami trace oracle

**Files:** Create `src/fill/types.ts`, `src/fill/pymath.ts`, `src/fill/grating.ts`, `src/fill/row.ts`, `tools/inkstitch/trace/inkstitch_env.py`, `tools/inkstitch/trace/trace_fill.py`, `test/fill/fixtures/<case>.json`, `test/fill/traceFixtures.ts`. Modify `tools/inkstitch/trace/requirements.txt` and AGENTS.md (a "Fill trace oracle" section). Test `test/fill/pymath.test.ts`, `test/fill/grating.test.ts`, `test/fill/row.test.ts`.

**Interfaces:**
- Produces:
  - `types.ts`: `interface FillFrame { originMM: Pt; pxPerMM: number }`, `DEFAULT_FRAME = { originMM: {x:0,y:0}, pxPerMM: 96/25.4 }`, `CORPUS_FRAME = { originMM: {x:-50,y:-50}, pxPerMM: 3.779528 }` (F§0).
  - `interface FillParams` (mm and degrees; one field per F§1 table row): `fill`, `fillMethod: string`, `angleDeg`, `rowSpacingMM`, `endRowSpacingMM: number | null`, `maxStitchLengthMM`, `staggers`, `skipLast`, `underpath`, `runningStitchLengthMM`, `runningStitchToleranceMM`, `gapFillRows`, `pullCompMM: [number, number]`, `pullCompPercent: [number, number]`, `expandMM`, `fillUnderlay`, `underlayAnglesDeg: number[] | null` (null = angle + 90), `underlayRowSpacingMM: number | null`, `underlayMaxStitchLengthMM: number | null`, `underlayInsetMM`, `underlaySkipLast`, `underlayUnderpath`, `lockStart`, `lockEnd`, `forceLock`, `minJumpLengthMM?`. `DEFAULT_FILL` holds F§1's defaults (`runningStitchToleranceMM: 0.2`).
  - `type FillDiagnostic = { code: 'not-stitchable' | 'unsupported-fill-method' | 'repaired-shape'; point?: Pt }`.
  - `class PathEdge { nodes: [Node, Node]; key: string; isOutline(); isSegment(); isOriginalSegment(); equals(o) }` (TF:38-70).
  - `pymath.ts`: `pyMod(a, b)`, `pyRound(x)` (half to even), `vlen(p)` (`(x² + y²) ** 0.5`), `rotate(p, a)` (GEO:334), `rotateLeft(p)`, `unit(p)` (zero vector stays zero), `dot(a, b)`, `shapelyRotateBounds(rings: Pt[][], angle): [minx, miny, maxx, maxy]` (rotation about the bbox centre with the 2.5e-16 zeroing).
  - `grating.ts`: `intersectRegionWithGrating(geom, shape: GeomHandle, angle, rowSpacing, endRowSpacing?: number | null, flip = false): Pt[][][]` (rows of runs of coordinates, px, F§2).
  - `row.ts`: `stitchRow(out: Pt[], beg: Pt, end: Pt, angle, rowSpacing, maxStitchLength, staggers, skipLast): void` and `adjustStagger(p, angle, rowSpacing, maxStitchLength, staggers): Pt` (F§2, random length not ported).
- `inkstitch_env.py`: puts `.reference/inkstitch` on `sys.path`, stubs `wx` with a dummy module, exposes `PX`. `trace_fill.py --yes <case.json…>` reads an input `{ polygons: [[shell, ...holes]], params (px, upstream argument names), start?, end? }` from `tools/inkstitch/trace/cases/`, calls Ink/Stitch's own functions on the shapely polygon and writes `test/fill/fixtures/<case>.json` with: `rows` (from `intersect_region_with_grating`), `fillGraph` (nodes with data, then `edges(keys=True)`, after build and after `graph_make_valid`), `travelGraph` (nodes, then edges with weights), `path` (key and nodes per PathEdge, before and after `fill_gaps`), and `stitches` (from `tatami_fill`). Each stage is optional in the input so cases stay small. `requirements.txt` gains `inkex==1.4.1` (installed with `--no-deps`), `lxml`, `tinycss2`, `cssselect`, `diskcache`, `platformdirs`, `colormath2`, `pystitch`, `trimesh`, with the install line in a comment.
- Trace cases to write now (px, CORPUS_FRAME scale): `rect-grid` (the 40 × 30 mm rectangle at doc mm 30-70 × 35-65, whose top edge sits on a row line), `heart` (a 60 mm heart polygon), `concave` (a U shape, angle 30°), `holes` (a square with a round and a square hole), `sliver` (0.15 mm × 20 mm), `tiny` (1 mm triangle), `pullcomp` (the heart with 0.3 mm and 10 %), `gaps` (U shape with `gap_fill_rows = 2`), `no-underpath` (holes with `underpath = False`, start and end on different outlines), `end-row` (square with `end_row_spacing`). Generate every stage for all of them now; later tasks consume them.
- `test/fill/traceFixtures.ts`: `loadTrace(name)` returning typed data and `polygonFromTrace(geom, trace): GeomHandle`.

- [ ] **Step 1: Write failing tests.**
  - `pyMod(-1, 0.25) === 0.24` (approximately), `pyRound(2.5) === 2`, `pyRound(3.5) === 4`, `vlen` equals `Math.sqrt(x*x + y*y)` bit for bit.
  - `intersectRegionWithGrating` equals each trace's `rows` (same row count, run count and coordinates within 1e-9 px); `rect-grid` keeps its first row off the edge exactly as the trace does.
  - A shape of zero height returns `[]`. A run that is a single Point is dropped.
  - `stitchRow` reproduces the stitches of the first 20 rows of the `heart` trace path when fed the trace's segment endpoints (rows are `path` edges with key `segment`); `beg == end` appends one stitch; `skipLast` omits the end; `staggers = 0` behaves as 1.
- [ ] **Step 2: Run** `npm test -w @em/engine -- fill/`. Expected: FAIL.
- [ ] **Step 3: Write the Python tools, generate every trace, implement.** Record the generation command and package list in AGENTS.md.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): fill params, grating and stitch rows; Ink/Stitch fill trace oracle`.

### Task 5: Smoothing, clamping and pull compensation

**Files:** Create `src/fill/smooth.ts`, `src/fill/clamp.ts`, `src/fill/pullComp.ts`. Modify `src/satin/offset.ts`. Test `test/fill/smooth.test.ts`, `test/fill/clamp.test.ts`, `test/fill/pullComp.test.ts`, `test/satin/offset.test.ts`.

**Interfaces:**
- Consumes: `stitchCurveEvenly` (`src/stitches/runningStitch.ts`), `offsetPoints`, Task 1 and Task 4 helpers.
- Produces:
  - `offsetPoints(p1, p2, off, prop, coincidentBelow = 0.0001 * PX)`: the new optional last parameter is the coincidence threshold in the caller's units; fill passes `0.0001` (px). Satin callers are unchanged.
  - `smoothPath(path: Pt[], smoothness = 1, iterations = 5): Pt[]` (SM:24-64).
  - `clampPathToPolygon(geom, path: Pt[], polygon: GeomHandle, maxStitchLength = 0, checkDistance = true): Pt[]` (CP:11-186, literal, including `fix_starting_point`, `adjust_line_end`, `find_border`, `clamp_fully_external_path`).
  - `adjustShapeForPullCompensation(geom, shape, angle, rowSpacing, pullPx: [number, number], pullPercent: [number, number]): GeomHandle` (TF:136-167).
- Extend `trace_fill.py` with a `helpers` stage: for listed inputs it records `smooth_path` outputs (smoothness 0.2, 1, 2), `clamp_path_to_polygon` outputs for 6 paths against the `holes` polygon (inside, crossing a hole, fully outside, starting on the border), and `adjust_shape_for_pull_compensation` rings for `pullcomp`. Regenerate `heart`, `holes` and `pullcomp`.

- [ ] **Step 1: Write failing tests.**
  - `smoothPath` with smoothness 0 returns the input points; otherwise it equals the trace within 1e-9 and keeps the original first and last points.
  - `clampPathToPolygon` equals each traced case within 1e-9; a path entirely inside comes back unchanged.
  - `adjustShapeForPullCompensation` rings equal the trace within 1e-7; zero rows (a shape between rows) returns the input shape.
  - `offsetPoints` with `coincidentBelow = 0.0001` treats points 0.00005 apart as coincident; existing satin offset tests still pass.
- [ ] **Step 2: Run** `npm test -w @em/engine -- smooth clamp pullComp offset`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): fill smoothing, path clamping and pull compensation shape`.

### Task 6: Fill stitch graph

**Files:** Create `src/fill/stitchGraph.ts`. Test `test/fill/stitchGraph.test.ts`.

**Interfaces:**
- Consumes: `MultiGraph`, `nodeKey`, `eulerize`, `isEulerian`, `ensureMultiLineString`, `evenRunningStitch`, Task 4 types.
- Produces (F§3):
  - `type FillNodeData = { outline: number; projection: number }`, `type FillEdgeData = { outline?: number; index?: number; underpathEdges?: [Node, Node, 'travel'][]; geometry?: Pt[] }`, `type FillGraph = MultiGraph<Node, FillEdgeData>`.
  - `class ShapeOutlines` caching the boundary lines of a shape (`lines: Pt[][]`, `handles`, `dispose()`), with `whichOutline(p): number` and `project(p, outline): number`.
  - `buildFillStitchGraph(geom, outlines: ShapeOutlines, segments: Pt[][], start?: Pt, end?: Pt): FillGraph`
  - `insertNode(geom, graph, outlines, p: Pt): Node`, `tagNodesWithOutlineAndProjection(graph, outlines, nodes)`, `addEdgesBetweenOutlineNodes(graph, duplicateEveryOther = false)`
  - `graphMakeValid(graph): void`, `fallback(geom, outlines, runningStitchLength, tolerance): Pt[]`

- [ ] **Step 1: Write failing tests.**
  - For each trace: the graph after `buildFillStitchGraph` has the trace's node list (order and data within 1e-9) and edge list (order, keys); after `graphMakeValid`, likewise, and it is Eulerian.
  - `insertNode` with a point that projects exactly onto an existing node adds no new node and keeps every degree even.
  - An outline with exactly one node gets a self-loop with keys `outline` and `extra`.
  - `insertNode` on an outline with no segment endpoints (a hole between rows) adds the two `segment` edges of TF:291-297.
  - `fallback` on the `tiny` trace equals its stitches.
- [ ] **Step 2: Run** `npm test -w @em/engine -- stitchGraph`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): tatami fill stitch graph`.

### Task 7: Travel graph

**Files:** Create `src/fill/travelGraph.ts`. Test `test/fill/travelGraph.test.ts`.

**Interfaces:**
- Consumes: Tasks 1, 4 and 6.
- Produces:
  - `type TravelGraph = MultiGraph<Node, { outline?: number; index?: number; weight?: number }>`
  - `buildTravelGraph(geom, graph: FillGraph, shape: GeomHandle, outlines: ShapeOutlines, angle: number, underpath: boolean): TravelGraph`
  - `buildTravelEdges(geom, shape, fillAngle): { endpoints: Pt[]; edges: Pt[][] }`, throwing the exported `NoGratingsError`
  - `processTravelEdges(geom, travel, graph, shape, edges, boundaryWeight = 3): void`, which also fills each segment's `underpathEdges` (crossing test against the segment geometries, any order)

- [ ] **Step 1: Write failing tests.**
  - For each trace with underpath: node list, edge list and weights equal the trace (weights within 1e-9 relative).
  - `no-underpath`: boundary travel nodes every whole px; outline edges carry no weight.
  - A shape whose diagonal gratings are empty falls back to boundary nodes.
  - For the `holes` trace, each segment's `underpathEdges` holds the same set of travel edges as upstream (compare as sets; add them to the trace's `fillGraph` dump).
- [ ] **Step 2: Run** `npm test -w @em/engine -- travelGraph`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use bounding-box prefiltering before `crosses`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): tatami travel graph`.

### Task 8: Stitch path

**Files:** Create `src/fill/path.ts`. Test `test/fill/path.test.ts`.

**Interfaces:**
- Consumes: Tasks 2, 4, 6 and 7.
- Produces:
  - `findStitchPath(graph: FillGraph, travel: TravelGraph, start?: Pt, end?: Pt, underpath = true): PathEdge[]`
  - `pickEdge(edges): [Node, Node, string | number]`, `fillGaps(path, numRows): PathEdge[]`, `removeLoops(path)`, `fillGap(path, numRows)`, `collapseSequentialOutlineEdges(path, graph): PathEdge[]`, `roundToMultipleOf2(n)`

- [ ] **Step 1: Write failing tests.**
  - For each trace: `findStitchPath` equals the trace path (keys and nodes in order); after `fillGaps` it equals the post-gap path (`gaps` trace).
  - `no-underpath` with start and end on different outlines produces the `segment-start{i}` / `outline-start{i}` prefix.
  - `collapseSequentialOutlineEdges` on a hand-built path: two outline edges between segments collapse to one `outline` edge when the fill graph links the ends, else `collapsed`.
  - `removeLoops` drops a travel loop that returns to a seen node.
- [ ] **Step 2: Run** `npm test -w @em/engine -- fill/path`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): tatami stitch path with gap filling`.

### Task 9: Travel, stitches and the tatami entry point

**Files:** Create `src/fill/tatami.ts`. Test `test/fill/tatami.test.ts`.

**Interfaces:**
- Consumes: everything in `src/fill/` and `src/graph/`, `evenRunningStitch`.
- Produces:
  - `travel(geom, shape, travel, edge: PathEdge, runningStitchLength, tolerance, skipLast, underpath, clamp = true): Pt[]`
  - `pathToStitches(geom, shape, path, travel, graph, angle, rowSpacing, maxStitchLength, runningStitchLength, tolerance, staggers, skipLast, underpath): Pt[]`
  - `interface TatamiArgs { angle; rowSpacing; endRowSpacing: number | null; maxStitchLength; runningStitchLength; runningStitchTolerance; staggers; skipLast; start?: Pt; end?: Pt; underpath; gapFillRows; pullCompPx: [number, number]; pullCompPercent: [number, number] }` (px and radians)
  - `tatamiFill(geom, shape: GeomHandle, args: TatamiArgs): Pt[]` (TF:74-125; the caller keeps ownership of `shape`)
  - Budgets, both throwing `InvalidPlanError('fill too large: …')`: before the grating, `area / (min(rowSpacing, endRowSpacing ?? rowSpacing) × maxStitchLength) + rows × 2 > FILL_STITCH_BUDGET = 2_000_000`, with `rows = rotated height / min spacing`; before `eulerize`, `odd × (odd − 1) / 2 × (nodes + edges) > EULERIZE_WORK_BUDGET = 2e9`.

- [ ] **Step 1: Write failing tests.**
  - For every trace: `tatamiFill` equals the trace's `stitches` (same count, every point within 1e-6 px). `sliver` and `tiny` take the fallback.
  - `travel` with `skipLast` keeps its first stitch only for non-outline edges.
  - Budgets: a 300 mm square at 0.1 mm spacing and 0.1 mm max stitch throws `InvalidPlanError` within 1 s; a 100 × 100 mm square with 400 small holes either completes or throws within 30 s (assert it settles; record which in the report).
  - A 100 mm square with defaults finishes in under 10 s in Node (a hang guard, not a benchmark).
- [ ] **Step 2: Run** `npm test -w @em/engine -- tatami`. Expected: FAIL.
- [ ] **Step 3: Implement.** Dispose every handle in `finally` blocks.
- [ ] **Step 4: Run.** Expected: PASS. Then the whole engine suite.
- [ ] **Step 5: Commit** `feat(engine): tatami fill with underpathing travel`.

### Task 10: Fill element API

**Files:** Create `src/elements/fill.ts`. Modify `src/index.ts`, `src/elements/satin.ts` only to share the lock and min-jump attribute reading. Test `test/elements/fill.test.ts`.

**Interfaces:**
- Consumes: `tatamiFill`, `AttributeReader`, `Geom`, Task 1 shape helpers, Task 4 types.
- Produces:
  - `fillParamsFromAttributes(attrs: Record<string, string>): FillParams` (F§1 table; floors in px converted back to mm; `fill_underlay_angle` parsing with trailing commas and the parse-error default).
  - `interface FillContext { previousStitch?: Pt; next?: { kind: 'point'; point: Pt } | { kind: 'fill'; rings: Pt[][] }; frame?: FillFrame }`
  - `interface FillResult { groups: StitchGroup[]; diagnostics: FillDiagnostic[] }`
  - `buildFillShape(geom, rings: Pt[][] /* px */): { shape: GeomHandle; repaired: boolean }` (F§1 steps 1-3)
  - `stitchFill(rings: Pt[][] /* mm, flattened */, params: FillParams, color: Thread, geom: Geom, ctx?: FillContext): FillResult`, following F§1 to_stitch_groups: islands, underlay per angle, expand, chaining, `end` per island; groups in mm via the frame.
  - Validation: non-finite rings or params throw `InvalidPlanError`. `fill: false` → no groups, no diagnostics. A non-tatami `fillMethod` adds `unsupported-fill-method` and stitches as tatami. An empty shape returns `not-stitchable`. An invalid input shape adds `repaired-shape`.

- [ ] **Step 1: Write failing tests.**
  - `fillParamsFromAttributes({})` equals `DEFAULT_FILL`; `row_spacing_mm="0.01"` floors to 0.1 mm; `fill_underlay_angle="45, -45"` gives `[45, -45]`; `"abc"` gives null-equivalent default; `fill_underlay_row_spacing_mm="0"` means 3 × row spacing.
  - A square: groups are `[underlay, top]`, underlay rows run at angle + 90°, both use the colour, only the top has `forceLock` when set.
  - Two islands in one path come out island by island; the second island's first stitch is near the first island's last group end.
  - Review Focus 2: a bow-tie, a hole outside its shell, duplicate rings, a 2-point subpath and a zero-area ring each return groups or `not-stitchable` and never throw.
  - Review Focus 3: an underlay inset larger than the shape keeps the original shape for underlay; a negative expand that empties the shape keeps the original.
  - `ctx.next` of kind `fill` ends the last island at `nearest_points(next, self)[1]`; of kind `point` at the nearest point to it.
  - With `DEFAULT_FRAME`, translating the rings by (+10 mm, 0) and the frame origin by the same amount gives identical stitches shifted by 10 mm.
- [ ] **Step 2: Run** `npm test -w @em/engine -- elements/fill`. Expected: FAIL.
- [ ] **Step 3: Implement.** Export `stitchFill`, `fillParamsFromAttributes`, `DEFAULT_FILL`, `DEFAULT_FRAME`, `CORPUS_FRAME` and the types from `src/index.ts`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): fill element with underlay, islands and chaining`.

### Task 11: Fill reference corpus

**Files:** Create `packages/engine/test/corpus/fill-<case>/input.svg` and `inkstitch.json` for each case below. Modify `test/corpus/loadFixture.ts` and its loader tests in `test/corpus/corpus.test.ts`.

**Interfaces:**
- Consumes: `fillParamsFromAttributes`, `flattenSubpaths`.
- Produces:
  - Loader routing as `node_to_elements` (F§1, `lib/elements/utils/nodes.py`): a path whose computed fill is not `none` and whose `fill-opacity` is not `0` yields a `FixtureFill { kind: 'fill'; rings: Pt[][]; attrs; params: FillParams; color: Thread }` first, then its stroke or satin element if the stroke is set; `inkstitch:stroke_first` truthy reverses the pair. A path without any fill style is a **black** fill (SVG default). Rings are flattened at `0.1 * PX` mm, as satins.
  - Fixtures, each 100 × 100 mm with `viewBox 0 0 100 100`, from `tools/inkstitch/template.svg`, each with a one-line comment, `stroke:none` unless stated:
    1. `fill-heart`: a 60 mm heart of cubic Béziers, defaults (underlay on).
    2. `fill-concave`: a C shape, `angle=30`.
    3. `fill-holes`: a rounded rectangle with a circular and a square hole (one path, three subpaths).
    4. `fill-multi-island`: one path with three disjoint blobs of different sizes.
    5. `fill-underlay`: a square, `fill_underlay_angle="45 -45"`, `fill_underlay_inset_mm=0.5`, `row_spacing_mm=0.3`.
    6. `fill-pullcomp`: the heart with `pull_compensation_mm=0.3` and `pull_compensation_percent=10`.
    7. `fill-chain`: a fill, a second fill, then a running-stitch stroke, in that document order.
    8. `fill-tiny`: a 1.5 mm blob and a 0.15 × 20 mm sliver as separate paths.
    9. `fill-options`: three squares with `skip_last=true`; `underpath=false`; `gap_fill_rows=2`, `staggers=3`, `max_stitch_length_mm=2.5`, `end_row_spacing_mm=0.5`.
  - References: `npm run inkstitch-refs -w @em/engine -- --yes fill-…`.

- [ ] **Step 1: Write failing loader tests.** Each fill case loads with the expected element kinds and order; every Stage 2 and Stage 3 case still loads with no fill element; a path with no style yields a black fill.
- [ ] **Step 2: Run** `npm test -w @em/engine -- corpus`. Expected: FAIL.
- [ ] **Step 3: Write the fixtures, extend the loader and generate references.** Report the per-case stitch and trim counts from Ink/Stitch.
- [ ] **Step 4: Run.** Expected: PASS (the comparison is Task 12).
- [ ] **Step 5: Commit** `test(engine): Ink/Stitch fill reference corpus`.

### Task 12: Fill comparison, the Stage 4 exit gate

**Files:** Modify `test/corpus/compare.ts`, `test/corpus/corpus.test.ts`, AGENTS.md (tolerance table, fill section, deviations rows from F§1 and F§6).

**Interfaces:**
- Consumes: `loadFixture`, `stitchFill`, `stitchSatin`, `stitchStroke`, `assemblePlan`, `loadGeometry`, `CORPUS_FRAME`.
- Produces:
  - `elementGroups(elements, geom)` handles fills with a `FillContext`: `previousStitch` as for satins; `next` is `{ kind: 'fill', rings }` for a following fill and `{ kind: 'point', point }` with the stroke's first stitch or the satin's `firstStitchApprox` otherwise; `frame: CORPUS_FRAME`. A satin followed by a fill gets the fill's first ring's first point as `nextStitchApprox` (F§6). `ourPlan` and `compareToInkstitch` become async and load GEOS once.
  - `maxStitchParamMM` includes each fill's `maxStitchLengthMM`, resolved underlay max and `runningStitchLengthMM`.
  - A coverage metric: `coverage(plan, cellMM = 1): Set<string>` of grid cells crossed by stitch segments (not jumps); for fill cases the gate adds **coverage IoU(ours, Ink/Stitch) ≥ 0.95**.
  - Gates for every fill case: the existing tolerances (stitches ±10%, breaks ≤ Ink/Stitch, colours equal, max stitch, bounds 0.5 mm, Hausdorff 0.4 mm) plus coverage. Explicit asserts: `fill-heart` and `fill-pullcomp` have 0 breaks; breaks ≤ Ink/Stitch + 1 per fill object on every fill case (implied by breaks ≤ Ink/Stitch, asserted separately so a future loosening keeps the roadmap bound).

- [ ] **Step 1: Write failing tests.** `it.each` over the fill cases; the heart and pull-comp 0-break asserts; a coverage unit test (a plan against itself gives IoU 1; a plan against an empty plan gives 0).
- [ ] **Step 2: Run** `npm test -w @em/engine -- corpus`. Fix real porting bugs in the owning `src` file, each with a focused regression test there (add a trace case when the bug is in the tatami pipeline). Never loosen a tolerance without a recorded reason in AGENTS.md. A mismatch caused by a documented deviation gets a commented per-case expectation.
- [ ] **Step 3: Run** the full engine suite, lint, typecheck and build. Open the heart, holes and multi-island artifacts and describe them.
- [ ] **Step 4: Commit** `test(engine): fill comparison and coverage; fill corpus passes`. Push and confirm CI is green (check, oracle, e2e).

**Stage 4 exit:** every fill case and every Stage 2 and 3 case passes in CI; the heart sews with 0 trims and pull compensation adds none. Before Stage 5, fix issue #19 (quadratic rail classification), then write the Stage 5 plan (fonts).
