#!/usr/bin/env python3
"""Write the tatami trace inputs under tools/inkstitch/trace/cases/ (read by trace_fill.py).

Shapes are drawn in document mm on the corpus page (100 mm, origin top-left, y down) and written in
px at the corpus scale (doc mm x 3.779528, F§0), which is the engine's CORPUS_FRAME. Params are the
arguments upstream's tatami_fill receives: lengths are mm x PIXELS_PER_MM (get_float_param),
angles radians, pull_compensation_percent already divided by 100 (fill_stitch.py:1217).

Local use only; never run in CI or `npm test`. Refuses to run without --yes.
Usage: python3 -I make_fill_cases.py --yes
"""
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # -I leaves the script's directory off
import inkstitch_env  # noqa: E402,F401  (sys.path and the wx stub)
from inkstitch_env import CORPUS_PX_PER_MM  # noqa: E402
from lib.svg import PIXELS_PER_MM  # noqa: E402

CASES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cases")


def px(points):
    return [[x * CORPUS_PX_PER_MM, y * CORPUS_PX_PER_MM] for x, y in points]


def params(angle_deg=0.0, row_spacing_mm=0.25, end_row_spacing_mm=None, underpath=True, gap_fill_rows=0,
           pull_comp_mm=(0, 0), pull_comp_percent=(0, 0)):
    """The top-layer arguments of FillStitch.do_tatami_fill with F§1's defaults."""
    return {
        "angle": math.radians(angle_deg),
        "row_spacing": row_spacing_mm * PIXELS_PER_MM,
        "end_row_spacing": None if end_row_spacing_mm is None else end_row_spacing_mm * PIXELS_PER_MM,
        "max_stitch_length": 4.0 * PIXELS_PER_MM,
        "running_stitch_length": 2.5 * PIXELS_PER_MM,
        "running_stitch_tolerance": 0.2 * PIXELS_PER_MM,
        "staggers": 4.0,
        "skip_last": False,
        "underpath": underpath,
        "gap_fill_rows": gap_fill_rows,
        "pull_compensation_px": [v * PIXELS_PER_MM for v in pull_comp_mm],
        "pull_compensation_percent": [v / 100 for v in pull_comp_percent],
    }


def heart():
    """A 60 mm wide heart centred on the page (the classic 16 sin^3 t curve, y down)."""
    k = 60 / 32
    pts = []
    for i in range(72):
        t = 2 * math.pi * i / 72
        x = 16 * math.sin(t) ** 3
        y = -(13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t))
        pts.append((50 + k * x, 52 + k * y))
    return pts


def circle(cx, cy, r, n):
    return [(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n)) for i in range(n)]


def square(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


ROW = 0.25 * PIXELS_PER_MM  # the default row spacing in px


def square_px(x0, y0, x1, y1):
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]


U_SHAPE = [(30, 30), (43, 30), (43, 60), (57, 60), (57, 30), (70, 30), (70, 70), (30, 70)]
HOLES = [square(30, 30, 70, 70), circle(40, 50, 6, 48), square(52, 42, 64, 58)]


def cases():
    return {
        # Top edge y = 35 mm lies on a row line of the 0.25 mm grating (F§0's 40 x 30 mm check).
        "rect-grid": {"polygons": [[px(square(30, 35, 70, 65))]], "params": params()},
        "heart": {
            "polygons": [[px(heart())]],
            "params": params(angle_deg=15),
            "start": px([(25, 30)])[0],
            "end": px([(50, 85)])[0],
            # Ruling R2: upstream stitch_row on the first 20 segment edges of the path.
            "stages": ["rows", "fillGraph", "travelGraph", "path", "rowStitches", "stitches"],
        },
        "concave": {"polygons": [[px(U_SHAPE)]], "params": params(angle_deg=30)},
        "holes": {"polygons": [[px(r) for r in HOLES]], "params": params(angle_deg=45)},
        "sliver": {"polygons": [[px(square(40, 50, 60, 50.15))]], "params": params()},
        "tiny": {"polygons": [[px([(50, 50), (51, 50), (50.5, 50 + math.sqrt(0.75))])]], "params": params()},
        "pullcomp": {
            "polygons": [[px(heart())]],
            "params": params(angle_deg=15, pull_comp_mm=(0.3, 0.3), pull_comp_percent=(10, 10)),
        },
        "gaps": {"polygons": [[px(U_SHAPE)]], "params": params(gap_fill_rows=2)},
        "no-underpath": {
            "polygons": [[px(r) for r in HOLES]],
            "params": params(angle_deg=45, underpath=False),
            # start on the outer outline, end on the square hole's left edge
            "start": px([(30, 35)])[0],
            "end": px([(52, 50)])[0],
        },
        "end-row": {"polygons": [[px(square(35, 35, 65, 65))]], "params": params(end_row_spacing_mm=0.5)},
        # Exact px (not the corpus scale), row spacing 1 px: the bbox centre (25, 80) makes
        # normal . centre round to exactly 80, so every row line is an integer y. The top edge
        # (y = 60) and the inner horizontal edge (y = 80, x 25..40) lie exactly on row lines:
        # collinear overlaps (review focus 1).
        "edge-on-row": {
            "polygons": [[[[10.0, 60.0], [40.0, 60.0], [40.0, 80.0], [25.0, 80.0], [25.0, 100.0], [10.0, 100.0]]]],
            "params": dict(params(), row_spacing=1.0),
        },
        # A thin hole between two row lines (no segment ends on it) with the start on it: insert_node
        # joins the start to the nearest outline edge with two segment edges, which leaves two
        # odd-degree nodes, so graph_make_valid really eulerizes (fillGraph.valid differs).
        "make-valid": {
            "polygons": [[square_px(100, 100, 160, 160), square_px(120, ROW * 137 + 0.25, 135, ROW * 137 + 0.65)]],
            "params": params(),
            "start": [127.0, ROW * 137 + 0.25],
        },
    }


def main():
    if "--yes" not in sys.argv[1:]:
        sys.exit("refusing to run without --yes (this rewrites the committed trace inputs)")
    os.makedirs(CASES, exist_ok=True)
    for name, case in cases().items():
        with open(os.path.join(CASES, f"{name}.json"), "w") as f:
            json.dump(case, f, allow_nan=False)
            f.write("\n")
    print(f"wrote {len(cases())} cases to {os.path.normpath(CASES)}")


if __name__ == "__main__":
    main()
