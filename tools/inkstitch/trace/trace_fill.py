#!/usr/bin/env python3
"""The tatami trace oracle: run Ink/Stitch v3.3.0's own fill functions on a case and dump their
intermediate results to packages/engine/test/fill/fixtures/<case>.json.

Input (tools/inkstitch/trace/cases/<case>.json, written by make_fill_cases.py):
  polygons  [[shell, hole, ...], ...] in px (a ring is a list of [x, y])
  params    tatami_fill's own arguments (px, radians, upstream names): angle, row_spacing,
            end_row_spacing, max_stitch_length, running_stitch_length, running_stitch_tolerance,
            staggers, skip_last, underpath, gap_fill_rows, pull_compensation_px,
            pull_compensation_percent (already / 100)
  start?, end?   [x, y] px, tatami_fill's starting_point / ending_point
  stages?   the stages to write (default DEFAULT_STAGES); rowStitches is opt-in
  helperPaths?   inputs of the opt-in `helpers` stage: smooth ([path, smoothness, iterations] each), clamp ([path, max_stitch_length,
            check_distance] each), adjust (a polygon and pull compensation)
  rowStitches?   how many segment edges the rowStitches stage covers (default 20)

The shape goes through FillStitch.shape's preparation (fill_stitch.py:946-956: set_precision, then
ensure_multi_polygon(..., 3)) and must leave exactly one polygon. The stages then replay
tatami_fill (tatami_fill.py:74-125) step by step with upstream's own functions, and the replayed
stitches are checked against a direct tatami_fill call. Output (compact JSON):
  shape        the prepared polygon's rings (exterior then interiors, as shapely holds them)
  rows         intersect_region_with_grating(shape, ...) on the prepared shape
  adjustedShape  the pull-compensated shape, when pull compensation applies (later stages use it)
  fallback     why tatami_fill fell back to the outline running stitch ("no-rows",
               "empty-graph", "no-travel-graph"); the stages after that point are absent
  fillGraph    {built, valid?, underpathEdges?}: nodes [x, y, outline, projection] then edges(keys=True, data=True)
               as [u, v, key, data] (json_edge_data), after build_fill_stitch_graph and, only when
               graph_make_valid changed the graph, after it; underpathEdges (only when some segment has
               any) holds [u, v, key, [[p1, p2, "travel"], ...]] per segment edge after build_travel_graph
  travelGraph  build_travel_graph's nodes [x, y, outline, projection] (or [x, y]), then edges
               [u, v, key, weight | null]
  path         {found, filled}: [key, u, v] per PathEdge, from find_stitch_path and after fill_gaps
  rowStitches  [{edge, stitches}]: stitch_row called directly on the endpoints of the first N
               segment edges of path.filled (edge = index into path.filled), case params
  helpers      smooth: [{path, smoothness, iterations, out}]; clamp:
               [{path, maxStitchLength, checkDistance, out, outFloating?}] against the prepared shape
               (a fully external path comes back as its LineString's coordinates); outFloating, only
               where it differs from out by more than 1e-9 px, is the same call on the shape rebuilt from its coordinates
               without set_precision's fixed precision model, as the engine's fill islands are; adjust: {polygon, angle,
               px, percent, rings} from adjust_shape_for_pull_compensation at the case's row spacing
  stitches     tatami_fill's stitches [x, y]

Local use only; never run in CI or `npm test`. Refuses to run without --yes.
Usage: python3 -I trace_fill.py --yes [cases/<case>.json ...]   (default: every case)
"""
import glob
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # -I leaves the script's directory off
import inkstitch_env  # noqa: E402,F401  (sys.path and the wx stub)

import networkx  # noqa: E402
import shapely  # noqa: E402
from shapely import make_valid, set_precision  # noqa: E402
from shapely.geometry import LineString, MultiPolygon, Polygon  # noqa: E402

import lib.stitches.tatami_fill  # noqa: E402
from lib.stitches.fill import intersect_region_with_grating, stitch_row  # noqa: E402
from lib.utils.geometry import ensure_multi_polygon  # noqa: E402
from lib.utils.clamp_path import clamp_path_to_polygon  # noqa: E402
from lib.utils.geometry import Point as InkstitchPoint  # noqa: E402
from lib.utils.list import is_all_zeroes  # noqa: E402
from lib.utils.smoothing import smooth_path  # noqa: E402

# the module itself: lib.stitches re-exports a function of the same name over it
TF = sys.modules["lib.stitches.tatami_fill"]

HERE = os.path.dirname(os.path.abspath(__file__))
CASES = os.path.join(HERE, "cases")
FIXTURES = os.path.join(inkstitch_env.REPO, "packages", "engine", "test", "fill", "fixtures")
DEFAULT_STAGES = ["rows", "fillGraph", "travelGraph", "path", "stitches"]
ALL_STAGES = DEFAULT_STAGES + ["rowStitches", "helpers"]


def pt(p):
    return [float(p[0]), float(p[1])]


def rings(polygon):
    return [[pt(c) for c in polygon.exterior.coords]] + [[pt(c) for c in r.coords] for r in polygon.interiors]


def prepare_shape(polygons):
    """FillStitch.shape (fill_stitch.py:946-956) for an unclipped path; one polygon must remain."""
    shape = MultiPolygon([(p[0], p[1:]) for p in polygons])
    if shape.is_valid:
        shape = ensure_multi_polygon(set_precision(shape, 0.0000000001), 3)
    else:
        shape = ensure_multi_polygon(set_precision(make_valid(shape), 0.00000000001), 3)
    if len(shape.geoms) != 1:
        raise SystemExit(f"the prepared shape has {len(shape.geoms)} polygons; a trace case needs one")
    return shape.geoms[0]


def json_rows(rows):
    return [[[pt(c) for c in run] for run in row] for row in rows]


def json_edge_data(u, v, data):
    """[outline, index] for outline/extra edges; for segment edges null when the geometry is just
    [u, v] (every grating segment), else the geometry's coordinates. underpath_edges is left out."""
    if "outline" in data:
        assert set(data) == {"outline", "index"}, data
        return [data["outline"], data["index"]]
    assert set(data) == {"geometry", "underpath_edges"}, data
    coords = [pt(c) for c in data["geometry"].coords]
    return None if coords == [pt(u), pt(v)] else coords


def json_graph_nodes(graph):
    """[x, y, outline, projection] per node; [x, y] for a node with no data (an interior travel
    node, added by process_travel_edges)."""
    out = []
    for n, d in graph.nodes(data=True):
        if not d:
            out.append(pt(n))
            continue
        assert set(d) == {"outline", "projection"}, d
        out.append(pt(n) + [d["outline"], d["projection"]])
    return out


def json_fill_graph(graph):
    return {
        "nodes": json_graph_nodes(graph),
        "edges": [[pt(u), pt(v), k, json_edge_data(u, v, d)] for u, v, k, d in graph.edges(keys=True, data=True)],
    }


def json_underpath_edges(graph):
    """Every segment edge's underpath_edges after process_travel_edges, as [u, v, key, [[p1, p2, "travel"], ...]];
    only the edges whose list is not empty."""
    out = []
    for u, v, k, d in graph.edges(keys=True, data=True):
        if k.startswith("segment") and d["underpath_edges"]:
            out.append([pt(u), pt(v), k, [[pt(a), pt(b), key] for a, b, key in d["underpath_edges"]]])
    return out


def json_travel_graph(graph):
    return {
        "nodes": json_graph_nodes(graph),
        "edges": [[pt(u), pt(v), k, d.get("weight")] for u, v, k, d in graph.edges(keys=True, data=True)],
    }


def json_path(path):
    return [[e.key, pt(e.nodes[0]), pt(e.nodes[1])] for e in path]


def json_stitches(stitches):
    return [[float(s.x), float(s.y)] for s in stitches]


def trace(case):
    stages = case.get("stages", DEFAULT_STAGES)
    unknown = set(stages) - set(ALL_STAGES)
    if unknown:
        raise SystemExit(f"unknown stages {sorted(unknown)}")
    p = case["params"]
    start = tuple(case["start"]) if case.get("start") else None
    end = tuple(case["end"]) if case.get("end") else None
    shape = prepare_shape(case["polygons"])
    angle, row_spacing, end_row_spacing = p["angle"], p["row_spacing"], p["end_row_spacing"]
    pc_px, pc_percent = tuple(p["pull_compensation_px"]), tuple(p["pull_compensation_percent"])
    args = (shape, angle, row_spacing, end_row_spacing, p["max_stitch_length"], p["running_stitch_length"],
            p["running_stitch_tolerance"], p["staggers"], p["skip_last"], start, end, p["underpath"],
            p["gap_fill_rows"], False, 0.0, "", pc_px, pc_percent)

    out = {"inkstitch": "v3.3.0", "shapely": shapely.__version__, "networkx": networkx.__version__,
           "input": {"params": p, "start": case.get("start"), "end": case.get("end")}, "shape": rings(shape)}
    if "rows" in stages:
        out["rows"] = json_rows(intersect_region_with_grating(shape, angle, row_spacing, end_row_spacing))

    if "helpers" in stages:
        out["helpers"] = helpers(shape, case, angle, row_spacing)

    # Replay of tatami_fill (tatami_fill.py:74-125).
    work = shape
    if not is_all_zeroes(pc_px) or not is_all_zeroes(pc_percent):
        spacing = min(row_spacing, end_row_spacing or row_spacing)
        work = TF.adjust_shape_for_pull_compensation(work, angle, spacing, pc_px, pc_percent)
        out["adjustedShape"] = rings(work)

    def fallback(reason):
        out["fallback"] = reason
        return TF.fallback(work, p["running_stitch_length"], p["running_stitch_tolerance"])

    rows = intersect_region_with_grating(work, angle, row_spacing, end_row_spacing)
    if not rows:
        stitches = fallback("no-rows")
    else:
        segments = [segment for row in rows for segment in row]
        graph = TF.build_fill_stitch_graph(work, segments, start, end)
        if "fillGraph" in stages:
            out["fillGraph"] = {"built": json_fill_graph(graph)}
        if networkx.is_empty(graph):
            stitches = fallback("empty-graph")
        else:
            TF.graph_make_valid(graph)
            if "fillGraph" in stages:
                valid = json_fill_graph(graph)
                if valid != out["fillGraph"]["built"]:
                    out["fillGraph"]["valid"] = valid
            travel_graph = TF.build_travel_graph(graph, work, angle, p["underpath"])
            if "travelGraph" in stages:
                out["travelGraph"] = json_travel_graph(travel_graph)
            if "fillGraph" in stages and json_underpath_edges(graph):  # filled in by build_travel_graph
                out["fillGraph"]["underpathEdges"] = json_underpath_edges(graph)
            if not travel_graph:
                stitches = fallback("no-travel-graph")
            else:
                path = TF.find_stitch_path(graph, travel_graph, start, end, p["underpath"])
                found = json_path(path)
                path = TF.fill_gaps(path, TF.round_to_multiple_of_2(p["gap_fill_rows"]))
                if "path" in stages:
                    out["path"] = {"found": found, "filled": json_path(path)}
                if "rowStitches" in stages:
                    out["rowStitches"] = row_stitches(path, p, case.get("rowStitches", 20))
                stitches = TF.path_to_stitches(work, path, travel_graph, graph, angle, row_spacing,
                                               p["max_stitch_length"], p["running_stitch_length"],
                                               p["running_stitch_tolerance"], p["staggers"], p["skip_last"],
                                               p["underpath"], False, 0.0, "")

    direct = TF.tatami_fill(*args)
    if json_stitches(stitches) != json_stitches(direct):
        raise SystemExit("the replayed stages do not reproduce tatami_fill's stitches")
    if "stitches" in stages:
        out["stitches"] = json_stitches(direct)
    return out


def helpers(shape, case, angle, row_spacing):
    """Smoothing, clamping and pull compensation helpers on the case's `helperPaths` (Task 5)."""
    given = case.get("helperPaths", {})
    result = {}
    if "smooth" in given:
        result["smooth"] = [
            {"path": path, "smoothness": smoothness, "iterations": iterations,
             "out": [pt(p) for p in smooth_path([InkstitchPoint.from_tuple(c) for c in path], smoothness, iterations)]}
            for path, smoothness, iterations in given["smooth"]
        ]
    if "clamp" in given:
        # The same polygon rebuilt from its coordinates, floating as the engine's fill islands are
        # (AGENTS.md, the deviation row on fill islands): set_precision's fixed precision model is
        # gone, so GEOS no longer rounds the clamp's difference() to the 1e-10 px grid.
        floating = Polygon(shape.exterior.coords, [r.coords for r in shape.interiors])

        def clamp(path, polygon, max_stitch_length, check_distance):
            out = clamp_path_to_polygon([InkstitchPoint.from_tuple(c) for c in path], polygon, max_stitch_length,
                                        check_distance)
            if isinstance(out, LineString):  # upstream quirk: a fully external path returns the LineString
                out = list(out.coords)
            return [pt(p) for p in out]

        clamped = []
        for path, max_stitch_length, check_distance in given["clamp"]:
            entry = {"path": path, "maxStitchLength": max_stitch_length, "checkDistance": check_distance,
                     "out": clamp(path, shape, max_stitch_length, check_distance)}
            on_floating = clamp(path, floating, max_stitch_length, check_distance)
            # the grid alone moves points by under 1e-10 px; only a different way is worth keeping
            if len(on_floating) != len(entry["out"]) or any(
                    abs(a - b) > 1e-9 for p, q in zip(on_floating, entry["out"]) for a, b in zip(p, q)):
                entry["outFloating"] = on_floating
            clamped.append(entry)
        result["clamp"] = clamped
    if "adjust" in given:
        a = given["adjust"]
        polygon = Polygon(a["polygon"][0], a["polygon"][1:])
        adjusted = TF.adjust_shape_for_pull_compensation(polygon, a["angle"], row_spacing,
                                                         tuple(a["pull_compensation_px"]),
                                                         tuple(a["pull_compensation_percent"]))
        result["adjust"] = {"polygon": a["polygon"], "angle": a["angle"], "rowSpacing": row_spacing,
                            "px": a["pull_compensation_px"], "percent": a["pull_compensation_percent"],
                            "rings": rings(adjusted)}
    return result


def row_stitches(path, p, count):
    """Ruling R2: upstream stitch_row on each of the first `count` segment edges, in path order."""
    out = []
    for i, edge in enumerate(path):
        if len(out) == count:
            break
        if not edge.is_segment():
            continue
        stitches = []
        stitch_row(stitches, edge[0], edge[1], p["angle"], p["row_spacing"], p["max_stitch_length"],
                   p["staggers"], p["skip_last"], False, 0.0, "")
        out.append({"edge": i, "stitches": json_stitches(stitches)})
    return out


def main():
    args = sys.argv[1:]
    if "--yes" not in args:
        sys.exit("refusing to run without --yes (this rewrites committed fixtures)")
    assert shapely.__version__ == "2.1.2" and networkx.__version__ == "3.6.1", (shapely.__version__,
                                                                               networkx.__version__)
    files = [a for a in args if a != "--yes"] or sorted(glob.glob(os.path.join(CASES, "*.json")))
    os.makedirs(FIXTURES, exist_ok=True)
    for path in files:
        name = os.path.splitext(os.path.basename(path))[0]
        with open(path) as f:
            result = trace(json.load(f))
        with open(os.path.join(FIXTURES, f"{name}.json"), "w") as f:
            json.dump(result, f, separators=(",", ":"), allow_nan=False)
            f.write("\n")
        n = len(result.get("stitches", []))
        print(f"{name}: {n} stitches{' (fallback: ' + result['fallback'] + ')' if 'fallback' in result else ''}")


if __name__ == "__main__":
    main()
